import { useAtomValue } from "@effect/atom-react";
import { uuidv4 } from "../../lib/uuid";
import { use, useEffect } from "react";
import { NativePrimaryColumnContext } from "../../native/v5-workspace-context";
import { useNavigation } from "@react-navigation/native";
import { useMemo, useState } from "react";
import { Keyboard, Platform, View } from "react-native";
import { useGT, useMessages } from "gt-react-native";

import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { resolveScratchProjectScopeKey } from "@t3tools/client-runtime/state/project-grouping";
import {
  enterThreadSelection,
  exitThreadSelection,
  IDLE_THREAD_SELECTION,
  type ThreadSelectionState,
} from "@t3tools/client-runtime/state/thread-selection";
import { useRememberThreadSearch } from "./useThreadSearchHistory";

import { useProjects } from "../../state/entities";
import { readNewThreadProject } from "../../state/new-thread-project";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import {
  searchThreadShellsAtom,
  steadyNavigationThreadShellsAtom,
  useThreadListOnScreen,
} from "../../state/threads";
import { useLaunchingThreads, usePendingNewTasks } from "../../state/use-pending-new-tasks";
import { useWorkspaceState } from "../../state/workspace";
import {
  useAdaptiveWorkspaceLayout,
  useWorkspacePaneState,
} from "../layout/AdaptiveWorkspaceLayout";
import { reviewPrompt } from "../app-store/reviewPrompt";
import { HomeScreen } from "./HomeScreen";
import { useHomeListOptions } from "./home-list-options";
import {
  runWhenHomeCovered,
  useAtomValueWhileVisible,
  useHomeRouteVisible,
} from "./home-route-visibility";
import { buildHomeProjectScopes } from "./homeThreadList";
import { usePendingTaskListActions } from "./usePendingTaskListActions";
import { useThreadListActions } from "./useThreadListActions";
import {
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
} from "../layout/workspace/WorkspaceTabsContext";
import { openSettings } from "../settings/settings-navigation";
import { useSelectWorkspaceTab } from "../layout/workspace/useSelectWorkspaceTab";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { WorkspaceListEmptyDetail } from "../layout/workspace/WorkspaceListEmptyDetail";
import { WorkspaceListHeader } from "../layout/workspace/WorkspaceListHeader";
import { buildHomeListFilterMenuItems, homeListFilterEnvironments } from "./home-list-filter-menu";
import {
  DIRECTION_PROJECTS,
  isHomeTabProject,
  resolveAgentsProject,
  type DirectionTab,
} from "./agents-project";
import { scopedProjectKey } from "../../lib/scopedEntities";
import { useHiddenProjectKeys, useProjectPickerScopes } from "../../state/project-visibility";
import { EmptyState } from "../../components/ui/EmptyState";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { ThreadListFlameContext } from "../threads/thread-temperature-marker";

/** T4: `direction` renders one Direction tab, a fixed list of that project's threads. */
export function HomeRouteScreen(props: {
  readonly direction?: DirectionTab;
  readonly sidebar?: boolean;
}) {
  const agents = props.direction !== undefined;
  const directionProject = DIRECTION_PROJECTS[props.direction ?? "pullRequests"];
  const gt = useGT();
  const m = useMessages();
  const nativePrimaryColumn = use(NativePrimaryColumnContext);
  const { layout, setPrimarySidebarSearchQuery, startNewTask } = useAdaptiveWorkspaceLayout();
  const { primarySidebarSearchQuery } = useWorkspacePaneState();
  const selectDetail = useSelectWorkspaceDetail();
  const allProjects = useProjects();
  const hiddenProjectKeys = useHiddenProjectKeys();
  const agentsProject = resolveAgentsProject(allProjects, props.direction);
  const projects = allProjects.filter(
    (project) =>
      isHomeTabProject(
        { environmentId: project.environmentId, projectId: project.id },
        props.direction,
      ) && !hiddenProjectKeys.has(scopedProjectKey(project.environmentId, project.id)),
  );
  // Stop rebuilding the streaming thread list while Thread covers Home.
  const visible = useHomeRouteVisible();
  // Split views keep the thread open beside the list, so nothing marks the end of reading it.
  const listAlone = visible && !layout.usesSplitView;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the store for its rating sheet when a finished thread closes, and drops the ask if the list is covered first
  useEffect(() => (listAlone ? reviewPrompt.threadListShown() : undefined), [listAlone]);
  const workspaceTab = props.direction ?? "threads";
  const tabState = useWorkspaceTabsSelector((state) => state.tabs[workspaceTab]);
  const [localSearchQuery, setLocalSearchQuery] = useState("");
  const [androidSearchActive, setAndroidSearchActive] = useState(false);
  const searchQuery =
    Platform.OS === "android" && !agents
      ? primarySidebarSearchQuery
      : (tabState?.query ?? localSearchQuery);
  const searchActive =
    Platform.OS === "android" ? androidSearchActive : tabState?.searchMode === "active";
  // From the query, not its setters, which the native search bar and recents bypass. Results
  // read live rows, so the held list is off screen and catches up meanwhile.
  const searching = searchQuery.trim().length > 0;
  useThreadListOnScreen(
    visible && !searching && (!layout.usesSplitView || Boolean(nativePrimaryColumn)),
  );
  const threads = useLaunchingThreads(
    useAtomValueWhileVisible(
      searching ? searchThreadShellsAtom : steadyNavigationThreadShellsAtom,
      visible,
    ),
  ).filter((thread) => isHomeTabProject(thread, props.direction));
  const { environments: workspaceEnvironments, state: catalogState } = useWorkspaceState();
  const navigation = useNavigation();
  const selectTab = useSelectWorkspaceTab();
  const workspace = useWorkspaceTabControls();
  const [selection, setSelection] = useState<ThreadSelectionState>(IDLE_THREAD_SELECTION);
  const [hasSelectableThreads, setHasSelectableThreads] = useState(false);
  const setSearchQuery = (query: string) => {
    if (Platform.OS === "android" && !agents) setPrimarySidebarSearchQuery(query);
    else if (workspace) workspace.dispatch({ type: "query", query, tab: workspaceTab });
    else setLocalSearchQuery(query);
  };
  const rememberQuery = useRememberThreadSearch();
  // Split layouts keep the query; only the stacked layout opens the thread over the list.
  // Android's search field keeps its own open state, which a cleared query would leave open.
  const clearsSearchOnOpen = Platform.OS !== "android" && !layout.usesSplitView;
  const selectThreadRoute = (params: ReactNavigation.RootParamList["Thread"]) => {
    rememberQuery(searchQuery);
    if (searchQuery !== "" && clearsSearchOnOpen && workspace)
      runWhenHomeCovered(() => workspace.cancelSearch(workspaceTab));
    // Beside the list, the search keyboard would keep covering the end of the opened thread.
    if (searchQuery !== "" && layout.usesSplitView) Keyboard.dismiss();
    selectDetail({ name: "Thread", params });
  };
  const handleSelectThread = (thread: EnvironmentThreadShell) =>
    selectThreadRoute({ environmentId: String(thread.environmentId), threadId: String(thread.id) });
  const handleNewThreadOnBranch = (thread: EnvironmentThreadShell) => {
    selectThreadRoute({
      draft: {
        requestId: uuidv4(),
        environmentId: String(thread.environmentId),
        projectId: String(thread.projectId),
        branch: thread.branch,
        worktreePath: thread.worktreePath,
      },
    });
  };

  const threadListActions = useThreadListActions();
  const {
    archiveThread,
    confirmDeleteThread,
    settleThread,
    snoozeThread,
    unsnoozeThread,
    pinThread,
    unpinThread,
    setThreadAutoSettle,
    moveThread,
    renameThread,
    regenerateThreadTitle,
    unsettleThread,
  } = threadListActions;
  const pendingTasks = usePendingNewTasks().filter((task) =>
    isHomeTabProject(task, props.direction),
  );
  const { openPendingTask, confirmDeletePendingTask } =
    usePendingTaskListActions(selectThreadRoute);
  const machines = useAtomValue(
    threadListEnvironmentsAtom,
    (state) => state.machineByEnvironmentId,
  );
  const environments = homeListFilterEnvironments(workspaceEnvironments, machines).filter(
    (environment) => !agents || environment.environmentId === directionProject.environmentId,
  );
  const availableEnvironmentIds = useMemo(
    () => new Set(environments.map((environment) => environment.environmentId)),
    [environments],
  );
  const {
    options: listOptions,
    setSelectedEnvironmentId,
    setSelectedProjectKey,
    setSelectedAge,
    setHot,
    setAgentsHot,
  } = useHomeListOptions(availableEnvironmentIds);
  const hot = agents ? listOptions.agentsHot : listOptions.hot;
  const onHotChange = agents ? setAgentsHot : setHot;
  const selectedEnvironmentId = agents
    ? directionProject.environmentId
    : listOptions.selectedEnvironmentId;
  const projectGroupingMode = agents ? "separate" : listOptions.projectGroupingMode;
  const selectedAge = agents ? "all" : listOptions.selectedAge;
  // A legacy per-environment scratch key resolves here on every render; the stored
  // value is only rewritten when the user picks a filter.
  const resolvedProjectKey = resolveScratchProjectScopeKey(
    listOptions.selectedProjectKey,
    projects,
    {
      sidebarProjectGroupingMode: listOptions.projectGroupingMode,
      sidebarProjectGroupingOverrides: {},
    },
  );
  const projectFilterOptions = useProjectPickerScopes(
    buildHomeProjectScopes(
      {
        projects,
        environmentId: selectedEnvironmentId,
        projectGroupingMode,
      },
      m,
    ),
  ).map((scope) => ({
    key: scope.key,
    label: scope.title,
  }));
  const selectedProjectKey = agents
    ? scopedProjectKey(directionProject.environmentId, directionProject.projectId)
    : projectFilterOptions.some((project) => project.key === resolvedProjectKey)
      ? resolvedProjectKey
      : null;
  const selectionResetKey = `${selectedEnvironmentId ?? "all"}:${selectedProjectKey ?? "all"}:${selectedAge}:${hot}:${searchQuery.trim()}`;
  const [lastSelectionResetKey, setLastSelectionResetKey] = useState(selectionResetKey);
  const resetSelection = lastSelectionResetKey !== selectionResetKey;
  if (resetSelection) {
    setLastSelectionResetKey(selectionResetKey);
  }
  const effectiveSelection =
    (resetSelection || !visible) && selection.active ? exitThreadSelection() : selection;
  if (effectiveSelection !== selection) {
    setSelection(effectiveSelection);
  }

  if (layout.usesSplitView && !nativePrimaryColumn && !props.sidebar) {
    return (
      <WorkspaceListEmptyDetail
        tab={workspaceTab}
        hasConnections={catalogState.hasConnections}
        onAddConnection={() => openSettings(navigation, "SettingsEnvironmentNew")}
        onStartNewTask={startNewTask}
      />
    );
  }

  return (
    <>
      <WorkspaceListHeader
        accessibilityLabel={
          agents
            ? gt`${{ product: "T4 Mobile" }}, Agents`
            : gt`${{ product: "T4 Mobile" }}, Threads`
        }
        workspaceTab={workspaceTab}
        hot={hot}
        onHotChange={onHotChange}
        onOpenEnvironments={() => openSettings(navigation, "SettingsEnvironments")}
        search={{
          value: searchQuery,
          onChangeText: setSearchQuery,
          onActiveChange: setAndroidSearchActive,
          placeholder: agents
            ? gt`Search agents`
            : gt({ context: "search field placeholder" })`Search`,
          accessibilityLabel: agents ? gt`Search agents` : gt`Search threads`,
        }}
        filter={{
          customized:
            !agents &&
            (selectedEnvironmentId !== null ||
              selectedProjectKey !== null ||
              selectedAge !== "all"),
          // The Agents list has a fixed scope: no environment, project or age filter.
          items: agents
            ? []
            : buildHomeListFilterMenuItems(
                {
                  environments,
                  projects: projectFilterOptions,
                  selectedEnvironmentId,
                  selectedProjectKey,
                  selectedAge,
                  hot,
                  onEnvironmentChange: setSelectedEnvironmentId,
                  onProjectChange: setSelectedProjectKey,
                  onAgeChange: setSelectedAge,
                  ...(hasSelectableThreads && !effectiveSelection.active
                    ? { onSelectThreads: () => setSelection(enterThreadSelection()) }
                    : {}),
                },
                m,
              ),
        }}
      />

      {agents && !agentsProject ? (
        <ScreenContent>
          <View className="flex-1 justify-center px-8">
            <EmptyState
              title={gt`${{ project: directionProject.title }} is unavailable`}
              detail={gt`Connect the MacBook hosting ${{ project: directionProject.title }} to find your agents.`}
              actionLabel={gt`Connections`}
              onAction={() => openSettings(navigation, "SettingsEnvironments")}
            />
          </View>
        </ScreenContent>
      ) : (
        <ThreadListFlameContext value={{ listKey: `home:${workspaceTab}`, visible }}>
          <HomeScreen
            bulkActions={threadListActions}
            fixedScope={agents ? directionProject.title : undefined}
            workspaceTab={workspaceTab}
            visible={visible}
            catalogState={catalogState}
            environments={environments}
            onAddConnection={() => openSettings(navigation, "SettingsEnvironmentNew")}
            onArchiveThread={archiveThread}
            onDeleteThread={confirmDeleteThread}
            onSettleThread={settleThread}
            onSnoozeThread={snoozeThread}
            onUnsnoozeThread={unsnoozeThread}
            onUnsettleThread={unsettleThread}
            onPinThread={pinThread}
            onUnpinThread={unpinThread}
            onSetThreadAutoSettle={setThreadAutoSettle}
            onMoveThread={moveThread}
            onRenameThread={renameThread}
            onRegenerateThreadTitle={regenerateThreadTitle}
            onEnvironmentChange={setSelectedEnvironmentId}
            onProjectChange={setSelectedProjectKey}
            onAgeChange={setSelectedAge}
            onOpenSettings={() => selectTab("settings")}
            onSearchQueryChange={setSearchQuery}
            onSelectThread={handleSelectThread}
            onOpenThread={selectThreadRoute}
            onSelectionChange={setSelection}
            onHasSelectableThreadsChange={setHasSelectableThreads}
            searchActive={searchActive}
            selection={effectiveSelection}
            onSelectPendingTask={openPendingTask}
            onDeletePendingTask={confirmDeletePendingTask}
            onNewThreadOnBranch={handleNewThreadOnBranch}
            onNewThreadInProject={(folderProject) => {
              const project = readNewThreadProject(folderProject);
              selectThreadRoute({
                draft: {
                  requestId: uuidv4(),
                  environmentId: String(project.environmentId),
                  projectId: String(project.id),
                  title: project.title,
                },
              });
            }}
            onStartNewTask={startNewTask}
            pendingTasks={pendingTasks}
            projectGroupingMode={projectGroupingMode}
            projects={projects}
            projectSortOrder={listOptions.projectSortOrder}
            searchQuery={searchQuery}
            selectedEnvironmentId={selectedEnvironmentId}
            selectedProjectKey={selectedProjectKey}
            hot={hot}
            onHotChange={onHotChange}
            selectedAge={selectedAge}
            threads={threads}
          />
        </ThreadListFlameContext>
      )}
    </>
  );
}
