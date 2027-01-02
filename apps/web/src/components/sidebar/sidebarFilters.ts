import {
  resolveThreadListStatus,
  type ThreadListStatus,
  type ThreadListStatusInput,
} from "@t3tools/client-runtime/state/thread-status";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";
import { readLocalStorageValue, useLocalStorage } from "../../hooks/useLocalStorage";
import { THREAD_AGE_OPTIONS } from "./thread-age";

const macEnvironmentId = EnvironmentId.make("0a16ae11-4b0b-47f1-851d-5c4272f6f64f");
export const agentsProject = {
  environmentId: macEnvironmentId,
  projectId: ProjectId.make("mcp:849be1d4-c343-428a-946d-a411d3f33a54"),
};
// One Direction project per entity on the Mac; the Agents one keeps the routing and upkeep agents.
export const directionEntities = [
  {
    id: "emax",
    // oxlint-disable-next-line t3code/no-untranslated-copy -- company name
    label: "EMAX Conseils",
    project: {
      environmentId: macEnvironmentId,
      projectId: ProjectId.make("mcp:776f9890-704f-42c1-8f43-48957d348cff"),
    },
  },
  {
    id: "imagine",
    // oxlint-disable-next-line t3code/no-untranslated-copy -- company name
    label: "Imagine-App",
    project: {
      environmentId: macEnvironmentId,
      projectId: ProjectId.make("mcp:8e3b5884-4bbe-48f0-8f3b-fb44b8083d85"),
    },
  },
  // oxlint-disable-next-line t3code/no-untranslated-copy -- fixed T4 interface wording
  { id: "agents", label: "Agents", project: agentsProject },
] as const;
export type DirectionEntityId = (typeof directionEntities)[number]["id"];
export const directionProjectKeys = new Set(
  directionEntities.map(({ project }) => `${project.environmentId}:${project.projectId}`),
);
export const directionEntity = (id: DirectionEntityId) =>
  directionEntities.find((entity) => entity.id === id)!;
/** True for any of the three Direction projects, which stay out of the ordinary threads. */
export function isAgentsProject(
  ref: { environmentId: EnvironmentId; projectId: ProjectId } | undefined | null,
) {
  return !!ref && directionProjectKeys.has(`${ref.environmentId}:${ref.projectId}`);
}

const roleLabels = ["Directeurs", "Direction factory", "Agents", "Divers"] as const;
const factoryProfiles = ["directeur produit", "expert technique", "expert qa", "expert recette"];

const titleStart = (title: string) => title.trimStart().normalize("NFC");

// Also written in t4mobile, for its in-app alerts and its push emitter: keep the three alike.
// Takes a title already through `titleStart`.
function factoryRank(start: string) {
  if (!/^factory(?![\p{L}\p{M}\p{N}\p{Pc}])/iu.test(start)) return null;
  const profile = start
    .slice("factory".length)
    .replace(/^[^\p{L}\p{N}]*/u, "")
    .match(
      /^(directeur produit|expert technique|expert qa|expert recette)(?![\p{L}\p{M}\p{N}\p{Pc}])/iu,
    )?.[1];
  return profile === undefined
    ? factoryProfiles.length
    : factoryProfiles.indexOf(profile.toLowerCase());
}

function roleOf(start: string, rank: number | null) {
  if (
    /^(?:directeurs?|directrices?|comité\s+de\s+direction)(?![\p{L}\p{M}\p{N}\p{Pc}])/iu.test(start)
  )
    // oxlint-disable-next-line t3code/no-untranslated-copy -- fixed T4 interface wording
    return "Directeurs";
  // oxlint-disable-next-line t3code/no-untranslated-copy -- fixed T4 interface wording
  if (rank !== null) return "Direction factory";
  if (/^(?:agente?s?|aiguilleur|sécurité\s+du)(?![\p{L}\p{M}\p{N}\p{Pc}])/iu.test(start))
    // oxlint-disable-next-line t3code/no-untranslated-copy -- fixed T4 interface wording
    return "Agents";
  // oxlint-disable-next-line t3code/no-untranslated-copy -- fixed T4 interface wording
  return "Divers";
}

/** Factory threads stay silent in every project, except the product director's. */
export function isMutedFactoryTitle(title: string) {
  const rank = factoryRank(titleStart(title));
  return rank !== null && rank !== 0;
}

export function agentRole(title: string) {
  const start = titleStart(title);
  return roleOf(start, factoryRank(start));
}

interface GroupedThread {
  readonly title: string;
  readonly group?: { readonly id: string } | null | undefined;
  readonly settledOverride?: string | null | undefined;
}

/**
 * Same rule as T4 Mobile's agents-home-sections.ts. A group lists whole, where its first thread
 * arrives, in the highest section the tab's own threads reach. `guests.scope` tells it when only
 * guests from other projects are listed. Search passes `flat` to ignore groups.
 */
export function agentSections<T extends GroupedThread>(
  threads: readonly T[],
  {
    flat = false,
    guests,
  }: {
    readonly flat?: boolean;
    readonly guests?: { readonly scope: readonly T[]; readonly isGuest: (thread: T) => boolean };
  } = {},
) {
  interface Block {
    readonly rows: { readonly thread: T; readonly rank: number }[];
    /** Index in `roleLabels`. */
    section: number;
    rank: number;
  }
  const blocks: Block[] = [];
  const groupBlocks = new Map<string, Block>();
  const placeOf = (thread: T) => {
    const start = titleStart(thread.title);
    const factory = factoryRank(start);
    return {
      section: roleLabels.indexOf(roleOf(start, factory)),
      rank: factory ?? factoryProfiles.length,
    };
  };
  const raise = (block: Block, place: ReturnType<typeof placeOf>) => {
    block.section = Math.min(block.section, place.section);
    block.rank = Math.min(block.rank, place.rank);
  };
  for (const thread of threads) {
    const place = placeOf(thread);
    const groupId = flat ? undefined : thread.group?.id;
    let block = groupId === undefined ? undefined : groupBlocks.get(groupId);
    if (!block) {
      block = { rows: [], section: Infinity, rank: Infinity };
      blocks.push(block);
      if (groupId !== undefined) groupBlocks.set(groupId, block);
    }
    block.rows.push({ thread, rank: place.rank });
    if (groupId === undefined || !guests?.isGuest(thread)) raise(block, place);
  }
  for (const [groupId, block] of groupBlocks) {
    if (block.section !== Infinity) continue;
    for (const thread of guests?.scope ?? [])
      if (
        thread.group?.id === groupId &&
        thread.settledOverride !== "settled" &&
        !guests?.isGuest(thread)
      )
        raise(block, placeOf(thread));
    // No open thread of the tab is known: list the guests under their own titles.
    if (block.section === Infinity)
      for (const { thread } of block.rows) raise(block, placeOf(thread));
  }
  return roleLabels.flatMap((role, section) => {
    const listed = blocks.filter((block) => block.section === section);
    if (listed.length === 0) return [];
    // The fixed profile order wins over pin drag order; the rest keeps arrival order.
    if (role === "Direction factory") {
      listed.sort((left, right) => left.rank - right.rank);
      for (const block of listed) block.rows.sort((left, right) => left.rank - right.rank);
    }
    return [{ role, threads: listed.flatMap((block) => block.rows.map(({ thread }) => thread)) }];
  });
}

const urgentStatuses: ReadonlySet<ThreadListStatus> = new Set([
  "approval",
  "input",
  "action",
  "request",
  "failed",
  "limited",
]);

/**
 * Threads that wait for an answer or failed come first, so their group rises in its section, as
 * in T4 Mobile's follow-up order. The others keep their order.
 */
export function urgentThreadsFirst<T extends ThreadListStatusInput>(threads: readonly T[]): T[] {
  const urgent: T[] = [];
  const others: T[] = [];
  for (const thread of threads)
    (urgentStatuses.has(resolveThreadListStatus(thread)) ? urgent : others).push(thread);
  return [...urgent, ...others];
}

/** The same order without groups, for search results. */
export function groupAgentThreads<T extends { readonly title: string }>(
  threads: readonly T[],
): T[] {
  return agentSections(threads, { flat: true }).flatMap((section) => section.threads);
}

/**
 * The open threads of other projects, or of none, that share a group with an open thread of the
 * Direction tab. They stay in the ordinary list too; another tab's thread stays in its own.
 */
export function directionGuestThreads<
  T extends GroupedThread & {
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId;
    readonly archivedAt: string | null;
  },
>(threads: readonly T[], entityId: DirectionEntityId): T[] {
  const { environmentId, projectId } = directionEntity(entityId).project;
  const candidates = threads.filter(
    (thread) =>
      thread.group != null &&
      thread.environmentId === environmentId &&
      thread.archivedAt === null &&
      thread.settledOverride !== "settled",
  );
  const groupIds = new Set(
    candidates.flatMap((thread) => (thread.projectId === projectId ? thread.group!.id : [])),
  );
  return candidates.filter((thread) => groupIds.has(thread.group!.id) && !isAgentsProject(thread));
}

const basisSchema = Schema.Literals(["assistant_reply", "conversation_activity"]);
const ageSchema = Schema.Literals(THREAD_AGE_OPTIONS.map((option) => option.id));
export const useSidebarAgeBasis = () =>
  useLocalStorage("t4:sidebar-age-basis", "assistant_reply", basisSchema);
export const useSidebarAge = () => useLocalStorage("t4:sidebar-age", "all", ageSchema);
export const useSidebarMachine = () => useLocalStorage("t4:sidebar-machine", "", Schema.String);
const agentsViewKey = "t4:sidebar-agents-view";
export const useAgentsView = () => useLocalStorage(agentsViewKey, false, Schema.Boolean);
export const readAgentsView = () => readLocalStorageValue(agentsViewKey, false, Schema.Boolean);
const directionEntitySchema = Schema.Literals(directionEntities.map((entity) => entity.id));
const directionEntityKey = "t4:sidebar-direction-entity";
export const useDirectionEntity = () =>
  useLocalStorage<DirectionEntityId, DirectionEntityId>(
    directionEntityKey,
    "agents",
    directionEntitySchema,
  );
export const readDirectionEntity = () =>
  readLocalStorageValue(directionEntityKey, "agents", directionEntitySchema);
export const useAgentsHot = () => useLocalStorage("t4:sidebar-agents-hot", false, Schema.Boolean);
