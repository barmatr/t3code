import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { buildThreadListRowItems } from "@t3tools/client-runtime/state/thread-list";
import { expect, it } from "vite-plus/test";

import { makeThreadShellFixture } from "../../test-fixtures";
import {
  buildThreadListLayout,
  groupThreadListItemsByProject,
  sortFollowUpListItems,
  type ThreadListRowItem,
} from "../threads/threadListFollowUp";
import { groupFollowUpItems } from "./thread-group-rows";

const environmentId = EnvironmentId.make("mac");
const projectId = ProjectId.make("project");
const MODEL = { instanceId: ProviderInstanceId.make("codex"), model: "test-model" };
const NOW = "2027-01-01T12:00:00.000Z";
const lot = { id: "lot", name: "Lot" };
const other = { id: "other", name: "Other" };

function thread(
  id: string,
  group: { readonly id: string; readonly name: string } | null,
  overrides: Parameters<typeof makeThreadShellFixture>[0] = {},
) {
  return makeThreadShellFixture({
    id: ThreadId.make(id),
    title: id,
    environmentId,
    projectId,
    group,
    modelSelection: MODEL,
    updatedAt: "2027-01-01T10:00:00.000Z",
    ...overrides,
  });
}

const waiting = { hasPendingUserInput: true };
const later = { updatedAt: "2027-01-01T11:00:00.000Z" };

function followUpRows(
  threads: Parameters<typeof buildThreadListLayout>[0]["threads"],
  options: Partial<Parameters<typeof buildThreadListLayout>[0]> = {},
) {
  const layout = buildThreadListLayout({
    threads,
    environmentId: null,
    projectRefs: null,
    searchQuery: "",
    now: NOW,
    prioritizeFollowUp: true,
    ...options,
  });
  return sortFollowUpListItems(
    buildThreadListRowItems({
      ...layout,
      pendingTasks: [],
      snoozedShelfExpanded: options.snoozedShelfExpanded,
      settledShelfExpanded: options.settledShelfExpanded,
    }),
  );
}

function chats(
  threads: Parameters<typeof followUpRows>[0],
  options: {
    readonly toggledGroupKeys?: ReadonlySet<string>;
    readonly selectedThreadKey?: string;
  } = {},
) {
  return groupFollowUpItems(followUpRows(threads), {
    threads,
    toggledGroupKeys: options.toggledGroupKeys,
    selectedThreadKey: options.selectedThreadKey ?? null,
  });
}

const labels = (items: readonly ThreadListRowItem[]) =>
  items.map((item) => (item.type === "list-thread" ? item.item.thread.id : item.key));

it("places a group where its most urgent thread stands, in follow-up order inside", () => {
  const items = chats([
    thread("recent", null, later),
    thread("quiet", lot),
    thread("old", null),
    thread("waiting", lot, waiting),
  ]);
  expect(labels(items)).toEqual(["list-group:active:lot", "waiting", "quiet", "recent", "old"]);
  expect(items[0]).toMatchObject({ heading: { count: 2, collapsed: false, dot: null } });
  expect(items[2]).toMatchObject({ item: { groupEnd: true } });
});

it("keeps an urgent ungrouped thread over a group without urgency", () => {
  expect(
    labels(
      chats([thread("a", lot, later), thread("b", lot, later), thread("asks", null, waiting)]),
    ),
  ).toEqual(["asks", "list-group:active:lot", "a", "b"]);
});

it("shows on a collapsed group that one of its threads waits, at its place", () => {
  const threads = [
    thread("recent", null, later),
    thread("quiet", lot),
    thread("waiting", lot, waiting),
    thread("else", other, later),
  ];
  const toggledGroupKeys = new Set(["lot", "other"]);
  const items = chats(threads, { toggledGroupKeys });
  expect(labels(items)).toEqual(["list-group:active:lot", "list-group:active:other", "recent"]);
  expect(items[0]).toMatchObject({ heading: { count: 2, collapsed: true, dot: "attention" } });
  expect(items[1]).toMatchObject({ heading: { collapsed: true, dot: null } });
  // The open thread stays listed under its collapsed heading.
  expect(
    labels(chats(threads, { toggledGroupKeys, selectedThreadKey: `${environmentId}:quiet` })),
  ).toEqual(["list-group:active:lot", "quiet", "list-group:active:other", "recent"]);
});

it("draws no divider above a heading or after the last row", () => {
  const items = chats([
    thread("first", null, waiting),
    thread("a", lot, later),
    thread("b", lot),
    thread("last", null, { updatedAt: "2027-01-01T09:00:00.000Z" }),
  ]);
  expect(
    items.map((item) => (item.type === "list-thread" ? item.showTrailingDivider : item.key)),
  ).toEqual([false, "list-group:active:lot", true, true, false]);
});

it("leaves the shelves, lists without a group and project headings as they are", () => {
  const options = { threads: [], toggledGroupKeys: undefined, selectedThreadKey: null };
  const flat = followUpRows([thread("a", null), thread("b", null)]);
  expect(groupFollowUpItems(flat, options)).toBe(flat);

  const shelved = followUpRows(
    [
      thread("a", lot),
      thread("asleep", lot, { snoozedUntil: "2027-01-02T12:00:00.000Z", snoozedAt: NOW }),
      thread("done", lot, { settledOverride: "settled", settledAt: NOW }),
    ],
    { snoozedShelfExpanded: true, settledShelfExpanded: true },
  );
  const grouped = groupFollowUpItems(shelved, options);
  expect(labels(grouped).slice(0, 2)).toEqual(["list-group:active:lot", "a"]);
  expect(grouped.slice(2)).toEqual(shelved.slice(1));
  expect(grouped.length).toBe(shelved.length + 1);

  const hot = groupThreadListItemsByProject(followUpRows([thread("a", lot)]), [
    { key: "project", title: "Project", projectRefs: [{ environmentId, projectId }] },
  ]);
  expect(groupFollowUpItems(hot, options)).toBe(hot);
});
