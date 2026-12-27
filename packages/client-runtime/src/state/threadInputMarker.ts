import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ThreadGuestShare } from "@t3tools/contracts/guestShare";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Atom from "effect/reactivity/Atom";
import type * as HttpClient from "effect/http/HttpClient";

import * as RemoteAuthorization from "../authorization/service.ts";
import type * as EnvironmentRegistry from "../connection/registry.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import * as ManagedRelay from "../relay/managedRelay.ts";
import { fetchEnvironmentBoundedThreadSnapshot } from "./boundedThreadSnapshotHttp.ts";
import { fetchEnvironmentThreadHistoryPage } from "./threadHistoryHttp.ts";
import { createEnvironmentQueryAtomFamily } from "./runtime.ts";
import { ThreadMessageReadError } from "./threadMessageTime.ts";

/**
 * T4: agents end a reply with this line when they wait for the user's answer
 * (rule in the user's global AGENTS.md). Clients show such a thread as "Input".
 */
export const THREAD_INPUT_MARKER = "[[input]]";

const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/**
 * Splits a trailing `[[input]]` line off a reply. Only the last non-blank line counts,
 * and never inside a fenced code block, so a quoted or explained marker stays text.
 */
export function splitThreadInputMarker(text: string): {
  readonly text: string;
  readonly marker: boolean;
} {
  const lines = text.split("\n");
  let last = lines.length - 1;
  while (last >= 0 && lines[last]!.trim() === "") last -= 1;
  if (last < 0 || lines[last]!.trim() !== THREAD_INPUT_MARKER) return { text, marker: false };
  let fence: string | null = null;
  for (let index = 0; index < last; index += 1) {
    const open = FENCE.exec(lines[index]!)?.[1];
    if (open === undefined) continue;
    if (fence === null) fence = open;
    else if (open[0] === fence[0] && open.length >= fence.length) fence = null;
  }
  if (fence !== null) return { text, marker: false };
  return { text: lines.slice(0, last).join("\n").replace(/\s+$/, ""), marker: true };
}

export function endsWithThreadInputMarker(text: string): boolean {
  return splitThreadInputMarker(text).marker;
}

export type ThreadInputMarkerResult = {
  /** When the marked reply ended; null when the latest reply carries no marker. */
  readonly askedAt: string | null;
};

type ReplyPage = {
  readonly items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>;
  readonly cursor: string | null;
};

/** Pages read back at most, when the first page holds no reply (long tool output). */
const MAX_PAGES = 3;

/**
 * Reads conversation pages from the end until the latest reply and tells whether it
 * asks the user: it ends with the marker and no user message came after it.
 */
export const readThreadInputMarker = Effect.fn("ThreadInputMarker.read")(function* <E, R>(input: {
  readonly first: Effect.Effect<ReplyPage, E, R>;
  readonly earlier: (cursor: string) => Effect.Effect<ReplyPage, E, R>;
}) {
  let page = yield* input.first;
  const visited = new Set<string>();
  let userAfter = false;
  for (let read = 1; ; read += 1) {
    let latest: OrchestrationV2ProjectedTurnItem | null = null;
    let latestUser = -1;
    for (const projected of page.items) {
      const { item } = projected;
      if (item.type === "user_message") latestUser = Math.max(latestUser, projected.position);
      if (item.type !== "assistant_message" || item.text.trim().length === 0) continue;
      if (latest === null || projected.position > latest.position) latest = projected;
    }
    if (latest !== null) {
      if (userAfter || latestUser > latest.position) return { askedAt: null };
      const item = latest.item;
      if (item.type !== "assistant_message" || !endsWithThreadInputMarker(item.text))
        return { askedAt: null };
      return { askedAt: DateTime.formatIso(item.completedAt ?? item.updatedAt) };
    }
    if (latestUser >= 0) userAfter = true;
    if (page.cursor === null || read >= MAX_PAGES) return { askedAt: null };
    if (visited.has(page.cursor))
      return yield* new ThreadMessageReadError({
        message: "Conversation history did not advance.",
      });
    visited.add(page.cursor);
    page = yield* input.earlier(page.cursor);
  }
});

/** When the oldest guest message still waiting for the owner arrived. */
export function oldestPendingGuestMessageAt(
  share: Pick<ThreadGuestShare, "messages"> | null | undefined,
): string | null {
  let oldest: string | null = null;
  for (const { status, submittedAt } of share?.messages ?? []) {
    if (status !== "pending") continue;
    if (oldest === null || Date.parse(submittedAt) < Date.parse(oldest)) oldest = submittedAt;
  }
  return oldest;
}

const threadReadTarget = Effect.fn("ThreadInputMarker.target")(function* (threadId: ThreadId) {
  const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
  const prepared = yield* SubscriptionRef.get(supervisor.prepared);
  if (Option.isNone(prepared))
    return yield* new ThreadMessageReadError({ message: "Environment is not connected." });
  const signer = yield* Effect.serviceOption(ManagedRelay.ManagedRelayDpopSigner);
  const remoteAuthorization = yield* Effect.serviceOption(
    RemoteAuthorization.RemoteEnvironmentAuthorization,
  );
  return { prepared: prepared.value, threadId, signer, remoteAuthorization };
});

/**
 * When a thread's waiting guest message arrived, which its row does not say. Read once per count
 * of waiting messages and dropped as soon as none waits, so a later guest never gets an old time.
 */
export function createThreadGuestRequestAtoms<R, ER>(
  runtime: Atom.AtomRuntime<
    EnvironmentRegistry.EnvironmentRegistry | HttpClient.HttpClient | R,
    ER
  >,
) {
  return createEnvironmentQueryAtomFamily(runtime, {
    label: "environment-data:thread-guest-request",
    idleTtlMs: 0,
    execute: Effect.fn("ThreadGuestRequest.read")(function* (input: {
      readonly threadId: ThreadId;
      readonly pendingCount: number;
    }) {
      const target = yield* threadReadTarget(input.threadId);
      const snapshot = yield* fetchEnvironmentBoundedThreadSnapshot(target);
      return { askedAt: oldestPendingGuestMessageAt(snapshot.projection.thread.guestShare) };
    }),
  });
}

/**
 * One bounded read per thread version. Answers are also kept for the session, keyed by
 * version, so a list mounted again does not read the same threads once more.
 */
export function createThreadInputMarkerAtoms<R, ER>(
  runtime: Atom.AtomRuntime<
    EnvironmentRegistry.EnvironmentRegistry | HttpClient.HttpClient | R,
    ER
  >,
) {
  const reads = Semaphore.makeUnsafe(4);
  const answers = new Map<string, ThreadInputMarkerResult>();
  return createEnvironmentQueryAtomFamily(runtime, {
    label: "environment-data:thread-input-marker",
    idleTtlMs: 5 * 60_000,
    execute: (input: { readonly threadId: ThreadId; readonly version: string }) => {
      const key = `${input.threadId}\n${input.version}`;
      const known = answers.get(key);
      if (known !== undefined) return Effect.succeed(known);
      return reads.withPermits(1)(
        Effect.gen(function* () {
          const target = yield* threadReadTarget(input.threadId);
          const result = yield* readThreadInputMarker({
            first: fetchEnvironmentBoundedThreadSnapshot(target).pipe(
              Effect.map((snapshot) => ({
                items: snapshot.projection.visibleTurnItems,
                cursor: snapshot.hasMoreHistory ? snapshot.historyCursor : null,
              })),
            ),
            earlier: (cursor) =>
              fetchEnvironmentThreadHistoryPage({ ...target, cursor, view: "conversation" }).pipe(
                Effect.map((page) => ({
                  items: page.items,
                  cursor: page.hasMoreHistory ? page.nextCursor : null,
                })),
              ),
          });
          if (answers.size >= 500) answers.delete(answers.keys().next().value!);
          answers.set(key, result);
          return result;
        }),
      );
    },
  });
}
