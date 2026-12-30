import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { orderProjectScopes } from "../../state/project-visibility.logic";
import { directionTabOf, DIRECTION_PROJECTS } from "../home/agents-project";
import { buildHomeProjectScopes } from "../home/homeThreadList";
import { moveShownProject } from "./move-project.logic";

const local = EnvironmentId.make("local");
const remote = EnvironmentId.make("remote");
const project = (environmentId: EnvironmentId, id: string, repository: string | null = null) =>
  ({
    environmentId,
    id: ProjectId.make(id),
    title: id,
    workspaceRoot: `/${environmentId}/${id}`,
    repositoryIdentity: repository === null ? null : { canonicalKey: repository },
    createdAt: "2026-06-01T00:00:00.000Z",
    updatedAt: "2026-06-01T00:00:00.000Z",
  }) as unknown as EnvironmentProject;

describe("moving a project when the saved order misses some", () => {
  // Alone, "local" lists A, B, D and "remote" lists C, A, E: the shared A stands elsewhere in each.
  const projects = [
    project(local, "A", "example.test/a"),
    project(local, "B"),
    project(remote, "C"),
    project(remote, "A", "example.test/a"),
    project(local, "D"),
    project(remote, "E"),
  ];
  const saved = [
    [],
    ["offline:z", "local:B"],
    ["remote:E"],
    ["remote:A", "local:D"],
    ["local:D", "remote:E", "local:A"],
    ["remote:E", "local:B", "remote:A", "local:A", "remote:C", "local:D"],
  ];

  it.each(
    (["repository", "separate"] as const).flatMap((mode) =>
      saved.map((previous) => [mode, previous] as const),
    ),
  )("changes only the environment on screen (%s, %j)", (projectGroupingMode, previous) => {
    const view = (environmentId: EnvironmentId | null, order: readonly string[]) =>
      orderProjectScopes(
        buildHomeProjectScopes({ projects, environmentId, projectGroupingMode }),
        order,
      ).map((scope) => scope.key);

    for (const [shown, other] of [
      [local, remote],
      [remote, local],
    ] as const) {
      const visibleKeys = view(shown, previous);
      for (const [from, key] of visibleKeys.entries())
        for (const to of visibleKeys.keys()) {
          const next = moveShownProject({
            projects,
            visibleProjects: projects,
            selectedEnvironmentId: shown,
            projectGroupingMode,
            visibleKeys,
            key,
            to,
            previous,
          });
          const expected = visibleKeys.filter((candidate) => candidate !== key);
          expected.splice(to, 0, key);
          expect(view(shown, next)).toEqual(expected);
          expect(view(other, next)).toEqual(view(other, previous));
          // Nothing moved: the full list stays as it was too.
          if (from === to) expect(view(null, next)).toEqual(view(null, previous));
          expect(new Set(next)).toEqual(
            new Set([...previous, ...projects.map((one) => `${one.environmentId}:${one.id}`)]),
          );
        }
    }
  });
});

it("moves a project past one that has its own tab, and leaves a hidden one in place", () => {
  const { environmentId, projectId } = DIRECTION_PROJECTS.pullRequests;
  const hidden = project(environmentId, "hidden");
  const visibleProjects = [
    project(environmentId, "a"),
    project(environmentId, projectId),
    project(environmentId, "b"),
  ];
  expect(directionTabOf({ environmentId, projectId })).not.toBeNull();
  const visibleKeys = buildHomeProjectScopes({
    projects: visibleProjects,
    environmentId: null,
    projectGroupingMode: "separate",
  }).map((scope) => scope.key);

  const next = moveShownProject({
    projects: [visibleProjects[0]!, hidden, ...visibleProjects.slice(1)],
    visibleProjects,
    selectedEnvironmentId: null,
    projectGroupingMode: "separate",
    visibleKeys,
    key: visibleKeys[0]!,
    to: 1,
    previous: [],
  });
  expect(next).toEqual([projectId, "hidden", "a", "b"].map((id) => `${environmentId}:${id}`));
});
