import * as Notifications from "expo-notifications";
import { AppState } from "react-native";

import { supportsT4SystemPush } from "./capability";

const Authorization = Notifications.IosAuthorizationStatus;

type PushState = {
  readonly authorization: Notifications.IosAuthorizationStatus | null;
  readonly canAskAgain: boolean;
  readonly permissionError: boolean;
  readonly registering: boolean;
  readonly registrationError: boolean;
  readonly token: string | null;
};

let state: PushState = {
  authorization: null,
  canAskAgain: false,
  permissionError: false,
  registering: false,
  registrationError: false,
  token: null,
};
const listeners = new Set<() => void>();
let permissionRead: Promise<void> | undefined;
let permissionRequest: Promise<void> | undefined;

export function getT4PushState(): PushState {
  return state;
}

export function subscribeT4PushState(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function update(patch: Partial<PushState>): void {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

export function permitsT4Notifications(status: PushState["authorization"]): boolean {
  return (
    status === Authorization.AUTHORIZED ||
    status === Authorization.PROVISIONAL ||
    status === Authorization.EPHEMERAL
  );
}

// Both the initial native registration and subsequent APNs rotations enter here.
function publishDeviceToken(device: Notifications.DevicePushToken): void {
  if (
    permitsT4Notifications(state.authorization) &&
    device.type === "ios" &&
    /^[a-f0-9]+$/i.test(device.data) &&
    state.token !== device.data
  ) {
    update({ token: device.data, registrationError: false });
  }
}

export async function registerT4DeviceToken(): Promise<void> {
  if (!permitsT4Notifications(state.authorization) || state.registering) return;
  update({ registering: true, registrationError: false });
  try {
    publishDeviceToken(await Notifications.getDevicePushTokenAsync());
  } catch {
    update({ registrationError: permitsT4Notifications(state.authorization) && !state.token });
  } finally {
    update({ registering: false });
  }
}

function applyPermission(permission: Notifications.NotificationPermissionsStatus): void {
  const authorization = permission.ios?.status ?? null;
  const allowed = permitsT4Notifications(authorization);
  update({
    authorization,
    canAskAgain: permission.canAskAgain,
    permissionError: authorization === null,
    ...(allowed ? {} : { token: null, registrationError: false }),
  });
  if (allowed && !state.token) void registerT4DeviceToken();
}

export function refreshT4NotificationPermission(): Promise<void> {
  if (permissionRequest) return permissionRequest;
  permissionRead ??= Notifications.getPermissionsAsync()
    .then(applyPermission)
    .catch(() => update({ permissionError: true }))
    .finally(() => {
      permissionRead = undefined;
    });
  return permissionRead;
}

export function requestT4NotificationPermission(): Promise<void> {
  // Finish any ongoing read before asking so its result cannot overwrite the user's choice.
  permissionRequest ??= Promise.resolve(permissionRead)
    .then(() =>
      Notifications.requestPermissionsAsync({
        ios: { allowAlert: true, allowSound: true, allowBadge: false },
      }),
    )
    .then(applyPermission)
    .catch(() => update({ permissionError: true }))
    .finally(() => {
      permissionRequest = undefined;
    });
  return permissionRequest;
}

export function installT4DeviceTokenRegistration(): () => void {
  if (!supportsT4SystemPush()) return () => {};
  const token = Notifications.addPushTokenListener(publishDeviceToken);
  const lifecycle = AppState.addEventListener("change", (status) => {
    if (status === "active") void refreshT4NotificationPermission();
  });
  void refreshT4NotificationPermission();

  return () => {
    token.remove();
    lifecycle.remove();
  };
}
