import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { RegistryContext } from "@effect/atom-react";
import type { OlderSettledShelfEnvironment } from "@t3tools/client-runtime/state/threads";
import { presentThreadShell } from "@t3tools/client-runtime/state/shell";
import { INDEFINITE_SNOOZE_UNTIL } from "@t3tools/client-runtime/state/thread-settled";
import { threadSearchMatchKey } from "@t3tools/client-runtime/state/thread-search";
import * as DateTime from "effect/DateTime";
import {
  CommandId,
  EnvironmentId,
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import { olderSettledThreads } from "../../state/threads";
import { latestThreadMessageAtom } from "../../state/thread-age-filter";
import { threadGuestRequestAtom, threadInputMarkerAtom } from "../../state/thread-input-marker";
import type { Preferences } from "../../persistence/mobile-preferences";
import { makeRawThreadShell } from "../../test-fixtures";
import { useThreadListV2 } from "./useThreadListV2";
import { resolveThreadListV2Status } from "./threadListV2";

vi.mock("../../state/threads", () => ({
  olderSettledThreads: { shelfAtom: vi.fn(), rowsKey: vi.fn(), pageRowsAtom: vi.fn() },
  threadFamilies: { mountRows: () => () => {} },
}));
vi.mock("../../state/atom-registry", () => ({ appAtomRegistry: undefined }));
vi.mock("../../state/thread-age-filter", () => ({ latestThreadMessageAtom: vi.fn() }));
vi.mock("../../state/thread-input-marker", async () => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  const unread = Atom.make(AsyncResult.initial());
  return {
    threadInputMarkerAtom: vi.fn(() => unread),
    threadGuestRequestAtom: vi.fn(() => unread),
  };
});
const testPreferencesAtom = Atom.make(AsyncResult.success<Preferences>({}));
vi.mock("../../state/preferences", () => ({
  get mobilePreferencesAtom() {
    return testPreferencesAtom;
  },
}));

it.each([false, true])(
  "keeps active snoozes in a separate collapsible shelf across age filters (follow-up %s)",
  async (prioritizeFollowUp) => {
    const now = Date.UTC(2026, 11, 9, 12);
    vi.useFakeTimers({ now });
    using _timers = { [Symbol.dispose]: () => vi.useRealTimers() };
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
    const registry = AtomRegistry.make();
    using _registry = { [Symbol.dispose]: () => registry.dispose() };
    const environmentId = EnvironmentId.make("isolated-snoozed-shelf");
    const envs = new Set([environmentId]);
    const alpha = ProjectId.make("alpha");
    const beta = ProjectId.make("beta");
    const isoNow = new Date(now).toISOString();
    const wakeAt = new Date(now + 30_000).toISOString();
    registry.set(
      testPreferencesAtom,
      AsyncResult.success({
        threadAgeBasis: "conversation_activity",
        projectPickerOrder: [`${environmentId}:${beta}`, `${environmentId}:${alpha}`],
      }),
    );
    vi.mocked(olderSettledThreads.shelfAtom).mockReturnValue(
      Atom.make<ReadonlyMap<EnvironmentId, OlderSettledShelfEnvironment>>(new Map()),
    );
    const threads = ["active-alpha", "active-beta", "dated", "indefinite"].map((id) => ({
      ...presentThreadShell(
        environmentId,
        makeRawThreadShell({
          id: ThreadId.make(id),
          title: `Fixture ${id}`,
          projectId: id === "active-beta" ? beta : alpha,
          updatedAt: DateTime.makeUnsafe(now),
          settledOverride: "active",
          snoozedAt: id === "dated" || id === "indefinite" ? DateTime.makeUnsafe(now) : null,
          snoozedUntil:
            id === "dated"
              ? DateTime.makeUnsafe(wakeAt)
              : id === "indefinite"
                ? DateTime.makeUnsafe(INDEFINITE_SNOOZE_UNTIL)
                : null,
          latestVisibleMessage: {
            id: MessageId.make(`message-${id}`),
            role: "assistant",
            text: "Fixture reply",
            updatedAt: DateTime.makeUnsafe(now),
          },
        }),
      ),
      hasPendingUserInput: true,
      pendingUserInputAt: isoNow,
    }));
    const input: Parameters<typeof useThreadListV2>[0] = {
      threads,
      prioritizeFollowUp,
      pendingTasks: [],
      environmentId: null,
      projectRefs: null,
      projectGroups: [alpha, beta].map((projectId) => ({
        key: projectId,
        title: projectId,
        projectRefs: [{ environmentId, projectId }],
      })),
      searchQuery: "",
      searchMatches: new Map(),
      settlementEnvironmentIds: envs,
      snoozeEnvironmentIds: envs,
      pinReorderEnvironmentIds: envs,
      activeReorderEnvironmentIds: envs,
      queuedThreadKeys: new Set(),
      settledLimit: 10,
      now: isoNow,
      pendingOrder: null,
      shelfPreferencesLoaded: true,
      workingShelfEnabled: false,
      workingShelfExpanded: false,
      snoozedShelfExpanded: false,
      settledShelfExpanded: false,
      selectedThreadKey: null,
      hot: false,
      age: "1d",
    };
    let current: ReturnType<typeof useThreadListV2> | undefined;
    function Probe({ value }: { value: typeof input }) {
      const result = useThreadListV2(value);
      useLayoutEffect(() => {
        current = result;
      });
      return null;
    }
    const root = createRoot(document.createElement("div"));
    using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
    const render = (value: typeof input) =>
      act(async () =>
        root.render(
          <RegistryContext value={registry}>
            <Probe value={value} />
          </RegistryContext>,
        ),
      );
    const ids = () =>
      current!.items.flatMap((item) => (item.type === "v2-thread" ? [item.item.thread.id] : []));
    const shelf = () => current!.items.find((item) => item.type === "v2-snoozed-shelf");
    for (const age of ["1d", "all"] as const) {
      for (const projectRefs of [null, [{ environmentId, projectId: alpha }]]) {
        const scoped = { ...input, age, projectRefs };
        await render(scoped);
        expect(ids()).not.toContain("dated");
        expect(ids()).not.toContain("indefinite");
        expect(shelf()).toMatchObject({ count: 2, expanded: false });
        await render({ ...scoped, snoozedShelfExpanded: true });
        const index = current!.items.findIndex((item) => item.type === "v2-snoozed-shelf");
        expect(current!.items.slice(index + 1).map((item) => item.key)).toEqual([
          `v2-thread:${environmentId}:dated`,
          `v2-thread:${environmentId}:indefinite`,
        ]);
        expect(
          current!.items
            .slice(0, index)
            .some((item) => item.type === "v2-thread" && item.item.snoozed),
        ).toBe(false);
        if (age === "1d" && projectRefs === null) {
          expect(
            current!.items
              .filter((item) => item.type === "v2-project-header")
              .map((item) => item.title),
          ).toEqual(["beta", "alpha"]);
          await act(async () => current!.toggleProjectGroup("v2-project:alpha"));
          expect(ids()).toContain("dated");
          expect(ids()).not.toContain("active-alpha");
          await act(async () => current!.expandProjectGroup("v2-project:alpha"));
        }
        await render({ ...scoped, hot: true, snoozedShelfExpanded: true });
        expect(ids()).not.toContain("dated");
        expect(ids()).not.toContain("indefinite");
        expect(shelf()).toBeUndefined();
        await render(scoped);
        expect(shelf()).toMatchObject({ count: 2, expanded: false });
      }
    }
    for (const searchQuery of ["Fixture", "content-only-match"]) {
      await render({
        ...input,
        searchQuery,
        snoozedShelfExpanded: true,
        searchMatches: new Map(
          threads.map((thread) => [
            threadSearchMatchKey({ environmentId, threadId: thread.id }),
            {},
          ]),
        ),
      });
      expect(shelf()).toMatchObject({ count: 2, expanded: true });
      expect(new Set(ids())).toEqual(new Set(threads.map((thread) => thread.id)));
      const shelfIndex = current!.items.findIndex((item) => item.type === "v2-snoozed-shelf");
      expect(
        current!.items
          .slice(0, shelfIndex)
          .some((item) => item.type === "v2-thread" && item.item.snoozed),
      ).toBe(false);
      await render({ ...input, searchQuery: "Fixture dated" });
      expect(shelf()).toMatchObject({ count: 1, expanded: false });
      expect(ids()).toEqual([]);
    }
    await render({ ...input, selectedThreadKey: `${environmentId}:dated` });
    const selectedShelf = current!.items.findIndex((item) => item.type === "v2-snoozed-shelf");
    expect(current!.items[selectedShelf + 1]?.key).toBe(`v2-thread:${environmentId}:dated`);
    await render({
      ...input,
      snoozedShelfExpanded: true,
      settledShelfExpanded: true,
      threads: [
        ...threads,
        {
          ...threads[0]!,
          id: ThreadId.make("settled"),
          settledOverride: "settled",
          settledAt: isoNow,
        },
      ],
    });
    const parkedIndex = current!.items.findIndex((item) => item.type === "v2-snoozed-shelf");
    expect(current!.items.slice(parkedIndex).map((item) => item.key)).toEqual([
      "v2-snoozed-shelf",
      `v2-thread:${environmentId}:dated`,
      `v2-thread:${environmentId}:indefinite`,
      "v2-settled-shelf",
      `v2-thread:${environmentId}:settled`,
    ]);
    await render({ ...input, environmentId: EnvironmentId.make("another-environment") });
    expect(current!.items).toEqual([]);
    await render({ ...input, now: wakeAt });
    expect(ids()).toContain("dated");
    expect(ids()).not.toContain("indefinite");
    expect(shelf()).toMatchObject({ count: 1 });
    await render({ ...input, hot: true, now: wakeAt });
    expect(ids()).toContain("dated");
    expect(ids()).not.toContain("indefinite");
    const awake = threads.map((thread) => ({ ...thread, snoozedAt: null, snoozedUntil: null }));
    await render({ ...input, threads: awake });
    expect(ids()).toHaveLength(4);
    expect(shelf()).toBeUndefined();
  },
);

it.each(["assistant_reply", "conversation_activity"] as const)(
  "keeps the final grouped list and its neighbours stable during %s revalidation",
  async (basis) => {
    const now = Date.UTC(2026, 10, 10, 12);
    vi.useFakeTimers({ now });
    using _timers = { [Symbol.dispose]: () => vi.useRealTimers() };
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
    const registry = AtomRegistry.make();
    using _registry = { [Symbol.dispose]: () => registry.dispose() };
    registry.set(testPreferencesAtom, AsyncResult.success({ threadAgeBasis: basis }));
    vi.mocked(olderSettledThreads.shelfAtom).mockReturnValue(
      Atom.make<ReadonlyMap<EnvironmentId, OlderSettledShelfEnvironment>>(new Map()),
    );
    const environmentId = EnvironmentId.make("isolated-stream");
    const environmentIds = new Set([environmentId]);
    const makeThreads = (revision: number) =>
      ["before", "streaming", "after"].map((id) =>
        presentThreadShell(
          environmentId,
          makeRawThreadShell({
            id: ThreadId.make(id),
            projectId: ProjectId.make(id),
            updatedAt: DateTime.makeUnsafe(now + (id === "streaming" ? revision : 0)),
            settledOverride: "active",
            itemCount: 1,
            visibleItemCount: 1,
            latestVisibleMessage: null,
          }),
        ),
      );
    const recent = Atom.make(AsyncResult.success<number | null>(now - 120_000));
    const queries = new Map<string, Atom.Writable<AsyncResult.AsyncResult<number | null, Error>>>();
    let firstVersion: string | undefined;
    vi.mocked(latestThreadMessageAtom).mockImplementation(({ input }) => {
      if (input.threadId !== "streaming") return recent;
      firstVersion ??= input.messageVersion;
      if (input.messageVersion === firstVersion) return recent;
      let query = queries.get(input.messageVersion);
      if (!query) {
        query = Atom.make<AsyncResult.AsyncResult<number | null, Error>>(AsyncResult.initial());
        queries.set(input.messageVersion, query);
      }
      return query;
    });
    const input: Parameters<typeof useThreadListV2>[0] = {
      threads: makeThreads(0),
      prioritizeFollowUp: true,
      age: "1h",
      pendingTasks: [],
      environmentId: null,
      projectRefs: null,
      projectGroups: ["before", "streaming", "after"].map((id) => ({
        key: id,
        title: id,
        projectRefs: [{ environmentId, projectId: ProjectId.make(id) }],
      })),
      searchQuery: "",
      searchMatches: new Map(),
      settlementEnvironmentIds: environmentIds,
      snoozeEnvironmentIds: environmentIds,
      pinReorderEnvironmentIds: environmentIds,
      activeReorderEnvironmentIds: environmentIds,
      queuedThreadKeys: new Set(),
      settledLimit: 10,
      now: new Date(now).toISOString(),
      pendingOrder: null,
      shelfPreferencesLoaded: true,
      workingShelfEnabled: false,
      workingShelfExpanded: false,
      snoozedShelfExpanded: false,
      settledShelfExpanded: true,
      selectedThreadKey: null,
    };
    let current: ReturnType<typeof useThreadListV2> | undefined;
    const committedKeys: string[][] = [];
    function Probe(props: { threads: typeof input.threads }) {
      const result = useThreadListV2({ ...input, threads: props.threads });
      useLayoutEffect(() => {
        current = result;
        committedKeys.push(result.items.map((item) => item.key));
      });
      return null;
    }
    const root = createRoot(document.createElement("div"));
    using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
    const render = (revision: number) =>
      act(async () =>
        root.render(
          <RegistryContext value={registry}>
            <Probe threads={makeThreads(revision)} />
          </RegistryContext>,
        ),
      );
    await render(0);
    const originalKeys = current!.items.map((item) => item.key);
    expect(originalKeys).toHaveLength(6);
    for (const revision of [1, 2, 3, 4]) {
      await render(revision);
      expect(current!.ageFilter.pending).toBe(true);
      expect(current!.items.map((item) => item.key)).toEqual(originalKeys);
      const query = [...queries.values()].at(-1)!;
      await act(() => registry.set(query, AsyncResult.fail(new Error("Simulated reconnect"))));
      expect(current!.ageFilter.failed).toBe(true);
      expect(current!.items.map((item) => item.key)).toEqual(originalKeys);
      await act(() => registry.set(query, AsyncResult.success(now - 120_000)));
    }
    expect(committedKeys.every((keys) => keys.join() === originalKeys.join())).toBe(true);
  },
);

it("reuses a large thread list across tab renders and updates when its inputs change", async () => {
  vi.useFakeTimers({ now: Date.UTC(2026, 0, 2) });
  using _timers = { [Symbol.dispose]: () => vi.useRealTimers() };
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
  const shelfAtom = Atom.make<ReadonlyMap<EnvironmentId, OlderSettledShelfEnvironment>>(new Map());
  vi.mocked(olderSettledThreads.shelfAtom).mockReturnValue(shelfAtom);
  const registry = AtomRegistry.make();
  using _registry = { [Symbol.dispose]: () => registry.dispose() };
  const environmentId = EnvironmentId.make("environment-1");
  const otherEnvironmentId = EnvironmentId.make("environment-2");
  const threads = Array.from({ length: 1200 }, (_, index) =>
    presentThreadShell(
      index % 2 === 0 ? environmentId : otherEnvironmentId,
      makeRawThreadShell({
        id: ThreadId.make(`thread-${index}`),
        title: `Thread ${index}`,
        settledOverride: index < 150 ? "active" : "settled",
        settledAt: index < 150 ? null : DateTime.makeUnsafe("2026-01-01T00:00:00.000Z"),
      }),
    ),
  );
  const environmentIds = new Set([environmentId, otherEnvironmentId]);
  const input: Parameters<typeof useThreadListV2>[0] = {
    threads,
    pendingTasks: [],
    environmentId: null,
    projectRefs: null,
    searchQuery: "",
    searchMatches: new Map(),
    settlementEnvironmentIds: environmentIds,
    snoozeEnvironmentIds: environmentIds,
    pinReorderEnvironmentIds: environmentIds,
    activeReorderEnvironmentIds: environmentIds,
    queuedThreadKeys: new Set(),
    settledLimit: 10,
    now: "2026-01-02T00:00:00.000Z",
    pendingOrder: null,
    shelfPreferencesLoaded: true,
    workingShelfEnabled: true,
    workingShelfExpanded: false,
    snoozedShelfExpanded: false,
    settledShelfExpanded: true,
    selectedThreadKey: null,
  };
  const seen: Array<ReturnType<typeof useThreadListV2>> = [];
  function Probe(props: { input: typeof input; tab: string }) {
    return (
      <RegistryContext value={registry}>
        <ListProbe {...props} />
      </RegistryContext>
    );
  }
  function ListProbe(props: { input: typeof input; tab: string }) {
    const result = useThreadListV2(props.input);
    useLayoutEffect(() => {
      seen.push(result);
    });
    return <div>{props.tab}</div>;
  }

  const root = createRoot(document.createElement("div"));
  using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
  await act(async () => root.render(<Probe input={{ ...input }} tab="chats" />));
  const initial = seen.at(-1)!;
  expect(initial.layout.items).toHaveLength(160);
  expect(initial.layout.settledCount).toBe(1050);

  for (const tab of ["pullRequests", "chats", "settings", "chats"]) {
    await act(async () => root.render(<Probe input={{ ...input }} tab={tab} />));
    expect(seen.at(-1)!.olderSettledShelf.isListed).toBe(initial.olderSettledShelf.isListed);
    expect(seen.at(-1)!.olderSettledShelf.unloadedCount).toBe(
      initial.olderSettledShelf.unloadedCount,
    );
    expect(seen.at(-1)!.layout).toBe(initial.layout);
    expect(seen.at(-1)!.items).toBe(initial.items);
  }

  const nextMinute = { ...input, now: "2026-01-02T00:01:00.000Z" };
  await act(async () => root.render(<Probe input={nextMinute} tab="chats" />));
  expect(seen.at(-1)!.layout).toBe(initial.layout);
  expect(seen.at(-1)!.items).not.toBe(initial.items);
  expect(seen.at(-1)!.items.find((item) => item.type === "v2-thread")).toMatchObject({
    snoozePresetMinute: nextMinute.now,
  });

  await act(async () => root.render(<Probe input={{ ...input, environmentId }} tab="chats" />));
  expect(seen.at(-1)!.layout.items).toHaveLength(85);
  expect(seen.at(-1)!.layout.settledCount).toBe(525);
  expect(
    seen.at(-1)!.layout.items.every((item) => item.thread.environmentId === environmentId),
  ).toBe(true);

  const queuedThreadKeys = new Set([`${environmentId}:thread-150`]);
  await act(async () => root.render(<Probe input={{ ...input, queuedThreadKeys }} tab="chats" />));
  const queued = seen.at(-1)!;
  expect(queued.layout.items).toHaveLength(161);
  expect(queued.layout.settledCount).toBe(1049);
  expect(
    queued.items.find((item) => item.type === "v2-thread" && item.item.thread.id === "thread-150"),
  ).toMatchObject({ hasQueuedMessages: true, item: { variant: "card" } });

  await act(async () => root.render(<Probe input={{ ...input, settledLimit: 35 }} tab="chats" />));
  expect(seen.at(-1)!.layout.items).toHaveLength(185);

  const updatedThreads = threads.map((thread) =>
    thread.id === "thread-0" ? { ...thread, title: "Updated title" } : thread,
  );
  await act(async () =>
    root.render(<Probe input={{ ...input, threads: updatedThreads }} tab="chats" />),
  );
  expect(
    seen.at(-1)!.layout.items.find((item) => item.thread.id === "thread-0")?.thread.title,
  ).toBe("Updated title");

  await act(async () =>
    root.render(
      <Probe
        input={{ ...input, threads: updatedThreads, searchQuery: "Updated title" }}
        tab="chats"
      />,
    ),
  );
  expect(seen.at(-1)!.layout.items.map((item) => item.thread.title)).toEqual(["Updated title"]);
  const search = seen.at(-1)!;
  await act(async () =>
    root.render(
      <Probe
        input={{ ...nextMinute, threads: updatedThreads, searchQuery: "Updated title" }}
        tab="chats"
      />,
    ),
  );
  expect(seen.at(-1)!.layout).not.toBe(search.layout);
  expect(seen.at(-1)!.layout.items.map((item) => item.thread.title)).toEqual(["Updated title"]);

  const clockThreads = threads.map((thread) =>
    thread.id === "thread-0" ? { ...thread, snoozedUntil: "2026-01-02T00:00:30.000Z" } : thread,
  );
  const clockInput = { ...input, threads: clockThreads, snoozedShelfExpanded: true };
  await act(async () => root.render(<Probe input={clockInput} tab="chats" />));
  const beforeClock = seen.at(-1)!;
  expect(beforeClock.layout.snoozedCount).toBe(1);
  expect(beforeClock.layout.items.find((item) => item.thread.id === "thread-0")?.snoozed).toBe(
    true,
  );
  await act(async () => root.render(<Probe input={clockInput} tab="settings" />));
  expect(seen.at(-1)!.items).toBe(beforeClock.items);

  await act(async () =>
    root.render(<Probe input={{ ...clockInput, now: "2026-01-02T00:00:10.000Z" }} tab="chats" />),
  );
  expect(seen.at(-1)!.layout).toBe(beforeClock.layout);
  expect(seen.at(-1)!.layout.snoozedCount).toBe(1);

  await act(async () =>
    root.render(<Probe input={{ ...clockInput, now: "2026-01-02T00:01:00.000Z" }} tab="chats" />),
  );
  const afterClock = seen.at(-1)!;
  expect(afterClock.items).not.toBe(beforeClock.items);
  expect(afterClock.layout.snoozedCount).toBe(0);
  expect(afterClock.layout.items.find((item) => item.thread.id === "thread-0")?.snoozed).toBe(
    false,
  );
  await act(async () =>
    root.render(<Probe input={{ ...clockInput, now: "2026-01-02T00:02:00.000Z" }} tab="chats" />),
  );
  expect(seen.at(-1)!.layout).toBe(afterClock.layout);
  expect(seen.at(-1)!.items).not.toBe(afterClock.items);

  await act(async () =>
    root.render(<Probe input={{ ...clockInput, now: "2026-01-02T00:00:20.000Z" }} tab="chats" />),
  );
  expect(seen.at(-1)!.layout.snoozedCount).toBe(1);
  expect(seen.at(-1)!.layout.items.find((item) => item.thread.id === "thread-0")?.snoozed).toBe(
    true,
  );
  await act(async () => root.render(<Probe input={input} tab="chats" />));
  const before = "2026-01-01T12:00:00.000Z";
  const older = {
    before,
    beforeMs: Date.parse(before),
    counts: new Map([[ProjectId.make("project-test"), 575]]),
  };
  await act(async () => {
    registry.set(
      shelfAtom,
      new Map([
        [
          environmentId,
          {
            older,
            pages: { reads: [], frontier: { settledAt: before }, status: "pending" },
          },
        ],
      ]),
    );
  });
  const loading = seen.at(-1)!;
  expect(loading.layout.settledCount).toBe(1100);
  expect(loading.layout.listedSettledThreads).toHaveLength(0);
  expect(loading.layout.items).toHaveLength(150);
  expect(loading.olderSettledShelf.isListed(threads[150]!)).toBe(false);
  await act(async () => root.render(<Probe input={input} tab="settings" />));
  expect(seen.at(-1)!.items).toBe(loading.items);

  await act(async () => {
    registry.set(
      shelfAtom,
      new Map([
        [
          environmentId,
          {
            older,
            pages: { reads: [], frontier: null, status: "ready" },
          },
        ],
      ]),
    );
  });
  const loaded = seen.at(-1)!;
  expect(loaded.layout.settledCount).toBe(1100);
  expect(loaded.layout.items).toHaveLength(160);
  expect(loaded.olderSettledShelf.isListed(threads[150]!)).toBe(true);
  expect(loaded.items).not.toBe(loading.items);

  const ageThreads = threads.map((thread, index) =>
    index === 0 || index === 1 || index === 150
      ? presentThreadShell(thread.environmentId, {
          ...thread.source,
          latestVisibleMessage: {
            id: MessageId.make(`reply-${index}`),
            role: "assistant",
            text: "Recent reply",
            updatedAt: DateTime.makeUnsafe("2026-01-01T23:59:00.000Z"),
          },
        })
      : thread,
  );
  const ageInput = { ...input, threads: ageThreads, environmentId, age: "1h" as const };
  await act(async () => root.render(<Probe input={ageInput} tab="chats" />));
  expect(
    seen
      .at(-1)!
      .layout.items.map((item) => item.thread.id)
      .sort(),
  ).toEqual(["thread-0", "thread-150"]);
  // A completed page chain is authoritative even if older counts lag behind.
  expect(seen.at(-1)!.layout.settledCount).toBe(1);
  expect(seen.at(-1)!.hasUncheckedOlderThreads).toBe(false);
  await act(async () =>
    root.render(
      <Probe
        input={{
          ...ageInput,
          projectRefs: [{ environmentId, projectId: ProjectId.make("another-project") }],
        }}
        tab="chats"
      />,
    ),
  );
  expect(seen.at(-1)!.layout.items).toHaveLength(0);
});

it.each(["1h", "1d"] as const)(
  "keeps the settled shelf collapsible and loads matching older pages with age %s",
  async (age) => {
    vi.useFakeTimers({ now: Date.UTC(2026, 0, 2) });
    using _timers = { [Symbol.dispose]: () => vi.useRealTimers() };
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
    const registry = AtomRegistry.make();
    using _registry = { [Symbol.dispose]: () => registry.dispose() };
    registry.set(
      testPreferencesAtom,
      AsyncResult.success({ threadAgeBasis: "conversation_activity" }),
    );
    const environmentId = EnvironmentId.make("environment-age-pages");
    const projectId = ProjectId.make("project-test");
    const otherProjectId = ProjectId.make("project-b");
    const before = "2026-01-01T00:00:00.000Z";
    const older = { before, beforeMs: Date.parse(before), counts: new Map([[projectId, 1]]) };
    const shelf = (loaded: boolean) =>
      Atom.make<ReadonlyMap<EnvironmentId, OlderSettledShelfEnvironment>>(
        new Map<EnvironmentId, OlderSettledShelfEnvironment>([
          [
            environmentId,
            {
              older,
              pages: {
                reads: [],
                frontier: loaded ? null : { settledAt: before },
                status: "ready",
              },
            },
          ],
        ]),
      );
    const initialShelf = shelf(false);
    const loadedShelf = shelf(true);
    const emptyShelf = Atom.make<ReadonlyMap<EnvironmentId, OlderSettledShelfEnvironment>>(
      new Map(),
    );
    vi.mocked(olderSettledThreads.shelfAtom).mockImplementation((scopes) =>
      scopes.length === 0
        ? emptyShelf
        : scopes.some(({ pages }) => pages > 0)
          ? loadedShelf
          : initialShelf,
    );
    const row = (id: string, recent: boolean, olderPage = false) =>
      presentThreadShell(
        environmentId,
        makeRawThreadShell({
          id: ThreadId.make(id),
          projectId: olderPage ? otherProjectId : projectId,
          settledOverride: "settled",
          settledAt: DateTime.makeUnsafe(
            olderPage ? "2025-12-31T00:00:00.000Z" : "2026-01-01T12:00:00.000Z",
          ),
          latestVisibleMessage: {
            id: MessageId.make(id),
            role: "user",
            text: "Activity",
            updatedAt: DateTime.makeUnsafe(
              recent ? "2026-01-01T23:59:00.000Z" : "2025-12-30T12:00:00.000Z",
            ),
          },
        }),
      );
    const environmentIds = new Set([environmentId]);
    const input: Parameters<typeof useThreadListV2>[0] = {
      threads: [
        row("recent", true),
        ...Array.from({ length: 30 }, (_, i) => row(`old-${i}`, false)),
        row("recent-in-older-page", true, true),
      ],
      pendingTasks: [],
      environmentId,
      projectRefs: null,
      projectGroups: [
        { key: "a", title: "Projet A", projectRefs: [{ environmentId, projectId }] },
        {
          key: "b",
          title: "Projet B",
          projectRefs: [{ environmentId, projectId: otherProjectId }],
        },
      ],
      searchQuery: "",
      searchMatches: new Map(),
      settlementEnvironmentIds: environmentIds,
      snoozeEnvironmentIds: environmentIds,
      pinReorderEnvironmentIds: environmentIds,
      activeReorderEnvironmentIds: environmentIds,
      queuedThreadKeys: new Set(),
      settledLimit: 10,
      now: "2026-01-02T00:00:00.000Z",
      pendingOrder: null,
      shelfPreferencesLoaded: true,
      workingShelfEnabled: false,
      workingShelfExpanded: true,
      snoozedShelfExpanded: false,
      settledShelfExpanded: true,
      selectedThreadKey: null,
      age,
    };
    let current: ReturnType<typeof useThreadListV2> | undefined;
    function Probe({ input: listInput = input }: { input?: typeof input }) {
      const value = useThreadListV2(listInput);
      useLayoutEffect(() => {
        current = value;
      });
      return null;
    }
    const root = createRoot(document.createElement("div"));
    using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
    await act(async () =>
      root.render(
        <RegistryContext value={registry}>
          <Probe />
        </RegistryContext>,
      ),
    );
    expect(current!.layout.items.map(({ thread }) => thread.id).sort()).toEqual([
      "recent",
      "recent-in-older-page",
    ]);
    expect(current!.projectGrouped).toBe(true);
    expect(current!.items.map((item) => item.type)).toEqual([
      "v2-settled-shelf",
      "v2-thread",
      "v2-thread",
    ]);
    expect(current!.items[0]).toMatchObject({ count: 2, expanded: true });
    expect(current!.hasUncheckedOlderThreads).toBe(false);
    await act(async () =>
      root.render(
        <RegistryContext value={registry}>
          <Probe input={{ ...input, age: "all" }} />
        </RegistryContext>,
      ),
    );
    expect(current!.projectGrouped).toBe(false);
    expect(current!.items.some((item) => item.type === "v2-project-header")).toBe(false);
    await act(async () =>
      root.render(
        <RegistryContext value={registry}>
          <Probe
            input={{
              ...input,
              prioritizeFollowUp: true,
              projectRefs: [{ environmentId, projectId }],
              settledShelfExpanded: false,
            }}
          />
        </RegistryContext>,
      ),
    );
    expect(current!.projectGrouped).toBe(false);
    expect(current!.items.map((item) => item.type)).toEqual(["v2-settled-shelf"]);
    expect(current!.items[0]).toMatchObject({ count: 1, expanded: false });
    expect(current!.layout.items).toHaveLength(0);
    await act(async () =>
      root.render(
        <RegistryContext value={registry}>
          <Probe
            input={{
              ...input,
              prioritizeFollowUp: true,
              projectRefs: [{ environmentId, projectId }],
              settledShelfExpanded: true,
            }}
          />
        </RegistryContext>,
      ),
    );
    expect(current!.items.map((item) => item.type)).toEqual(["v2-settled-shelf", "v2-thread"]);
    expect(current!.items[0]).toMatchObject({ count: 1, expanded: true });
    expect(current!.layout.items.map(({ thread }) => thread.id)).toEqual(["recent"]);
    await act(async () =>
      registry.set(
        testPreferencesAtom,
        AsyncResult.success({
          threadAgeBasis: "conversation_activity",
          hiddenProjectKeys: [`${environmentId}:${projectId}`],
        }),
      ),
    );
    expect(current!.layout.items).toEqual([]);
    expect(current!.layout.settledCount).toBe(0);
    await act(async () =>
      root.render(
        <RegistryContext value={registry}>
          <Probe input={{ ...input, age: "all" }} />
        </RegistryContext>,
      ),
    );
    expect(current!.layout.items.map(({ thread }) => thread.id)).toEqual(["recent-in-older-page"]);
    expect(current!.layout.settledCount).toBe(1);
    await act(async () =>
      registry.set(
        testPreferencesAtom,
        AsyncResult.success({
          hiddenProjectKeys: [
            `${environmentId}:${projectId}`,
            `${environmentId}:${otherProjectId}`,
          ],
        }),
      ),
    );
    expect(current!.layout.items).toEqual([]);
    expect(current!.layout.settledCount).toBe(0);
  },
);

it("hot ignores age, preserves project/environment/search, and reacts to real Done visits", async () => {
  const now = Date.UTC(2026, 0, 2);
  vi.useFakeTimers({ now });
  using _timers = { [Symbol.dispose]: () => vi.useRealTimers() };
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
  const registry = AtomRegistry.make();
  using _registry = { [Symbol.dispose]: () => registry.dispose() };
  registry.set(testPreferencesAtom, AsyncResult.success({ threadAgeBasis: "assistant_reply" }));
  vi.mocked(olderSettledThreads.shelfAtom).mockReturnValue(
    Atom.make<ReadonlyMap<EnvironmentId, OlderSettledShelfEnvironment>>(new Map()),
  );
  const env = EnvironmentId.make("hot-local");
  const remote = EnvironmentId.make("hot-remote");
  const projectId = ProjectId.make("hot-project");
  const otherProject = ProjectId.make("other-project");
  const envs = new Set([env, remote]);
  const old = "2025-01-01T00:00:00.000Z";
  const row = (id: string, environmentId = env, project = projectId) =>
    presentThreadShell(
      environmentId,
      makeRawThreadShell({
        id: ThreadId.make(id),
        projectId: project,
        title: `Hot ${id}`,
        settledOverride: "active",
        latestVisibleMessage: {
          id: MessageId.make(id),
          role: "assistant",
          text: "Old response",
          updatedAt: DateTime.makeUnsafe(old),
        },
      }),
    );
  const approval = { ...row("approval"), hasPendingApprovals: true };
  const unread = {
    ...row("unread"),
    settledOverride: "active" as const,
    lastVisitedAt: "2024-01-01T00:00:00.000Z",
    latestRun: {
      runId: RunId.make("old-done"),
      status: "completed" as const,
      requestedAt: old,
      startedAt: old,
      completedAt: old,
      assistantMessageId: null,
    },
  };
  const waiting = { ...row("waiting", remote), hasPendingUserInput: true };
  const empty = { ...row("empty"), latestRun: null, runtime: null };
  const creation = { projectId, workspaceMode: "local" as const, branch: null, worktreePath: null };
  const pendingTasks: Parameters<typeof useThreadListV2>[0]["pendingTasks"] = [
    {
      kind: "pending",
      key: "local-queued",
      environmentId: env,
      projectId,
      projectTitle: undefined,
      projectCwd: undefined,
      branch: null,
      title: "Hot queued",
      createdAt: old,
      creation,
      message: {
        environmentId: env,
        threadId: ThreadId.make("new-queued"),
        messageId: MessageId.make("queued-message"),
        commandId: CommandId.make("queued-command"),
        text: "Hot queued",
        attachments: [],
        createdAt: old,
        creation,
      },
    },
    {
      kind: "draft",
      key: "local-draft",
      environmentId: env,
      projectId,
      projectTitle: undefined,
      projectCwd: undefined,
      title: "Hot draft",
      createdAt: old,
      draftKey: "new-task:draft",
      draft: { text: "Hot draft", attachments: [] },
    },
  ];
  const input: Parameters<typeof useThreadListV2>[0] = {
    threads: [
      empty,
      unread,
      approval,
      waiting,
      { ...row("other-project", env, otherProject), hasPendingApprovals: true },
    ],
    pendingTasks,
    environmentId: null,
    projectRefs: null,
    projectGroups: [
      { key: "local", title: "Local", projectRefs: [{ environmentId: env, projectId }] },
      { key: "remote", title: "Remote", projectRefs: [{ environmentId: remote, projectId }] },
      {
        key: "other",
        title: "Other",
        projectRefs: [{ environmentId: env, projectId: otherProject }],
      },
    ],
    searchQuery: "",
    searchMatches: new Map(),
    settlementEnvironmentIds: envs,
    snoozeEnvironmentIds: envs,
    pinReorderEnvironmentIds: envs,
    activeReorderEnvironmentIds: envs,
    queuedThreadKeys: new Set(),
    settledLimit: 10,
    now: new Date(now).toISOString(),
    pendingOrder: null,
    shelfPreferencesLoaded: true,
    workingShelfEnabled: true,
    workingShelfExpanded: false,
    snoozedShelfExpanded: false,
    settledShelfExpanded: false,
    selectedThreadKey: null,
    age: "1h",
    hot: false,
    prioritizeFollowUp: true,
  };
  let current: ReturnType<typeof useThreadListV2> | undefined;
  function Probe({ input: value }: { input: typeof input }) {
    const result = useThreadListV2(value);
    useLayoutEffect(() => {
      current = result;
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
  const render = (value: typeof input) =>
    act(async () =>
      root.render(
        <RegistryContext value={registry}>
          <Probe input={value} />
        </RegistryContext>,
      ),
    );
  const ids = () =>
    current!.items.flatMap((item) =>
      item.type === "v2-thread"
        ? [String(item.item.thread.id)]
        : item.type === "v2-pending"
          ? [item.pendingTask.key]
          : [],
    );
  await render(input);
  expect(ids()).toEqual([]);
  const hot = { ...input, hot: true };
  await render(hot);
  expect(new Set(ids())).toEqual(
    new Set(["approval", "unread", "waiting", "other-project", "local-draft", "local-queued"]),
  );
  expect(current!.ageFiltered).toBe(false);
  expect(current!.projectGrouped).toBe(true);
  expect(current!.items.filter((item) => item.type === "v2-project-header")).toHaveLength(3);
  const allHotItems = current!.allItems;
  await act(async () => current!.toggleProjectGroup("v2-project:local"));
  expect(new Set(ids())).toEqual(new Set(["waiting", "other-project"]));
  expect(current!.allItems).toBe(allHotItems);
  expect(current!.items.find((item) => item.key === "v2-project:local")).toMatchObject({
    expanded: false,
  });
  // Repli de présentation : un filtre de projet explicite (comme Agents) reste complet.
  await render({ ...hot, projectRefs: [{ environmentId: env, projectId }] });
  expect(ids()).toEqual(["approval", "unread", "local-draft", "local-queued"]);
  await render(input);
  expect(ids()).toEqual([]);
  await render(hot);
  expect(new Set(ids())).toEqual(new Set(["waiting", "other-project"]));
  await render({ ...hot, searchQuery: "unread", searchMatches: new Map([[`${env}:unread`, {}]]) });
  expect(ids()).toEqual([]);
  expect(current!.items).toEqual([
    expect.objectContaining({ key: "v2-project:local", expanded: false }),
  ]);
  // Changer de vue puis revenir conserve le repli dans le registre de la session.
  await act(async () => root.render(null));
  await render(hot);
  expect(new Set(ids())).toEqual(new Set(["waiting", "other-project"]));
  await act(async () => current!.expandProjectGroup("v2-project:local"));
  expect(current!.items).toBe(current!.allItems);
  expect(new Set(ids())).toEqual(
    new Set(["approval", "unread", "waiting", "other-project", "local-draft", "local-queued"]),
  );

  await act(async () =>
    registry.set(
      testPreferencesAtom,
      AsyncResult.success({
        projectPickerOrder: [
          `${remote}:${projectId}`,
          `${env}:${otherProject}`,
          `${env}:${projectId}`,
        ],
      }),
    ),
  );
  expect(
    current!.items.filter((item) => item.type === "v2-project-header").map((item) => item.title),
  ).toEqual(["Remote", "Other", "Local"]);
  await act(async () =>
    registry.set(
      testPreferencesAtom,
      AsyncResult.success({
        hiddenProjectKeys: [`${env}:${projectId}`],
      }),
    ),
  );
  expect(new Set(ids())).toEqual(new Set(["waiting", "other-project"]));
  await render({ ...hot, searchQuery: "unread", searchMatches: new Map([[`${env}:unread`, {}]]) });
  expect(ids()).toEqual([]);
  await render(hot);
  await act(async () =>
    registry.set(testPreferencesAtom, AsyncResult.success({ hiddenProjectKeys: [] })),
  );
  expect(new Set(ids())).toEqual(
    new Set(["approval", "unread", "waiting", "other-project", "local-draft", "local-queued"]),
  );
  await render({ ...hot, queuedThreadKeys: new Set([`${env}:empty`]) });
  expect(ids()).toContain("empty");
  await render(hot);
  const originalItems = current!.items;
  await render({ ...hot });
  expect(current!.items).toBe(originalItems);
  await render({ ...hot, environmentId: env, projectRefs: [{ environmentId: env, projectId }] });
  expect(ids()).toEqual(["approval", "unread", "local-draft", "local-queued"]);
  expect(current!.projectGrouped).toBe(false);
  await render({
    ...hot,
    environmentId: env,
    projectRefs: [{ environmentId: env, projectId }],
    searchQuery: "unread",
  });
  expect(ids()).toEqual(["unread"]);
  await render({
    ...hot,
    threads: hot.threads.map((thread) =>
      thread.id === "unread" ? { ...thread, lastVisitedAt: old } : thread,
    ),
  });
  expect(ids()).not.toContain("unread");
  // The hook never changes the chosen age or acknowledges a completion itself.
  expect(input.age).toBe("1h");
  expect(unread.lastVisitedAt).toBe("2024-01-01T00:00:00.000Z");
  await render(input);
  expect(current!.ageFiltered).toBe(true);
  expect(ids()).toEqual([]);

  const wakeAt = new Date(now + 30_000).toISOString();
  const snoozedHot = {
    ...hot,
    pendingTasks: [],
    threads: [
      { ...unread, snoozedAt: input.now, snoozedUntil: wakeAt },
      {
        ...waiting,
        pendingUserInputAt: input.now,
        snoozedAt: input.now,
        snoozedUntil: INDEFINITE_SNOOZE_UNTIL,
      },
    ],
  };
  await render(snoozedHot);
  expect(current!.items).toEqual([]);
  // Agents uses the same list with an explicit project scope.
  await render({ ...snoozedHot, projectRefs: [{ environmentId: remote, projectId }] });
  expect(current!.items).toEqual([]);
  await render({ ...snoozedHot, now: wakeAt });
  expect(ids()).toEqual(["unread"]);
  expect(current!.items.filter((item) => item.type === "v2-project-header")).toHaveLength(1);
  await render({
    ...snoozedHot,
    now: wakeAt,
    threads: snoozedHot.threads.map((thread) => ({
      ...thread,
      snoozedAt: null,
      snoozedUntil: null,
    })),
  });
  expect(new Set(ids())).toEqual(new Set(["unread", "waiting"]));
  expect(current!.items.filter((item) => item.type === "v2-project-header")).toHaveLength(2);
});

it("lists a reply ending with the input marker as a question until the user writes", async () => {
  const now = Date.UTC(2026, 11, 19, 8);
  vi.useFakeTimers({ now });
  using _timers = { [Symbol.dispose]: () => vi.useRealTimers() };
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
  const registry = AtomRegistry.make();
  using _registry = { [Symbol.dispose]: () => registry.dispose() };
  vi.mocked(olderSettledThreads.shelfAtom).mockReturnValue(
    Atom.make<ReadonlyMap<EnvironmentId, OlderSettledShelfEnvironment>>(new Map()),
  );
  const environmentId = EnvironmentId.make("marker");
  const environmentIds = new Set([environmentId]);
  const completed = (id: string, minutesAgo: number) =>
    makeRawThreadShell({
      id: ThreadId.make(id),
      projectId: ProjectId.make("project"),
      settledOverride: "active",
      latestRunId: RunId.make(`${id}-run`),
      latestRunRequestedAt: DateTime.makeUnsafe(now - (minutesAgo + 1) * 60_000),
      latestRunStartedAt: DateTime.makeUnsafe(now - (minutesAgo + 1) * 60_000),
      latestRunCompletedAt: DateTime.makeUnsafe(now - minutesAgo * 60_000),
      status: "completed",
      updatedAt: DateTime.makeUnsafe(now - minutesAgo * 60_000),
      lastVisitedAt: DateTime.makeUnsafe(now),
      itemCount: 2,
      visibleItemCount: 2,
    });
  const asked = Atom.make(
    AsyncResult.success({ askedAt: new Date(now - 30 * 60_000).toISOString() }),
  );
  const notAsked = Atom.make(AsyncResult.success({ askedAt: null }));
  const reads: string[] = [];
  vi.mocked(threadInputMarkerAtom).mockImplementation(({ input }) => {
    reads.push(input.threadId);
    return (input.threadId === "marker" ? asked : notAsked) as never;
  });
  const guestWrote = Atom.make(
    AsyncResult.success({ askedAt: new Date(now - 5 * 60_000).toISOString() }),
  );
  vi.mocked(threadGuestRequestAtom).mockImplementation(({ input }) => {
    expect(input).toEqual({ threadId: "guest", pendingCount: 1 });
    return guestWrote as never;
  });
  const threads = [
    presentThreadShell(environmentId, { ...completed("guest", 90), pendingGuestMessageCount: 1 }),
    presentThreadShell(environmentId, completed("done", 40)),
    presentThreadShell(environmentId, completed("marker", 30)),
    presentThreadShell(environmentId, {
      ...completed("native", 60),
      status: "running",
      activeRunId: RunId.make("native-run"),
      pendingRuntimeRequest: {
        kind: "user_input",
        requestId: "native-question",
        createdAt: DateTime.makeUnsafe(now - 60 * 60_000),
      } as never,
    }),
  ];
  let current: ReturnType<typeof useThreadListV2> | undefined;
  function Probe(props: { readonly hot: boolean; readonly now: number }) {
    const result = useThreadListV2({
      threads,
      prioritizeFollowUp: true,
      hot: props.hot,
      pendingTasks: [],
      environmentId: null,
      projectRefs: null,
      searchQuery: "",
      searchMatches: new Map(),
      settlementEnvironmentIds: environmentIds,
      snoozeEnvironmentIds: environmentIds,
      pinReorderEnvironmentIds: environmentIds,
      activeReorderEnvironmentIds: environmentIds,
      queuedThreadKeys: new Set(),
      settledLimit: 10,
      now: new Date(props.now).toISOString(),
      pendingOrder: null,
      shelfPreferencesLoaded: true,
      workingShelfEnabled: false,
      workingShelfExpanded: false,
      snoozedShelfExpanded: false,
      settledShelfExpanded: true,
      selectedThreadKey: null,
    });
    useLayoutEffect(() => {
      current = result;
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
  const render = (hot: boolean, nowMs = now) =>
    act(async () =>
      root.render(
        <RegistryContext value={registry}>
          <Probe hot={hot} now={nowMs} />
        </RegistryContext>,
      ),
    );
  const listed = () =>
    current!.items.flatMap((item) =>
      item.type === "v2-thread"
        ? [[String(item.item.thread.id), resolveThreadListV2Status(item.item.thread)] as const]
        : [],
    );
  await render(false);
  expect(reads.toSorted()).toEqual(["done", "marker"]);
  expect(listed()).toEqual([
    ["marker", "input"],
    ["native", "input"],
    ["guest", "request"],
    ["done", "ready"],
  ]);
  const ages = () =>
    current!.items.flatMap((item) => (item.type === "v2-thread" ? [item.timeLabel] : []));
  expect(ages()).toEqual(["30m", "1h", "5m", "40m"]);
  // The list's minute clock moves the wait with the other rows' ages, without a new event.
  vi.setSystemTime(now + 60_000);
  await render(false, now + 60_000);
  expect(ages()).toEqual(["31m", "1h", "6m", "41m"]);
  expect(reads.toSorted()).toEqual(["done", "marker"]);
  await render(true);
  expect(listed().map(([id]) => id)).toEqual(["marker", "native", "guest"]);
});
