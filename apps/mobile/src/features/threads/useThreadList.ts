import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { foldSearchText } from "@t3tools/shared/path";
import {
  buildBoringProjectFolderScopes,
  resolveProjectFolderNewThreadProject,
  toProjectFolderGroups,
  type HomeProjectScope,
} from "@t3tools/client-runtime/state/home-project-scopes";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import {
  buildThreadListRowItems,
  getThreadListOrderedSection,
  resolveOlderSettledScopes,
  threadListInboxReturns,
  threadListLayoutTime,
  threadListMinute,
  type ThreadListItem,
  type ThreadListMessageMatches,
  type ThreadListProjectFolders,
} from "@t3tools/client-runtime/state/thread-list";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { SnoozePresetSetting } from "@t3tools/contracts/settings";
import { useMessages } from "gt-react-native";
import { useMemo, useState, useSyncExternalStore } from "react";

import { scopedProjectKey, scopedThreadKey } from "../../lib/scopedEntities";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { useNowAfter, useNowMinuteMs } from "../../lib/clock";
import type { ThreadAge } from "../../lib/thread-age";
import { useOlderSettledShelf, useOlderSettledShelfGrowth } from "../../state/olderSettledShelf";
import { collapsedProjectGroupsAtom } from "../../state/project-group-collapse";
import { useHiddenProjectKeys, useProjectPickerOrder } from "../../state/project-visibility";
import { orderProjectScopes } from "../../state/project-visibility.logic";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";
import { resolveThreadListSnoozePresetsByEnvironment } from "./threadList";
import {
  buildThreadListLayout,
  collapseThreadListProjectGroups,
  groupThreadListItemsByProject,
  HOT_RECENT_MS,
  nextHotRecentExpiry,
  sortFollowUpListItems,
  withStatusTimeLabels,
  type ThreadListLayoutInput,
  type ThreadListRowItem,
} from "./threadListFollowUp";
import { computeThreadMoveAvailability } from "./threadOrder";
import { useThreadAgeFilter } from "./use-thread-age-filter";
import { useThreadInputMarkers } from "./use-thread-input-markers";

/**
 * Screens' select handlers read the content-only key set; a fresh one per list rebuild gave
 * every row a new handler whenever any thread shell changed. Keyed by a string, the set keeps
 * its identity until its keys change.
 */
function useKeySet(newlineSeparatedKeys: string): ReadonlySet<string> {
  return useMemo(
    () => new Set(newlineSeparatedKeys.length === 0 ? [] : newlineSeparatedKeys.split("\n")),
    [newlineSeparatedKeys],
  );
}

export function useThreadListSnoozePresets(
  settings: ReadonlyMap<EnvironmentId, ReadonlyArray<SnoozePresetSetting> | undefined>,
  now: string,
) {
  const resolve = useMessages();
  const locale = useFormattingLocale();
  const minute = threadListMinute(now);
  const presetsByEnvironment = useMemo(
    () => resolveThreadListSnoozePresetsByEnvironment(settings, minute, resolve, locale),
    [settings, minute, resolve, locale],
  );
  return { locale, minute, presetsByEnvironment };
}

type LayoutInput = ThreadListLayoutInput;

const EMPTY_ENVIRONMENT_IDS: ReadonlySet<EnvironmentId> = new Set();

function reorderableSectionMask(
  ordered: ReadonlyArray<LayoutInput["threads"][number]>,
  reorderableEnvironmentIds: ReadonlySet<EnvironmentId>,
): string {
  if (ordered.length < 2) return "";
  let mask = "";
  let hasReorderable = false;
  for (const thread of ordered) {
    if (reorderableEnvironmentIds.has(thread.environmentId)) {
      mask += "1";
      hasReorderable = true;
    } else {
      mask += "0";
    }
  }
  return hasReorderable ? mask : "";
}

function reorderableEnvironmentIdsForMask(
  ordered: ReadonlyArray<LayoutInput["threads"][number]>,
  mask: string,
): ReadonlySet<EnvironmentId> {
  if (mask.length === 0) return EMPTY_ENVIRONMENT_IDS;
  const ids = new Set<EnvironmentId>();
  for (let index = 0; index < ordered.length; index += 1) {
    const thread = ordered[index];
    if (thread !== undefined && mask[index] === "1") {
      ids.add(thread.environmentId);
    }
  }
  return ids;
}

function visibleReorderSupportMask(
  items: ReadonlyArray<ThreadListItem>,
  pinReorderEnvironmentIds: ReadonlySet<EnvironmentId>,
  activeReorderEnvironmentIds: ReadonlySet<EnvironmentId>,
  workingShelfEnabled: boolean,
): string {
  let mask = "";
  let hasReorderable = false;
  for (const item of items) {
    const supported =
      !item.snoozed &&
      (item.pinned
        ? pinReorderEnvironmentIds.has(item.thread.environmentId)
        : !workingShelfEnabled && activeReorderEnvironmentIds.has(item.thread.environmentId));
    if (supported) {
      mask += "1";
      hasReorderable = true;
    } else {
      mask += "0";
    }
  }
  return hasReorderable ? mask : "";
}

function visibleReorderEnvironmentIdsForMask(
  items: ReadonlyArray<ThreadListItem>,
  mask: string,
): {
  readonly pinReorderEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly activeReorderEnvironmentIds: ReadonlySet<EnvironmentId>;
} {
  if (mask.length === 0) {
    return {
      pinReorderEnvironmentIds: EMPTY_ENVIRONMENT_IDS,
      activeReorderEnvironmentIds: EMPTY_ENVIRONMENT_IDS,
    };
  }
  const pinReorderEnvironmentIds = new Set<EnvironmentId>();
  const activeReorderEnvironmentIds = new Set<EnvironmentId>();
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    if (item === undefined || mask[index] !== "1") continue;
    if (item.pinned) {
      pinReorderEnvironmentIds.add(item.thread.environmentId);
    } else {
      activeReorderEnvironmentIds.add(item.thread.environmentId);
    }
  }
  return { pinReorderEnvironmentIds, activeReorderEnvironmentIds };
}

/**
 * The React Compiler drops unread dependencies, so pass the expired-grace version through
 * this call to keep inbox updates tied to its subscription.
 */
function observeInbox(
  threads: Parameters<typeof threadListInboxReturns.observe>[0],
  _expiredGraceVersion: number,
) {
  return threadListInboxReturns.observe(threads);
}

/**
 * Shelf callbacks prevent compiler caching across the whole derivation, so each stage keeps
 * its own memo boundary to preserve the list's identity during unrelated navigation renders.
 */
export function useThreadList(input: {
  readonly threads: LayoutInput["threads"];
  readonly pendingTasks: ReadonlyArray<PendingNewTask>;
  readonly environmentId: EnvironmentId | null;
  readonly projectRefs: LayoutInput["projectRefs"];
  readonly searchQuery: string;
  /** Threads that match the search by content, keyed like `threadSearchMatchKey`. */
  readonly searchMatches: ThreadListMessageMatches;
  readonly projectTitleByKey?: LayoutInput["projectTitleByKey"];
  readonly environmentLabelById?: LayoutInput["environmentLabelById"];
  readonly settlementEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly pinReorderEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly activeReorderEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly queuedThreadKeys: ReadonlySet<string>;
  readonly settledLimit: number;
  readonly now: string;
  readonly pendingOrder: LayoutInput["pendingOrder"];
  readonly shelfPreferencesLoaded: boolean;
  readonly toggledGroupKeys?: ReadonlySet<string>;
  readonly workingShelfEnabled: boolean;
  readonly workingShelfExpanded: boolean;
  readonly projectFolders?: ThreadListProjectFolders | null;
  readonly snoozedShelfExpanded: boolean;
  readonly settledShelfExpanded: boolean;
  readonly selectedThreadKey: string | null;
  readonly age?: ThreadAge;
  readonly hot?: boolean;
  readonly prioritizeFollowUp?: boolean;
  readonly guestThreadKeys?: LayoutInput["guestThreadKeys"];
  readonly projectGroups?: Parameters<typeof groupThreadListItemsByProject>[1];
}) {
  // Rows hold resolved text, so two builds of an unchanged row compare equal; a language switch rebuilds them.
  const messages = useMessages();
  const hiddenProjectKeys = useHiddenProjectKeys();
  const projectOrder = useProjectPickerOrder();
  const projectGroups = useMemo(
    () => orderProjectScopes(input.projectGroups ?? [], projectOrder),
    [input.projectGroups, projectOrder],
  );
  const { guestThreadKeys } = input;
  const visibleThreads = useMemo(
    () =>
      hiddenProjectKeys.size === 0
        ? input.threads
        : input.threads.filter(
            (thread) =>
              !hiddenProjectKeys.has(scopedProjectKey(thread.environmentId, thread.projectId)) ||
              // T4: a Direction tab lists its groups whole, even from a hidden project.
              guestThreadKeys?.has(`${thread.environmentId}:${thread.id}`) === true,
          ),
    [input.threads, hiddenProjectKeys, guestThreadKeys],
  );
  const threads = useThreadInputMarkers(visibleThreads);
  const visibleProjectRefs = useMemo(
    () =>
      hiddenProjectKeys.size === 0
        ? input.projectRefs
        : (
            input.projectRefs ??
            input.projectGroups?.flatMap((group) => group.projectRefs) ??
            []
          ).filter(
            (ref) => !hiddenProjectKeys.has(scopedProjectKey(ref.environmentId, ref.projectId)),
          ),
    [input.projectRefs, input.projectGroups, hiddenProjectKeys],
  );
  const hot = input.hot === true;
  const effectiveAge = hot ? "all" : (input.age ?? "all");
  const ageFiltered = effectiveAge !== "all";
  const groupByProject =
    (ageFiltered || hot) && input.projectRefs == null && input.projectGroups !== undefined;
  // HOT and the age filter have T4's own project headings. T3's folders, once turned on in
  // Settings, replace the follow-up order everywhere else.
  const projectFolders = ageFiltered || hot ? null : (input.projectFolders ?? null);
  const prioritizeFollowUp = input.prioritizeFollowUp === true && projectFolders === null;
  const workingShelfEnabled = !prioritizeFollowUp && !ageFiltered && input.workingShelfEnabled;
  const ageCandidates = useMemo(() => {
    if (!ageFiltered) return threads;
    const projectKeys =
      input.projectRefs == null
        ? null
        : new Set(
            input.projectRefs.map((ref) => scopedProjectKey(ref.environmentId, ref.projectId)),
          );
    return threads.filter(
      (thread) =>
        thread.archivedAt === null &&
        (input.environmentId === null || thread.environmentId === input.environmentId) &&
        (projectKeys === null ||
          projectKeys.has(scopedProjectKey(thread.environmentId, thread.projectId))),
    );
  }, [threads, ageFiltered, input.environmentId, input.projectRefs]);
  const ageFilter = useThreadAgeFilter(
    ageCandidates,
    effectiveAge,
    input.pendingTasks.map((task) => task.createdAt),
  );
  const activeReorderDisabled = workingShelfEnabled || projectFolders !== null;
  const layoutTime = useMemo(
    () => threadListLayoutTime({ threads, now: input.now, searchQuery: input.searchQuery }),
    [threads, input.now, input.searchQuery],
  );
  // A thread can stop working when the threads change, or when its exit grace expires.
  const inboxVersion = useSyncExternalStore(
    threadListInboxReturns.subscribe,
    threadListInboxReturns.getSnapshot,
  );
  const inbox = useMemo(
    () =>
      observeInbox(workingShelfEnabled && projectFolders === null ? threads : null, inboxVersion),
    [threads, workingShelfEnabled, projectFolders, inboxVersion],
  );
  // Section order does not depend on reorder permissions, so host readiness updates skip re-sorting.
  const orderedReorderSections = useMemo(
    () => ({
      pinned: prioritizeFollowUp
        ? []
        : getThreadListOrderedSection({
            threads,
            section: "pinned",
            pendingOrder: input.pendingOrder,
            now: layoutTime,
            queuedThreadKeys: input.queuedThreadKeys,
          }),
      active:
        prioritizeFollowUp || activeReorderDisabled
          ? []
          : getThreadListOrderedSection({
              threads,
              section: "active",
              pendingOrder: input.pendingOrder,
              now: layoutTime,
              queuedThreadKeys: input.queuedThreadKeys,
            }),
    }),
    [
      threads,
      input.pendingOrder,
      layoutTime,
      input.queuedThreadKeys,
      activeReorderDisabled,
      prioritizeFollowUp,
    ],
  );
  const pinnedReorderMask =
    input.pendingOrder != null
      ? ""
      : reorderableSectionMask(orderedReorderSections.pinned, input.pinReorderEnvironmentIds);
  const activeReorderMask =
    input.pendingOrder != null || activeReorderDisabled
      ? ""
      : reorderableSectionMask(orderedReorderSections.active, input.activeReorderEnvironmentIds);
  // Compute move availability per section; per-row planning is quadratic.
  const moveAvailability = useMemo(() => {
    const sectionAvailability = (
      section: "pinned" | "active",
      ordered: ReadonlyArray<LayoutInput["threads"][number]>,
      reorderMask: string,
    ) =>
      ordered.length === 0
        ? []
        : computeThreadMoveAvailability({
            allThreads: threads,
            section,
            pendingOrder: input.pendingOrder,
            reorderableEnvironmentIds: reorderableEnvironmentIdsForMask(ordered, reorderMask),
            ordered,
          });
    return new Map([
      ...sectionAvailability("pinned", orderedReorderSections.pinned, pinnedReorderMask),
      ...(activeReorderDisabled
        ? []
        : sectionAvailability("active", orderedReorderSections.active, activeReorderMask)),
    ]);
  }, [
    threads,
    input.pendingOrder,
    orderedReorderSections,
    pinnedReorderMask,
    activeReorderMask,
    activeReorderDisabled,
  ]);
  // Older settled threads load in pages; the shelf lists them only as far as they are loaded.
  const scopes = useMemo(
    () =>
      resolveOlderSettledScopes({
        environmentIds:
          input.environmentId === null
            ? [...input.settlementEnvironmentIds]
            : [input.environmentId],
        projectRefs: visibleProjectRefs,
      }),
    [input.environmentId, visibleProjectRefs, input.settlementEnvironmentIds],
  );
  // HOT keeps recently opened or active threads; re-render when the next one expires.
  const minuteMs = useNowMinuteMs();
  const hotExpiryMs = useNowAfter(hot ? nextHotRecentExpiry(threads, minuteMs) : null);
  const hotRecentSinceMs = hot ? Math.max(minuteMs, hotExpiryMs) - HOT_RECENT_MS : undefined;
  const olderSettledShelf = useOlderSettledShelf({
    scopes,
    expanded: ageFiltered || hot || input.settledShelfExpanded,
    // A search lists only matches and HOT lists no settled thread, so either would page forever;
    // loaded pages stay.
    visibleCount: !hot && input.searchQuery.trim().length === 0 ? input.settledLimit : 0,
  });
  const { isListed, unloadedCount } = olderSettledShelf;
  const layoutInput = useMemo(
    (): ThreadListLayoutInput => ({
      prioritizeFollowUp,
      hot,
      hotRecentSinceMs,
      guestThreadKeys: input.guestThreadKeys,
      pendingOrder: input.pendingOrder,
      threads: threads.filter((thread) => thread.archivedAt === null),
      environmentId: input.environmentId,
      projectRefs: input.projectRefs,
      searchQuery: input.searchQuery,
      messageMatches: input.searchMatches,
      ...(input.projectTitleByKey === undefined
        ? {}
        : { projectTitleByKey: input.projectTitleByKey }),
      ...(input.environmentLabelById === undefined
        ? {}
        : { environmentLabelById: input.environmentLabelById }),
      queuedThreadKeys: input.queuedThreadKeys,
      settledLimit: input.settledLimit,
      now: layoutTime,
      workingShelfEnabled,
      workingShelfExpanded: input.workingShelfExpanded,
      projectFolders,
      inboxReturnAt: inbox.returnedAt,
      isWorking: inbox.isWorking,
      snoozedShelfExpanded: input.snoozedShelfExpanded,
      settledShelfExpanded: input.settledShelfExpanded,
      selectedThreadKey: input.selectedThreadKey,
      toggledGroupKeys: input.toggledGroupKeys,
      isListedSettled: isListed,
      unloadedSettledCount: unloadedCount(
        threads.filter(
          (thread) =>
            thread.archivedAt === null &&
            scopes.some(
              (scope) =>
                scope.environmentId === thread.environmentId &&
                (scope.projectIds === null || scope.projectIds.includes(thread.projectId)),
            ),
        ),
      ),
    }),
    [
      prioritizeFollowUp,
      hot,
      hotRecentSinceMs,
      input.guestThreadKeys,
      input.pendingOrder,
      threads,
      input.environmentId,
      input.projectRefs,
      input.searchQuery,
      input.searchMatches,
      input.projectTitleByKey,
      input.environmentLabelById,
      input.queuedThreadKeys,
      input.settledLimit,
      layoutTime,
      workingShelfEnabled,
      input.workingShelfExpanded,
      projectFolders,
      inbox.returnedAt,
      inbox.isWorking,
      input.snoozedShelfExpanded,
      input.settledShelfExpanded,
      input.selectedThreadKey,
      input.toggledGroupKeys,
      isListed,
      unloadedCount,
      scopes,
    ],
  );
  const layout = useMemo(
    () =>
      buildThreadListLayout(
        ageFiltered
          ? {
              ...layoutInput,
              threads: ageFilter.threads,
              // Unloaded rows have not been checked for replies; do not count them as matches.
              unloadedSettledCount: 0,
            }
          : layoutInput,
      ),
    [ageFiltered, layoutInput, ageFilter.threads],
  );
  // Fill the filtered list, even when a full page contains mostly old messages.
  // Wait for message dates before deciding that another page is needed.
  const olderSettledFailed = useOlderSettledShelfGrowth(
    ageFilter.pending || ageFilter.failed
      ? { ...olderSettledShelf, visibleCount: 0 }
      : olderSettledShelf,
    layout.listedSettledThreads,
  );
  const contentOnlyThreadKeys = useKeySet([...layout.contentOnlyThreadKeys].sort().join("\n"));
  const pendingTasks = useMemo(() => {
    const scopedProjectKeys =
      input.projectRefs == null
        ? null
        : new Set(
            input.projectRefs.map((ref) => scopedProjectKey(ref.environmentId, ref.projectId)),
          );
    const searchQuery = foldSearchText(input.searchQuery.trim());
    return input.pendingTasks.filter(
      (pendingTask) =>
        !hiddenProjectKeys.has(
          scopedProjectKey(pendingTask.environmentId, pendingTask.projectId),
        ) &&
        (input.environmentId === null || pendingTask.environmentId === input.environmentId) &&
        (ageFilter.cutoff === null ||
          (!ageFilter.older &&
            ageFilter.basis === "conversation_activity" &&
            Date.parse(pendingTask.createdAt) > ageFilter.cutoff)) &&
        (scopedProjectKeys === null ||
          scopedProjectKeys.has(
            scopedProjectKey(pendingTask.environmentId, pendingTask.projectId),
          )) &&
        (searchQuery.length === 0 || foldSearchText(pendingTask.title).includes(searchQuery)),
    );
  }, [
    hiddenProjectKeys,
    input.projectRefs,
    input.searchQuery,
    input.pendingTasks,
    input.environmentId,
    ageFilter.cutoff,
    ageFilter.basis,
    ageFilter.older,
  ]);
  const visibleReorderMask = visibleReorderSupportMask(
    layout.items,
    input.pinReorderEnvironmentIds,
    input.activeReorderEnvironmentIds,
    activeReorderDisabled,
  );
  const ungroupedItems = useMemo(() => {
    const visibleReorderEnvironmentIds = visibleReorderEnvironmentIdsForMask(
      layout.items,
      visibleReorderMask,
    );
    const rows = buildThreadListRowItems({
      items: layout.items,
      pendingTasks,
      projectFolders: layout.projectFolders,
      workingCount: layout.workingCount,
      workingShelfExpanded: input.workingShelfExpanded,
      workingShelfHeaderIndex: layout.workingShelfHeaderIndex,
      snoozedCount: layout.snoozedCount,
      snoozedShelfExpanded: input.snoozedShelfExpanded,
      snoozedShelfHeaderIndex: layout.snoozedShelfHeaderIndex,
      settledCount: layout.settledCount,
      settledShelfExpanded: input.settledShelfExpanded,
      settledShelfHeaderIndex: layout.settledShelfHeaderIndex,
      snoozeLabelNow: threadListMinute(input.now),
      pinReorderEnvironmentIds: visibleReorderEnvironmentIds.pinReorderEnvironmentIds,
      activeReorderEnvironmentIds: visibleReorderEnvironmentIds.activeReorderEnvironmentIds,
      workingShelfEnabled: activeReorderDisabled,
      queuedThreadKeys: input.queuedThreadKeys,
      moveAvailability,
      shelfPreferencesLoading: !input.shelfPreferencesLoaded,
      groupHeadings: layout.groupHeadings,
      resolve: messages,
    });
    return withStatusTimeLabels(rows, messages);
  }, [
    layout,
    pendingTasks,
    input.workingShelfExpanded,
    input.snoozedShelfExpanded,
    input.settledShelfExpanded,
    input.now,
    visibleReorderMask,
    activeReorderDisabled,
    input.queuedThreadKeys,
    moveAvailability,
    input.shelfPreferencesLoaded,
    messages,
  ]);
  const allItems = useMemo((): ReadonlyArray<ThreadListRowItem> => {
    const orderedItems = prioritizeFollowUp
      ? sortFollowUpListItems(ungroupedItems)
      : ungroupedItems;
    if (!groupByProject) return orderedItems;
    const shelfIndex = orderedItems.findIndex(
      (item) => item.type === "list-snoozed-shelf" || item.type === "list-settled-shelf",
    );
    return [
      ...groupThreadListItemsByProject(
        shelfIndex < 0 ? orderedItems : orderedItems.slice(0, shelfIndex),
        projectGroups,
        prioritizeFollowUp || projectOrder.length > 0,
        messages,
      ),
      ...(shelfIndex < 0 ? [] : orderedItems.slice(shelfIndex)),
    ];
  }, [prioritizeFollowUp, groupByProject, ungroupedItems, projectGroups, projectOrder, messages]);
  const collapsedProjectGroups = useAtomValue(collapsedProjectGroupsAtom);
  const setCollapsedProjectGroups = useAtomSet(collapsedProjectGroupsAtom);
  const items = useMemo(
    () => collapseThreadListProjectGroups(allItems, collapsedProjectGroups),
    [allItems, collapsedProjectGroups],
  );
  const toggleProjectGroup = (key: string) => {
    setCollapsedProjectGroups((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  };
  const expandProjectGroup = (key: string) => {
    setCollapsedProjectGroups((current) => {
      if (!current.has(key)) return current;
      const next = new Set(current);
      next.delete(key);
      return next;
    });
  };
  return {
    layout,
    items,
    allItems,
    toggleProjectGroup,
    expandProjectGroup,
    projectGrouped: groupByProject,
    contentOnlyThreadKeys,
    olderSettledShelf,
    olderSettledFailed,
    ageFilter,
    // HOT lists no settled thread, so older ones could add nothing to it.
    hasUncheckedOlderThreads:
      ageFiltered &&
      !hot &&
      [...olderSettledShelf.environments.values()].some(
        ({ older, pages }) => older !== null && pages.frontier !== null,
      ),
  };
}

const EMPTY_PROJECT_SCOPES: ReadonlyMap<string, HomeProjectScope> = new Map();

export function useThreadListProjectFolders(input: {
  readonly enabled: boolean;
  readonly projectScopes: ReadonlyArray<HomeProjectScope>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly filterScope: HomeProjectScope | null;
  readonly collapsedKeys: ReadonlySet<string>;
  readonly selectedThreadKey: string | null;
}) {
  const { enabled, projectScopes, threads, filterScope, collapsedKeys, selectedThreadKey } = input;
  const [showAllKeys, setShowAllKeys] = useState<ReadonlySet<string>>(() => new Set());
  const scopeByKey = useMemo(() => {
    if (!enabled) return EMPTY_PROJECT_SCOPES;
    const scopes = filterScope !== null ? [filterScope] : projectScopes;
    return new Map(scopes.map((scope) => [scope.key, scope] as const));
  }, [enabled, projectScopes, filterScope]);
  const projectFolders = useMemo((): ThreadListProjectFolders | null => {
    if (!enabled) return null;
    const scopes = buildBoringProjectFolderScopes({ projectScopes, threads, filterScope });
    return {
      groups: toProjectFolderGroups(scopes, filterScope !== null),
      collapsedKeys,
      showAllKeys,
    };
  }, [enabled, projectScopes, threads, filterScope, collapsedKeys, showAllKeys]);
  const selectedThread =
    selectedThreadKey === null
      ? undefined
      : threads.find((t) => scopedThreadKey(t.environmentId, t.id) === selectedThreadKey);
  const preferredProjectRef = selectedThread
    ? { environmentId: selectedThread.environmentId, projectId: selectedThread.projectId }
    : null;
  const toggleShowAll = (folderKey: string) =>
    setShowAllKeys((current) => {
      const next = new Set(current);
      if (!next.delete(folderKey)) next.add(folderKey);
      return next;
    });
  return {
    projectFolders,
    scopeByKey,
    preferredProjectKey: preferredProjectRef
      ? scopedProjectKey(preferredProjectRef.environmentId, preferredProjectRef.projectId)
      : null,
    toggleShowAll,
    resolveNewThreadProject: (
      scope: HomeProjectScope,
      canOperate: (environmentId: EnvironmentId) => boolean,
    ): EnvironmentProject | undefined =>
      resolveProjectFolderNewThreadProject({ scope, preferredProjectRef, canOperate }),
  };
}
