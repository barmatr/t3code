import { ADD_PROJECT_SCOPE_ITEM_VALUE } from "../Sidebar.logic";
export const RECENT_PROJECT_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

export interface ProjectActivity {
  readonly environmentId: string;
  readonly projectId: string;
  readonly activityMs: number;
}

interface ActivityThread {
  readonly environmentId: string;
  readonly projectId: string;
  readonly latestUserMessageAt: string | null;
  readonly latestUserAuthoredMessageAt?: string | null | undefined;
  readonly archivedAt: string | null;
  readonly deletedAt: string | null;
  readonly lineage: { readonly relationshipToParent: string | null };
}

/**
 * Only the last message a human wrote dates a thread: snoozes, wakes, agent replies and settling do
 * not. `latestUserMessageAt` stands in only for servers that predate the authored timestamp.
 */
export function threadActivity(thread: ActivityThread): ProjectActivity | null {
  const at =
    thread.latestUserAuthoredMessageAt === undefined
      ? thread.latestUserMessageAt
      : thread.latestUserAuthoredMessageAt;
  if (
    at === null ||
    thread.archivedAt !== null ||
    thread.deletedAt !== null ||
    thread.lineage.relationshipToParent === "subagent"
  ) {
    return null;
  }
  return {
    environmentId: thread.environmentId,
    projectId: thread.projectId,
    activityMs: Date.parse(at),
  };
}

interface RecencyProject {
  readonly projectKey: string;
  readonly memberProjects: ReadonlyArray<{
    readonly environmentId: string;
    readonly id: string;
    readonly createdAt: string;
  }>;
}

/** Projects with a thread the user wrote in since `sinceMs`, or added since then. */
export function recentProjectKeys(
  projects: ReadonlyArray<RecencyProject>,
  activities: Iterable<ProjectActivity | null>,
  sinceMs: number,
): ReadonlySet<string> {
  const active = new Set<string>();
  for (const activity of activities) {
    if (activity !== null && activity.activityMs >= sinceMs) {
      active.add(`${activity.environmentId}:${activity.projectId}`);
    }
  }
  return new Set(
    projects
      .filter((project) =>
        project.memberProjects.some(
          (member) =>
            active.has(`${member.environmentId}:${member.id}`) ||
            Date.parse(member.createdAt) >= sinceMs,
        ),
      )
      .map((project) => project.projectKey),
  );
}

/**
 * What an empty project filter shows: the recent projects plus the open thread's, so opening an
 * older thread never hides it. Every project when none is recent, so the list is never empty.
 */
export function defaultScopeProjects<T extends { readonly projectKey: string }>(
  projects: ReadonlyArray<T>,
  recentKeys: ReadonlySet<string>,
  routeProjectKey: string | null,
): ReadonlyArray<T> {
  if (recentKeys.size === 0) return projects;
  return projects.filter(
    (project) => recentKeys.has(project.projectKey) || project.projectKey === routeProjectKey,
  );
}

export function projectKeyOf(
  projects: ReadonlyArray<{
    readonly projectKey: string;
    readonly memberProjectRefs: ReadonlyArray<{
      readonly environmentId: string;
      readonly projectId: string;
    }>;
  }>,
  ref: { readonly environmentId: string; readonly projectId: string } | null,
): string | null {
  if (ref === null) return null;
  return (
    projects.find((project) =>
      project.memberProjectRefs.some(
        (member) =>
          member.environmentId === ref.environmentId && member.projectId === ref.projectId,
      ),
    )?.projectKey ?? null
  );
}

export const ALL_PROJECTS_SCOPE_VALUE = "all";
export const OLDER_PROJECTS_SCOPE_VALUE = "older";

/** The filter menu's rows: actions, recent projects, then the older ones under their own row. */
export function orderProjectScopeKeys(
  projectKeys: ReadonlyArray<string>,
  recentKeys: ReadonlySet<string>,
): ReadonlyArray<string> {
  const leading = [ADD_PROJECT_SCOPE_ITEM_VALUE, ALL_PROJECTS_SCOPE_VALUE];
  if (recentKeys.size === 0) return [...leading, ...projectKeys];
  const older = projectKeys.filter((key) => !recentKeys.has(key));
  return [
    ...leading,
    ...projectKeys.filter((key) => recentKeys.has(key)),
    ...(older.length > 0 ? [OLDER_PROJECTS_SCOPE_VALUE, ...older] : []),
  ];
}

const projectNameCollator = new Intl.Collator("fr", { numeric: true, sensitivity: "base" });

/** Pinned projects first, then natural French order: "Projet 2" before "Projet 10". */
export function sortScopeProjects<
  T extends {
    readonly projectKey: string;
    readonly displayName: string;
    readonly pinned: boolean;
  },
>(projects: ReadonlyArray<T>): ReadonlyArray<T> {
  return projects.toSorted(
    (left, right) =>
      Number(right.pinned) - Number(left.pinned) ||
      projectNameCollator.compare(left.displayName, right.displayName) ||
      left.projectKey.localeCompare(right.projectKey),
  );
}
