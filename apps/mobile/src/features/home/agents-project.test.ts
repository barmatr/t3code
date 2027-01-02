import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import {
  AGENTS_PROJECT,
  DIRECTION_PROJECTS,
  DIRECTION_TABS,
  directionTabOf,
  isAgentsProject,
  isHomeTabProject,
  resolveAgentsProject,
  withGuestProjects,
} from "./agents-project";

it("keeps the Agents shortcut on its exact project and machine, including when unavailable", () => {
  const project: EnvironmentProject = {
    id: AGENTS_PROJECT.projectId,
    environmentId: AGENTS_PROJECT.environmentId,
    title: AGENTS_PROJECT.title,
    workspaceRoot: "/workspace/direction-agentique",
    repositoryIdentity: null,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-11-10T00:00:00.000Z",
    updatedAt: "2026-11-10T00:00:00.000Z",
  };
  const wrongMachine = { ...project, environmentId: EnvironmentId.make("another-machine") };
  const sameName = { ...project, id: ProjectId.make("another-project") };
  expect(resolveAgentsProject([wrongMachine, sameName, project])).toBe(project);
  expect(resolveAgentsProject([wrongMachine, sameName])).toBeNull();
  expect(resolveAgentsProject([])).toBeNull();
  // The tab also searches the messages of its guests' projects.
  const scope = [{ environmentId: project.environmentId, projectId: project.id }];
  expect(withGuestProjects(scope, [sameName])).toEqual([
    ...scope,
    { environmentId: sameName.environmentId, projectId: sameName.id },
  ]);
  expect(withGuestProjects(scope, [])).toBe(scope);
  expect(withGuestProjects(null, [sameName])).toBeNull();
  const refs = [wrongMachine, sameName, project].map(({ environmentId, id }) => ({
    environmentId,
    projectId: id,
  }));
  // The same scope guard drives Chats' conversations, pending tasks and project picker.
  expect(refs.filter((ref) => isHomeTabProject(ref))).toEqual(refs.slice(0, 2));
  expect(refs.filter((ref) => isHomeTabProject(ref, "pullRequests"))).toEqual(refs.slice(2));
  expect(
    [wrongMachine, sameName, project]
      .map(({ environmentId, id }) => ({ environmentId, projectId: id }))
      .filter(isAgentsProject),
  ).toEqual([{ environmentId: project.environmentId, projectId: project.id }]);
});

it("gives each Direction tab its own project on the Mac, all kept out of Chats", () => {
  const refs = DIRECTION_TABS.map((tab) => DIRECTION_PROJECTS[tab]);
  expect(new Set(refs.map((ref) => ref.projectId)).size).toBe(3);
  for (const tab of DIRECTION_TABS) {
    const ref = DIRECTION_PROJECTS[tab];
    expect(directionTabOf(ref)).toBe(tab);
    expect(isAgentsProject(ref)).toBe(true);
    expect(isHomeTabProject(ref)).toBe(false);
    expect(DIRECTION_TABS.filter((other) => isHomeTabProject(ref, other))).toEqual([tab]);
  }
  expect(
    directionTabOf({
      environmentId: EnvironmentId.make("another-machine"),
      projectId: DIRECTION_PROJECTS.directionEmax.projectId,
    }),
  ).toBeNull();
});
