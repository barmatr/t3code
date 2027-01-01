import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { ignoresThreadAge } from "@t3tools/client-runtime/thread-age-exemption";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useContext, useState } from "react";

import { useNowAfter } from "../../hooks/useDeadline";
import { useNowMinute } from "../../hooks/useNowMinute";
import {
  isOlderThreadAge,
  threadAgeOption,
  type ThreadAge,
  type ThreadAgeBasis,
} from "./thread-age";
import { latestThreadMessageAtom } from "../../state/threads";

export function useThreadAgeFilter(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  age: ThreadAge,
  basis: ThreadAgeBasis,
) {
  const registry = useContext(RegistryContext);
  const durationMs = threadAgeOption(age).durationMs;
  const minuteMs = Date.parse(`${useNowMinute(durationMs !== null)}:00.000Z`);
  const [latestMs, setLatestMs] = useState(Date.now);
  const [retainedTimes, setRetainedTimes] = useState<ReadonlyMap<string, number | null>>(
    () => new Map(),
  );
  const afterMs = Math.max(latestMs, minuteMs);
  const older = isOlderThreadAge(age);
  const readAtom = Atom.make((get) => {
    const reads: Array<ReturnType<typeof latestThreadMessageAtom>> = [];
    const pendingThreads = new Set<EnvironmentThreadShell>();
    let failed = false;
    const times = new Map<EnvironmentThreadShell, number | null>();
    const previousTimes = new Map<EnvironmentThreadShell, number | null>();
    if (durationMs !== null) {
      const cutoff = afterMs - durationMs;
      for (const thread of threads) {
        if (ignoresThreadAge(thread)) continue;
        const message = thread.source.latestVisibleMessage;
        if (basis === "conversation_activity" && message !== null) {
          times.set(thread, DateTime.toEpochMillis(message.updatedAt));
        } else if (message?.role === "assistant" && message.text.trim().length > 0) {
          times.set(thread, DateTime.toEpochMillis(message.updatedAt));
        } else if (
          message !== null
            ? DateTime.toEpochMillis(message.updatedAt) > cutoff
            : thread.source.visibleItemCount > 0 || thread.source.itemCount > 0
        ) {
          // Current servers omit message bodies from shell rows. Read bounded
          // conversation pages; thread metadata can also change without a reply.
          const atom = latestThreadMessageAtom({
            environmentId: thread.environmentId,
            input: {
              threadId: thread.id,
              basis,
              messageVersion: JSON.stringify([
                thread.updatedAt,
                thread.source.visibleItemCount,
                thread.source.itemCount,
                message?.id,
                message === null ? null : DateTime.formatIso(message.updatedAt),
                // A streamed reply leaves the shell row unchanged until the run ends;
                // read a running thread again each minute so it enters the window.
                threadRuntimeIsActive(thread.runtime) ? minuteMs : null,
              ]),
            },
          });
          reads.push(atom);
          const result = get(atom);
          if (result.waiting || AsyncResult.isInitial(result)) pendingThreads.add(thread);
          if (AsyncResult.isSuccess(result)) {
            const timestamp =
              result.value ??
              (basis === "conversation_activity" || older ? Date.parse(thread.createdAt) : null);
            times.set(thread, timestamp);
          } else if (AsyncResult.isFailure(result)) {
            failed = true;
            const previous = AsyncResult.value(result);
            if (Option.isSome(previous)) {
              previousTimes.set(
                thread,
                previous.value ??
                  (basis === "conversation_activity" ? Date.parse(thread.createdAt) : null),
              );
            }
          }
        } else if (basis === "conversation_activity" && message === null) {
          times.set(thread, Date.parse(thread.createdAt));
        } else {
          // T4 : for "> 5 days", a thread with no reply in range is old; date it by
          // its last message or its creation.
          times.set(
            thread,
            older
              ? message !== null
                ? DateTime.toEpochMillis(message.updatedAt)
                : Date.parse(thread.createdAt)
              : null,
          );
        }
      }
    }
    return { times, previousTimes, reads, pendingThreads, failed, basis };
  });
  const state = useAtomValue(readAtom);
  const resolved = (() => {
    const retained = new Map<string, number | null>();
    const times = new Map<EnvironmentThreadShell, number>();
    let checking = false;
    if (durationMs === null) return { retained, times, checking };
    for (const thread of threads) {
      const key = JSON.stringify([thread.environmentId, thread.id, state.basis]);
      // A new query version must not erase a date already checked for this thread.
      // Keep null answers too, so an older previousSuccess cannot resurrect a row.
      const timestamp = state.times.has(thread)
        ? state.times.get(thread)
        : retainedTimes.has(key)
          ? retainedTimes.get(key)
          : state.previousTimes.get(thread);
      if (timestamp !== undefined) {
        retained.set(key, timestamp);
        if (timestamp !== null) times.set(thread, timestamp);
      } else if (state.pendingThreads.has(thread)) checking = true;
    }
    return { retained, times, checking };
  })();
  // Bound retention to the current candidates and basis. Adjust before commit so
  // a transient query state never reaches the list as an artificial removal.
  if (
    retainedTimes.size !== resolved.retained.size ||
    [...resolved.retained].some(([key, timestamp]) => retainedTimes.get(key) !== timestamp)
  ) {
    setRetainedTimes(resolved.retained);
  }
  const deadlines =
    durationMs === null
      ? []
      : [...resolved.times.values()].map((timestamp) => timestamp + durationMs);
  let nextDeadline: number | null = null;
  for (const deadline of deadlines) {
    if (deadline > afterMs && (nextDeadline === null || deadline < nextDeadline))
      nextDeadline = deadline;
  }
  const nowMs = Math.max(useNowAfter(nextDeadline), minuteMs, latestMs);
  if (nowMs !== latestMs) setLatestMs(nowMs);
  const filteredThreads =
    durationMs === null
      ? threads
      : threads.filter((thread) => {
          if (ignoresThreadAge(thread)) return true;
          const timestamp = resolved.times.get(thread);
          if (timestamp === undefined) return false;
          return older ? timestamp <= nowMs - durationMs : timestamp > nowMs - durationMs;
        });

  return {
    threads: filteredThreads,
    checking: resolved.checking,
    failed: state.failed,
    older,
    cutoff: durationMs === null ? null : nowMs - durationMs,
    retry: () => {
      for (const atom of state.reads) {
        if (AsyncResult.isFailure(registry.get(atom))) registry.refresh(atom);
      }
    },
  };
}
