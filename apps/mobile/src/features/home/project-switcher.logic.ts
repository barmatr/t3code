import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { threadWokeAt } from "@t3tools/client-runtime/state/thread-settled";
import {
  hasUnseenCompletion,
  resolveThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";

import { scopedProjectKey } from "../../lib/scopedEntities";

export const PROJECT_STRIP_COUNT = 5;
/** The "T4" wordmark and the space after it. */
export const PROJECT_STRIP_BRAND_WIDTH = 28;
export const PROJECT_STRIP_BRAND_GAP = 10;

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

const STRIP_ICON = 32;
const STRIP_GAP = 8;
// Leaves a sliver between the chosen project's ring, 3 points wide, and the next icon.
const STRIP_MIN_GAP = 4;
// No Duo or phone goes this low; under it, projects drop out rather than overlap.
const STRIP_MIN_ICON = 16;

/**
 * The title line: how many projects fit beside "T4", before the "+". More than five on a wider
 * list, and still five on a narrow one: the icons shrink, down to 28 points before the gap does.
 */
export function projectStripLayout(input: { readonly width: number; readonly count: number }) {
  const room = Math.max(0, input.width - PROJECT_STRIP_BRAND_WIDTH - PROJECT_STRIP_BRAND_GAP);
  const slotsAt = (icon: number, gap: number) => Math.floor((room + gap) / (icon + gap));
  const wanted = Math.min(PROJECT_STRIP_COUNT, input.count) + 1;
  const roomy = slotsAt(STRIP_ICON, STRIP_GAP);
  const slots =
    roomy >= wanted
      ? Math.min(input.count + 1, roomy)
      : clamp(slotsAt(STRIP_MIN_ICON, STRIP_MIN_GAP), 1, wanted);
  const iconAt = (gap: number) => Math.floor((room - gap * (slots - 1)) / slots);
  const icon = clamp(
    Math.max(iconAt(STRIP_GAP), Math.min(28, iconAt(STRIP_MIN_GAP))),
    STRIP_MIN_ICON,
    STRIP_ICON,
  );
  if (slots === 1) return { visible: 0, icon, gap: STRIP_MIN_GAP };
  // The line runs from edge to edge, unless a few projects would drift apart.
  const gap = clamp(Math.floor(((room - icon * slots) / (slots - 1)) * 10) / 10, STRIP_MIN_GAP, 14);
  return { visible: slots - 1, icon, gap };
}

/** The chosen project when the title line does not show it: its icon then replaces the "+". */
export function projectOutsideStrip<T extends { readonly key: string }>(
  scopes: ReadonlyArray<T>,
  visible: number,
  selectedKey: string | null,
): T | undefined {
  return scopes.slice(visible).find((scope) => scope.key === selectedKey);
}

export interface ProjectGrid {
  readonly columns: number;
  readonly cardWidth: number;
  readonly cardHeight: number;
  readonly gap: number;
  readonly padding: number;
}

const CARD_MIN_WIDTH = 104;
export const PROJECT_CARD_HEIGHT = 162;
export const PROJECT_CARD_COMPACT_HEIGHT = 146;

/** As many columns as fit. A short window gets lower cards, so one more row shows. */
export function projectGridLayout(input: {
  readonly width: number;
  readonly height: number;
}): ProjectGrid {
  const gap = 8;
  const padding = 12;
  const inner = Math.max(0, input.width - 2 * padding);
  const columns = Math.max(2, Math.floor((inner + gap) / (CARD_MIN_WIDTH + gap)));
  return {
    columns,
    cardWidth: Math.floor((inner - gap * (columns - 1)) / columns),
    cardHeight: input.height < 700 ? PROJECT_CARD_COMPACT_HEIGHT : PROJECT_CARD_HEIGHT,
    gap,
    padding,
  };
}

export function projectGridHeight(grid: ProjectGrid, count: number) {
  const rows = Math.ceil(count / grid.columns);
  return 2 * grid.padding + rows * grid.cardHeight + Math.max(0, rows - 1) * grid.gap;
}

export function projectGridSlot(grid: ProjectGrid, index: number) {
  return {
    x: grid.padding + (index % grid.columns) * (grid.cardWidth + grid.gap),
    y: grid.padding + Math.floor(index / grid.columns) * (grid.cardHeight + grid.gap),
  };
}

/** The place under a card lifted from `from` and moved by `dx`, `dy` in the scrolled grid. */
export function projectGridDestination(
  grid: ProjectGrid,
  count: number,
  from: number,
  dx: number,
  dy: number,
) {
  const start = projectGridSlot(grid, from);
  const column = clamp(
    Math.round((start.x + dx - grid.padding) / (grid.cardWidth + grid.gap)),
    0,
    grid.columns - 1,
  );
  const row = Math.max(0, Math.round((start.y + dy - grid.padding) / (grid.cardHeight + grid.gap)));
  return clamp(row * grid.columns + column, 0, count - 1);
}

/** Where the card at `index` stands while the one at `from` hovers over `to`. */
export function projectGridShift(index: number, from: number, to: number) {
  if (index === from) return to;
  if (from < to && index > from && index <= to) return index - 1;
  if (from > to && index >= to && index < from) return index + 1;
  return index;
}

export interface ThreadCounts {
  readonly input: number;
  readonly working: number;
  readonly done: number;
}

export const NO_THREADS: ThreadCounts = { input: 0, working: 0, done: 0 };

type CountedThread = Pick<
  EnvironmentThreadShell,
  "environmentId" | "projectId" | "archivedAt" | "deletedAt" | "lineage" | "settledOverride"
> &
  Parameters<typeof resolveThreadListStatus>[0] &
  Parameters<typeof hasUnseenCompletion>[0] &
  Parameters<typeof threadWokeAt>[0];

/**
 * Same rules as the Mac's project switcher: anything waiting on the user, anything still busy,
 * and finished turns not yet opened. Failed, limited and woke threads stay out of the counts,
 * and so does Done on a settled thread.
 */
function countedStatus(thread: CountedThread, now: string): keyof ThreadCounts | null {
  switch (resolveThreadListStatus(thread)) {
    case "input":
    case "approval":
    case "action":
    case "request":
      return "input";
    case "connecting":
    case "reconnecting":
    case "offline":
    case "working":
    case "waiting":
      return "working";
    case "failed":
    case "limited":
      return null;
  }
  if (thread.settledOverride === "settled") return null;
  const wokeAt = threadWokeAt(thread, { now });
  const woke =
    wokeAt !== null &&
    (!thread.lastVisitedAt || Date.parse(thread.lastVisitedAt) < Date.parse(wokeAt));
  return !woke && hasUnseenCompletion(thread) ? "done" : null;
}

export function threadsInProjects<
  T extends Pick<EnvironmentThreadShell, "environmentId" | "projectId">,
>(
  threads: ReadonlyArray<T>,
  scopes: ReadonlyArray<{ readonly projectRefs: ReadonlyArray<ScopedProjectRef> }>,
): ReadonlyArray<T> {
  const projects = new Set(
    scopes.flatMap((scope) =>
      scope.projectRefs.map((ref) => scopedProjectKey(ref.environmentId, ref.projectId)),
    ),
  );
  return threads.filter((thread) =>
    projects.has(scopedProjectKey(thread.environmentId, thread.projectId)),
  );
}

export function countProjectThreads(
  threads: ReadonlyArray<CountedThread>,
  scopes: ReadonlyArray<{
    readonly key: string;
    readonly projectRefs: ReadonlyArray<ScopedProjectRef>;
  }>,
  now: string,
): ReadonlyMap<string, ThreadCounts> {
  const counts = new Map<string, Record<keyof ThreadCounts, number>>();
  const scopeByProject = new Map<string, string>();
  for (const scope of scopes) {
    counts.set(scope.key, { ...NO_THREADS });
    for (const ref of scope.projectRefs)
      scopeByProject.set(scopedProjectKey(ref.environmentId, ref.projectId), scope.key);
  }
  for (const thread of threads) {
    const key = scopeByProject.get(scopedProjectKey(thread.environmentId, thread.projectId));
    if (
      key === undefined ||
      thread.archivedAt !== null ||
      thread.deletedAt !== null ||
      thread.lineage.relationshipToParent === "subagent"
    )
      continue;
    const status = countedStatus(thread, now);
    if (status !== null) counts.get(key)![status] += 1;
  }
  return counts;
}

export function sumThreadCounts(counts: Iterable<ThreadCounts>): ThreadCounts {
  const total = { ...NO_THREADS } as Record<keyof ThreadCounts, number>;
  for (const count of counts) {
    total.input += count.input;
    total.working += count.working;
    total.done += count.done;
  }
  return total;
}
