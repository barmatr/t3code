import appCss from "../index.css?inline";
import type { EnvironmentServerConfig } from "@t3tools/client-runtime/connection";
import * as shelfHooks from "../state/olderSettledShelf";
import { createWorkspaceFocusController, workspaceAreaProps } from "../lib/workspaceFocus";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  DEFAULT_CLIENT_SETTINGS,
  EnvironmentId,
  ProjectId,
  ThreadId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { act, fakeTimers, render } from "../../test/render";
import { openCommandPalette } from "../commandPaletteBus";
import { makeThreadFixture } from "../test-fixtures";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { __setClientSettingsForTests, getClientSettings } from "../hooks/useSettings";
import { useThreadRouteTarget } from "../hooks/useThreadRouteTarget";
import { useProjects, useServerConfigs, useQuietThreadShells } from "../state/entities";
import { readEnvironmentScope, useEnvironmentScope } from "../state/session";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { useTerminalUiStateStore } from "../terminalUiStateStore";
import type { Project } from "../types";
import Sidebar from "./Sidebar";
import { THREAD_JUMP_HINT_SHOW_DELAY_MS } from "./Sidebar.logic";
import { SortableThreadRow } from "./sidebar/SidebarThreadRow";
import { SidebarProvider } from "./ui/sidebar";

vi.mock(import("../state/olderSettledShelf"), async (original) => {
  const actual = await original();
  return { ...actual, useOlderSettledShelf: vi.fn(actual.useOlderSettledShelf) };
});
vi.mock("../state/entities", { spy: true });
vi.mock("../state/environments", { spy: true });
vi.mock("../hooks/useHandleNewThread", { spy: true });
vi.mock("../hooks/useThreadRouteTarget", { spy: true });
vi.mock("./sidebar/SidebarThreadRow", { spy: true });
vi.mock("../state/session", { spy: true });
vi.mock("../state/use-orchestration-command", { spy: true });
vi.mock(import("../state/server"), async (original) => {
  const { Atom } = await import("effect/reactivity");
  const { compileResolvedKeybindingsConfig } = await import("@t3tools/shared/keybindings");
  // The desktop defaults: holding Mod alone already matches a thread jump.
  const keybindings = compileResolvedKeybindingsConfig([
    { key: "mod+1", command: "thread.jump.1" },
    { key: "mod+2", command: "thread.jump.2" },
  ]);
  return { ...(await original()), primaryServerKeybindingsAtom: Atom.make(keybindings) };
});
vi.mock("../commandPaletteBus", () => ({
  openCommandPalette: vi.fn(),
  isCommandPaletteOpen: () => false,
}));
vi.mock("./sidebar/SidebarChrome", () => ({
  SidebarChromeHeader: () => null,
  SidebarChromeFooter: () => null,
}));

function project(id: string): Project {
  return {
    id: ProjectId.make(id),
    environmentId: EnvironmentId.make("local"),
    title: id,
    workspaceRoot: `/projects/${id}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    scripts: [],
  };
}

describe("sidebar header new thread", () => {
  it.each([
    { mode: "normal", count: 2, shift: false, picker: true },
    { mode: "boring", count: 2, shift: false, picker: true },
    { mode: "boring", count: 2, shift: true, picker: false },
    { mode: "boring", count: 1, shift: false, picker: false },
  ] as const)("$mode sidebar, $count projects, shift=$shift: picker=$picker", async (scenario) => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      boringSidebarEnabled: scenario.mode === "boring",
    });
    const projects = [project("active"), project("idle")].slice(0, scenario.count);
    const currentProjectRef = {
      environmentId: projects[0]!.environmentId,
      projectId: projects[0]!.id,
    };
    const startThread = vi.fn().mockResolvedValue(null);
    vi.mocked(useProjects).mockReturnValue(projects);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: currentProjectRef,
      defaultProjectFallbackReady: true,
      handleNewThread: startThread,
      routeDraftId: null,
      routeThreadRef: null,
    });
    vi.mocked(openCommandPalette).mockClear();
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "New thread", exact: true }), {
      modifiers: scenario.shift ? ["Shift"] : [],
    });

    if (scenario.picker) {
      expect(openCommandPalette).toHaveBeenCalledExactlyOnceWith({ open: "new-thread-in" });
      expect(startThread).not.toHaveBeenCalled();
    } else {
      expect(openCommandPalette).not.toHaveBeenCalled();
      expect(startThread).toHaveBeenCalledExactlyOnceWith(currentProjectRef);
    }
  });
});

function threadShell(projectId: ProjectId, index: number): EnvironmentThreadShell {
  return makeThreadFixture({
    environmentId: EnvironmentId.make("local"),
    id: ThreadId.make(`thread-${index}`),
    projectId,
    title: `Thread ${index}`,
  });
}

describe("sidebar render isolation", () => {
  // regression: #33100 Cmd+J re-rendered every sidebar row, which took hundreds of ms with many threads
  it("does not re-render thread rows when a quick Mod shortcut opens and focuses the terminal", async () => {
    using stack = new DisposableStack();
    const activeProject = project("active");
    const threads = Array.from({ length: 5 }, (_, index) => threadShell(activeProject.id, index));
    const routeThreadRef: ScopedThreadRef = {
      environmentId: activeProject.environmentId,
      threadId: threads[0]!.id,
    };
    threads.unshift(threadShell(activeProject.id, 100));
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef: routeThreadRef });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: {
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
      },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef,
    });
    const terminal = document.createElement("div");
    terminal.dataset.terminalOwner = "drawer";
    const terminalInput = document.createElement("textarea");
    terminal.append(terminalInput);
    document.body.append(terminal);
    stack.defer(() => terminal.remove());
    stack.defer(() => useTerminalUiStateStore.getState().setTerminalOpen(routeThreadRef, false));
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    await expect.element(screen.getByText("Thread 4").first()).toBeInTheDocument();
    const rowRenders = () => vi.mocked(SortableThreadRow).mock.calls.length;

    using _timers = fakeTimers();
    const modifier = isMacPlatform(navigator.platform) ? "Meta" : "Control";
    const beforeShortcut = rowRenders();
    await userEvent.keyboard(`{${modifier}>}`);
    await act(() => useTerminalUiStateStore.getState().setTerminalOpen(routeThreadRef, true));
    await act(() => terminalInput.focus());
    await userEvent.keyboard(`{/${modifier}}`);
    await act(() => terminalInput.blur());
    expect(
      rowRenders() - beforeShortcut,
      "thread rows re-rendered while opening the terminal with a quick Mod shortcut",
    ).toBe(0);

    const jumpLabelsSince = (start: number) =>
      vi
        .mocked(SortableThreadRow)
        .mock.calls.slice(start)
        .map(([props]) => props.jumpLabel)
        .filter((label) => label !== null);
    const beforeHold = rowRenders();
    await userEvent.keyboard(`{${modifier}>}`);
    await act(() => vi.advanceTimersByTime(THREAD_JUMP_HINT_SHOW_DELAY_MS));
    expect(jumpLabelsSince(beforeHold), "holding Mod showed no jump hints").toHaveLength(2);
    const beforeRelease = rowRenders();
    await userEvent.keyboard(`{/${modifier}}`);
    expect(rowRenders()).toBeGreaterThan(beforeRelease);
    expect(jumpLabelsSince(beforeRelease)).toEqual([]);
  });
});

describe("sidebar thread rename", () => {
  // regression: #35151 an untouched rename wrote back the title it opened with over a newer one
  it.each(["{Enter}", "{Tab}"])(
    "ending an untouched rename with %s keeps a title that arrived while it was open",
    async (finish) => {
      const activeProject = project("active");
      const routeThreadRef: ScopedThreadRef = {
        environmentId: activeProject.environmentId,
        threadId: ThreadId.make("thread-0"),
      };
      const shellTitled = (title: string) => ({ ...threadShell(activeProject.id, 0), title });
      const updateMetadata = vi.fn().mockResolvedValue({ _tag: "Success" });
      vi.mocked(useOrchestrationCommand).mockReturnValue(updateMetadata);
      vi.mocked(readEnvironmentScope).mockReturnValue(true);
      vi.mocked(useEnvironmentScope).mockReturnValue(true);
      vi.mocked(useProjects).mockReturnValue([activeProject]);
      vi.mocked(useQuietThreadShells).mockReturnValue([shellTitled("Fix the login redirect")]);
      vi.mocked(useThreadRouteTarget).mockReturnValue({
        kind: "server",
        threadRef: routeThreadRef,
      });
      vi.mocked(useHandleNewThread).mockReturnValue({
        activeDraftThread: null,
        activeThread: null,
        defaultProjectRef: {
          environmentId: activeProject.environmentId,
          projectId: activeProject.id,
        },
        defaultProjectFallbackReady: true,
        handleNewThread: vi.fn().mockResolvedValue(null),
        routeDraftId: null,
        routeThreadRef,
      });
      const tree = () => (
        <SidebarProvider>
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </SidebarProvider>
      );
      await using screen = await render(tree());
      await userEvent.dblClick(screen.getByText("Fix the login redirect").first());
      const input = screen.getByRole("textbox", { name: "Thread title" });
      await expect.element(input).toHaveValue("Fix the login redirect");

      vi.mocked(useQuietThreadShells).mockReturnValue([shellTitled("Generated title")]);
      await screen.rerender(tree());
      await userEvent.keyboard(finish);

      await expect.element(input).not.toBeInTheDocument();
      expect(updateMetadata).not.toHaveBeenCalled();
    },
  );
});

it("keeps the Working header and running threads reachable while the inbox scrolls", async () => {
  using stack = new DisposableStack();
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  stack.defer(() => style.remove());
  const settings = getClientSettings();
  stack.defer(() => __setClientSettingsForTests(settings));
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    boringSidebarEnabled: false,
    sidebarWorkingShelfEnabled: true,
  });
  const activeProject = project("active");
  const threads = Array.from({ length: 60 }, (_, index) => {
    const thread = threadShell(activeProject.id, index);
    if (index < 50) return thread;
    return {
      ...thread,
      runtime: {
        status: "running" as const,
        activeRunId: null,
        providerInstanceId: thread.providerInstanceId,
        providerName: null,
        lastError: null,
        updatedAt: thread.updatedAt,
      },
    };
  });
  vi.mocked(useProjects).mockReturnValue([activeProject]);
  vi.mocked(useQuietThreadShells).mockReturnValue(threads);
  vi.mocked(useThreadRouteTarget).mockReturnValue({
    kind: "server",
    threadRef: { environmentId: activeProject.environmentId, threadId: threads[0]!.id },
  });
  await using screen = await render(
    <SidebarProvider style={{ height: 480, minHeight: 480 }}>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>,
  );
  const button = screen.getByRole("button", { name: /Working.*10/ });
  await expect.element(button).toBeInTheDocument();
  const header = button.element();
  const viewport = screen.container.querySelector<HTMLElement>(
    '[data-slot="scroll-area-viewport"]',
  )!;
  const shelfList = header.closest("ul")!;
  const rows = shelfList.querySelectorAll<HTMLElement>("[data-thread-item]");
  expect(rows).toHaveLength(10);
  const isInView = (element: Element) => {
    const box = element.getBoundingClientRect();
    const bounds = viewport.getBoundingClientRect();
    expect(box.top).toBeGreaterThanOrEqual(bounds.bottom - 1);
    expect(box.bottom).toBeLessThanOrEqual(shelfList.getBoundingClientRect().bottom + 1);
  };
  expect(viewport.scrollHeight).toBeGreaterThan(viewport.clientHeight * 2);
  const headerTop = header.getBoundingClientRect().top;
  expect(viewport.querySelector('[data-sidebar-parent="shelf:working"]')).toBeNull();
  for (const offset of [0, viewport.scrollHeight / 2, viewport.scrollHeight]) {
    viewport.scrollTop = offset;
    expect(header.getBoundingClientRect().top).toBe(headerTop);
    isInView(header);
    isInView(rows[0]!);
  }
  expect(shelfList.clientHeight).toBeLessThanOrEqual(
    (viewport.clientHeight + shelfList.clientHeight) / 2,
  );
  const before = viewport.scrollTop;
  shelfList.scrollTop = shelfList.scrollHeight;
  expect(shelfList.scrollTop).toBeGreaterThan(0);
  isInView(header);
  isInView(rows[9]!);
  expect(viewport.scrollTop).toBe(before);
  await act(() => (header as HTMLElement).focus());
  await userEvent.keyboard("{ArrowRight}");
  expect(rows[0]!.contains(document.activeElement)).toBe(true);
  await userEvent.keyboard("{ArrowLeft}");
  expect(document.activeElement).toBe(header);
  await act(() => (header as HTMLElement).click());
  expect(header.getAttribute("aria-expanded")).toBe("false");
  expect(shelfList.querySelector("[data-thread-item]")).toBeNull();
});

describe("sidebar settled pagination", () => {
  it("keeps the viewport in place when showing more settled threads", async () => {
    using stack = new DisposableStack();
    const style = document.createElement("style");
    style.textContent = appCss;
    document.head.append(style);
    stack.defer(() => style.remove());
    const focusController = createWorkspaceFocusController(document);
    stack.defer(() => focusController.dispose());
    let loading = false;
    const originalShelf = vi.mocked(shelfHooks.useOlderSettledShelf).getMockImplementation()!;
    using _shelf = vi.spyOn(shelfHooks, "useOlderSettledShelf").mockImplementation((input) => ({
      ...originalShelf(input),
      loading,
      retry: () => {
        loading = true;
      },
    }));
    const activeProject = project("active");
    const threads = Array.from({ length: 70 }, (_, index) =>
      makeThreadFixture({
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
        id: ThreadId.make(`settled-${index}`),
        title: `Settled thread ${index}`,
        settledOverride: "settled",
        settledAt: "2026-01-01T00:00:00.000Z",
      }),
    );
    threads.unshift(threadShell(activeProject.id, 100));
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useThreadRouteTarget).mockReturnValue({
      kind: "server",
      threadRef: { environmentId: activeProject.environmentId, threadId: threads[0]!.id },
    });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: {
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
      },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: { environmentId: activeProject.environmentId, threadId: threads[0]!.id },
    });
    vi.mocked(useServerConfigs).mockReturnValue(
      new Map([
        [
          activeProject.environmentId,
          {
            scratchWorkspaceRoot: null,
            shellThreadFamilies: false,
          } as unknown as EnvironmentServerConfig,
        ],
      ]),
    );
    await using screen = await render(
      <SidebarProvider
        {...workspaceAreaProps("sidebar", 0, "Threads")}
        style={{ height: 400, minHeight: 400 }}
      >
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const shelf = screen.container.querySelector<HTMLElement>(
      '[data-sidebar-row="shelf:settled"]',
    )!;
    if (shelf.getAttribute("aria-expanded") === "false") await act(() => shelf.click());
    const more = screen.getByRole("button", { name: "Show 25 more", exact: true });
    await expect.element(more).toBeInTheDocument();
    const moreButton = more.element() as HTMLButtonElement;
    const viewport = moreButton.closest<HTMLElement>('[data-slot="scroll-area-viewport"]')!;
    viewport.style.height = "300px";
    viewport.style.maxHeight = "300px";
    moreButton.scrollIntoView({ block: "nearest" });
    const before = viewport.scrollTop;
    expect(before).toBeGreaterThan(0);
    moreButton.focus({ preventScroll: true });
    await act(() => moreButton.click());
    await expect
      .element(screen.getByRole("button", { name: "Loading", exact: true }))
      .toBeInTheDocument();
    await expect
      .element(screen.getByRole("button", { name: "Loading", exact: true }))
      .toHaveFocus();
    expect(viewport.scrollTop).toBe(before);
    const loadedRows = screen.container.querySelectorAll("[data-thread-item]").length;
    await act(() => moreButton.click());
    expect(screen.container.querySelectorAll("[data-thread-item]")).toHaveLength(loadedRows);
  });
});

it("preserves the machine, age, search and independent Hot toggles across Direction agentique", async () => {
  using stack = new DisposableStack();
  stack.defer(() => {
    for (const key of ["age", "machine", "hot", "agents-hot", "agents-view"])
      localStorage.removeItem("t4:sidebar-" + key);
  });
  const { agentsProject } = await import("./sidebar/sidebarFilters");
  const { useEnvironmentIdentities } = await import("../state/environments");
  const mac = { ...project(agentsProject.projectId), environmentId: agentsProject.environmentId };
  const distant = { ...project("remote-project"), environmentId: EnvironmentId.make("remote") };
  vi.mocked(useEnvironmentIdentities).mockReturnValue([
    { environmentId: mac.environmentId, label: "Mac" },
    { environmentId: distant.environmentId, label: "T3 distant" },
  ]);
  vi.mocked(useProjects).mockReturnValue([mac, distant]);
  vi.mocked(useThreadRouteTarget).mockReturnValue(null);
  vi.setSystemTime(new Date("2026-11-25T10:00:00Z"));
  stack.defer(() => vi.useRealTimers());
  const recent = "2026-11-25T09:47:00Z";
  const titles = [
    "Publication Slack — durcissement contre un agent malveillant",
    "Agent anti-oubli",
    "Comité de direction",
  ];
  const rows = titles.map((title, index) =>
    makeThreadFixture({
      ...agentsProject,
      id: ThreadId.make("role-" + index),
      title,
      latestUserMessageAt: recent,
    }),
  );
  const remoteThread = makeThreadFixture({
    environmentId: distant.environmentId,
    projectId: distant.id,
    id: ThreadId.make("remote-active"),
    title: "Remote active",
    latestUserMessageAt: recent,
  });
  vi.mocked(useQuietThreadShells).mockReturnValue([
    ...rows,
    remoteThread,
    {
      ...remoteThread,
      id: ThreadId.make("done"),
      title: "Remote settled",
      settledOverride: "settled",
    },
  ]);
  await using screen = await render(
    <SidebarProvider>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>,
  );
  const machine = screen.getByRole("combobox", { name: "Machine", exact: true });
  const age = screen.getByRole("combobox", { name: "Âge des conversations" });
  const agents = screen.getByRole("button", { name: "Direction agentique" });
  const hot = screen.getByRole("button", { name: /^Hot:/ });
  const search = screen.getByRole("combobox", { name: "Search threads" });
  await machine.selectOptions("remote");
  await age.selectOptions("older5d");
  await userEvent.click(hot);
  await expect.element(age).toBeDisabled();
  await search.fill("Remote");
  await expect
    .element(screen.getByText("Remote active", { exact: true }).first())
    .toBeInTheDocument();
  expect(screen.getByText("Remote settled", { exact: true }).query()).toBeNull();
  await userEvent.click(agents);
  await expect.element(hot).toHaveAttribute("aria-pressed", "false");
  await expect.element(search).toHaveValue("");
  const list = screen.container.querySelector('[data-slot="scroll-area-viewport"]')!;
  const order = ["Directeurs", titles[2], "Agents", titles[1], "Divers", titles[0]].map((text) =>
    list.textContent!.indexOf(text!),
  );
  expect(order.every((n, i) => n >= 0 && (i === 0 || n > order[i - 1]!))).toBe(true);
  await userEvent.click(hot);
  await search.fill("agent");
  await userEvent.click(agents);
  await expect.element(hot).toHaveAttribute("aria-pressed", "true");
  await expect.element(search).toHaveValue("Remote");
  await expect.element(machine).toHaveValue("remote");
  await userEvent.click(hot);
  await expect.element(age).toHaveValue("older5d");
  await userEvent.click(agents);
  await expect.element(search).toHaveValue("agent");
  await expect.element(hot).toHaveAttribute("aria-pressed", "true");
});

it("filters at each age using the selected message clock and restores all rows", async () => {
  using stack = new DisposableStack();
  vi.setSystemTime(new Date("2026-11-25T10:00:00Z"));
  stack.defer(() => vi.useRealTimers());
  stack.defer(() => {
    for (const key of ["age", "age-basis"]) localStorage.removeItem("t4:sidebar-" + key);
  });
  const { MessageId } = await import("@t3tools/contracts");
  const DateTime = await import("effect/DateTime");
  const local = project("dates");
  const rows = [4, 30, 120, 2880, 8640].map((minutes, i) => {
    const row = threadShell(local.id, i);
    return {
      ...row,
      title: "Age sample " + i,
      source: {
        ...row.source,
        latestVisibleMessage: {
          id: MessageId.make("answer-" + i),
          role: "assistant" as const,
          text: "Done",
          updatedAt: DateTime.makeUnsafe(Date.parse("2026-11-25T10:00:00Z") - minutes * 60_000),
        },
      },
    };
  });
  vi.mocked(useProjects).mockReturnValue([local]);
  vi.mocked(useQuietThreadShells).mockReturnValue(rows);
  vi.mocked(useThreadRouteTarget).mockReturnValue(null);
  await using screen = await render(
    <SidebarProvider>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>,
  );
  const scope = screen.getByRole("combobox", { name: "Âge des conversations" });
  for (const [value, indices] of [
    ["10m", [0]],
    ["1h", [0, 1]],
    ["1d", [0, 1, 2]],
    ["5d", [0, 1, 2, 3]],
    ["older5d", [4]],
    ["all", [0, 1, 2, 3, 4]],
  ] as const) {
    await scope.selectOptions(value);
    await expect.element(scope).toHaveValue(value);
    await expect
      .poll(() =>
        rows.flatMap((row, i) =>
          screen.getByText(row.title, { exact: true }).first().query() ? [i] : [],
        ),
      )
      .toEqual(indices);
  }
});
