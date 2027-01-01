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
}

/**
 * The role sections of Direction agentique, in display order. Same rule as T4 Mobile's
 * agents-home-sections.ts: a thread group never splits. It lists whole in the highest section
 * its threads reach, where its first thread arrives. Search passes `flat` to ignore groups.
 */
export function agentSections<T extends GroupedThread>(
  threads: readonly T[],
  { flat = false }: { readonly flat?: boolean } = {},
) {
  interface Block {
    readonly rows: { readonly thread: T; readonly rank: number }[];
    section: number;
    rank: number;
  }
  const blocks: Block[] = [];
  const groupBlocks = new Map<string, Block>();
  for (const thread of threads) {
    const start = titleStart(thread.title);
    const factory = factoryRank(start);
    const section = roleLabels.indexOf(roleOf(start, factory));
    const rank = factory ?? factoryProfiles.length;
    const groupId = flat ? undefined : thread.group?.id;
    const block = groupId === undefined ? undefined : groupBlocks.get(groupId);
    if (block) {
      block.rows.push({ thread, rank });
      block.section = Math.min(block.section, section);
      block.rank = Math.min(block.rank, rank);
      continue;
    }
    const added: Block = { rows: [{ thread, rank }], section, rank };
    blocks.push(added);
    if (groupId !== undefined) groupBlocks.set(groupId, added);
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

// A thread enters from another project only with the full "Factory — <need>" form.
const factoryMakerTitle = /^factory\s*[—–-]\s*\S/iu;

/**
 * The open "Factory — …" threads of other projects that share a group with a Factory thread of
 * the Agents project: the product director's makers. Nothing else enters Direction agentique
 * from another project, and these threads stay in the ordinary list too.
 */
export function factoryGuestThreads<
  T extends GroupedThread & {
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId;
    readonly archivedAt: string | null;
    readonly settledOverride?: string | null | undefined;
  },
>(threads: readonly T[]): T[] {
  const groupKey = (thread: T) => `${thread.environmentId}:${thread.group?.id}`;
  const factoryGroups = new Set<string>();
  for (const thread of threads) {
    if (
      thread.group &&
      thread.archivedAt === null &&
      thread.environmentId === agentsProject.environmentId &&
      thread.projectId === agentsProject.projectId &&
      factoryRank(titleStart(thread.title)) !== null
    )
      factoryGroups.add(groupKey(thread));
  }
  if (factoryGroups.size === 0) return [];
  return threads.filter(
    (thread) =>
      thread.group != null &&
      factoryGroups.has(groupKey(thread)) &&
      thread.archivedAt === null &&
      thread.settledOverride !== "settled" &&
      !isAgentsProject(thread) &&
      factoryMakerTitle.test(titleStart(thread.title)),
  );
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
