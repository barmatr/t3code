import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { act, render } from "../../../test/render";

const DEFAULT_PROJECT_KEYS = ["a", "b", "c"];
const mockProjectKeys = vi.hoisted(() => ({ current: ["a", "b", "c"] }));

vi.mock("../../hooks/useSidebarProjectGroups", () => ({
  useSidebarProjectGroups: () =>
    mockProjectKeys.current.map((key) => ({
      id: key,
      environmentId: "env",
      projectKey: key,
      displayName: key.toUpperCase(),
      memberProjectRefs: [{ environmentId: "env", projectId: key }],
    })),
}));
const mockRecentKeys = vi.hoisted(() => ({ current: new Set<string>() }));
vi.mock("../../hooks/useRecentProjectKeys", () => ({
  useRecentProjectKeys: () => mockRecentKeys.current,
}));
vi.mock("../../hooks/useThreadRouteTarget", () => ({ useThreadRouteTarget: () => null }));
const mockProjects = vi.hoisted(() => ({
  current: [] as { id: string; environmentId: string; title: string }[],
}));
vi.mock("../../state/entities", () => ({
  useProjects: () => mockProjects.current,
  useQuietThreadShell: () => null,
  readListedThreadShells: () =>
    [
      // Waiting on another thread or a background task still counts as Working.
      {
        id: "b-old",
        projectId: "b",
        updatedAt: "2026-10-26T10:00:00Z",
        runtime: { status: "idle" },
      },
      {
        id: "a-latest",
        projectId: "a",
        updatedAt: "2026-10-26T11:00:00Z",
        hasPendingUserInput: true,
      },
      {
        id: "b-latest",
        projectId: "b",
        updatedAt: "2026-10-26T12:00:00Z",
        runtime: { status: "running" },
      },
      // Done counts finished turns not opened since; an approval request counts as Input.
      {
        id: "c-done",
        projectId: "c",
        updatedAt: "2026-10-26T09:00:00Z",
        latestRun: { status: "completed", completedAt: "2026-10-26T09:00:00Z" },
        lastVisitedAt: "2026-10-26T08:00:00Z",
      },
      {
        id: "c-approval",
        projectId: "c",
        updatedAt: "2026-10-26T08:00:00Z",
        hasPendingApprovals: true,
      },
      {
        id: "c-read",
        projectId: "c",
        updatedAt: "2026-10-26T07:00:00Z",
        latestRun: { status: "completed", completedAt: "2026-10-26T07:00:00Z" },
        lastVisitedAt: "2026-10-26T07:30:00Z",
      },
      {
        id: "c-subagent",
        projectId: "c",
        updatedAt: "2026-10-26T06:00:00Z",
        runtime: { status: "running" },
        lineage: { relationshipToParent: "subagent" },
      },
      ...mockProjects.current.flatMap(({ id, environmentId }) => [
        {
          id: `${id}-old`,
          projectId: id,
          environmentId,
          updatedAt: "2026-10-26T05:00:00Z",
          hasPendingUserInput: true,
        },
        {
          id: `${id}-latest`,
          projectId: id,
          environmentId,
          updatedAt: "2026-10-26T06:00:00Z",
          runtime: { status: "running" },
        },
      ]),
    ].map((thread) => ({
      environmentId: "env",
      archivedAt: null,
      deletedAt: null,
      lineage: { relationshipToParent: null },
      runtime: null,
      latestRun: null,
      hasPendingApprovals: false,
      hasPendingUserInput: false,
      snoozedUntil: null,
      ...thread,
    })),
}));
vi.mock("../ui/sidebar", () => ({ useSidebar: () => ({ setOpen: () => {} }) }));
vi.mock("../ProjectFavicon", () => ({ ProjectFavicon: () => null }));
vi.mock("../SidebarStageBackdrop", () => ({ StageBackdropArt: () => null }));
vi.mock("../../hooks/useHandleNewThread", () => ({ useNewThreadHandler: () => async () => null }));

import { ProjectSwitcher } from "./ProjectSwitcher";
import { useUiStateStore } from "../../uiStateStore";
import {
  directionEntities,
  readAgentsView,
  readDirectionEntity,
  useAgentsView,
  useDirectionEntity,
} from "../sidebar/sidebarFilters";

function setup(projectKeys = DEFAULT_PROJECT_KEYS) {
  mockProjectKeys.current = [...projectKeys];
  const previousState = useUiStateStore.getState();
  const bridge = Object.getOwnPropertyDescriptor(window, "desktopBridge");
  let onAction: (value: string) => void = () => {};
  Object.defineProperty(window, "desktopBridge", {
    configurable: true,
    value: {
      onMenuAction: (callback: (value: string) => void) => {
        onAction = callback;
        return () => {};
      },
      setProjectSwitcherEnabled: () => {},
    },
  });
  previousState.setSidebarProjectScopeKeys([...projectKeys]);
  previousState.setSidebarFocusedProjectKey(projectKeys[0] ?? null);
  return {
    send: (...actions: string[]) =>
      act(() => {
        actions.forEach((action) => onAction(`t4.project-switcher.${action}`));
      }),
    [Symbol.dispose]() {
      mockProjectKeys.current = DEFAULT_PROJECT_KEYS;
      mockRecentKeys.current = new Set();
      mockProjects.current = [];
      localStorage.removeItem("t4:sidebar-agents-view");
      localStorage.removeItem("t4:sidebar-direction-entity");
      useUiStateStore.setState(previousState);
      if (bridge) Object.defineProperty(window, "desktopBridge", bridge);
      else Reflect.deleteProperty(window, "desktopBridge");
    },
  };
}

describe("project switcher navigation", () => {
  it("opens the newest conversation and alternates projects across complete shortcut invocations", async () => {
    using harness = setup();
    await using screen = await render(<ProjectSwitcher />, { router: "/env/a-latest" });
    await harness.send("next");
    await expect
      .element(page.getByRole("option", { name: "B", exact: true }))
      .toHaveAttribute("aria-selected", "true");
    await harness.send("commit");
    await vi.waitFor(() => expect(screen.router?.state.location.pathname).toBe("/env/b-latest"));
    expect(useUiStateStore.getState().sidebarProjectScopeKeys).toEqual(["a", "b", "c"]);
    await harness.send("next", "commit");
    await vi.waitFor(() => expect(screen.router?.state.location.pathname).toBe("/env/a-latest"));
    expect(useUiStateStore.getState().sidebarFocusedProjectKey).toBe("a");
    await harness.send("next", "commit");
    await vi.waitFor(() => expect(screen.router?.state.location.pathname).toBe("/env/b-latest"));
  });

  it("stays available when only a project outside the filter menu is stored", async () => {
    using harness = setup();
    useUiStateStore.getState().setSidebarProjectScopeKeys(["direction"]);
    await using _screen = await render(<ProjectSwitcher />, { router: "/env/a-latest" });
    await harness.send("next");
    await expect.element(page.getByRole("option", { name: "B", exact: true })).toBeVisible();
  });

  it("offers only the recent projects while the filter is empty", async () => {
    using harness = setup();
    mockRecentKeys.current = new Set(["b"]);
    useUiStateStore.getState().setSidebarProjectScopeKeys([]);
    await using _screen = await render(<ProjectSwitcher />, { router: "/env/a-latest" });
    await harness.send("next");
    await expect.element(page.getByRole("option", { name: "All recent projects" })).toBeVisible();
    expect(page.getByRole("option", { name: "C", exact: true }).elements()).toHaveLength(0);
  });

  it("keeps the order stable while cycling and leaves navigation/history intact on cancel", async () => {
    using harness = setup();
    await using screen = await render(<ProjectSwitcher />, { router: "/env/a-latest" });
    await harness.send("next", "next");
    await expect
      .element(page.getByRole("option", { name: "C", exact: true }))
      .toHaveAttribute("aria-selected", "true");
    await harness.send("previous");
    await expect
      .element(page.getByRole("option", { name: "B", exact: true }))
      .toHaveAttribute("aria-selected", "true");
    const shelfResets = useUiStateStore.getState().sidebarShelfResetCount;
    await harness.send("cancel");
    expect(screen.router?.state.location.pathname).toBe("/env/a-latest");
    expect(useUiStateStore.getState().sidebarFocusedProjectKey).toBe("a");
    expect(useUiStateStore.getState().sidebarShelfResetCount).toBe(shelfResets);
    await harness.send("next");
    await expect
      .element(page.getByRole("option", { name: "B", exact: true }))
      .toHaveAttribute("aria-selected", "true");
    await page.getByRole("option", { name: "All selected projects", exact: true }).click();
    expect(useUiStateStore.getState().sidebarFocusedProjectKey).toBeNull();
    expect(screen.router?.state.location.pathname).toBe("/env/a-latest");
    // This choice keeps the conversation, and still folds the sidebar shelves.
    expect(useUiStateStore.getState().sidebarShelfResetCount).toBe(shelfResets + 1);
  });
});

describe("Direction agentique in the project switcher", () => {
  const direction = directionEntities.map(({ label, project }) => ({
    id: project.projectId,
    environmentId: project.environmentId,
    title: label,
  }));
  const agents = direction[2]!;
  const agentsPath = `/${agents.environmentId}/${encodeURIComponent(`${agents.id}-latest`)}`;
  const card = () => page.getByRole("option", { name: "Direction agentique", exact: true });
  const optionNames = () =>
    page
      .getByRole("option")
      .elements()
      .map((option) => option.getAttribute("aria-label"));
  // Stands in for the sidebar, which can leave the view on another entity's tab.
  function OpenImagineTab() {
    const [, setAgentsView] = useAgentsView();
    const [, setEntity] = useDirectionEntity();
    return (
      <button
        type="button"
        onClick={() => {
          setAgentsView(true);
          setEntity("imagine");
        }}
      >
        imagine tab
      </button>
    );
  }

  it("is offered outside the filter, opens its Agents tab and alternates with the previous project", async () => {
    using harness = setup();
    mockProjects.current = direction;
    useUiStateStore.getState().setSidebarProjectScopeKeys(["a", "b"]);
    useUiStateStore.getState().setSidebarFocusedProjectKey("a");
    await using screen = await render(
      <>
        <ProjectSwitcher />
        <OpenImagineTab />
      </>,
      { router: "/env/a-latest" },
    );
    await page.getByRole("button", { name: "imagine tab" }).click();
    await harness.send("next", "next");
    await expect.element(card()).toHaveAttribute("aria-selected", "true");
    expect(optionNames()).toEqual(["A", "B", "Direction agentique", "All selected projects"]);
    await expect.element(card()).toHaveAccessibleDescription("Input 1 Working 1 Done 0");
    // The last card opens the ordinary list, so it leaves these threads out.
    await expect
      .element(page.getByRole("option", { name: "All selected projects" }))
      .toHaveAccessibleDescription("Input 1 Working 2 Done 0");
    await harness.send("commit");
    await vi.waitFor(() => expect(screen.router?.state.location.pathname).toBe(agentsPath));
    expect([readAgentsView(), readDirectionEntity()]).toEqual([true, "agents"]);
    expect(useUiStateStore.getState().sidebarProjectScopeKeys).toEqual(["a", "b"]);

    await harness.send("next");
    expect(optionNames()).toEqual(["Direction agentique", "A", "B", "All selected projects"]);
    await harness.send("commit");
    await vi.waitFor(() => expect(screen.router?.state.location.pathname).toBe("/env/a-latest"));
    expect(readAgentsView()).toBe(false);
    await harness.send("next", "commit");
    await vi.waitFor(() => expect(screen.router?.state.location.pathname).toBe(agentsPath));
    expect(readAgentsView()).toBe(true);
  });

  it("keeps the shortcut working as the only project, and is absent without its own", async () => {
    using harness = setup([]);
    mockProjects.current = direction;
    await using screen = await render(<ProjectSwitcher />, { router: "/env/a-latest" });
    await harness.send("next");
    expect(optionNames()).toEqual(["Direction agentique", "All projects"]);
    await harness.send("cancel");

    mockProjectKeys.current = ["a", "b"];
    mockProjects.current = direction.slice(0, 2);
    await screen.rerender(<ProjectSwitcher />);
    await harness.send("next");
    expect(optionNames()).toEqual(["A", "B", "All projects"]);
  });
});

describe("project switcher thread counts", () => {
  it("counts each project's Input, Working and Done threads, and totals them", async () => {
    using harness = setup();
    await using _screen = await render(<ProjectSwitcher />, { router: "/env/a-latest" });
    await harness.send("next");
    const counts = (name: string) =>
      expect.element(page.getByRole("option", { name, exact: true }));
    await counts("A").toHaveAccessibleDescription("Input 1 Working 0 Done 0");
    await counts("B").toHaveAccessibleDescription("Input 0 Working 2 Done 0");
    await counts("C").toHaveAccessibleDescription("Input 1 Working 0 Done 1");
    await counts("All selected projects").toHaveAccessibleDescription("Input 2 Working 2 Done 1");
  });
});

describe("project switcher layout", () => {
  const rowTops = (cards: readonly Element[]) =>
    [...new Set(cards.map((card) => Math.round(card.getBoundingClientRect().top)))].sort(
      (a, b) => a - b,
    );

  async function open(projectCount: number) {
    await page.viewport(1280, 900);
    const keys = Array.from({ length: projectCount }, (_, index) => `p${index + 1}`);
    const harness = setup(keys);
    const screen = await render(<ProjectSwitcher />, { router: "/env/a-latest" });
    await harness.send("next");
    await expect.element(page.getByRole("listbox", { name: "Projects" })).toBeVisible();
    const list = page.getByRole("listbox", { name: "Projects" }).element() as HTMLElement;
    const cards = page.getByRole("option").elements();
    return { harness, screen, list, cards, popup: list.parentElement! };
  }

  it("keeps a short list on one row of compact cards", async () => {
    const { harness, screen, list, cards, popup } = await open(2);
    using _harness = harness;
    await using _screen = screen;
    expect(cards).toHaveLength(3);
    expect(rowTops(cards)).toHaveLength(1);
    expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth);
    for (const card of cards) expect(card.getBoundingClientRect().width).toBeLessThanOrEqual(135);
    expect(popup.scrollHeight).toBeLessThanOrEqual(popup.clientHeight);
  });

  it("moves to two rows instead of scrolling sideways", async () => {
    const { harness, screen, list, cards, popup } = await open(8);
    using _harness = harness;
    await using _screen = screen;
    expect(rowTops(cards)).toHaveLength(2);
    expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth);
    expect(list.scrollHeight).toBeLessThanOrEqual(list.clientHeight);
    expect(new Set(cards.map((card) => Math.round(card.getBoundingClientRect().width))).size).toBe(
      1,
    );
    expect(popup.scrollHeight).toBeLessThanOrEqual(popup.clientHeight);
  });

  it("shows two rows and scrolls vertically past them", async () => {
    const { harness, screen, list, cards, popup } = await open(21);
    using _harness = harness;
    await using _screen = screen;
    const tops = rowTops(cards);
    expect(tops.length).toBeGreaterThan(2);
    expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth);
    expect(list.scrollHeight).toBeGreaterThan(list.clientHeight);
    const visibleBottom = list.getBoundingClientRect().bottom;
    const firstCardInRow = (row: number) =>
      cards.find((card) => Math.round(card.getBoundingClientRect().top) === tops[row])!;
    // The second row is fully shown; the third only peeks, hinting that the list scrolls.
    expect(firstCardInRow(1).getBoundingClientRect().bottom).toBeLessThanOrEqual(visibleBottom);
    expect(firstCardInRow(2).getBoundingClientRect().bottom).toBeGreaterThan(visibleBottom);
    expect(popup.scrollHeight).toBeLessThanOrEqual(popup.clientHeight);
  });
});
