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

export function groupAgentThreads<T extends { readonly title: string }>(
  threads: readonly T[],
): T[] {
  const groups: Record<(typeof roleLabels)[number], T[]> = {
    Directeurs: [],
    "Direction factory": [],
    Agents: [],
    Divers: [],
  };
  // One bucket per profile, then the other factory threads. The fixed profile order wins over
  // pin drag order; each bucket keeps arrival order.
  const factory = Array.from({ length: factoryProfiles.length + 1 }, (): T[] => []);
  for (const thread of threads) {
    const start = titleStart(thread.title);
    const rank = factoryRank(start);
    const role = roleOf(start, rank);
    if (role === "Direction factory") factory[rank!]!.push(thread);
    else groups[role].push(thread);
  }
  groups["Direction factory"] = factory.flat();
  return roleLabels.flatMap((role) => groups[role]);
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
