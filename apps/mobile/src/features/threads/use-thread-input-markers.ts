import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useMemo } from "react";

import { threadGuestRequestAtom, threadInputMarkerAtom } from "../../state/thread-input-marker";
import { resolveThreadListStatus } from "@t3tools/client-runtime/state/thread-list";

/**
 * Threads whose latest reply could ask the user: a finished run the user has not answered.
 * Settled and archived threads are skipped so the read stays bounded to the active list.
 */
export function threadInputMarkerCandidate(thread: EnvironmentThreadShell): boolean {
  return (
    thread.archivedAt === null &&
    thread.settledOverride !== "settled" &&
    thread.latestRun?.status === "completed" &&
    thread.latestRun.completedAt !== null &&
    resolveThreadListStatus(thread) === "ready"
  );
}

/** A thread whose reply ends with `[[input]]` lists as a pending question until the user writes. */
export function applyThreadInputMarker(
  thread: EnvironmentThreadShell,
  askedAt: string,
): EnvironmentThreadShell {
  return { ...thread, hasPendingUserInput: true, pendingUserInputAt: askedAt };
}

/** What a list reads apart from the row: a marked reply, or when a waiting guest wrote. */
function readAtomFor(thread: EnvironmentThreadShell) {
  if (threadInputMarkerCandidate(thread))
    return threadInputMarkerAtom({
      environmentId: thread.environmentId,
      input: {
        threadId: thread.id,
        version: JSON.stringify([
          thread.latestRun?.runId,
          thread.latestRun?.completedAt,
          thread.latestUserMessageAt,
          thread.visibleItemCount,
        ]),
      },
    });
  if (thread.archivedAt === null && resolveThreadListStatus(thread) === "request")
    return threadGuestRequestAtom({
      environmentId: thread.environmentId,
      input: { threadId: thread.id, pendingCount: thread.pendingGuestMessageCount ?? 0 },
    });
  return null;
}

export function useThreadInputMarkers(
  threads: ReadonlyArray<EnvironmentThreadShell>,
): ReadonlyArray<EnvironmentThreadShell> {
  const readAtom = useMemo(
    () =>
      Atom.make((get) => {
        const asked = new Map<EnvironmentThreadShell, string>();
        for (const thread of threads) {
          const atom = readAtomFor(thread);
          if (atom === null) continue;
          const value = AsyncResult.value(get(atom));
          if (Option.isSome(value) && value.value.askedAt !== null)
            asked.set(thread, value.value.askedAt);
        }
        return asked;
      }),
    [threads],
  );
  const asked = useAtomValue(readAtom);
  return useMemo(
    () =>
      asked.size === 0
        ? threads
        : threads.map((thread) => {
            const askedAt = asked.get(thread);
            if (askedAt === undefined) return thread;
            return resolveThreadListStatus(thread) === "request"
              ? { ...thread, pendingGuestMessageAt: askedAt }
              : applyThreadInputMarker(thread, askedAt);
          }),
    [threads, asked],
  );
}
