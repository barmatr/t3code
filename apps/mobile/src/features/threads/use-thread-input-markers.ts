import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useMemo } from "react";

import { threadInputMarkerAtom } from "../../state/thread-input-marker";
import { resolveThreadListV2Status } from "./threadListV2";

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
    resolveThreadListV2Status(thread) === "ready"
  );
}

/** A thread whose reply ends with `[[input]]` lists as a pending question until the user writes. */
export function applyThreadInputMarker(
  thread: EnvironmentThreadShell,
  askedAt: string,
): EnvironmentThreadShell {
  return { ...thread, hasPendingUserInput: true, pendingUserInputAt: askedAt };
}

export function useThreadInputMarkers(
  threads: ReadonlyArray<EnvironmentThreadShell>,
): ReadonlyArray<EnvironmentThreadShell> {
  const readAtom = useMemo(
    () =>
      Atom.make((get) => {
        const asked = new Map<EnvironmentThreadShell, string>();
        for (const thread of threads) {
          if (!threadInputMarkerCandidate(thread)) continue;
          const result = get(
            threadInputMarkerAtom({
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
            }),
          );
          const value = AsyncResult.value(result);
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
            return askedAt === undefined ? thread : applyThreadInputMarker(thread, askedAt);
          }),
    [threads, asked],
  );
}
