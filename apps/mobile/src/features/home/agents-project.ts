import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";

const MAC_ENVIRONMENT_ID = EnvironmentId.make("0a16ae11-4b0b-47f1-851d-5c4272f6f64f");

/** The three Direction tabs, one per T3 project of the Mac. `pullRequests` keeps its saved key. */
export const DIRECTION_TABS = ["directionEmax", "directionImagine", "pullRequests"] as const;
export type DirectionTab = (typeof DIRECTION_TABS)[number];

export const DIRECTION_PROJECTS = {
  directionEmax: {
    environmentId: MAC_ENVIRONMENT_ID,
    projectId: ProjectId.make("mcp:776f9890-704f-42c1-8f43-48957d348cff"),
    // oxlint-disable-next-line t3code/no-untranslated-copy -- Proper name of the user’s project.
    title: "Direction EMAX Conseils",
  },
  directionImagine: {
    environmentId: MAC_ENVIRONMENT_ID,
    projectId: ProjectId.make("mcp:8e3b5884-4bbe-48f0-8f3b-fb44b8083d85"),
    // oxlint-disable-next-line t3code/no-untranslated-copy -- Proper name of the user’s project.
    title: "Direction Imagine-App",
  },
  pullRequests: {
    environmentId: MAC_ENVIRONMENT_ID,
    projectId: ProjectId.make("mcp:849be1d4-c343-428a-946d-a411d3f33a54"),
    // oxlint-disable-next-line t3code/no-untranslated-copy -- Proper name of the user’s project.
    title: "Direction agentique",
  },
} as const satisfies Record<
  DirectionTab,
  { environmentId: EnvironmentId; projectId: ProjectId; title: string }
>;

export const AGENTS_PROJECT = DIRECTION_PROJECTS.pullRequests;

export function isDirectionTab(tab: unknown): tab is DirectionTab {
  return DIRECTION_TABS.some((candidate) => candidate === tab);
}

type ProjectRef = { readonly environmentId: EnvironmentId; readonly projectId: ProjectId };

export function directionTabOf(ref: ProjectRef): DirectionTab | null {
  return (
    DIRECTION_TABS.find(
      (tab) =>
        ref.environmentId === DIRECTION_PROJECTS[tab].environmentId &&
        ref.projectId === DIRECTION_PROJECTS[tab].projectId,
    ) ?? null
  );
}

/** Any Direction project: those threads stay out of Chats. */
export function isAgentsProject(ref: ProjectRef) {
  return directionTabOf(ref) !== null;
}

export function resolveAgentsProject(
  projects: readonly EnvironmentProject[],
  tab: DirectionTab = "pullRequests",
) {
  return (
    projects.find(
      (project) =>
        directionTabOf({ environmentId: project.environmentId, projectId: project.id }) === tab,
    ) ?? null
  );
}

/** Whether `ref` belongs to the Chats list (no `direction`) or to that Direction tab. */
export function isHomeTabProject(ref: ProjectRef, direction?: DirectionTab): boolean {
  return directionTabOf(ref) === (direction ?? null);
}

/** The projects whose messages a tab searches: its scope, and those of its guest threads. */
export function withGuestProjects(
  scope: readonly ProjectRef[] | null,
  guestProjects: readonly EnvironmentProject[] | undefined,
): readonly ProjectRef[] | null {
  if (scope === null || !guestProjects?.length) return scope;
  return [
    ...scope,
    ...guestProjects.map(({ environmentId, id }) => ({ environmentId, projectId: id })),
  ];
}
