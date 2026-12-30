import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { pickableProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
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
  const { projects, projectGroupingMode } = input;
  const scopesOf = (from: typeof projects, environmentId: EnvironmentId | null) =>
    pickableProjectGroups(
      buildHomeProjectScopes({ projects: from, environmentId, projectGroupingMode }),
    );
  // Every project the user can see, also the ones with their own tab: the left list shows them.
  const shown = new Map(
    scopesOf(input.visibleProjects, input.selectedEnvironmentId).map((scope) => [scope.key, scope]),
  );
  const environmentIds = [...new Set(projects.map((project) => project.environmentId))];
  return moveVisibleProjectScope(
    completeProjectOrder(
      scopesOf(projects, null),
      environmentIds.map((environmentId) => scopesOf(projects, environmentId)),
      input.previous,
    ),
    input.visibleKeys.flatMap((key) => shown.get(key) ?? []),
    input.key,
    input.to,
  );
}
