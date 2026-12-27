import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  type SidebarProjectGroupingMode,
  DEFAULT_SIDEBAR_PROJECT_SORT_ORDER,
} from "@t3tools/contracts/settings";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import { createContext, createElement, useContext, useState, type PropsWithChildren } from "react";

import type { ThreadListFilters } from "../../persistence/mobile-preferences";
import { saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import type { HomeProjectSortOrder } from "./homeThreadList";
import { DIRECTION_PROJECTS, DIRECTION_TABS } from "./agents-project";
import { scopedProjectKey } from "../../lib/scopedEntities";
import { migrateThreadAge, type ThreadAge } from "../../lib/thread-age";

export interface HomeListOptions {
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly selectedProjectKey: string | null;
  readonly selectedAge: ThreadAge;
  readonly hot: boolean;
  readonly agentsHot: boolean;
  readonly projectSortOrder: HomeProjectSortOrder;
}

export interface ResolvedHomeListOptions extends HomeListOptions {
  readonly projectGroupingMode: SidebarProjectGroupingMode;
}

function defaultHomeListOptions(filters?: ThreadListFilters): HomeListOptions {
  return {
    selectedEnvironmentId: filters?.environmentId ?? null,
    selectedProjectKey: DIRECTION_TABS.some(
      (tab) =>
        filters?.projectKey ===
        scopedProjectKey(DIRECTION_PROJECTS[tab].environmentId, DIRECTION_PROJECTS[tab].projectId),
    )
      ? null
      : (filters?.projectKey ?? null),
    selectedAge: migrateThreadAge(filters?.age) ?? "all",
    hot: filters?.hot ?? false,
    agentsHot: filters?.agentsHot ?? false,
    projectSortOrder:
      DEFAULT_SIDEBAR_PROJECT_SORT_ORDER === "manual"
        ? "updated_at"
        : DEFAULT_SIDEBAR_PROJECT_SORT_ORDER,
  };
}

interface HomeListOptionsContextValue {
  readonly options: HomeListOptions;
  readonly updateOptions: (patch: Partial<HomeListOptions>) => void;
  readonly projectGroupingMode: SidebarProjectGroupingMode;
}

const HomeListOptionsContext = createContext<HomeListOptionsContextValue | null>(null);

export function HomeListOptionsProvider({
  children,
  projectGroupingMode,
  savedFilters,
}: PropsWithChildren<{
  readonly projectGroupingMode: SidebarProjectGroupingMode;
  readonly savedFilters?: ThreadListFilters | undefined;
}>) {
  const registry = useContext(RegistryContext);
  const [optionsAtom] = useState(() => Atom.make(defaultHomeListOptions(savedFilters)));
  const options = useAtomValue(optionsAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  // Scope, age and HOT persist; the sort order is per session. Updates read the
  // registry, so several in one event each build on the last and save it.
  const updateOptions = (patch: Partial<HomeListOptions>) => {
    const current = registry.get(optionsAtom);
    const next = { ...current, ...patch };
    registry.set(optionsAtom, next);
    if (
      next.selectedEnvironmentId !== current.selectedEnvironmentId ||
      next.selectedProjectKey !== current.selectedProjectKey ||
      next.selectedAge !== current.selectedAge ||
      next.hot !== current.hot ||
      next.agentsHot !== current.agentsHot
    ) {
      void savePreferences({
        threadListFilters: {
          environmentId: next.selectedEnvironmentId,
          projectKey: next.selectedProjectKey,
          age: next.selectedAge,
          hot: next.hot,
          agentsHot: next.agentsHot,
        },
      });
    }
  };
  const value = { options, updateOptions, projectGroupingMode };
  return createElement(HomeListOptionsContext, { value }, children);
}

export function useHomeListOptions(availableEnvironmentIds: ReadonlySet<EnvironmentId>) {
  const shared = useContext(HomeListOptionsContext);
  const [localOptions, setLocalOptions] = useState<HomeListOptions>(defaultHomeListOptions);
  const options = shared?.options ?? localOptions;
  const updateOptions =
    shared?.updateOptions ??
    ((patch: Partial<HomeListOptions>) => setLocalOptions((current) => ({ ...current, ...patch })));
  const selectedEnvironmentId =
    options.selectedEnvironmentId !== null &&
    availableEnvironmentIds.has(options.selectedEnvironmentId)
      ? options.selectedEnvironmentId
      : null;
  const availableOptions =
    selectedEnvironmentId === options.selectedEnvironmentId
      ? options
      : { ...options, selectedEnvironmentId };
  const resolvedOptions: ResolvedHomeListOptions = {
    ...availableOptions,
    projectGroupingMode: shared?.projectGroupingMode ?? "repository",
  };

  const setSelectedEnvironmentId = (value: EnvironmentId | null) => {
    updateOptions({ selectedEnvironmentId: value });
  };
  const setSelectedProjectKey = (value: string | null) => {
    updateOptions({ selectedProjectKey: value });
  };
  const setProjectSortOrder = (value: HomeProjectSortOrder) => {
    updateOptions({ projectSortOrder: value });
  };
  const setSelectedAge = (value: ThreadAge) => {
    updateOptions({ selectedAge: value });
  };
  return {
    options: resolvedOptions,
    setSelectedEnvironmentId,
    setSelectedProjectKey,
    setHot: (hot: boolean) => updateOptions({ hot }),
    setAgentsHot: (agentsHot: boolean) => updateOptions({ agentsHot }),
    setSelectedAge,
    setProjectSortOrder,
  } as const;
}

/** Header consumers observe the same preferences without creating another filter state. */
export function useHomeHotFilter(agents = false) {
  const shared = useContext(HomeListOptionsContext);
  return {
    hot: (agents ? shared?.options.agentsHot : shared?.options.hot) ?? false,
    onChange: (hot: boolean) => shared?.updateOptions(agents ? { agentsHot: hot } : { hot }),
  };
}
