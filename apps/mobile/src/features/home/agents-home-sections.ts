import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { threadGroupIcons } from "@t3tools/client-runtime/state/thread-groups";

import { threadListRowsAreEqual, type ThreadListRowItem } from "../threads/threadListFollowUp";
import {
  DIRECTION_PROJECTS,
  directionTabOf,
  isAgentsProject,
  type DirectionTab,
} from "./agents-project";
import { layoutGroupRows, withRowDividers, type GroupedListRow } from "./thread-group-rows";

type AgentsHomeSection = "directors" | "factory" | "agents" | "miscellaneous" | "snoozed";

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

const threadKey = (thread: Pick<EnvironmentThreadShell, "environmentId" | "id">) =>
  `${thread.environmentId}:${thread.id}`;

const NO_GUESTS: ReadonlySet<string> = new Set();

/**
 * The open threads of other projects, or of none, that share a group with an open thread of the
 * Direction tab. They stay in Chats too; another tab's thread stays in its own.
 */
export function directionGuestThreadKeys(
  threads: readonly EnvironmentThreadShell[],
  direction: DirectionTab | undefined,
): ReadonlySet<string> {
  if (direction === undefined) return NO_GUESTS;
  const { environmentId, projectId } = DIRECTION_PROJECTS[direction];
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
  const guests = candidates.filter(
    (thread) => groupIds.has(thread.group!.id) && directionTabOf(thread) === null,
  );
  return guests.length === 0 ? NO_GUESTS : new Set(guests.map(threadKey));
}

const ROLE_SECTIONS = ["directors", "factory", "agents", "miscellaneous"] as const;

/** An ungrouped row, or the threads of one group, which never split between two sections. */
interface AgentsHomeBlock {
  readonly rows: { readonly row: GroupedListRow; readonly rank: number }[];
  readonly grouped: boolean;
  /** Index in `ROLE_SECTIONS` of the tab's own highest thread: a guest never moves its group. */
  section: number;
  /** Lowest factory profile rank among the tab's own threads. */
  rank: number;
}

/** Where a title files: its section's index in `ROLE_SECTIONS`, and its factory profile rank. */
function placeOf(title: string) {
  const start = titleStart(title);
  const profile = factoryRank(start);
  return {
    section: ROLE_SECTIONS.indexOf(profile === null ? agentsHomeRole(start) : "factory"),
    rank: profile ?? FACTORY_PROFILES.length,
  };
}

function raise(block: AgentsHomeBlock, place: ReturnType<typeof placeOf>) {
  block.section = Math.min(block.section, place.section);
  block.rank = Math.min(block.rank, place.rank);
}

export function groupAgentsHomeItems(
  items: readonly ThreadListRowItem[],
  agentsTab: boolean,
  options: {
    /** Every thread of the tab, for the group icons and the section of a group of guests. */
    readonly threads?: readonly EnvironmentThreadShell[];
    readonly guestThreadKeys?: ReadonlySet<string>;
    readonly toggledGroupKeys?: ReadonlySet<string>;
    readonly selectedThreadKey?: string | null;
    /** Search results list flat, as in T3. */
    readonly searching?: boolean;
  } = {},
): readonly HomeListItem[] {
  if (!agentsTab) return items;

  const blocks: AgentsHomeBlock[] = [];
  const groupBlocks = new Map<string, AgentsHomeBlock>();
  const snoozed: GroupedListRow[] = [];
  let shelfStart = items.length;
  for (const [index, item] of items.entries()) {
    if (item.type === "list-project-header") return items;
    if (item.type !== "list-thread" && item.type !== "list-pending") {
      shelfStart = index;
      break;
    }
    const row = item.type === "list-thread" ? item.item.thread : item.pendingTask;
    const guest =
      item.type === "list-thread" &&
      options.guestThreadKeys?.has(threadKey(item.item.thread)) === true;
    if (!guest && !isAgentsProject(row)) return items;
    // Keep an inline snoozed row separate from working roles.
    if (item.type === "list-thread" && item.item.snoozed) {
      snoozed.push(item);
      continue;
    }
    const place = placeOf(row.title);
    const groupId =
      item.type === "list-thread" && options.searching !== true
        ? item.item.thread.group?.id
        : undefined;
    let block = groupId === undefined ? undefined : groupBlocks.get(groupId);
    if (!block) {
      block = { rows: [], grouped: groupId !== undefined, section: Infinity, rank: Infinity };
      blocks.push(block);
      if (groupId !== undefined) groupBlocks.set(groupId, block);
    }
    block.rows.push({ row: item, rank: place.rank });
    if (groupId === undefined || !guest) raise(block, place);
  }
  if (shelfStart === 0) return items;
  // HOT can leave only a group's guests, and a shelf can hold its other threads.
  for (const [groupId, block] of groupBlocks) {
    if (block.section !== Infinity) continue;
    for (const thread of options.threads ?? [])
      if (
        thread.group?.id === groupId &&
        thread.settledOverride !== "settled" &&
        isAgentsProject(thread)
      )
        raise(block, placeOf(thread.title));
    // No open thread of the tab is known: list the guests under their own titles.
    if (block.section === Infinity)
      for (const { row } of block.rows)
        if (row.type === "list-thread") raise(block, placeOf(row.item.thread.title));
  }

  const groupInput = {
    groupIcons: threadGroupIcons(options.threads ?? []),
    toggledGroupKeys: options.toggledGroupKeys,
    selectedThreadKey: options.selectedThreadKey ?? null,
  };
  const sectionRows = (section: (typeof ROLE_SECTIONS)[number]) => {
    const listed = blocks.filter((block) => ROLE_SECTIONS[block.section] === section);
    // The four profiles keep a fixed order, over pins and urgency; the others keep arrival order.
    if (section === "factory") {
      listed.sort((left, right) => left.rank - right.rank);
      for (const block of listed) block.rows.sort((left, right) => left.rank - right.rank);
    }
    return listed.flatMap((block) => {
      const rows = block.rows.map(({ row }) => row);
      return block.grouped
        ? layoutGroupRows(
            rows.filter((row) => row.type === "list-thread"),
            groupInput,
          )
        : rows;
    });
  };

  const result: HomeListItem[] = [];
  for (const section of [...ROLE_SECTIONS, "snoozed"] as const) {
    const rows = section === "snoozed" ? snoozed : sectionRows(section);
    if (rows.length === 0) continue;
    result.push({ type: "agents-section-header", key: `agents-section:${section}`, section });
    result.push(...withRowDividers(rows));
  }
  return result.concat(items.slice(shelfStart));
}

export function homeListItemsAreEqual(previous: HomeListItem, item: HomeListItem): boolean {
  if (previous.type === "agents-section-header" || item.type === "agents-section-header") {
    return previous.type === item.type && previous.key === item.key;
  }
  return threadListRowsAreEqual(previous, item);
}
