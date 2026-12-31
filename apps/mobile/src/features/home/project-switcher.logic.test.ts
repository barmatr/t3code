import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import {
  completeProjectOrder,
  moveVisibleProjectScope,
  orderProjectScopes,
} from "../../state/project-visibility.logic";
import { buildHomeProjectScopes } from "./homeThreadList";
import {
  countProjectThreads,
  projectGridDestination,
  projectGridHeight,
  projectGridLayout,
  projectGridShift,
  projectGridSlot,
  projectOutsideStrip,
  projectStripLayout,
  PROJECT_STRIP_BRAND_GAP,
  PROJECT_STRIP_BRAND_WIDTH,
  sumThreadCounts,
} from "./project-switcher.logic";

// What the navigation bar leaves the title: its margins, then each button and the space before it.
const titleWidth = (column: number, buttons: number, spacer = 0) =>
  column - 40 - 56 * buttons - spacer;
const usedWidth = (layout: ReturnType<typeof projectStripLayout>) =>
  PROJECT_STRIP_BRAND_WIDTH +
  PROJECT_STRIP_BRAND_GAP +
  (layout.visible + 1) * layout.icon +
  layout.visible * layout.gap;

// The Duo's vertical bar takes 84 points and holds search and compose, which leaves hot here.
const railTitleWidth = (window: number) => titleWidth(window - 84, 1);

describe("projectStripLayout", () => {
  it.each([
    ["Duo unfolded, landscape (359)", titleWidth(359, 1), 5, 30],
    ["Duo unfolded, landscape, widened list (440)", titleWidth(440, 1), 6, 32],
    // Search sits beside hot there.
    ["Duo unfolded, portrait overlay (350)", titleWidth(350, 2), 5, 23],
    ["Duo unfolded, half of the display (478)", railTitleWidth(478), 5, 32],
    ["Duo unfolded, narrower side of a split (400)", railTitleWidth(400), 5, 27],
    ["Duo folded (466)", railTitleWidth(466), 5, 32],
    ["Duo folded, landscape (678)", railTitleWidth(678), 10, 32],
    ["phone (402)", titleWidth(402, 2), 5, 28],
    ["large phone (440)", titleWidth(440, 2), 5, 32],
  ])("%s", (_, width, visible, icon) => {
    const layout = projectStripLayout({ width, count: 12 });
    expect(layout.visible).toBe(visible);
    expect(layout.icon).toBe(icon);
    // The chosen project's ring runs 3 points past its icon.
    expect(layout.gap).toBeGreaterThanOrEqual(4);
    expect(usedWidth(layout)).toBeLessThanOrEqual(width);
  });

  it("shows five projects or more at every width the Duo can give the title", () => {
    for (let width = titleWidth(350, 2); width <= railTitleWidth(966); width += 1) {
      const layout = projectStripLayout({ width, count: 12 });
      expect(layout.visible).toBeGreaterThanOrEqual(5);
      expect(usedWidth(layout)).toBeLessThanOrEqual(width);
    }
  });

  it("runs from edge to edge on the unfolded Duo", () => {
    const width = titleWidth(359, 1);
    const layout = projectStripLayout({ width, count: 12 });
    expect(layout.icon).toBe(30);
    expect(width - usedWidth(layout)).toBeLessThan(1);
  });

  it("puts a chosen project the line does not show in place of the plus", () => {
    const scopes = ["a", "b", "c", "d", "e", "f"].map((key) => ({ key }));
    const { visible } = projectStripLayout({ width: titleWidth(350, 2), count: scopes.length });
    expect(projectOutsideStrip(scopes, visible, "f")).toEqual({ key: "f" });
    expect(projectOutsideStrip(scopes, visible, "e")).toBeUndefined();
    expect(projectOutsideStrip(scopes, visible, null)).toBeUndefined();
  });

  it("shows every project when there are fewer than five", () => {
    expect(projectStripLayout({ width: 283, count: 2 }).visible).toBe(2);
    expect(projectStripLayout({ width: 283, count: 0 }).visible).toBe(0);
  });

  it("drops projects rather than overlapping them when the bar is too narrow", () => {
    const layout = projectStripLayout({ width: 140, count: 12 });
    expect(layout.visible).toBeLessThan(5);
    expect(usedWidth(layout)).toBeLessThanOrEqual(140);
  });
});

describe("projectGridLayout", () => {
  it.each([
    // The window less the Duo's rail and the panel's margins.
    ["Duo unfolded, landscape", 966 - 84 - 8 - 2, 679 - 34 - 8, 7, 3],
    ["Duo unfolded, portrait", 669 - 16 - 2, 951 - 82 - 34, 5, 4],
    ["Duo folded", 466 - 84 - 8 - 2, 678 - 34 - 8, 3, 3],
    ["phone", 402 - 16 - 2, 874 - 59 - 34, 3, 3],
  ])("%s", (_, width, height, columns, rows) => {
    const grid = projectGridLayout({ width, height });
    expect(grid.columns).toBe(columns);
    expect(
      2 * grid.padding + columns * grid.cardWidth + (columns - 1) * grid.gap,
    ).toBeLessThanOrEqual(width);
    expect(grid.cardWidth).toBeGreaterThanOrEqual(104);
    // Header and footer: 48 and 39 points in a short window, 92 and 47 otherwise.
    const chrome = height < 700 ? 87 : 139;
    expect(projectGridHeight(grid, columns * rows)).toBeLessThanOrEqual(height - chrome);
  });
});

describe("moving a card", () => {
  const grid = projectGridLayout({ width: 384, height: 780 });

  it("finds the place under the card, across rows and past the ends", () => {
    const from = projectGridSlot(grid, 9);
    const first = projectGridSlot(grid, 0);
    expect(projectGridDestination(grid, 10, 9, first.x - from.x, first.y - from.y)).toBe(0);
    expect(projectGridDestination(grid, 10, 9, 10, -10)).toBe(9);
    expect(projectGridDestination(grid, 10, 0, 5000, 5000)).toBe(9);
    expect(projectGridDestination(grid, 10, 4, -5000, -5000)).toBe(0);
  });

  it("closes the gap behind the card and opens one under it", () => {
    const places = (from: number, to: number) =>
      [0, 1, 2, 3, 4].map((index) => projectGridShift(index, from, to));
    expect(places(3, 1)).toEqual([0, 2, 3, 1, 4]);
    expect(places(1, 3)).toEqual([0, 3, 1, 2, 4]);
    expect(places(2, 2)).toEqual([0, 1, 2, 3, 4]);
  });

  it("saves the move in the official order, which the title's five icons follow", () => {
    const environmentId = EnvironmentId.make("env");
    const scopes = Array.from({ length: 10 }, (_, index) => ({
      key: `p${index}`,
      projectRefs: [{ environmentId, projectId: ProjectId.make(`p${index}`) }],
    }));
    const order = moveVisibleProjectScope(
      completeProjectOrder(scopes, [scopes], []),
      scopes,
      "p9",
      0,
    );
    // Read back as after a relaunch, from the saved preference alone.
    const saved = JSON.parse(JSON.stringify(order)) as string[];
    const { visible } = projectStripLayout({ width: titleWidth(359, 1), count: 10 });
    expect(
      orderProjectScopes(scopes, saved)
        .slice(0, visible)
        .map((scope) => scope.key),
    ).toEqual(["p9", "p0", "p1", "p2", "p3"]);
  });
});

describe("moving a card under an environment filter", () => {
  const local = EnvironmentId.make("local");
  const remote = EnvironmentId.make("remote");
  const project = (environmentId: EnvironmentId, id: string, repository: string | null = null) =>
    ({
      environmentId,
      id: ProjectId.make(id),
      title: id,
      workspaceRoot: `/${id}`,
      repositoryIdentity:
        repository === null
          ? null
          : {
              canonicalKey: repository,
              locator: { source: "git-remote", remoteName: "origin", remoteUrl: repository },
            },
      defaultModelSelection: null,
      scripts: [],
      createdAt: "2026-06-01T00:00:00.000Z",
      updatedAt: "2026-06-01T00:00:00.000Z",
    }) as EnvironmentProject;
  const projects = [
    project(local, "l1"),
    project(remote, "r1"),
    project(local, "shared", "example.test/shared"),
    project(remote, "hidden"),
    project(remote, "shared", "example.test/shared"),
    project(local, "l2"),
    project(remote, "r2"),
  ];

  it.each(["repository", "separate"] as const)(
    "keeps the other environments and hidden projects in place (%s)",
    (projectGroupingMode) => {
      const saved = [
        "local:l1",
        "remote:r1",
        "local:shared",
        "remote:shared",
        "remote:hidden",
        "local:l2",
        "offline:z",
        "remote:r2",
      ];
      const all = buildHomeProjectScopes({ projects, environmentId: null, projectGroupingMode });
      // What the pop-up shows: one environment, without the hidden project.
      const shown = orderProjectScopes(
        buildHomeProjectScopes({
          projects: projects.filter((item) => item.id !== "hidden"),
          environmentId: remote,
          projectGroupingMode,
        }),
        saved,
      );
      expect(shown).toHaveLength(3);
      const complete = completeProjectOrder(
        all,
        [local, remote].map((environmentId) =>
          buildHomeProjectScopes({ projects, environmentId, projectGroupingMode }),
        ),
        saved,
      );
      const next = moveVisibleProjectScope(complete, shown, shown[2]!.key, 0);
      expect(next).not.toEqual(saved);
      expect([...next].sort()).toEqual([...saved].sort());
      const untouched = ["local:l1", "remote:hidden", "local:l2", "offline:z"];
      expect(next.filter((key) => untouched.includes(key))).toEqual(untouched);
      // A repository open in both environments keeps its place in the one that is filtered out.
      const elsewhere = (order: readonly string[]) =>
        orderProjectScopes(
          buildHomeProjectScopes({ projects, environmentId: local, projectGroupingMode }),
          order,
        ).map((scope) => scope.title);
      expect(elsewhere(saved)).toEqual(["l1", "shared", "l2"]);
      expect(elsewhere(next)).toEqual(elsewhere(saved));
      expect(next.filter((key) => /remote:(r|s)/.test(key))).toEqual([
        "remote:r2",
        "remote:r1",
        "remote:shared",
      ]);
    },
  );
});

describe("countProjectThreads", () => {
  type Thread = Parameters<typeof countProjectThreads>[0][number];
  const environmentId = EnvironmentId.make("env");
  const now = "2026-01-02T00:00:00.000Z";
  const thread = (overrides: Partial<Thread> = {}): Thread =>
    ({
      environmentId,
      projectId: ProjectId.make("one"),
      archivedAt: null,
      deletedAt: null,
      lineage: { relationshipToParent: null } as Thread["lineage"],
      settledOverride: null,
      hasPendingApprovals: false,
      hasPendingUserInput: false,
      pendingSubagentRequest: null,
      runtime: null,
      latestRun: null,
      ...overrides,
    }) as Thread;
  const running = { runtime: { status: "running" } as Thread["runtime"] };
  const finished = {
    latestRun: {
      status: "completed",
      completedAt: "2026-01-01T12:00:00.000Z",
    } as Thread["latestRun"],
    lastVisitedAt: "2026-01-01T10:00:00.000Z",
  };
  const scopes = ["one", "two"].map((id) => ({
    key: id,
    projectRefs: [{ environmentId, projectId: ProjectId.make(id) }],
  }));
  const count = (...threads: Thread[]) => countProjectThreads(threads, scopes, now).get("one");

  it("counts what waits on the user, what is busy and what finished unread", () => {
    expect(
      count(
        thread({ hasPendingUserInput: true }),
        thread({ hasPendingApprovals: true }),
        thread(running),
        thread({ ...running, blockedOnThreadWait: true } as Partial<Thread>),
        thread(finished),
        thread(),
      ),
    ).toEqual({ input: 2, working: 2, done: 1 });
  });

  it("leaves out read, settled, failed, archived, deleted and subagent threads", () => {
    expect(
      count(
        thread({ ...finished, lastVisitedAt: "2026-01-01T13:00:00.000Z" }),
        thread({ ...finished, settledOverride: "settled" }),
        thread({ runtime: { status: "failed" } as Thread["runtime"] }),
        thread({ ...running, archivedAt: now }),
        thread({ ...running, deletedAt: now }),
        thread({
          ...running,
          lineage: { relationshipToParent: "subagent" } as Thread["lineage"],
        }),
      ),
    ).toEqual({ input: 0, working: 0, done: 0 });
  });

  it("adds every project up for the last card", () => {
    const counts = countProjectThreads(
      [thread(running), thread({ ...running, projectId: ProjectId.make("two") })],
      scopes,
      now,
    );
    expect(sumThreadCounts(counts.values())).toEqual({ input: 0, working: 2, done: 0 });
  });
});
