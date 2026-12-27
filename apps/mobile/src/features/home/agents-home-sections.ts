import { threadListRowsAreEqual, type ThreadListRowItem } from "../threads/threadListFollowUp";
import { isAgentsProject } from "./agents-project";

type AgentsHomeSection = "directors" | "factory" | "agents" | "miscellaneous" | "snoozed";
type AgentsHomeRow = Extract<ThreadListRowItem, { type: "list-thread" | "list-pending" }>;

export type HomeListItem =
  | ThreadListRowItem
  | {
      readonly type: "agents-section-header";
      readonly key: `agents-section:${AgentsHomeSection}`;
      readonly section: AgentsHomeSection;
    };

const DIRECTOR_TITLE =
  /^(?:directeurs?|directrices?|comité\s+de\s+direction)(?![\p{L}\p{M}\p{N}\p{Pc}])/iu;
// The dispatcher and the security agent live in the Agents project too.
const AGENT_TITLE = /^(?:agente?s?|aiguilleur|sécurité\s+du)(?![\p{L}\p{M}\p{N}\p{Pc}])/iu;
// Same rule as t4code sidebarFilters.ts and scripts/t4/notifications/shell.ts: keep the three alike.
const FACTORY_TITLE = /^factory(?![\p{L}\p{M}\p{N}\p{Pc}])/iu;
const FACTORY_PROFILE =
  /^(directeur produit|expert technique|expert qa|expert recette)(?![\p{L}\p{M}\p{N}\p{Pc}])/iu;
const FACTORY_PROFILES = ["directeur produit", "expert technique", "expert qa", "expert recette"];

function titleStart(title: string): string {
  return title.trimStart().normalize("NFC");
}

/** A factory profile's fixed place in its section; null for a thread outside the factory. */
function factoryRank(start: string): number | null {
  if (!FACTORY_TITLE.test(start)) return null;
  const profile = FACTORY_PROFILE.exec(
    start.slice("factory".length).replace(/^[^\p{L}\p{N}]*/u, ""),
  );
  return profile ? FACTORY_PROFILES.indexOf(profile[1]!.toLowerCase()) : FACTORY_PROFILES.length;
}

/** Factory threads stay silent, except the product director's, in every project. */
export function isMutedFactoryTitle(title: string): boolean {
  const rank = factoryRank(titleStart(title));
  return rank !== null && rank !== 0;
}

function agentsHomeRole(start: string): "directors" | "agents" | "miscellaneous" {
  if (DIRECTOR_TITLE.test(start)) return "directors";
  if (AGENT_TITLE.test(start)) return "agents";
  return "miscellaneous";
}

export function groupAgentsHomeItems(
  items: readonly ThreadListRowItem[],
  agentsTab: boolean,
): readonly HomeListItem[] {
  if (!agentsTab) return items;

  const sections: Record<AgentsHomeSection, AgentsHomeRow[]> = {
    directors: [],
    factory: [],
    agents: [],
    miscellaneous: [],
    snoozed: [],
  };
  // The four profiles keep a fixed order, over pins and urgency; each bucket keeps arrival order.
  const factoryRanks: AgentsHomeRow[][] = [...FACTORY_PROFILES, "others"].map(() => []);
  let shelfStart = items.length;
  for (const [index, item] of items.entries()) {
    if (item.type === "list-project-header") return items;
    if (item.type !== "list-thread" && item.type !== "list-pending") {
      shelfStart = index;
      break;
    }
    const row = item.type === "list-thread" ? item.item.thread : item.pendingTask;
    if (!isAgentsProject(row)) return items;
    // Keep an inline snoozed row separate from working roles.
    if (item.type === "list-thread" && item.item.snoozed) {
      sections.snoozed.push(item);
      continue;
    }
    const start = titleStart(row.title);
    const rank = factoryRank(start);
    if (rank === null) sections[agentsHomeRole(start)].push(item);
    else factoryRanks[rank]!.push(item);
  }
  if (shelfStart === 0) return items;
  sections.factory = factoryRanks.flat();

  const result: HomeListItem[] = [];
  for (const section of ["directors", "factory", "agents", "miscellaneous", "snoozed"] as const) {
    const rows = sections[section];
    if (rows.length === 0) continue;
    result.push({ type: "agents-section-header", key: `agents-section:${section}`, section });
    for (const [index, row] of rows.entries()) {
      const next = rows[index + 1];
      const showTrailingDivider =
        next !== undefined && (next.type === "list-thread" || !next.showPendingDivider);
      result.push(
        row.showTrailingDivider === showTrailingDivider ? row : { ...row, showTrailingDivider },
      );
    }
  }
  return result.concat(items.slice(shelfStart));
}

export function homeListItemsAreEqual(previous: HomeListItem, item: HomeListItem): boolean {
  if (previous.type === "agents-section-header" || item.type === "agents-section-header") {
    return previous.type === item.type && previous.key === item.key;
  }
  return threadListRowsAreEqual(previous, item);
}
