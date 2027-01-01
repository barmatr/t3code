import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { threadGroupIcons } from "@t3tools/client-runtime/state/thread-groups";
import { layoutThreadGroupSection } from "@t3tools/client-runtime/state/thread-list";

import type { ThreadListRowItem } from "../threads/threadListFollowUp";

export type GroupedListRow = Extract<
  ThreadListRowItem,
  { type: "list-thread" | "list-pending" | "list-group" }
>;
type ThreadRow = Extract<ThreadListRowItem, { type: "list-thread" }>;

interface GroupRowsInput {
  readonly groupIcons: ReturnType<typeof threadGroupIcons>;
  readonly toggledGroupKeys: ReadonlySet<string> | undefined;
  readonly selectedThreadKey: string | null;
}

/** One group's heading, then the rows its fold leaves listed. */
export function layoutGroupRows(
  rows: readonly ThreadRow[],
  input: GroupRowsInput,
): GroupedListRow[] {
  const rowByThread = new Map(rows.map((row) => [row.item.thread, row]));
  const { threads, headings, outlines, ends, activeIds } = layoutThreadGroupSection({
    ...input,
    threads: [...rowByThread.keys()],
    // A pinned member makes it a pinned group, so its heading offers Unpin.
    section: rows.some((row) => row.item.pinned) ? "pinned" : "active",
    startIndex: 0,
  });
  return [
    ...headings.map(({ heading }): GroupedListRow => ({
      type: "list-group",
      key: `list-${heading.key}`,
      heading,
      sharedWakeLabelText: undefined,
    })),
    ...threads.map((thread): GroupedListRow => {
      const row = rowByThread.get(thread)!;
      return {
        ...row,
        item: {
          ...row.item,
          outline: outlines?.get(thread),
          ...(ends.has(thread) ? { groupEnd: true } : {}),
          ...(activeIds.size > 0 ? { groupActive: true } : {}),
        },
      };
    }),
  ];
}

/** Rows that moved draw their divider again: none above a heading, or after the last row. */
export function withRowDividers(rows: readonly GroupedListRow[]): readonly GroupedListRow[] {
  return rows.map((row, index) => {
    if (row.type === "list-group") return row;
    const next = rows[index + 1];
    const showTrailingDivider =
      next?.type === "list-thread" || (next?.type === "list-pending" && !next.showPendingDivider);
    return row.showTrailingDivider === showTrailingDivider ? row : { ...row, showTrailingDivider };
  });
}

/**
 * T4: the groups of the Chats list. Rows arrive in follow-up order, so a group stands where its
 * most urgent thread would, and its threads keep that order under the heading. Shelves stay as
 * they are, and so does a list that already has headings: HOT, an age filter, T3's folders.
 */
export function groupFollowUpItems(
  items: readonly ThreadListRowItem[],
  options: {
    /** Every thread of the list, for the group icons. */
    readonly threads: readonly EnvironmentThreadShell[];
    readonly toggledGroupKeys: ReadonlySet<string> | undefined;
    readonly selectedThreadKey: string | null;
  },
): readonly ThreadListRowItem[] {
  const entries: (GroupedListRow | ThreadRow[])[] = [];
  const groups = new Map<string, ThreadRow[]>();
  let shelfStart = items.length;
  for (const [index, item] of items.entries()) {
    if (item.type === "list-project-header" || item.type === "list-group") return items;
    if (item.type !== "list-thread" && item.type !== "list-pending") {
      shelfStart = index;
      break;
    }
    const groupId =
      item.type === "list-thread" && !item.item.snoozed ? item.item.thread.group?.id : undefined;
    if (item.type !== "list-thread" || groupId === undefined) {
      entries.push(item);
      continue;
    }
    const members = groups.get(groupId);
    if (members) {
      members.push(item);
      continue;
    }
    const added = [item];
    groups.set(groupId, added);
    entries.push(added);
  }
  if (groups.size === 0) return items;

  const input = {
    groupIcons: threadGroupIcons(options.threads),
    toggledGroupKeys: options.toggledGroupKeys,
    selectedThreadKey: options.selectedThreadKey,
  };
  const rows = entries.flatMap((entry) =>
    Array.isArray(entry) ? layoutGroupRows(entry, input) : entry,
  );
  return [...withRowDividers(rows), ...items.slice(shelfStart)];
}
