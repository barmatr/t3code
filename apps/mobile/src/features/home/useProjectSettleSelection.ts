import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useMemo } from "react";

import { scopedThreadKey } from "../../lib/scopedEntities";
import type { ThreadListRowItem } from "../threads/threadListFollowUp";
import {
  checkedThreadsForSettle,
  settleGroupsByProjectHeader,
  type ProjectSettleGroup,
} from "./threadSettleSelection";

/**
 * T4 : what the open project heading can settle. Derived inside
 * HomeScreen, these were new on every render, and each new value drew every visible row again.
 */
export function useProjectSettleSelection(options: {
  readonly projectGrouped: boolean;
  readonly items: ReadonlyArray<ThreadListRowItem>;
  readonly settlementEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly projectKey: string | null;
  readonly unchecked: ReadonlySet<string>;
}) {
  const { projectGrouped, items, settlementEnvironmentIds, projectKey, unchecked } = options;
  const settleGroups = useMemo(
    () =>
      projectGrouped
        ? settleGroupsByProjectHeader(items, settlementEnvironmentIds)
        : new Map<string, ProjectSettleGroup>(),
    [projectGrouped, items, settlementEnvironmentIds],
  );
  const settleGroup = projectKey === null ? undefined : settleGroups.get(projectKey);
  return useMemo(() => {
    const selectable = settleGroup?.threads ?? [];
    return {
      settleGroups,
      settleGroup,
      selectableKeysForSettle: new Set(
        selectable.map((thread) => scopedThreadKey(thread.environmentId, thread.id)),
      ),
      checkedForSettle: checkedThreadsForSettle(selectable, unchecked),
    };
  }, [settleGroups, settleGroup, unchecked]);
}
