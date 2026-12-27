import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  OrchestrationV2ShellStreamItem,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import {
  projectThreadAwarenessV2,
  subagentUserWait,
  type SubagentRequestAwareness,
} from "@t3tools/shared/agentAwareness";

type Kind = "approval" | "question" | "completed" | "failed";
type Event = {
  key: string;
  environmentId: EnvironmentId;
  threadId: ThreadId;
  threadTitle: string;
  kind: Kind;
  terminalAt: number | null;
};

const decodeItem = Schema.decodeUnknownSync(Schema.toCodecJson(OrchestrationV2ShellStreamItem));

// Copy of isMutedFactoryTitle (apps/mobile agents-home-sections.ts): this package cannot import the app.
const FACTORY_TITLE = /^factory(?![\p{L}\p{M}\p{N}\p{Pc}])/iu;
const FACTORY_PROFILE =
  /^(directeur produit|expert technique|expert qa|expert recette)(?![\p{L}\p{M}\p{N}\p{Pc}])/iu;

/** Factory threads stay silent, except the product director's, in every project. */
function isMutedFactoryTitle(title: string): boolean {
  const start = title.trimStart().normalize("NFC");
  if (!FACTORY_TITLE.test(start)) return false;
  const profile = FACTORY_PROFILE.exec(
    start.slice("factory".length).replace(/^[^\p{L}\p{N}]*/u, ""),
  );
  return profile?.[1]?.toLowerCase() !== "directeur produit";
}

function topLevelParent(
  child: OrchestrationV2ThreadShell,
  threads: ReadonlyMap<ThreadId, OrchestrationV2ThreadShell>,
): ThreadId | null {
  let thread: OrchestrationV2ThreadShell | undefined = child;
  const seen = new Set([child.id]);
  while (thread?.lineage.relationshipToParent === "subagent" || thread?.lineage.sideChat) {
    const parentId: ThreadId | null = thread.lineage.parentThreadId;
    if (!parentId || seen.has(parentId)) return null;
    seen.add(parentId);
    thread = threads.get(parentId);
  }
  return thread?.id ?? null;
}

function terminalIsSnoozed(
  thread: OrchestrationV2ThreadShell,
  kind: "completed" | "failed",
  ended: number,
  now: number,
) {
  if (!thread.snoozedUntil || (thread.pendingGuestMessageCount ?? 0) > 0) return false;
  const from = thread.snoozedAt ? DateTime.toEpochMillis(thread.snoozedAt) : -Infinity;
  const until = DateTime.toEpochMillis(thread.snoozedUntil);
  if (kind === "failed" && ended > from) return false;
  return until > now || (ended >= from && ended < until);
}

export function projectAlerts(
  environmentId: EnvironmentId,
  threads: ReadonlyMap<ThreadId, OrchestrationV2ThreadShell>,
  now: number,
): Map<ThreadId, Event> {
  const subagentWaits = new Map<ThreadId, SubagentRequestAwareness>();
  for (const thread of threads.values()) {
    // A side chat's waits stay on its own screen, as before; only a subagent's reach its parent.
    if (thread.archivedAt !== null || thread.lineage.relationshipToParent !== "subagent") continue;
    const wait = subagentUserWait(thread);
    if (!wait) continue;
    const parentId = topLevelParent(thread, threads);
    if (!parentId) continue;
    const updatedAt = thread.updatedAt;
    const previous = subagentWaits.get(parentId);
    if (!previous || DateTime.isGreaterThan(updatedAt, previous.updatedAt)) {
      subagentWaits.set(parentId, {
        requestId: wait.id,
        updatedAt,
        waitsForInput: wait.waitsForInput,
      });
    }
  }
  const alerts = new Map<ThreadId, Event>();
  for (const [threadId, thread] of threads) {
    if (thread.archivedAt !== null || thread.deletedAt !== null || thread.lineage.sideChat)
      continue;
    const ownRequest = thread.pendingRuntimeRequest;
    const pending = ownRequest && ownRequest.kind !== "auth_refresh" ? ownRequest : null;
    const child = subagentWaits.get(threadId);
    const projected = projectThreadAwarenessV2({
      environmentId,
      project: { title: "" },
      thread,
      pendingSubagentRequest: child ?? null,
    });
    let kind: Kind;
    let eventId: string | undefined;
    let terminalAt: number | null = null;
    switch (projected?.phase) {
      case "waiting_for_approval":
      case "waiting_for_input":
        kind = projected.phase === "waiting_for_approval" ? "approval" : "question";
        eventId =
          pending?.id ??
          child?.requestId ??
          thread.pendingBackgroundTasks?.find((task) => task.needsUserAction)?.taskId;
        break;
      case "completed":
      case "failed": {
        kind = projected.phase;
        if (thread.latestRunStopRequested === true) continue;
        const ended = thread.latestRunCompletedAt ?? thread.updatedAt;
        terminalAt = DateTime.toEpochMillis(ended);
        if (thread.lastVisitedAt && DateTime.toEpochMillis(thread.lastVisitedAt) >= terminalAt)
          continue;
        if (terminalIsSnoozed(thread, kind, terminalAt, now)) continue;
        eventId = thread.latestRunId ?? undefined;
        break;
      }
      default:
        continue;
    }
    if (!eventId || !projected.threadTitle.trim()) continue;
    if (isMutedFactoryTitle(projected.threadTitle)) continue;
    const threadTitle = Array.from(projected.threadTitle.trim().toWellFormed())
      .slice(0, 400)
      .join("");
    alerts.set(threadId, {
      key: JSON.stringify([environmentId, threadId, kind, eventId]),
      environmentId,
      threadId,
      threadTitle,
      kind,
      terminalAt,
    });
  }
  return alerts;
}

export function createShellReader(
  environmentId: EnvironmentId,
  onObservations: (events: Map<ThreadId, Event>) => void,
) {
  let threads: Map<ThreadId, OrchestrationV2ThreadShell> | null = null;
  let synchronized = false;
  return (values: ReadonlyArray<unknown>, now: number) => {
    let changed = false;
    for (const value of values) {
      const item = decodeItem(value);
      if (item.kind === "snapshot" && item.resolvedRepositoryIdentityRoots === undefined) {
        threads = new Map(item.snapshot.threads.map((thread) => [thread.id, thread]));
        changed = true;
      }
      if (!threads) throw new Error("Instantané T3 manquant.");
      if (item.kind === "thread.updated") {
        if (item.location === "active") threads.set(item.thread.id, item.thread);
        else threads.delete(item.thread.id);
        changed = true;
      }
      if (item.kind === "thread.removed") changed = threads.delete(item.threadId) || changed;
      if (item.kind === "synchronized") {
        synchronized = true;
        changed = true;
      }
    }
    if (threads && synchronized && changed)
      onObservations(projectAlerts(environmentId, threads, now));
    return synchronized;
  };
}
