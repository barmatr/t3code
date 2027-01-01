import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { resolveThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { threadGuestRequestAtom, threadInputMarkerAtom } from "../../state/threads";

/**
 * T4: a finished reply ending with the `[[input]]` line reads as "Input" in thread lists.
 * Only a done thread whose last run completed is read, once per version of that run.
 */
function markerAtom(thread: EnvironmentThreadShell) {
  const run = thread.latestRun;
  if (
    thread.archivedAt != null ||
    thread.settledOverride === "settled" ||
    run?.status !== "completed" ||
    resolveThreadListStatus(thread) !== "ready"
  )
    return null;
  return threadInputMarkerAtom({
    environmentId: thread.environmentId,
    input: {
      threadId: thread.id,
      version: JSON.stringify([
        run.runId,
        run.completedAt,
        thread.latestUserMessageAt,
        thread.visibleItemCount,
      ]),
    },
  });
}

/** When a waiting guest's message arrived, which the server's row leaves out. */
function guestRequestAtom(thread: EnvironmentThreadShell) {
  if (thread.archivedAt != null || resolveThreadListStatus(thread) !== "request") return null;
  return threadGuestRequestAtom({
    environmentId: thread.environmentId,
    input: { threadId: thread.id, pendingCount: thread.pendingGuestMessageCount ?? 0 },
  });
}

/** What a list reads apart from the row: a marked reply, or a waiting guest's message. */
const readAtom = (thread: EnvironmentThreadShell) => markerAtom(thread) ?? guestRequestAtom(thread);

const marked = new WeakMap<object, { askedAt: string; thread: EnvironmentThreadShell }>();

/**
 * The list copy reads as a native question, so status, priority, filters and the folder dot
 * follow. Lists only: the chat and notifications keep the real shell. Copies stay stable so
 * memoized rows do not re-render.
 */
function markAsAsking<T extends EnvironmentThreadShell>(thread: T, askedAt: string): T {
  const known = marked.get(thread);
  if (known?.askedAt === askedAt) return known.thread as T;
  const copy: T =
    resolveThreadListStatus(thread) === "request"
      ? { ...thread, pendingGuestMessageAt: askedAt }
      : { ...thread, hasPendingUserInput: true, pendingUserInputAt: askedAt };
  marked.set(thread, { askedAt, thread: copy });
  return copy;
}

function askedAt(result: AsyncResult.AsyncResult<{ readonly askedAt: string | null }, unknown>) {
  return AsyncResult.isSuccess(result) ? result.value.askedAt : null;
}

export function useThreadInputMarkers<T extends EnvironmentThreadShell>(
  threads: ReadonlyArray<T>,
): ReadonlyArray<T> {
  const asked = useAtomValue(
    Atom.make((get) => {
      const times = new Map<T, string>();
      for (const thread of threads) {
        const atom = readAtom(thread);
        const at = atom === null ? null : askedAt(get(atom));
        if (at !== null) times.set(thread, at);
      }
      return times;
    }),
  );
  if (asked.size === 0) return threads;
  return threads.map((thread) => {
    const at = asked.get(thread);
    return at === undefined ? thread : markAsAsking(thread, at);
  });
}

const NO_MARKER = Atom.make(AsyncResult.initial<{ readonly askedAt: string | null }>());

export function useThreadInputMarker<T extends EnvironmentThreadShell>(thread: T): T {
  const at = askedAt(useAtomValue(readAtom(thread) ?? NO_MARKER));
  return at === null ? thread : markAsAsking(thread, at);
}

/** For lists read on demand, such as the project switcher; the sidebar keeps these reads warm. */
export function readThreadInputMarkers<T extends EnvironmentThreadShell>(
  registry: AtomRegistry.AtomRegistry,
  threads: ReadonlyArray<T>,
): ReadonlyArray<T> {
  return threads.map((thread) => {
    const atom = readAtom(thread);
    const at = atom === null ? null : askedAt(registry.get(atom));
    return at === null ? thread : markAsAsking(thread, at);
  });
}
