import type { EnvironmentThreadShell } from "./models.ts";
import { resolveThreadWorkingStartedAt } from "./models.ts";

/**
 * T4: when the status a thread row shows began, so the row can say how long it has lasted.
 * Null when the client has no such time; the row then keeps the status word. Every time is that
 * of the event itself: reading or renaming a thread never moves it.
 */
export function resolveThreadStatusSince(
  thread: Pick<
    EnvironmentThreadShell,
    | "latestRun"
    | "runtime"
    | "hasPendingApprovals"
    | "pendingApprovalAt"
    | "hasPendingUserInput"
    | "pendingUserInputAt"
    | "pendingSubagentRequestAt"
    | "pendingGuestMessageAt"
    | "snoozedUntil"
  >,
  status: string,
  wokeAt: string | null = null,
): string | null {
  const since = statusSince(thread, status, wokeAt);
  return since != null && Number.isFinite(Date.parse(since)) ? since : null;
}

function statusSince(
  thread: Parameters<typeof resolveThreadStatusSince>[0],
  status: string,
  wokeAt: string | null,
): string | null | undefined {
  switch (status) {
    case "approval":
      return thread.hasPendingApprovals
        ? thread.pendingApprovalAt
        : thread.pendingSubagentRequestAt;
    case "input":
    case "action":
      return thread.hasPendingUserInput
        ? thread.pendingUserInputAt
        : thread.pendingSubagentRequestAt;
    case "request":
      return thread.pendingGuestMessageAt;
    case "failed":
    case "limited":
      return thread.latestRun?.status === "failed" ? thread.latestRun.completedAt : null;
    case "done":
    case "waiting":
      return thread.latestRun?.completedAt;
    case "preparing":
    case "working":
      return resolveThreadWorkingStartedAt(thread);
    case "woke":
      // An early wake can carry the row's last write, which later writes move.
      return wokeAt === thread.snoozedUntil ? wokeAt : null;
    default:
      return null;
  }
}
