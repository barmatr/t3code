import { useAtomValue } from "@effect/atom-react";
import { resolveScratchProjectScopeKey } from "@t3tools/client-runtime/state/project-grouping";
import { useMessages } from "gt-react-native";
import { useMemo } from "react";

import { scopedProjectKey } from "../../lib/scopedEntities";
import { useProjects } from "../../state/entities";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import { useHiddenProjectKeys, useProjectPickerScopes } from "../../state/project-visibility";
import { useWorkspaceState } from "../../state/workspace";
import { DIRECTION_PROJECTS, isHomeTabProject, type DirectionTab } from "./agents-project";
import { homeListFilterEnvironments } from "./home-list-filter-menu";
import { useHomeListOptions } from "./home-list-options";
import { buildHomeProjectScopes } from "./homeThreadList";

/** The list's saved filters with the environments and projects they offer, in the user's order. */
export function useHomeProjectFilter(direction?: DirectionTab) {
  const m = useMessages();
  const directionProject = direction === undefined ? null : DIRECTION_PROJECTS[direction];
  const allProjects = useProjects();
  const hiddenProjectKeys = useHiddenProjectKeys();
  const projects = allProjects.filter(
    (project) =>
      isHomeTabProject(
        { environmentId: project.environmentId, projectId: project.id },
        direction,
      ) && !hiddenProjectKeys.has(scopedProjectKey(project.environmentId, project.id)),
  );
  const { environments: workspaceEnvironments } = useWorkspaceState();
  const machines = useAtomValue(
    threadListEnvironmentsAtom,
    (state) => state.machineByEnvironmentId,
  );
  const environments = homeListFilterEnvironments(workspaceEnvironments, machines).filter(
    (environment) =>
      directionProject === null || environment.environmentId === directionProject.environmentId,
  );
  const availableEnvironmentIds = useMemo(
    () => new Set(environments.map((environment) => environment.environmentId)),
    [environments],
  );
  const list = useHomeListOptions(availableEnvironmentIds);
  const selectedEnvironmentId =
    directionProject?.environmentId ?? list.options.selectedEnvironmentId;
  const projectGroupingMode =
    directionProject === null ? list.options.projectGroupingMode : "separate";
  // A legacy per-environment scratch key resolves here on every render; the stored
  // value is only rewritten when the user picks a filter.
  const resolvedProjectKey = resolveScratchProjectScopeKey(
    list.options.selectedProjectKey,
    projects,
    {
      sidebarProjectGroupingMode: list.options.projectGroupingMode,
      sidebarProjectGroupingOverrides: {},
    },
  );
  const projectScopes = buildHomeProjectScopes(
    { projects, environmentId: selectedEnvironmentId, projectGroupingMode },
    m,
  );
  const scopes = useProjectPickerScopes(projectScopes);
  const selectedProjectKey =
    directionProject !== null
      ? scopedProjectKey(directionProject.environmentId, directionProject.projectId)
      : scopes.some((scope) => scope.key === resolvedProjectKey)
        ? resolvedProjectKey
        : null;
  return {
    ...list,
    allProjects,
    projects,
    environments,
    projectScopes,
    scopes,
    selectedEnvironmentId,
    selectedProjectKey,
    projectGroupingMode,
  } as const;
}
