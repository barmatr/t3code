import Constants from "expo-constants";
import { randomUUID } from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import { AppState } from "react-native";

import { supportsT4SystemPush } from "./capability";
import {
  getT4PushState,
  permitsT4Notifications,
  refreshT4NotificationPermission,
  subscribeT4PushState,
} from "./deviceToken";

const STORAGE_KEY = "t4.system-push.registration.v1";
const RETRY_INTERVAL_MS = 30_000;

export const SYSTEM_ALERT_KINDS = ["approval", "question", "completed", "failed"] as const;
export type SystemAlertKind = (typeof SYSTEM_ALERT_KINDS)[number];
const defaults: Record<SystemAlertKind, boolean> = {
  approval: true,
  question: true,
  completed: true,
  failed: true,
};

type Installation = {
  readonly deviceId: string;
  readonly preferences: Record<SystemAlertKind, boolean>;
};
type Replica = "registered" | "pending" | "not-configured";
type RegistrationError = "unreachable" | "forbidden" | "expired" | "storage" | "unavailable";
type RegistrationState = {
  readonly preferences: Installation["preferences"] | null;
  readonly status: "waiting" | "syncing" | "registered" | "removed" | "error";
  readonly replica: Replica;
  readonly error: RegistrationError | null;
};

function endpoint(value: unknown): URL | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value.trim());
    if (
      url.protocol !== "https:" ||
      !url.hostname.endsWith(".ts.net") ||
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    )
      return null;
    return new URL("/t4-push/v1/device", url);
  } catch {
    return null;
  }
}

const url = endpoint(Constants.expoConfig?.extra?.t4PushOrigin);
export const t4PushHost = url?.host ?? null;

let state: RegistrationState = {
  preferences: null,
  status: "waiting",
  replica: "not-configured",
  error: null,
};
const listeners = new Set<() => void>();
let installation: Installation | null = null;
let loading: Promise<void> | null = null;
let saving = Promise.resolve();
let requested: string | null = null;
let inFlight = false;
let pending = false;
let active = false;

export function getEmitterRegistration(): RegistrationState {
  return state;
}

export function subscribeEmitterRegistration(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function update(patch: Partial<RegistrationState>): void {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

async function restoreInstallation(): Promise<void> {
  const serialized = await SecureStore.getItemAsync(STORAGE_KEY);
  if (serialized) {
    const stored = JSON.parse(serialized) as Installation;
    if (
      typeof stored.deviceId === "string" &&
      /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(stored.deviceId) &&
      SYSTEM_ALERT_KINDS.every((kind) => typeof stored.preferences?.[kind] === "boolean")
    ) {
      installation = stored;
    }
  }
  if (!installation) {
    const fresh = { deviceId: randomUUID(), preferences: defaults };
    await SecureStore.setItemAsync(STORAGE_KEY, JSON.stringify(fresh));
    installation = fresh;
  }
  update({ preferences: installation.preferences });
}

async function sendRegistration(request: string) {
  const target = url;
  if (!target) return;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8_000);
  update({ status: "syncing" });
  try {
    const response = await fetch(target.href, {
      method: "PUT",
      body: request,
      headers: { "content-type": "application/json" },
      redirect: "error",
      signal: controller.signal,
    });
    if (!response.ok) {
      const error =
        response.status === 403 ? "forbidden" : response.status === 410 ? "expired" : "unavailable";
      update({ status: "error", error });
      return;
    }
    const result = (await response.json()) as { status?: unknown; replica?: unknown };
    if (
      (result.status !== "registered" && result.status !== "removed") ||
      (result.replica !== "registered" &&
        result.replica !== "pending" &&
        result.replica !== "not-configured")
    ) {
      update({ status: "error", error: "unavailable" });
      return;
    }
    update({ status: result.status, replica: result.replica, error: null });
  } catch {
    update({ status: "error", error: "unreachable" });
  } finally {
    clearTimeout(timeout);
  }
}

function synchronize(force = false): void {
  if (!url || !active) return;
  if (!installation) {
    loading ??= restoreInstallation()
      .then(() => synchronize(true))
      .catch(() => update({ status: "error", error: "storage" }))
      .finally(() => {
        loading = null;
      });
    return;
  }
  const native = getT4PushState();
  if (native.authorization === null || native.permissionError) return;
  if (permitsT4Notifications(native.authorization) && !native.token) return;
  const request = JSON.stringify({ ...installation, token: native.token });
  if (!force && requested === request) return;
  if (inFlight) {
    pending = true;
    return;
  }
  requested = request;
  inFlight = true;
  void sendRegistration(request).finally(() => {
    inFlight = false;
    if (pending) {
      pending = false;
      synchronize(true);
    }
  });
}

export function retryEmitterRegistration(): void {
  void refreshT4NotificationPermission().then(() => synchronize(true));
}

export function setSystemAlertPreference(kind: SystemAlertKind, enabled: boolean): void {
  saving = saving
    .then(async () => {
      if (!installation) return;
      const updated = {
        ...installation,
        preferences: { ...installation.preferences, [kind]: enabled },
      };
      await SecureStore.setItemAsync(STORAGE_KEY, JSON.stringify(updated));
      installation = updated;
      update({ preferences: installation.preferences });
      synchronize();
    })
    .catch(() => update({ status: "error", error: "storage" }));
}

export function installEmitterRegistration(): () => void {
  if (!supportsT4SystemPush() || !url) return () => {};
  active = AppState.currentState === "active";
  const unsubscribe = subscribeT4PushState(() => synchronize());
  const lifecycle = AppState.addEventListener("change", (status) => {
    active = status === "active";
    if (active) retryEmitterRegistration();
  });
  const retry = setInterval(() => {
    if (state.status === "error" || state.replica === "pending") synchronize(true);
  }, RETRY_INTERVAL_MS);
  synchronize();
  return () => {
    active = false;
    unsubscribe();
    lifecycle.remove();
    clearInterval(retry);
  };
}
