import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { threadGroupIcons } from "@t3tools/client-runtime/state/thread-groups";
import { layoutThreadGroupSection } from "@t3tools/client-runtime/state/thread-list";

import { threadListRowsAreEqual, type ThreadListRowItem } from "../threads/threadListFollowUp";
import { directionTabOf, isAgentsProject, type DirectionTab } from "./agents-project";

type AgentsHomeSection = "directors" | "factory" | "agents" | "miscellaneous" | "snoozed";
type AgentsHomeRow = Extract<
  ThreadListRowItem,
  { type: "list-thread" | "list-pending" | "list-group" }
>;
type AgentsThreadRow = Extract<ThreadListRowItem, { type: "list-thread" }>;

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
// A thread enters from another project only with the full "Factory — <need>" form.
const FACTORY_MAKER_TITLE = /^factory\s*[—–-]\s*\S/iu;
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
 * The open "Factory — …" threads of other projects that share a group with a Factory thread of
 * the Agents project. Nothing else enters a Direction tab from another project: personal
 * projects have groups that touch the Direction too.
 */
export function factoryGuestThreadKeys(
  threads: readonly EnvironmentThreadShell[],
  direction: DirectionTab | undefined,
): ReadonlySet<string> {
  if (direction !== "pullRequests") return NO_GUESTS;
  const factoryGroups = new Set<string>();
  for (const thread of threads) {
    if (
      thread.group &&
      thread.archivedAt === null &&
      directionTabOf(thread) === direction &&
      FACTORY_TITLE.test(titleStart(thread.title))
    )
      factoryGroups.add(`${thread.environmentId}:${thread.group.id}`);
  }
  if (factoryGroups.size === 0) return NO_GUESTS;
  const guests = threads.filter(
    (thread) =>
      thread.group != null &&
      factoryGroups.has(`${thread.environmentId}:${thread.group.id}`) &&
      thread.archivedAt === null &&
      thread.settledOverride !== "settled" &&
      directionTabOf(thread) === null &&
      FACTORY_MAKER_TITLE.test(titleStart(thread.title)),
  );
  return guests.length === 0 ? NO_GUESTS : new Set(guests.map(threadKey));
}

const ROLE_SECTIONS = ["directors", "factory", "agents", "miscellaneous"] as const;

/** An ungrouped row, or the threads of one group, which never split between two sections. */
interface AgentsHomeBlock {
  readonly rows: { readonly row: AgentsHomeRow; readonly rank: number }[];
  readonly grouped: boolean;
  /** Index in `ROLE_SECTIONS` of its highest thread. */
  section: number;
  /** Lowest factory profile rank among its threads. */
  rank: number;
}

function layoutGroupRows(
  rows: readonly AgentsThreadRow[],
  input: {
    readonly groupIcons: ReturnType<typeof threadGroupIcons>;
    readonly toggledGroupKeys: ReadonlySet<string> | undefined;
    readonly selectedThreadKey: string | null;
  },
): AgentsHomeRow[] {
  const rowByThread = new Map(rows.map((row) => [row.item.thread, row]));
  const { threads, headings, outlines, ends, activeIds } = layoutThreadGroupSection({
    ...input,
    threads: [...rowByThread.keys()],
    // A pinned member makes it a pinned group, so its heading offers Unpin.
    section: rows.some((row) => row.item.pinned) ? "pinned" : "active",
    startIndex: 0,
  });
  return [
    ...headings.map(({ heading }): AgentsHomeRow => ({
      type: "list-group",
      key: `list-${heading.key}`,
      heading,
      sharedWakeLabelText: undefined,
    })),
    ...threads.map((thread): AgentsHomeRow => {
      const row = rowByThread.get(thread)!;
      return {
        ...row,
        item: {
          ...row.item,
          outline: outlines?.get(thread),
          ...(ends.has(thread) ? { groupEnd: true } : {}),
          ...(activeIds.size > 0 ? { groupActive: true } : {}),
        },
      };
    }),
  ];
}

export function groupAgentsHomeItems(
  items: readonly ThreadListRowItem[],
  agentsTab: boolean,
  options: {
    /** Every thread of the tab, for the group icons. */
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
  const snoozed: AgentsHomeRow[] = [];
  let shelfStart = items.length;
  for (const [index, item] of items.entries()) {
    if (item.type === "list-project-header") return items;
    if (item.type !== "list-thread" && item.type !== "list-pending") {
      shelfStart = index;
      break;
    }
    const row = item.type === "list-thread" ? item.item.thread : item.pendingTask;
    if (
      !isAgentsProject(row) &&
      !(item.type === "list-thread" && options.guestThreadKeys?.has(threadKey(item.item.thread)))
    )
      return items;
    // Keep an inline snoozed row separate from working roles.
    if (item.type === "list-thread" && item.item.snoozed) {
      snoozed.push(item);
      continue;
    }
    const start = titleStart(row.title);
    const profile = factoryRank(start);
    const section = ROLE_SECTIONS.indexOf(profile === null ? agentsHomeRole(start) : "factory");
    const rank = profile ?? FACTORY_PROFILES.length;
    const groupId =
      item.type === "list-thread" && options.searching !== true
        ? item.item.thread.group?.id
        : undefined;
    const block = groupId === undefined ? undefined : groupBlocks.get(groupId);
    if (block) {
      block.rows.push({ row: item, rank });
      block.section = Math.min(block.section, section);
      block.rank = Math.min(block.rank, rank);
      continue;
    }
    const added = { rows: [{ row: item, rank }], grouped: groupId !== undefined, section, rank };
    blocks.push(added);
    if (groupId !== undefined) groupBlocks.set(groupId, added);
  }
  if (shelfStart === 0) return items;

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
    for (const [index, row] of rows.entries()) {
      if (row.type === "list-group") {
        result.push(row);
        continue;
      }
      const next = rows[index + 1];
      const showTrailingDivider =
        next?.type === "list-thread" || (next?.type === "list-pending" && !next.showPendingDivider);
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
