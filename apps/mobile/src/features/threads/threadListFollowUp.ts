import {
  formatCompactRelativeElapsed,
  relativeTimeElapsedMs,
} from "@t3tools/client-runtime/relative-time";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  buildThreadListItems,
  filterVisibleThreadListThreads,
  resolveThreadListRowStatus,
  resolveThreadListStatus,
  resolveThreadListWokeAt,
  searchThreadList,
  threadHasUnseenCompletion,
  threadListRowsAreEqual as sharedThreadListRowsAreEqual,
  type ThreadListLayout,
  type ThreadListStatus,
} from "@t3tools/client-runtime/state/thread-list";
import {
  filterSearchableThreads,
  threadSearchMatchKey,
} from "@t3tools/client-runtime/state/thread-search";
import { resolveThreadActivityTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import { resolveThreadStatusSince } from "@t3tools/client-runtime/state/thread-status-since";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { foldSearchQuery } from "@t3tools/shared/paletteSearch";
import { mSource, msg } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";
import type { ThreadListRowItem as UpstreamThreadListRowItem } from "./threadList";

/** T4's project heading in the HOT and age-filtered views, beside T3's own row items. */
export interface ThreadListProjectHeaderItem {
  readonly type: "list-project-header";
  readonly key: string;
  readonly title: string;
  readonly expanded: boolean;
}

export type ThreadListRowItem = UpstreamThreadListRowItem | ThreadListProjectHeaderItem;

export const PROJECT_HEADER_KEY_PREFIX = "list-project:";

export function threadListRowsAreEqual(
  previous: ThreadListRowItem,
  item: ThreadListRowItem,
): boolean {
  if (item.type === "list-project-header" || previous.type === "list-project-header") {
    return (
      previous.type === "list-project-header" &&
      item.type === "list-project-header" &&
      previous.key === item.key &&
      previous.title === item.title &&
      previous.expanded === item.expanded
    );
  }
  return sharedThreadListRowsAreEqual(previous, item);
}

const URGENT_STATUSES: ReadonlySet<ThreadListStatus> = new Set([
  "approval",
  "input",
  "action",
  "request",
  "failed",
  "limited",
]);
const BUSY_STATUSES: ReadonlySet<ThreadListStatus> = new Set(["preparing", "working", "waiting"]);
const CONNECTION_STATUSES: ReadonlySet<ThreadListStatus> = new Set([
  "connecting",
  "reconnecting",
  "offline",
]);

/** Mobile follow-up priority; ready is only urgent while its completion is unseen. */
export function threadFollowUpPriority(thread: EnvironmentThreadShell, queued = false): number {
  const status = resolveThreadListStatus(thread);
  if (URGENT_STATUSES.has(status)) return 0;
  if (status === "ready" && threadHasUnseenCompletion(thread)) return 1;
  if (queued || BUSY_STATUSES.has(status)) return 2;
  if (
    CONNECTION_STATUSES.has(status) &&
    (thread.remoteWorking ||
      (thread.runtime !== null &&
        ["preparing", "queued", "starting", "running", "waiting", "idle"].includes(
          thread.runtime.status,
        )))
  )
    return 2;
  return 3;
}

export function threadIsHot(thread: EnvironmentThreadShell, queued = false): boolean {
  return queued || threadFollowUpPriority(thread) < 3;
}

/** HOT keeps threads opened or active in the last twenty minutes. */
export const HOT_RECENT_MS = 20 * 60_000;

type HotRecentThread = Pick<
  EnvironmentThreadShell,
  "opens" | "latestUserMessageAt" | "latestRun" | "updatedAt"
>;

function parseTimestampMs(value: string): number {
  return Date.parse(value) || 0;
}

function threadRecentAtMs(thread: HotRecentThread): number {
  return Math.max(
    thread.opens?.openedAt ?? 0,
    parseTimestampMs(resolveThreadActivityTimestamp(thread) ?? ""),
  );
}

export function threadRecentlyActiveSince(thread: HotRecentThread, sinceMs: number): boolean {
  return threadRecentAtMs(thread) > sinceMs;
}

/** When the next thread's HOT recency expires, or null when none is pending. */
export function nextHotRecentExpiry(
  threads: ReadonlyArray<HotRecentThread>,
  nowMs: number,
): number | null {
  let next: number | null = null;
  for (const thread of threads) {
    const recentAt = threadRecentAtMs(thread);
    if (recentAt <= 0) continue;
    const expiresAt = recentAt + HOT_RECENT_MS;
    if (expiresAt > nowMs && (next === null || expiresAt < next)) next = expiresAt;
  }
  return next;
}

function threadFollowUpTime(thread: EnvironmentThreadShell, queued = false): number {
  // The working tier is FIFO. Streaming updates must never change its order.
  // Negation keeps the common descending comparator while using oldest-first here.
  if (threadFollowUpPriority(thread, queued) === 2) {
    return -parseTimestampMs(
      thread.runtime?.activityStartedAt ?? thread.latestRun?.requestedAt ?? thread.createdAt,
    );
  }
  return Math.max(
    ...[
      thread.updatedAt,
      thread.createdAt,
      thread.latestUserMessageAt,
      thread.latestRun?.completedAt,
    ].map((value) => parseTimestampMs(value ?? "")),
  );
}

function compareStableKeys(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Sorts by priority, then time, then key; each row's rank is read once per sort. */
function sortByFollowUp<T>(
  rows: ReadonlyArray<T>,
  rank: (row: T) => { readonly priority: number; readonly time: number; readonly key: string },
): T[] {
  return rows
    .map((row) => ({ row, ...rank(row) }))
    .sort(
      (left, right) =>
        left.priority - right.priority ||
        right.time - left.time ||
        compareStableKeys(left.key, right.key),
    )
    .map(({ row }) => row);
}

function isTaskRow(item: ThreadListRowItem) {
  return item.type === "list-thread" || item.type === "list-pending";
}

/** Local unsent work shares the working tier, after actions and unseen completions. */
export function sortFollowUpListItems(items: readonly ThreadListRowItem[]): ThreadListRowItem[] {
  // Rows from the first shelf on keep their own order.
  const shelfIndex = items.findIndex((item) => !isTaskRow(item));
  const shelf = shelfIndex === -1 ? [] : items.slice(shelfIndex);
  const rows = sortByFollowUp(shelfIndex === -1 ? items : items.slice(0, shelfIndex), (item) =>
    item.type === "list-thread"
      ? {
          priority: threadFollowUpPriority(item.item.thread, item.hasQueuedMessages),
          time: threadFollowUpTime(item.item.thread, item.hasQueuedMessages),
          key: item.key,
        }
      : {
          priority: 2,
          time: item.type === "list-pending" ? -parseTimestampMs(item.pendingTask.createdAt) : 0,
          key: item.key,
        },
  );
  return [
    ...rows.map((item, index): ThreadListRowItem => {
      const showTrailingDivider = index < rows.length - 1;
      if (item.type === "list-pending")
        return { ...item, showPendingDivider: false, showTrailingDivider };
      return item.type === "list-thread" ? { ...item, showTrailingDivider } : item;
    }),
    ...shelf,
  ];
}

/** Count the machines represented by actual rows, after every scope/search/status filter. */
export function threadListShowsMultipleEnvironments(items: readonly ThreadListRowItem[]): boolean {
  let first: EnvironmentId | undefined;
  for (const item of items) {
    const environmentId =
      item.type === "list-thread"
        ? item.item.thread.environmentId
        : item.type === "list-pending"
          ? item.pendingTask.environmentId
          : undefined;
    if (environmentId === undefined) continue;
    if (first !== undefined && first !== environmentId) return true;
    first = environmentId;
  }
  return false;
}

export function collapseThreadListProjectGroups(
  items: ReadonlyArray<ThreadListRowItem>,
  collapsedKeys: ReadonlySet<string>,
): ReadonlyArray<ThreadListRowItem> {
  if (collapsedKeys.size === 0) return items;
  let collapsed = false;
  return items.flatMap<ThreadListRowItem>((item) => {
    if (item.type === "list-project-header") {
      collapsed = collapsedKeys.has(item.key);
      return [collapsed ? { ...item, expanded: false } : item];
    }
    if (!isTaskRow(item)) collapsed = false;
    return collapsed ? [] : [item];
  });
}

export function groupThreadListItemsByProject(
  items: ReadonlyArray<ThreadListRowItem>,
  projects: ReadonlyArray<{
    readonly key: string;
    readonly title: string;
    readonly projectRefs: ReadonlyArray<{
      readonly environmentId: EnvironmentId;
      readonly projectId: ProjectId;
    }>;
  }>,
  inProjectOrder = false,
  resolve: MessageResolver = mSource,
): ReadonlyArray<ThreadListRowItem> {
  const projectByRef = new Map<string, (typeof projects)[number]>(
    projects.flatMap((project) =>
      project.projectRefs.map((ref) => [`${ref.environmentId}:${ref.projectId}`, project] as const),
    ),
  );
  const groups = new Map<string, { title: string; rows: ThreadListRowItem[] }>();
  for (const item of items) {
    const row =
      item.type === "list-thread"
        ? item.item.thread
        : item.type === "list-pending"
          ? item.pendingTask
          : null;
    if (row === null) continue;
    const ref = `${row.environmentId}:${row.projectId}`;
    const project = projectByRef.get(ref);
    const key = project?.key ?? ref;
    let group = groups.get(key);
    if (group === undefined) {
      group = { title: project?.title ?? resolve(msg("Unknown project")), rows: [] };
      groups.set(key, group);
    }
    group.rows.push(item);
  }
  // Follow-up changes reorder rows inside a project, never shuffle the project headings.
  const projectIndex = new Map(projects.map((project, index) => [project.key, index]));
  const orderedGroups = [...groups];
  if (inProjectOrder)
    orderedGroups.sort(
      ([left], [right]) =>
        (projectIndex.get(left) ?? Infinity) - (projectIndex.get(right) ?? Infinity) ||
        compareStableKeys(left, right),
    );
  return orderedGroups.flatMap(([key, group]): ThreadListRowItem[] => [
    {
      type: "list-project-header",
      key: `${PROJECT_HEADER_KEY_PREFIX}${key}`,
      title: group.title,
      expanded: true,
    },
    ...group.rows.map((item, index) =>
      item.type === "list-thread" || item.type === "list-pending"
        ? { ...item, showTrailingDivider: index < group.rows.length - 1 }
        : item,
    ),
  ]);
}

/**
 * T3 leaves a status row without a time. T4 says how long the status has lasted; a status
 * without a known start keeps its word.
 */
export function withStatusTimeLabels(
  items: ReadonlyArray<UpstreamThreadListRowItem>,
  resolve: MessageResolver = mSource,
): ReadonlyArray<UpstreamThreadListRowItem> {
  return items.map((row) => {
    if (row.type !== "list-thread" || row.timeLabel !== "" || row.item.variant === "slim")
      return row;
    const { thread, wokeAt } = row.item;
    const status = resolveThreadListRowStatus(thread);
    const shown =
      status !== "ready"
        ? status
        : wokeAt !== null
          ? "woke"
          : threadHasUnseenCompletion(thread)
            ? "done"
            : null;
    const since = shown === null ? null : resolveThreadStatusSince(thread, shown, wokeAt);
    const elapsedMs = since === null ? null : relativeTimeElapsedMs(Date.parse(since));
    return elapsedMs === null
      ? row
      : { ...row, timeLabel: formatCompactRelativeElapsed(elapsedMs, resolve) };
  });
}

export type ThreadListLayoutInput = Parameters<typeof buildThreadListItems>[0] & {
  readonly prioritizeFollowUp?: boolean | undefined;
  readonly hot?: boolean | undefined;
  /** In HOT, also keep threads opened or active after this instant (epoch ms). */
  readonly hotRecentSinceMs?: number | undefined;
  /** Follow-up order only: threads listed beside those of `projectRefs`, by `threadKey`. */
  readonly guestThreadKeys?: ReadonlySet<string> | undefined;
};

/** T4's follow-up and HOT orders; every other list is T3's. */
export function buildThreadListLayout(input: ThreadListLayoutInput): ThreadListLayout {
  return input.prioritizeFollowUp || input.hot
    ? buildFollowUpThreadListItems(input)
    : buildThreadListItems(input);
}

function buildFollowUpThreadListItems(input: ThreadListLayoutInput): ThreadListLayout {
  const { now, hot = false, queuedThreadKeys, selectedThreadKey = null } = input;
  const threadKey = (thread: EnvironmentThreadShell) => `${thread.environmentId}:${thread.id}`;
  const isQueued = (thread: EnvironmentThreadShell) =>
    queuedThreadKeys?.has(threadKey(thread)) === true;
  const isSelected = (thread: EnvironmentThreadShell) => threadKey(thread) === selectedThreadKey;

  let listed = filterVisibleThreadListThreads(input.threads, {
    environmentId: input.environmentId,
    scopedProjectKeys: input.projectRefs
      ? new Set(input.projectRefs.map((ref) => `${ref.environmentId}:${ref.projectId}`))
      : null,
    delegatedUnderParent: input.delegatedUnderParent,
  });
  const { guestThreadKeys } = input;
  if (guestThreadKeys !== undefined && guestThreadKeys.size > 0)
    listed = listed.concat(
      filterVisibleThreadListThreads(
        input.threads.filter((thread) => guestThreadKeys.has(threadKey(thread))),
        {
          environmentId: input.environmentId,
          delegatedUnderParent: input.delegatedUnderParent,
        },
      ),
    );
  if (hot)
    listed = listed.filter(
      (thread) => thread.settledOverride !== "settled" && !effectiveSnoozed(thread, { now }),
    );

  let contentOnlyThreadKeys: ReadonlySet<string> = new Set();
  if (foldSearchQuery(input.searchQuery).length > 0) {
    const { projectTitleByKey, environmentLabelById } = input;
    const { results, contentMatches } = searchThreadList(
      filterSearchableThreads(listed),
      input.searchQuery,
      input.messageMatches,
      Date.parse(now),
      {
        ...(projectTitleByKey === undefined
          ? {}
          : {
              projectTitleOf: (thread: EnvironmentThreadShell) =>
                projectTitleByKey.get(`${thread.environmentId}:${thread.projectId}`) ?? null,
            }),
        ...(environmentLabelById === undefined
          ? {}
          : {
              environmentLabelOf: (thread: EnvironmentThreadShell) =>
                environmentLabelById.get(thread.environmentId) ?? null,
            }),
      },
    );
    listed = [...results];
    contentOnlyThreadKeys = new Set(
      contentMatches.map((thread) =>
        threadSearchMatchKey({ environmentId: thread.environmentId, threadId: thread.id }),
      ),
    );
  }
  if (hot)
    listed = listed.filter(
      (thread) =>
        threadIsHot(thread, isQueued(thread)) ||
        (input.hotRecentSinceMs !== undefined &&
          threadRecentlyActiveSince(thread, input.hotRecentSinceMs)),
    );
  const matches = sortByFollowUp(listed, (thread) => ({
    priority: threadFollowUpPriority(thread, isQueued(thread)),
    time: threadFollowUpTime(thread, isQueued(thread)),
    key: threadKey(thread),
  }));

  // Snooze and explicit settlement take precedence over follow-up priority.
  // Queued work remains active unless snoozed, as in the ordinary list.
  const followUp: EnvironmentThreadShell[] = [];
  const snoozed: EnvironmentThreadShell[] = [];
  const settled: EnvironmentThreadShell[] = [];
  for (const thread of matches) {
    if (effectiveSnoozed(thread, { now })) snoozed.push(thread);
    else if (thread.settledOverride === "settled" && !isQueued(thread)) settled.push(thread);
    else followUp.push(thread);
  }
  const listedSettled =
    input.isListedSettled === undefined ? settled : settled.filter(input.isListedSettled);
  const pagedSettled = new Set(listedSettled.slice(0, input.settledLimit ?? Infinity));
  const settledExpanded = input.settledShelfExpanded !== false;
  const visibleSnoozed = snoozed.filter(
    (thread) => input.snoozedShelfExpanded === true || isSelected(thread),
  );
  const visibleSettled = settled.filter(
    (thread) => (settledExpanded && pagedSettled.has(thread)) || isSelected(thread),
  );
  const settledCount = settled.length + (hot ? 0 : (input.unloadedSettledCount ?? 0));
  const visible = [...followUp, ...visibleSnoozed, ...visibleSettled];
  const slimFrom = followUp.length;
  const settledFrom = followUp.length + visibleSnoozed.length;
  let nextSnoozeWakeAt: string | null = null;
  for (const { snoozedUntil } of snoozed) {
    if (snoozedUntil != null && (nextSnoozeWakeAt === null || snoozedUntil < nextSnoozeWakeAt))
      nextSnoozeWakeAt = snoozedUntil;
  }
  return {
    items: visible.map((thread, index) => ({
      thread,
      variant: index < slimFrom ? "card" : "slim",
      pinned: thread.pinnedAt != null,
      snoozed: index >= slimFrom && index < settledFrom,
      wokeAt: index < slimFrom ? resolveThreadListWokeAt(thread, { now }) : null,
      isLast: index === visible.length - 1,
    })),
    projectFolders: null,
    hiddenSettledCount: Math.max(0, settledCount - pagedSettled.size),
    listedSettledThreads: listedSettled,
    workingCount: 0,
    workingShelfHeaderIndex: null,
    snoozedCount: snoozed.length,
    snoozedShelfHeaderIndex: snoozed.length > 0 ? slimFrom : null,
    settledCount,
    settledShelfHeaderIndex: settledCount > 0 ? settledFrom : null,
    nextSnoozeWakeAt,
    contentOnlyThreadKeys,
  };
}
