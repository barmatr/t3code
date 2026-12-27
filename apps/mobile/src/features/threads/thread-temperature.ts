import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";

import {
  threadHasUnseenCompletion,
  type ThreadListStatus,
} from "@t3tools/client-runtime/state/thread-list";

/** A read reply stays an ember this long after the agent answered. */
export const THREAD_EMBER_MS = 60 * 60_000;
/** A thread the user has neither written in nor opened for this long turns cold. */
export const THREAD_COLD_MS = 3 * 24 * 60 * 60_000;

/**
 * hot: a reply waits to be read. ember: a read reply from the last hour.
 * cold: untouched by the user for three days. neutral: everything else.
 */
export type ThreadTemperature = "hot" | "ember" | "neutral" | "cold";

export type ThreadTemperatureThread = Pick<
  EnvironmentThreadShell,
  | "latestRun"
  | "lastVisitedAt"
  | "latestUserMessageAt"
  | "latestUserAuthoredMessageAt"
  | "opens"
  | "createdAt"
>;

function timestampMs(value: string | null | undefined): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

function replyCompletedAtMs(thread: ThreadTemperatureThread): number | null {
  const status = thread.latestRun?.status;
  if (status === "interrupted" || status === "cancelled") return null;
  return timestampMs(thread.latestRun?.completedAt);
}

/**
 * The user's own clock: what they wrote, opened or visited. Creation is a floor so a
 * thread an agent started a minute ago is not cold. Servers without the authored-message
 * field fall back to the latest user-role message.
 */
export function threadTouchedAtMs(thread: ThreadTemperatureThread): number {
  const written =
    thread.latestUserAuthoredMessageAt === undefined
      ? thread.latestUserMessageAt
      : thread.latestUserAuthoredMessageAt;
  return Math.max(
    timestampMs(written) ?? 0,
    thread.opens?.openedAt ?? 0,
    timestampMs(thread.lastVisitedAt) ?? 0,
    timestampMs(thread.createdAt) ?? 0,
  );
}

/** An agent at work, or waiting on the user, is never shown as cold. */
const LIVE_STATUSES: ReadonlySet<ThreadListStatus> = new Set([
  "preparing",
  "working",
  "waiting",
  "approval",
  "input",
  "action",
  "request",
]);

export function resolveThreadTemperature(
  thread: ThreadTemperatureThread,
  status: ThreadListStatus,
  nowMs: number,
): ThreadTemperature {
  if (threadHasUnseenCompletion(thread)) return "hot";
  const completedAtMs = replyCompletedAtMs(thread);
  if (completedAtMs !== null && nowMs - completedAtMs < THREAD_EMBER_MS) return "ember";
  if (!LIVE_STATUSES.has(status) && nowMs - threadTouchedAtMs(thread) >= THREAD_COLD_MS) {
    return "cold";
  }
  return "neutral";
}

/** When the ember of the latest reply goes out, or null without a reply. */
export function threadEmberEndsAtMs(thread: ThreadTemperatureThread): number | null {
  const completedAtMs = replyCompletedAtMs(thread);
  return completedAtMs === null ? null : completedAtMs + THREAD_EMBER_MS;
}

/** When the thread turns cold if the user does not touch it. */
export function threadColdAtMs(thread: ThreadTemperatureThread): number {
  return threadTouchedAtMs(thread) + THREAD_COLD_MS;
}
