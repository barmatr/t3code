import { expect, it } from "@effect/vitest";
import { GuestMessageId, MessageId, RunId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import {
  oldestPendingGuestMessageAt,
  readThreadInputMarker,
  splitThreadInputMarker,
} from "./threadInputMarker.ts";
import { v2Now, v2ThreadId } from "./orchestrationV2TestFixtures.ts";

function message(
  position: number,
  type: "assistant_message" | "user_message",
  text: string,
): OrchestrationV2ProjectedTurnItem {
  const base = {
    id: TurnItemId.make(`item-${position}`),
    threadId: v2ThreadId,
    runId: RunId.make("run"),
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: position,
    status: "completed",
    title: null,
    startedAt: v2Now,
    completedAt: DateTime.makeUnsafe("2026-12-19T08:00:00.000Z"),
    // A later write to the finished reply must not restart the wait.
    updatedAt: DateTime.makeUnsafe("2026-12-19T09:30:00.000Z"),
    messageId: MessageId.make(`message-${position}`),
    text,
    streaming: false,
  } as const;
  return {
    position,
    visibility: "local",
    sourceThreadId: v2ThreadId,
    sourceItemId: TurnItemId.make(`item-${position}`),
    item:
      type === "assistant_message"
        ? { ...base, type }
        : {
            ...base,
            type,
            createdBy: "user",
            creationSource: "mobile",
            inputIntent: "turn_start",
            attachments: [],
          },
  } as OrchestrationV2ProjectedTurnItem;
}

it("accepts the marker alone on the last line, and strips it", () => {
  expect(splitThreadInputMarker("Which one?\n\n[[input]]")).toEqual({
    text: "Which one?",
    marker: true,
  });
  expect(splitThreadInputMarker("Which one?\n  [[input]]  \n\n").marker).toBe(true);
  expect(splitThreadInputMarker("[[input]]").marker).toBe(true);
});

it("ignores the marker in the middle, inline, or inside a code block", () => {
  expect(splitThreadInputMarker("[[input]]\nThen I continue.").marker).toBe(false);
  expect(splitThreadInputMarker("Write `[[input]]` at the end. [[input]]").marker).toBe(false);
  expect(splitThreadInputMarker("Example:\n```\nQuestion?\n[[input]]").marker).toBe(false);
  expect(splitThreadInputMarker("Example:\n```md\nQuestion?\n[[input]]\n```").marker).toBe(false);
  expect(splitThreadInputMarker("> [[input]]").marker).toBe(false);
  expect(splitThreadInputMarker("```\ncode\n```\nWhich one?\n[[input]]").marker).toBe(true);
});

it.effect("reads the latest reply and drops it once the user wrote after it", () =>
  Effect.gen(function* () {
    const asked = yield* readThreadInputMarker({
      first: Effect.succeed({
        items: [
          message(1, "user_message", "Go"),
          message(2, "assistant_message", "A or B?\n[[input]]"),
        ],
        cursor: "older",
      }),
      earlier: () => Effect.die("The reply is on the first page"),
    });
    expect(asked.askedAt).toBe("2026-12-19T08:00:00.000Z");

    const answered = yield* readThreadInputMarker({
      first: Effect.succeed({
        items: [
          message(2, "assistant_message", "A or B?\n[[input]]"),
          message(3, "user_message", "A"),
        ],
        cursor: null,
      }),
      earlier: () => Effect.die("unused"),
    });
    expect(answered.askedAt).toBeNull();

    const done = yield* readThreadInputMarker({
      first: Effect.succeed({
        items: [
          message(2, "assistant_message", "A or B?\n[[input]]"),
          message(4, "assistant_message", "Done."),
        ],
        cursor: null,
      }),
      earlier: () => Effect.die("unused"),
    });
    expect(done.askedAt).toBeNull();
  }),
);

it.effect("reads back a bounded number of pages when the first holds no reply", () =>
  Effect.gen(function* () {
    let reads = 0;
    const result = yield* readThreadInputMarker({
      first: Effect.succeed({ items: [], cursor: "c1" }),
      earlier: (cursor) => {
        reads += 1;
        return Effect.succeed({ items: [], cursor: `${cursor}+` });
      },
    });
    expect(result.askedAt).toBeNull();
    expect(reads).toBe(2);
  }),
);

it("dates a guest request from the oldest message still waiting", () => {
  const guest = (id: string, status: "pending" | "sent" | "dismissed", submittedAt: string) => ({
    id: GuestMessageId.make(id),
    text: "Hi",
    status,
    submittedAt,
  });
  expect(
    oldestPendingGuestMessageAt({
      messages: [
        guest("answered", "dismissed", "2026-12-19T07:00:00.000Z"),
        guest("second", "pending", "2026-12-19T09:00:00.000Z"),
        guest("first", "pending", "2026-12-19T08:00:00.000Z"),
      ],
    }),
  ).toBe("2026-12-19T08:00:00.000Z");
  expect(oldestPendingGuestMessageAt({ messages: [] })).toBeNull();
  expect(oldestPendingGuestMessageAt(null)).toBeNull();
});
