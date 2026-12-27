import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  DEFAULT_ACTION_IDENTIFIER,
  type Notification,
  type NotificationResponse,
  type PushNotificationTrigger,
} from "expo-notifications";

const EVENT_KINDS = new Set(["approval", "question", "completed", "failed"]);

function pushTrigger(notification: Notification): PushNotificationTrigger | null {
  const trigger: unknown = notification.request.trigger;
  return typeof trigger === "object" &&
    trigger !== null &&
    "type" in trigger &&
    trigger.type === "push"
    ? (trigger as PushNotificationTrigger)
    : null;
}

export function isRemoteNotification(notification: Notification): boolean {
  return pushTrigger(notification) !== null;
}

function isId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.trim() === value;
}

export function t4PushTarget(
  response: NotificationResponse,
): { readonly ref: ScopedThreadRef; readonly href: string } | null {
  if (response.actionIdentifier !== DEFAULT_ACTION_IDENTIFIER) return null;
  // With direct APNs, Expo exposes the full iOS userInfo under trigger.payload.
  const data = pushTrigger(response.notification)?.payload?.t4;
  if (typeof data !== "object" || data === null) return null;
  const { v, environmentId, threadId, kind } = data as Record<string, unknown>;
  if (
    v !== 1 ||
    !isId(environmentId) ||
    !isId(threadId) ||
    typeof kind !== "string" ||
    !EVENT_KINDS.has(kind)
  ) {
    return null;
  }
  try {
    return {
      ref: { environmentId: EnvironmentId.make(environmentId), threadId: ThreadId.make(threadId) },
      href: `/threads/${encodeURIComponent(environmentId)}/${encodeURIComponent(threadId)}`,
    };
  } catch {
    return null;
  }
}
