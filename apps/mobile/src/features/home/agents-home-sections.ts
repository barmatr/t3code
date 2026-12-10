import {
  threadListV2ListItemsAreEqual,
  type ThreadListV2ListItem,
  type ThreadListV2PendingListItem,
  type ThreadListV2ThreadListItem,
} from "../threads/threadListV2";
import { isAgentsProject } from "./agents-project";

type AgentsHomeSection = "directors" | "factory" | "agents" | "miscellaneous" | "snoozed";
type AgentsHomeRow = ThreadListV2ThreadListItem | ThreadListV2PendingListItem;

export type HomeListItem =
  | ThreadListV2ListItem
  | {
      readonly type: "agents-section-header";
      readonly key: `agents-section:${AgentsHomeSection}`;
      readonly section: AgentsHomeSection;
    };

const DIRECTOR_TITLE =
  /^(?:directeurs?|directrices?|comité\s+de\s+direction)(?![\p{L}\p{M}\p{N}\p{Pc}])/iu;
const AGENT_TITLE = /^agente?s?(?![\p{L}\p{M}\p{N}\p{Pc}])/iu;
// Same rule as t4code sidebarFilters.ts and scripts/t4/notifications/shell.ts: keep the three alike.
const FACTORY_TITLE = /^factory(?![\p{L}\p{M}\p{N}\p{Pc}])/iu;
const FACTORY_PROFILE =
  /^(directeur produit|expert technique|expert qa|expert recette)(?![\p{L}\p{M}\p{N}\p{Pc}])/iu;
const FACTORY_PROFILES = ["directeur produit", "expert technique", "expert qa", "expert recette"];

function titleStart(title: string): string {
  return title.trimStart().normalize("NFC");
}

/** A factory profile's fixed place in its section; null for a thread outside the factory. */
function factoryRank(title: string): number | null {
  const start = titleStart(title);
  if (!FACTORY_TITLE.test(start)) return null;
  const profile = FACTORY_PROFILE.exec(
    start.slice("factory".length).replace(/^[^\p{L}\p{N}]*/u, ""),
  );
  return profile ? FACTORY_PROFILES.indexOf(profile[1]!.toLowerCase()) : FACTORY_PROFILES.length;
}

/** Factory threads stay silent, except the product director's, in every project. */
export function isMutedFactoryTitle(title: string): boolean {
  const rank = factoryRank(title);
  return rank !== null && rank !== 0;
}

function agentsHomeRole(title: string): Exclude<AgentsHomeSection, "snoozed"> {
  const start = titleStart(title);
  if (DIRECTOR_TITLE.test(start)) return "directors";
  if (FACTORY_TITLE.test(start)) return "factory";
  if (AGENT_TITLE.test(start)) return "agents";
  return "miscellaneous";
}

function rowTitle(row: AgentsHomeRow): string {
  return row.type === "v2-thread" ? row.item.thread.title : row.pendingTask.title;
}

export function groupAgentsHomeItems(
  items: readonly ThreadListV2ListItem[],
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
  let shelfStart = items.length;
  for (const [index, item] of items.entries()) {
    if (item.type === "v2-project-header") return items;
    if (item.type !== "v2-thread" && item.type !== "v2-pending") {
      shelfStart = index;
      break;
    }
    const row = item.type === "v2-thread" ? item.item.thread : item.pendingTask;
    if (!isAgentsProject(row)) return items;
    // Keep an inline snoozed row separate from working roles.
    const section =
      item.type === "v2-thread" && item.item.snoozed ? "snoozed" : agentsHomeRole(row.title);
    sections[section].push(item);
  }
  if (shelfStart === 0) return items;
  // The four profiles keep a fixed order, over pins and urgency; sort is stable for the rest.
  sections.factory = sections.factory
    .map((row) => ({ row, rank: factoryRank(rowTitle(row)) ?? FACTORY_PROFILES.length }))
    .sort((left, right) => left.rank - right.rank)
    .map(({ row }) => row);

  const result: HomeListItem[] = [];
  for (const section of ["directors", "factory", "agents", "miscellaneous", "snoozed"] as const) {
    const rows = sections[section];
    if (rows.length === 0) continue;
    result.push({ type: "agents-section-header", key: `agents-section:${section}`, section });
    for (const [index, row] of rows.entries()) {
      const next = rows[index + 1];
      const showTrailingDivider =
        next !== undefined && (next.type === "v2-thread" || !next.showPendingDivider);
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
  return threadListV2ListItemsAreEqual(previous, item);
}
