import { describe, expect, it } from "vite-plus/test";

import {
  THREAD_COLD_MS,
  THREAD_EMBER_MS,
  resolveThreadTemperature,
  threadColdAtMs,
  threadEmberEndsAtMs,
  type ThreadTemperatureThread,
} from "./thread-temperature";

const NOW = Date.parse("2026-12-17T16:00:00.000Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

function thread(input: {
  readonly completedAt?: string | null;
  readonly runStatus?: string;
  readonly lastVisitedAt?: string | null;
  readonly authoredAt?: string | null;
  readonly openedAt?: number;
  readonly createdAt?: string;
}): ThreadTemperatureThread {
  return {
    latestRun:
      input.completedAt === undefined
        ? null
        : ({
            status: input.runStatus ?? "completed",
            completedAt: input.completedAt,
          } as unknown as ThreadTemperatureThread["latestRun"]),
    lastVisitedAt: input.lastVisitedAt ?? null,
    latestUserMessageAt: null,
    latestUserAuthoredMessageAt: input.authoredAt ?? null,
    opens: input.openedAt === undefined ? null : ({ openedAt: input.openedAt } as never),
    createdAt: input.createdAt ?? ago(30 * DAY),
  };
}

describe("resolveThreadTemperature", () => {
  it("is hot while a reply is unread, at any age", () => {
    const unread = thread({ completedAt: ago(5 * MINUTE), lastVisitedAt: ago(10 * MINUTE) });
    expect(resolveThreadTemperature(unread, "ready", NOW)).toBe("hot");
    const oldUnread = thread({ completedAt: ago(4 * DAY), lastVisitedAt: ago(6 * DAY) });
    expect(resolveThreadTemperature(oldUnread, "ready", NOW)).toBe("hot");
  });

  it("is an ember for an hour after a read reply", () => {
    const read = thread({ completedAt: ago(25 * MINUTE), lastVisitedAt: ago(20 * MINUTE) });
    expect(resolveThreadTemperature(read, "ready", NOW)).toBe("ember");
    expect(resolveThreadTemperature(read, "ready", NOW - 25 * MINUTE + THREAD_EMBER_MS)).toBe(
      "neutral",
    );
    expect(threadEmberEndsAtMs(read)).toBe(NOW - 25 * MINUTE + THREAD_EMBER_MS);
  });

  it("does not count an interrupted run as a reply", () => {
    const interrupted = thread({
      completedAt: ago(5 * MINUTE),
      runStatus: "interrupted",
      lastVisitedAt: ago(DAY),
    });
    expect(resolveThreadTemperature(interrupted, "ready", NOW)).toBe("neutral");
  });

  it("turns cold three days after the user last wrote, opened or visited", () => {
    const untouched = thread({
      completedAt: ago(5 * DAY),
      lastVisitedAt: ago(4 * DAY),
      authoredAt: ago(9 * DAY),
      openedAt: NOW - 3 * DAY - MINUTE,
    });
    expect(resolveThreadTemperature(untouched, "ready", NOW)).toBe("cold");
    expect(threadColdAtMs(untouched)).toBe(NOW - 3 * DAY - MINUTE + THREAD_COLD_MS);

    const openedYesterday = thread({ lastVisitedAt: ago(9 * DAY), openedAt: NOW - DAY });
    expect(resolveThreadTemperature(openedYesterday, "ready", NOW)).toBe("neutral");
    const wroteYesterday = thread({ lastVisitedAt: ago(9 * DAY), authoredAt: ago(DAY) });
    expect(resolveThreadTemperature(wroteYesterday, "ready", NOW)).toBe("neutral");
  });

  it("lets a new reply warm an old thread, and an open clear it", () => {
    const oldWithReply = thread({
      completedAt: ago(2 * MINUTE),
      lastVisitedAt: ago(6 * DAY),
      authoredAt: ago(6 * DAY),
    });
    expect(resolveThreadTemperature(oldWithReply, "ready", NOW)).toBe("hot");
    const opened = thread({
      completedAt: ago(2 * MINUTE),
      lastVisitedAt: ago(0),
      authoredAt: ago(6 * DAY),
      openedAt: NOW,
    });
    expect(resolveThreadTemperature(opened, "ready", NOW)).toBe("ember");
  });

  it("never shows a working or waiting thread as cold", () => {
    const old = thread({ lastVisitedAt: ago(9 * DAY) });
    expect(resolveThreadTemperature(old, "working", NOW)).toBe("neutral");
    expect(resolveThreadTemperature(old, "approval", NOW)).toBe("neutral");
    expect(resolveThreadTemperature(old, "ready", NOW)).toBe("cold");
  });

  it("keeps a thread created recently out of the cold", () => {
    const fresh = thread({ createdAt: ago(10 * MINUTE) });
    expect(resolveThreadTemperature(fresh, "ready", NOW)).toBe("neutral");
  });
});
