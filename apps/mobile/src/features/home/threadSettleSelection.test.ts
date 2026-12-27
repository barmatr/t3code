import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import { scopedThreadKey } from "../../lib/scopedEntities";
import type { ThreadListRowItem } from "../threads/threadListFollowUp";
import { checkedThreadsForSettle, settleGroupsByProjectHeader } from "./threadSettleSelection";

const local = EnvironmentId.make("local");
const legacy = EnvironmentId.make("legacy");
const row = (environmentId: EnvironmentId, id: string) =>
  ({
    type: "list-thread",
    key: id,
    item: { thread: { environmentId, id: ThreadId.make(id) } },
  }) as unknown as ThreadListRowItem;
const header = (key: string) =>
  ({ type: "list-project-header", key, title: key, expanded: true }) satisfies ThreadListRowItem;

it("groups each project's listed rows under its heading, above Settled only", () => {
  const items = [
    header("p1"),
    row(local, "a"),
    row(legacy, "no-settlement"),
    row(local, "b"),
    header("p2"),
    row(local, "c"),
    { type: "list-settled-shelf", key: "settled" } as unknown as ThreadListRowItem,
    row(local, "already-settled"),
  ] satisfies ReadonlyArray<ThreadListRowItem>;
  const groups = settleGroupsByProjectHeader(items, new Set([local]));
  expect([...groups.keys()]).toEqual(["p1", "p2"]);
  const first = groups.get("p1")!;
  expect(first.threads.map((thread) => thread.id)).toEqual(["a", "b"]);
  expect(first.rowKeys.has(scopedThreadKey(legacy, ThreadId.make("no-settlement")))).toBe(true);
  expect(groups.get("p2")!.threads.map((thread) => thread.id)).toEqual(["c"]);
  expect(first.rowKeys.has(scopedThreadKey(local, ThreadId.make("c")))).toBe(false);
});

it("leaves snoozed threads out, so settling a project never erases a wake", () => {
  const asleep = row(local, "asleep") as Extract<ThreadListRowItem, { type: "list-thread" }>;
  const groups = settleGroupsByProjectHeader(
    [
      header("p"),
      row(local, "a"),
      { ...asleep, item: { ...asleep.item, snoozed: true } },
      { type: "list-snoozed-shelf", key: "snoozed" } as unknown as ThreadListRowItem,
      row(local, "other-project"),
    ],
    new Set([local]),
  );
  expect(groups.get("p")!.threads.map((thread) => thread.id)).toEqual(["a"]);
});

it("starts with every row checked and keeps the ones the user unchecks out", () => {
  const groups = settleGroupsByProjectHeader(
    [header("p"), row(local, "a"), row(local, "b")],
    new Set([local]),
  );
  const selectable = groups.get("p")!.threads;
  expect(checkedThreadsForSettle(selectable, new Set()).map((thread) => thread.id)).toEqual([
    "a",
    "b",
  ]);
  const unchecked = new Set([scopedThreadKey(local, ThreadId.make("a"))]);
  expect(checkedThreadsForSettle(selectable, unchecked).map((thread) => thread.id)).toEqual(["b"]);
});
