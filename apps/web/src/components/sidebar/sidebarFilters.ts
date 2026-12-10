import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { readLocalStorageValue, useLocalStorage } from "../../hooks/useLocalStorage";
import { THREAD_AGE_OPTIONS } from "./thread-age";

export const agentsProject = {
  environmentId: EnvironmentId.make("0a16ae11-4b0b-47f1-851d-5c4272f6f64f"),
  projectId: ProjectId.make("mcp:849be1d4-c343-428a-946d-a411d3f33a54"),
};
export function isAgentsProject(
  ref: { environmentId: EnvironmentId; projectId: ProjectId } | undefined | null,
) {
  return (
    ref?.environmentId === agentsProject.environmentId && ref.projectId === agentsProject.projectId
  );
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
  // oxlint-disable-next-line t3code/no-untranslated-copy -- fixed T4 interface wording
  if (/^agente?s?(?![\p{L}\p{M}\p{N}\p{Pc}])/iu.test(start)) return "Agents";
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
export const useAgentsHot = () => useLocalStorage("t4:sidebar-agents-hot", false, Schema.Boolean);
