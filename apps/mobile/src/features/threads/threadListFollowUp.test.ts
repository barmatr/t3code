import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  buildThreadListRowItems,
  threadHasUnseenCompletion,
} from "@t3tools/client-runtime/state/thread-list";
import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { INDEFINITE_SNOOZE_UNTIL } from "@t3tools/contracts/settings";
import { expect, it, vi } from "vite-plus/test";

import type { PendingNewTask } from "../../state/use-pending-new-tasks";
import { makeThreadShellFixture } from "../../test-fixtures";
import {
  buildThreadListLayout,
  collapseThreadListProjectGroups,
  groupThreadListItemsByProject,
  HOT_RECENT_MS,
  nextHotRecentExpiry,
  sortFollowUpListItems,
  threadIsHot,
  threadListRowsAreEqual,
  threadListShowsMultipleEnvironments,
  withStatusTimeLabels,
} from "./threadListFollowUp";

const environmentId = EnvironmentId.make("environment-1");
const NOW = "2026-06-02T00:00:00.000Z";
const BASE_MS = Date.parse(NOW);
const MINUTE_MS = 60_000;
const isoAt = (ms: number) => new Date(ms).toISOString();

function makeThread(
  input: Partial<EnvironmentThreadShell> & Pick<EnvironmentThreadShell, "id" | "title">,
): EnvironmentThreadShell {
  return makeThreadShellFixture({ environmentId, ...input });
}

it("ages a question from the moment it was asked", () => {
  using _timers = { [Symbol.dispose]: () => vi.useRealTimers() };
  vi.useFakeTimers({ now: BASE_MS });
  const asked = (msAgo: number) => ({
    hasPendingUserInput: true,
    pendingUserInputAt: isoAt(BASE_MS - msAgo),
  });
  const row = (overrides: Partial<EnvironmentThreadShell>, nowMs = BASE_MS) => {
    vi.setSystemTime(nowMs);
    return withStatusTimeLabels(
      buildThreadListRowItems({
        ...buildThreadListLayout({
          threads: [makeThread({ id: ThreadId.make("asked"), title: "asked", ...overrides })],
          environmentId: null,
          searchQuery: "",
          now: isoAt(nowMs),
        }),
        pendingTasks: [],
      }),
    )[0]!;
  };
  const label = (...args: Parameters<typeof row>) => {
    const item = row(...args);
    return item.type === "list-thread" ? item.timeLabel : null;
  };
  expect(label(asked(30_000))).toBe("now");
  expect(label(asked(50 * MINUTE_MS))).toBe("50m");
  expect(label(asked(2 * 60 * MINUTE_MS))).toBe("2h");
  expect(label(asked(3 * 24 * 60 * MINUTE_MS))).toBe("3d");
  // Reading the thread or writing its metadata does not restart the wait.
  expect(
    label({
      ...asked(2 * 60 * MINUTE_MS),
      lastVisitedAt: isoAt(BASE_MS),
      updatedAt: isoAt(BASE_MS),
    }),
  ).toBe("2h");
  // The same thread a minute later, with no new event, re-renders its row.
  const waiting = asked(50 * MINUTE_MS);
  const before = row(waiting);
  const after = row(waiting, BASE_MS + MINUTE_MS);
  expect(after.type === "list-thread" && after.timeLabel).toBe("51m");
  expect(threadListRowsAreEqual(before, after)).toBe(false);
  // Without a known start the row gets no time, and keeps its word.
  expect(label({ pendingSubagentRequest: "user_input" })).toBe("");
  expect(label({ ...asked(50 * MINUTE_MS), hasPendingApprovals: true })).toBe("");
});

it("orders mobile follow-up stably and keeps settled Done behind the shelf even when unread", () => {
  const make = (id: string, patch: Partial<EnvironmentThreadShell> = {}) =>
    makeThread({
      id: ThreadId.make(id),
      title: id,
      createdAt: "2026-06-01T00:00:00.000Z",
      updatedAt: "2026-06-01T00:00:00.000Z",
      settledOverride: "active",
      ...patch,
    });
  const done = make("unread", {
    settledOverride: "settled",
    lastVisitedAt: "2026-05-01T00:00:00.000Z",
    latestRun: {
      runId: RunId.make("done"),
      status: "completed",
      requestedAt: NOW,
      startedAt: NOW,
      completedAt: NOW,
      assistantMessageId: null,
    },
  });
  const working = make("working", {
    runtime: {
      status: "running",
      activeRunId: null,
      providerInstanceId: ProviderInstanceId.make("codex"),
      providerName: "Codex",
      lastError: null,
      updatedAt: NOW,
    },
  });
  // Streaming and reordered snapshots must not shuffle the working tier.
  const olderWorking = {
    ...working,
    id: ThreadId.make("older-working"),
    runtime: { ...working.runtime!, activityStartedAt: "2026-06-01T08:00:00.000Z" },
  };
  const newerWorking = {
    ...working,
    id: ThreadId.make("newer-working"),
    runtime: { ...working.runtime!, activityStartedAt: "2026-06-01T09:00:00.000Z" },
  };
  for (const hot of [false, true]) {
    for (const rows of [
      [newerWorking, olderWorking],
      [
        { ...olderWorking, updatedAt: "2026-06-01T10:00:00.000Z" },
        { ...newerWorking, updatedAt: "2026-06-01T11:00:00.000Z" },
      ],
      [
        { ...newerWorking, updatedAt: "2026-06-01T11:00:00.000Z" },
        { ...olderWorking, updatedAt: "2026-06-01T12:00:00.000Z" },
      ],
    ]) {
      const layout = buildThreadListLayout({
        threads: rows,
        environmentId: null,
        searchQuery: "",
        now: NOW,
        prioritizeFollowUp: true,
        hot,
      });
      const expected = ["older-working", "newer-working"];
      expect(layout.items.map(({ thread }) => thread.id)).toEqual(expected);
      expect(
        sortFollowUpListItems(
          buildThreadListRowItems({
            items: layout.items,
            pendingTasks: [],
          }),
        ).map((item) => (item.type === "list-thread" ? item.item.thread.id : item.type)),
      ).toEqual(expected);
    }
  }
  const threads = [
    make("pinned-read", { pinnedAt: NOW, updatedAt: NOW }),
    working,
    done,
    make("approval", { hasPendingApprovals: true, snoozedUntil: "2027-01-01T00:00:00.000Z" }),
    make("input", { hasPendingUserInput: true, updatedAt: NOW }),
  ];
  const list = (rows: typeof threads) =>
    buildThreadListLayout({
      threads: rows,
      environmentId: null,
      searchQuery: "",
      now: NOW,
      prioritizeFollowUp: true,
      workingShelfEnabled: true,
      workingShelfExpanded: false,
      snoozedShelfExpanded: false,
      settledShelfExpanded: false,
    }).items.map(({ thread }) => thread.id);
  expect(list(threads)).toEqual(["input", "approval", "working", "pinned-read"]);
  expect(
    list(
      threads.map((thread) =>
        thread.id === "unread" ? { ...thread, settledOverride: "active" } : thread,
      ),
    ),
  ).toEqual(["input", "approval", "unread", "working", "pinned-read"]);
  expect(list([...threads].reverse())).toEqual(list(threads));
  const read = threads.map((thread) =>
    thread.id === "unread" ? { ...thread, lastVisitedAt: NOW } : thread,
  );
  // Settlement wins over Done both before and after reading the completion.
  expect(list(read)).toEqual(["input", "approval", "working", "pinned-read"]);
  const expanded = buildThreadListLayout({
    threads,
    environmentId: null,
    searchQuery: "",
    now: NOW,
    prioritizeFollowUp: true,
    workingShelfEnabled: true,
    settledShelfExpanded: true,
  });
  expect(expanded.items.map(({ thread }) => thread.id)).toEqual([
    "input",
    "approval",
    "working",
    "pinned-read",
    "unread",
  ]);
  expect(expanded.settledShelfHeaderIndex).toBe(4);
  expect(expanded.settledCount).toBe(1);
  const rows = sortFollowUpListItems(
    buildThreadListRowItems({
      items: expanded.items,
      pendingTasks: [],
      settledCount: expanded.settledCount,
      settledShelfHeaderIndex: expanded.settledShelfHeaderIndex,
      settledShelfExpanded: true,
    }),
  );
  expect(
    rows.map((item) => (item.type === "list-thread" ? item.item.thread.id : item.type)),
  ).toEqual(["input", "approval", "working", "pinned-read", "list-settled-shelf", "unread"]);
});

it("keeps recent reads in HOT only until settled, without changing the ordinary list", () => {
  const nowMs = Date.parse(NOW);
  const make = (id: string, visitedAgoMs: number) =>
    makeThread({
      id: ThreadId.make(id),
      title: id,
      settledOverride: "active",
      runtime: null,
      latestRun: {
        runId: RunId.make(id),
        status: "completed",
        requestedAt: "2026-01-01T00:00:00.000Z",
        startedAt: "2026-01-01T00:00:00.000Z",
        completedAt: "2026-01-01T00:00:00.000Z",
        assistantMessageId: null,
      },
      lastVisitedAt: "2026-01-01T00:00:00.000Z",
      opens: { openedAt: nowMs - visitedAgoMs, score: 1, picks: [] },
    });
  const threads = [make("just-read", 60_000), make("read-earlier", 21 * 60_000)];
  const hot = (hotRecentSinceMs?: number) =>
    buildThreadListLayout({
      threads,
      environmentId: null,
      searchQuery: "",
      now: NOW,
      prioritizeFollowUp: true,
      hot: true,
      ...(hotRecentSinceMs === undefined ? {} : { hotRecentSinceMs }),
    }).items.map(({ thread }) => thread.id);
  expect(hot()).toEqual([]);
  // T4: HOT keeps recent threads for twenty minutes.
  expect(HOT_RECENT_MS).toBe(20 * 60_000);
  expect(hot(nowMs - HOT_RECENT_MS)).toEqual(["just-read"]);
  const settled = threads.map((thread) => ({ ...thread, settledOverride: "settled" as const }));
  const settledInput = {
    threads: settled,
    environmentId: null,
    searchQuery: "",
    now: NOW,
    prioritizeFollowUp: true,
    hotRecentSinceMs: nowMs - HOT_RECENT_MS,
    settledShelfExpanded: true,
    selectedThreadKey: `${environmentId}:just-read`,
  };
  expect(buildThreadListLayout({ ...settledInput, hot: true }).items).toEqual([]);
  expect(
    buildThreadListLayout({
      ...settledInput,
      hot: true,
      searchQuery: "just-read",
      queuedThreadKeys: new Set([`${environmentId}:just-read`]),
      threads: settled.map((thread) => ({ ...thread, hasPendingApprovals: true })),
    }).items,
  ).toEqual([]);
  const ordinary = buildThreadListLayout({ ...settledInput, hot: false });
  expect(ordinary.items).toHaveLength(2);
  expect(ordinary.settledCount).toBe(2);
  expect(nextHotRecentExpiry(threads, nowMs)).toBe(nowMs - 60_000 + HOT_RECENT_MS);
  expect(nextHotRecentExpiry(threads, nowMs + HOT_RECENT_MS)).toBeNull();
});

it.each(["2026-06-02T00:00:30.000Z", INDEFINITE_SNOOZE_UNTIL])(
  "excludes active snoozes from HOT until wake, including unread and waiting rows (%s)",
  (snoozedUntil) => {
    const projectId = ProjectId.make("snoozed-project");
    const unread = makeThread({
      id: ThreadId.make("unread-snoozed"),
      title: "Snoozed conversation",
      projectId,
      settledOverride: "active",
      snoozedAt: NOW,
      snoozedUntil,
      lastVisitedAt: "2026-01-01T00:00:00.000Z",
      latestRun: {
        runId: RunId.make("unread-snoozed-run"),
        status: "completed",
        requestedAt: NOW,
        startedAt: NOW,
        completedAt: NOW,
        assistantMessageId: null,
      },
    });
    const threads = [
      unread,
      {
        ...unread,
        id: ThreadId.make("question-snoozed"),
        hasPendingUserInput: true,
        pendingUserInputAt: NOW,
      },
      {
        ...unread,
        id: ThreadId.make("recent-snoozed"),
        lastVisitedAt: NOW,
        opens: { openedAt: Date.parse(NOW), score: 1, picks: [] },
      },
    ];
    const input = {
      threads,
      environmentId,
      projectRefs: [{ environmentId, projectId }],
      searchQuery: "",
      now: NOW,
      hotRecentSinceMs: Date.parse(NOW) - HOT_RECENT_MS,
      snoozedShelfExpanded: true,
      selectedThreadKey: `${environmentId}:${unread.id}`,
    };
    for (const connectionPhase of ["connected", "reconnecting", "offline"] as const) {
      for (const searchQuery of ["", "Snoozed", "content-only-match"]) {
        expect(
          buildThreadListLayout({
            ...input,
            hot: true,
            searchQuery,
            threads: threads.map((thread) => ({ ...thread, connectionPhase })),
            messageMatches: new Map(threads.map((thread) => [`${environmentId}:${thread.id}`, {}])),
            queuedThreadKeys: new Set([`${environmentId}:${unread.id}`]),
          }).items,
        ).toEqual([]);
      }
    }
    const ordinary = buildThreadListLayout({ ...input, hot: false });
    expect(ordinary.snoozedCount).toBe(3);
    expect(ordinary.items.every((item) => item.snoozed)).toBe(true);
    expect(
      buildThreadListLayout({ ...input, hot: false, searchQuery: "Snoozed" }).items,
    ).toHaveLength(3);
    const home = buildThreadListLayout({ ...input, hot: false, prioritizeFollowUp: true });
    expect(home.items).toHaveLength(3);
    expect(home.items.every((item) => item.snoozed && item.variant === "slim")).toBe(true);
    const awakened = buildThreadListLayout({
      ...input,
      hot: true,
      threads: threads.map((thread) => ({ ...thread, snoozedAt: null, snoozedUntil: null })),
    });
    expect(new Set(awakened.items.map(({ thread }) => thread.id))).toEqual(
      new Set(threads.map((thread) => thread.id)),
    );
    if (snoozedUntil !== INDEFINITE_SNOOZE_UNTIL) {
      expect(buildThreadListLayout({ ...input, hot: true, now: snoozedUntil }).items).toHaveLength(
        3,
      );
    }
  },
);

it("keeps a newly completed and read response in HOT after an older opening, then expires it", () => {
  const nowMs = Date.parse(NOW);
  const completedAt = new Date(nowMs - 30_000).toISOString();
  const thread = makeThread({
    id: ThreadId.make("read-after-long-conversation"),
    title: "Read after a long conversation",
    runtime: null,
    opens: { openedAt: nowMs - 13 * 60_000, score: 1, picks: [] },
    lastVisitedAt: completedAt,
    latestRun: {
      runId: RunId.make("recent-response"),
      status: "completed",
      requestedAt: new Date(nowMs - 90_000).toISOString(),
      startedAt: new Date(nowMs - 90_000).toISOString(),
      completedAt,
      assistantMessageId: null,
    },
  });
  const list = (atMs: number, candidate = thread, hot = true) =>
    buildThreadListLayout({
      threads: [candidate],
      environmentId: null,
      searchQuery: "",
      now: new Date(atMs).toISOString(),
      hot,
      hotRecentSinceMs: atMs - HOT_RECENT_MS,
    }).items.map(({ thread }) => thread.id);
  const expiresAt = Date.parse(completedAt) + HOT_RECENT_MS;
  expect(threadHasUnseenCompletion(thread)).toBe(false);
  expect(threadIsHot(thread)).toBe(false);
  expect(list(nowMs)).toEqual([thread.id]);
  expect(nextHotRecentExpiry([thread], nowMs)).toBe(expiresAt);
  expect(list(expiresAt - 1)).toEqual([thread.id]);
  expect(list(expiresAt)).toEqual([]);
  expect(nextHotRecentExpiry([thread], expiresAt)).toBeNull();
  expect(list(expiresAt, thread, false)).toEqual([thread.id]);
  expect(list(nowMs, { ...thread, settledOverride: "settled" })).toEqual([]);
  expect(list(expiresAt, { ...thread, lastVisitedAt: "2026-01-01T00:00:00.000Z" })).toEqual([
    thread.id,
  ]);
  const newMessage = { ...thread, latestUserMessageAt: NOW };
  expect(nextHotRecentExpiry([newMessage], nowMs)).toBe(nowMs + HOT_RECENT_MS);
  expect(list(expiresAt, newMessage)).toEqual([thread.id]);
});

it("uses the same activity as the row age without treating metadata updates as recent work", () => {
  const nowMs = Date.parse(NOW);
  const oldMessage = "2026-01-01T00:00:00.000Z";
  const thread = makeThread({
    id: ThreadId.make("metadata-only"),
    title: "Metadata only",
    updatedAt: NOW,
    latestUserMessageAt: oldMessage,
    latestRun: null,
    opens: { openedAt: nowMs - 21 * 60_000, score: 1, picks: [] },
  });
  expect(nextHotRecentExpiry([thread], nowMs)).toBeNull();
  expect(
    nextHotRecentExpiry([{ ...thread, opens: { openedAt: nowMs, score: 1, picks: [] } }], nowMs),
  ).toBe(nowMs + HOT_RECENT_MS);
  expect(nextHotRecentExpiry([{ ...thread, latestUserMessageAt: null }], nowMs)).toBe(
    nowMs + HOT_RECENT_MS,
  );
});

it("includes each hot status, excludes read and empty ready rows, and keeps real unread semantics", () => {
  const ready = makeThread({
    id: ThreadId.make("ready"),
    title: "ready",
    runtime: null,
    latestRun: null,
  });
  const runtime = {
    status: "running" as const,
    activeRunId: null,
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerName: "Codex",
    lastError: null,
    updatedAt: NOW,
  };
  for (const status of [
    "preparing",
    "queued",
    "starting",
    "running",
    "waiting",
    "idle",
    "failed",
  ] as const)
    expect(threadIsHot({ ...ready, runtime: { ...runtime, status } })).toBe(true);
  expect(
    threadIsHot({
      ...ready,
      runtime: { ...runtime, status: "failed", lastErrorClass: "usage_limit" },
    }),
  ).toBe(true);
  for (const patch of [
    { hasPendingApprovals: true },
    { hasPendingUserInput: true },
    { pendingGuestMessageCount: 1 },
    { pendingSubagentRequest: "approval" as const },
    { pendingSubagentRequest: "user_input" as const },
  ])
    expect(threadIsHot({ ...ready, ...patch })).toBe(true);
  expect(threadIsHot(ready)).toBe(false);
  expect(threadIsHot(ready, true)).toBe(true);
  const done = {
    ...ready,
    lastVisitedAt: "2026-01-01T00:00:00.000Z",
    latestRun: {
      runId: RunId.make("done"),
      status: "completed" as const,
      requestedAt: NOW,
      startedAt: NOW,
      completedAt: NOW,
      assistantMessageId: null,
    },
  };
  expect(threadIsHot(done)).toBe(true);
  expect(threadIsHot({ ...done, lastVisitedAt: NOW })).toBe(false);
  // Old servers with no visit tracking are not assigned a fictional unread acknowledgement.
  expect(threadIsHot({ ...done, lastVisitedAt: undefined })).toBe(false);
});

it("preserves follow-up order when grouping with local work, and counts displayed machines", () => {
  const projectId = ProjectId.make("follow-up");
  const ready = makeThread({
    id: ThreadId.make("ready"),
    title: "ready",
    projectId,
    runtime: null,
    latestRun: null,
  });
  const approval = { ...ready, id: ThreadId.make("approval"), hasPendingApprovals: true };
  const threadRows = buildThreadListRowItems({
    items: buildThreadListLayout({
      threads: [ready, approval],
      environmentId: null,
      searchQuery: "",
      now: NOW,
      prioritizeFollowUp: true,
    }).items,
    pendingTasks: [],
  });
  const task: PendingNewTask = {
    kind: "draft",
    key: "local",
    environmentId,
    projectId,
    title: "local",
    createdAt: NOW,
    projectTitle: undefined,
    projectCwd: undefined,
    draftKey: "draft",
    draft: { text: "local", attachments: [] },
  };
  const pendingRows = buildThreadListRowItems({ items: [], pendingTasks: [task] });
  const sorted = sortFollowUpListItems([...threadRows, ...pendingRows]);
  const grouped = groupThreadListItemsByProject(sorted, [
    { key: "project", title: "Project", projectRefs: [{ environmentId, projectId }] },
  ]);
  expect(
    grouped.map((item) =>
      item.type === "list-thread"
        ? item.item.thread.id
        : item.type === "list-pending"
          ? item.pendingTask.key
          : "header",
    ),
  ).toEqual(["header", "approval", "local", "ready"]);

  expect(grouped[0]).toMatchObject({ expanded: true });
  expect(collapseThreadListProjectGroups(grouped, new Set())).toBe(grouped);
  const settled = {
    type: "list-settled-shelf",
    key: "list-settled-shelf",
    count: 1,
    expanded: true,
    disabled: false,
  } as const;
  const folded = collapseThreadListProjectGroups(
    [...grouped, settled, ...threadRows],
    new Set(["list-project:project"]),
  );
  expect(folded).toEqual([{ ...grouped[0], expanded: false }, settled, ...threadRows]);
  expect(threadListRowsAreEqual(grouped[0]!, folded[0]!)).toBe(false);
  expect(threadListShowsMultipleEnvironments(grouped)).toBe(false);
  expect(threadListShowsMultipleEnvironments([])).toBe(false);
  expect(
    threadListShowsMultipleEnvironments([
      ...grouped,
      ...buildThreadListRowItems({
        items: [],
        pendingTasks: [{ ...task, environmentId: EnvironmentId.make("remote") }],
      }),
    ]),
  ).toBe(true);
});
