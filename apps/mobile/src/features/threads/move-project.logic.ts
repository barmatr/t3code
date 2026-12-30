import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";

import {
  completeProjectOrder,
  moveVisibleProjectScope,
} from "../../state/project-visibility.logic";
import { buildHomeProjectScopes } from "../home/homeThreadList";

type ScopesInput = Parameters<typeof buildHomeProjectScopes>[0];

/** The saved order after a move among `visibleKeys`, the projects on screen in their shown order. */
export function moveShownProject(input: {
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly visibleProjects: ReadonlyArray<EnvironmentProject>;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly projectGroupingMode: ScopesInput["projectGroupingMode"];
  readonly visibleKeys: readonly string[];
  readonly key: string;
  readonly to: number;
  readonly previous: readonly string[];
}): readonly string[] {
  const { projects, projectGroupingMode, key } = input;
  // The pop-up's order, with the archived projects it leaves out: the left list still shows the ones
  // that have an active thread.
  const scopesOf = (from: typeof projects, environmentId: EnvironmentId | null) => {
    const scopes = buildHomeProjectScopes({ projects: from, environmentId, projectGroupingMode });
    const isPinned = (scope: (typeof scopes)[number]) => scope.pinned && !scope.archived;
    return [...scopes.filter(isPinned), ...scopes.filter((scope) => !isPinned(scope))];
  };
  const shown = new Map(
    scopesOf(input.visibleProjects, input.selectedEnvironmentId).map((scope) => [scope.key, scope]),
  );
  const environmentIds = [...new Set(projects.map((project) => project.environmentId))];
  const isShown = (candidate: string) => shown.has(candidate);
  const dropped = input.visibleKeys.filter((candidate) => candidate !== key);
  dropped.splice(input.to, 0, key);
  return moveVisibleProjectScope(
    completeProjectOrder(
      scopesOf(projects, null),
      environmentIds.map((environmentId) => scopesOf(projects, environmentId)),
      input.previous,
    ),
    input.visibleKeys.flatMap((candidate) => shown.get(candidate) ?? []),
    key,
    // `to` counts every heading, also one whose project is not loaded.
    dropped.filter(isShown).indexOf(key),
  );
}
