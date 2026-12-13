import appCss from "../index.css?inline";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  useLocation,
} from "@tanstack/react-router";
import type { EnvironmentServerConfig } from "@t3tools/client-runtime/connection";
import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import { INDEFINITE_SNOOZE_UNTIL } from "@t3tools/client-runtime/state/thread-settled";
import * as ThreadUndo from "@t3tools/client-runtime/state/thread-undo";
import * as shelfHooks from "../state/olderSettledShelf";
import { createWorkspaceFocusController, workspaceAreaProps } from "../lib/workspaceFocus";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  DEFAULT_CLIENT_SETTINGS,
  EnvironmentId,
  IssueTrackerKind,
  type LocalApi,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { resolveSidebarRowLayout } from "./sidebar/sidebarRowLayout";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import { AsyncResult } from "effect/reactivity";
import { useSyncExternalStore } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { useState } from "react";

import { act, fakeTimers, render, stubGlobal } from "../../test/render";
import { openCommandPalette } from "../commandPaletteBus";
import { DraftId, useComposerDraftStore } from "../composerDraftStore";
import { makeThreadFixture } from "../test-fixtures";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { useNowMinute } from "../hooks/useNowMinute";
import { __setClientSettingsForTests, getClientSettings } from "../hooks/useSettings";
import { useThreadRouteTarget } from "../hooks/useThreadRouteTarget";
import { I18nProvider } from "../i18n/I18nProvider";
import { settleAndAdvance } from "../settleAndAdvance";
import {
  readEnvironmentServerConfigLoaded,
  readThreadShell,
  useDelegatedUnderParent,
  useProjects,
  useQuietThreadShells,
  useServerConfigs,
} from "../state/entities";
import {
  useConnectedEnvironmentIds,
  useEnvironmentIdentities,
  usePrimaryEnvironmentId,
} from "../state/environments";
import { readEnvironmentScope, useEnvironmentScope } from "../state/session";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { useThreadRunningTerminalIds } from "../state/terminalSessions";
import { useTerminalUiStateStore } from "../terminalUiStateStore";
import { useThreadSelectionStore } from "../threadSelectionStore";
import { readLocalApi } from "../localApi";
import type { Project } from "../types";
import Sidebar from "./Sidebar";
import { THREAD_JUMP_HINT_SHOW_DELAY_MS } from "./Sidebar.logic";
import { SortableThreadRow } from "./sidebar/SidebarThreadRow";
import { SidebarProvider, useSidebar } from "./ui/sidebar";

vi.mock(import("../state/olderSettledShelf"), async (original) => {
  const actual = await original();
  return { ...actual, useOlderSettledShelf: vi.fn(actual.useOlderSettledShelf) };
});
vi.mock("../state/entities", { spy: true });
vi.mock("../state/environments", { spy: true });
vi.mock("../hooks/useHandleNewThread", { spy: true });
vi.mock("../hooks/useNowMinute", { spy: true });
vi.mock("../hooks/useThreadRouteTarget", { spy: true });
vi.mock("./sidebar/SidebarThreadRow", { spy: true });
vi.mock("../state/session", { spy: true });
vi.mock("../state/use-orchestration-command", { spy: true });
vi.mock("../localApi", { spy: true });
vi.mock("../state/terminalSessions", { spy: true });
vi.mock(import("../state/server"), async (original) => {
  const { Atom } = await import("effect/reactivity");
  const { compileResolvedKeybindingsConfig } = await import("@t3tools/shared/keybindings");
  // The desktop defaults: holding Mod alone already matches a thread jump.
  const keybindings = compileResolvedKeybindingsConfig([
    { key: "mod+1", command: "thread.jump.1" },
    { key: "mod+2", command: "thread.jump.2" },
    { key: "mod+shift+[", command: "thread.previous" },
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

// regression: #41549 a grouped project's folder New thread went to the primary copy
describe("sidebar project folder new thread", () => {
  it("starts in the copy of the viewed thread, as the new-thread shortcut does", async () => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: true });
    const primary = EnvironmentId.make("local");
    const dev1 = EnvironmentId.make("dev1");
    const repositoryIdentity = {
      canonicalKey: "github.com/acme/demo-repo",
      locator: {
        source: "git-remote" as const,
        remoteName: "origin",
        remoteUrl: "https://github.com/acme/demo-repo.git",
      },
      displayName: "acme/demo-repo",
    };
    const primaryCopy = { ...project("demo-primary"), repositoryIdentity };
    const dev1Copy = {
      ...project("demo-dev1"),
      environmentId: dev1,
      repositoryIdentity,
    };
    vi.mocked(usePrimaryEnvironmentId).mockReturnValue(primary);
    vi.mocked(useConnectedEnvironmentIds).mockReturnValue([primary, dev1]);
    vi.mocked(useProjects).mockReturnValue([primaryCopy, dev1Copy]);
    const dev1Thread = makeThreadFixture({
      environmentId: dev1,
      id: ThreadId.make("dev1-thread"),
      projectId: dev1Copy.id,
      title: "dev1 work",
    });
    vi.mocked(useQuietThreadShells).mockReturnValue([dev1Thread]);
    const threadRef = scopeThreadRef(dev1, dev1Thread.id);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef });
    const dev1ProjectRef = scopeProjectRef(dev1, dev1Copy.id);
    const startThread = vi.fn().mockResolvedValue(null);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: dev1Thread,
      defaultProjectRef: dev1ProjectRef,
      defaultProjectFallbackReady: true,
      handleNewThread: startThread,
      routeDraftId: null,
      routeThreadRef: threadRef,
    });

    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "New thread in acme/demo-repo" }));

    expect(startThread).toHaveBeenCalledExactlyOnceWith(dev1ProjectRef);
  });
});

// regression: #38623 unsent drafts are listed above threads but mod+1..9 skipped them
describe("sidebar numbered jumps", () => {
  it("numbers the unsent draft at the top before the threads below it", async () => {
    const initial = useComposerDraftStore.getState();
    using stack = new DisposableStack();
    stack.defer(() => useComposerDraftStore.setState(initial, true));
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    const web = project("web");
    vi.mocked(useProjects).mockReturnValue([web]);
    const thread = threadShell(web.id, 0);
    vi.mocked(useQuietThreadShells).mockReturnValue([thread]);
    const threadRef = scopeThreadRef(thread.environmentId, thread.id);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: null,
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn(),
      routeDraftId: null,
      routeThreadRef: threadRef,
    });
    const draftId = DraftId.make("unsent-draft");
    initial.setProjectDraftThreadId(scopeProjectRef(web.environmentId, web.id), draftId, {
      threadId: ThreadId.make("unsent-draft-thread"),
      createdAt: "2026-01-02T00:00:00.000Z",
    });
    initial.setPrompt(draftId, "Unsent prompt");

    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const draftRow = screen.getByTestId("sidebar-draft-row");
    await expect.element(draftRow).toBeInTheDocument();
    await expect.element(screen.getByText("Thread 0").first()).toBeInTheDocument();
    await userEvent.keyboard("{Control>}");
    await expect.element(screen.getByText("Ctrl+1")).toBeVisible();
    await expect.element(draftRow.getByText("Ctrl+1")).toBeVisible();
    await expect.element(screen.getByText("Ctrl+2")).toBeVisible();
    await userEvent.keyboard("{/Control}");

    // Previous thread from the open thread steps up to the draft above it.
    await userEvent.keyboard("{Control>}{Shift>}{BracketLeft}{/Shift}{/Control}");
    await vi.waitFor(() =>
      expect(screen.router!.state.location.pathname).toBe(`/draft/${draftId}`),
    );
    await userEvent.keyboard("{Control>}2{/Control}");
    await vi.waitFor(() =>
      expect(screen.router!.state.location.pathname).not.toBe(`/draft/${draftId}`),
    );
    await userEvent.keyboard("{Control>}1{/Control}");
    await vi.waitFor(() =>
      expect(screen.router!.state.location.pathname).toBe(`/draft/${draftId}`),
    );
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

describe("sidebar project labels for older records", () => {
  it.each(["repository", "repository_path", "separate"] as const)(
    "keeps names on pinned and unpinned threads when grouping by %s",
    async (mode) => {
      using stack = new DisposableStack();
      const previousSettings = getClientSettings();
      stack.defer(() => __setClientSettingsForTests(previousSettings));
      __setClientSettingsForTests({
        ...DEFAULT_CLIENT_SETTINGS,
        sidebarProjectGroupingMode: mode,
      });
      const older = { ...project("older"), title: "Desktop", workspaceRoot: "/projects/Desktop" };
      const newer = {
        ...older,
        id: ProjectId.make("newer"),
        updatedAt: "2026-01-02T00:00:00.000Z",
      };
      const pinned = {
        ...threadShell(older.id, 0),
        pinnedAt: "2026-01-03T00:00:00.000Z",
      };
      const unpinned = threadShell(older.id, 1);
      const current = threadShell(newer.id, 2);
      const threadRef = scopeThreadRef(older.environmentId, unpinned.id);
      vi.mocked(useProjects).mockReturnValue([older, newer]);
      vi.mocked(useQuietThreadShells).mockReturnValue([pinned, unpinned, current]);
      vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef });
      vi.mocked(useHandleNewThread).mockReturnValue({
        activeDraftThread: null,
        activeThread: null,
        defaultProjectRef: scopeProjectRef(newer.environmentId, newer.id),
        defaultProjectFallbackReady: true,
        handleNewThread: vi.fn(),
        routeDraftId: null,
        routeThreadRef: threadRef,
      });

      await using screen = await render(
        <SidebarProvider>
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </SidebarProvider>,
      );
      for (const thread of [pinned, unpinned, current]) {
        const row = screen.getByRole("button", { name: new RegExp(thread.title) });
        await expect.element(row.getByText("Desktop", { exact: true })).toBeInTheDocument();
      }
    },
  );
});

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
    // A real wall-clock minute tick mid-test re-renders every row and reads as a leak.
    vi.mocked(useNowMinute).mockReturnValue("2026-01-01T00:00");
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

  it("only re-renders affected thread rows when switching threads", async () => {
    // Keep visibility subscriptions fixed while counting route-driven renders.
    using _observer = stubGlobal("IntersectionObserver", undefined);
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, sidebarWorkingShelfEnabled: false });

    const activeProject = project("active");
    const threads = ["aa", "ba", "ca", "da"].map((activeOrderKey, index) => ({
      ...threadShell(activeProject.id, index),
      activeOrderKey,
    }));
    const keys = threads.map((thread) =>
      scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
    );
    const settledThread = threads[1]!;
    const selection = useThreadSelectionStore.getState();
    selection.clearSelection();
    stack.defer(() => selection.clearSelection());
    stack.defer(() => ThreadUndo.invalidate("settle", keys[1]!));

    const settle = vi.fn().mockResolvedValue(AsyncResult.success(undefined));
    vi.mocked(useNowMinute).mockReturnValue("2026-01-01T00:00");
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useThreadRouteTarget).mockReset();
    vi.mocked(useServerConfigs).mockReturnValue(
      new Map([
        [
          activeProject.environmentId,
          { environment: { capabilities: {} } } as unknown as EnvironmentServerConfig,
        ],
      ]),
    );
    vi.mocked(readEnvironmentServerConfigLoaded).mockReturnValue(true);
    vi.mocked(useOrchestrationCommand).mockReturnValue(settle);
    vi.mocked(readThreadShell).mockImplementation((ref) =>
      ref.threadId === settledThread.id && settle.mock.calls.length > 0
        ? { ...settledThread, settledOverride: "settled", settledAt: settledThread.createdAt }
        : (threads.find((thread) => thread.id === ref.threadId) ?? null),
    );
    stack.defer(() => {
      vi.mocked(useNowMinute).mockReset();
      vi.mocked(useProjects).mockReset();
      vi.mocked(useQuietThreadShells).mockReset();
      vi.mocked(useServerConfigs).mockReset();
      vi.mocked(readEnvironmentServerConfigLoaded).mockReset();
      vi.mocked(useOrchestrationCommand).mockReset();
      vi.mocked(readThreadShell).mockReset();
    });

    const root = createRootRoute({
      component: () => (
        <SidebarProvider>
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </SidebarProvider>
      ),
    });
    const router = createRouter({
      routeTree: root.addChildren([
        createRoute({ getParentRoute: () => root, path: "/" }),
        createRoute({ getParentRoute: () => root, path: "/$environmentId/$threadId" }),
      ]),
      history: createMemoryHistory({ initialEntries: ["/local/thread-0"] }),
      disableGlobalCatchBoundary: true,
    });
    vi.mocked(useThreadRunningTerminalIds).mockClear();
    await using screen = await render(
      <I18nProvider>
        <RouterProvider router={router} />
      </I18nProvider>,
      {
        // The sidebar needs real route params for each navigation.
        router: false,
      },
    );
    const row = (index: number) =>
      page.elementLocator(screen.container.querySelector(`[data-sidebar-row="${keys[index]}"]`)!);
    const unaffectedRowRenders = () =>
      vi.mocked(useThreadRunningTerminalIds).mock.calls.filter(([ref]) => {
        return ref.threadId === threads[2]!.id || ref.threadId === threads[3]!.id;
      }).length;
    await expect.element(row(0)).toHaveAttribute("aria-current", "page");
    const beforeSwitch = unaffectedRowRenders();
    expect(beforeSwitch).toBeGreaterThan(0);

    await userEvent.click(screen.getByText("Thread 1", { exact: true }));
    await expect.element(row(1)).toHaveAttribute("aria-current", "page");
    expect(unaffectedRowRenders() - beforeSwitch, "unaffected row renders").toBe(0);

    const modifier = isMacPlatform(navigator.platform) ? "Meta" : "Control";
    await userEvent.click(screen.getByText("Thread 3", { exact: true }), { modifiers: [modifier] });
    expect(useThreadSelectionStore.getState().selectedThreadKeys).toEqual(
      new Set([keys[1], keys[3]]),
    );
    expect(router.state.location.pathname).toBe("/local/thread-1");

    await act(() => selection.clearSelection());
    await userEvent.click(row(1).getByRole("button", { name: "Settle thread", exact: true }));
    expect(settle).toHaveBeenCalledExactlyOnceWith({
      environmentId: settledThread.environmentId,
      input: { threadId: settledThread.id },
    });
    await expect.element(row(2)).toHaveAttribute("aria-current", "page");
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

describe("sidebar thread click", () => {
  // regression: #40715 macOS counts quick clicks on different rows, so the next row got detail 2 and was ignored
  it("opens another thread when the click arrives with a double-click count", async () => {
    const activeProject = project("active");
    const threads = [threadShell(activeProject.id, 0), threadShell(activeProject.id, 1)];
    const routeThreadRef: ScopedThreadRef = {
      environmentId: activeProject.environmentId,
      threadId: threads[0]!.id,
    };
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
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
      { router: "/local/thread-0" },
    );
    const navigate = vi.spyOn(screen.router!, "navigate").mockResolvedValue(undefined);

    const openRow = screen.getByText("Thread 0").first().element();
    await act(() => {
      openRow.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, detail: 2 }),
      );
    });
    expect(navigate).not.toHaveBeenCalled();

    const row = screen.getByText("Thread 1").first().element();
    await act(() => {
      row.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 2 }));
    });

    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({ params: expect.objectContaining({ threadId: "thread-1" }) }),
    );
  });
});

describe("sidebar settle and advance", () => {
  it("advances from the parent row when settling an open linked delegated task", async () => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, sidebarWorkingShelfEnabled: false });

    const local = project("local-work");
    const linked = { ...project("linked-work"), environmentId: EnvironmentId.make("linked") };
    const first = { ...threadShell(local.id, 0), activeOrderKey: "aa" };
    const parent = { ...threadShell(local.id, 1), activeOrderKey: "ba" };
    const next = { ...threadShell(local.id, 2), activeOrderKey: "ca" };
    const parentRef = scopeThreadRef(parent.environmentId, parent.id);
    const child = makeThreadFixture({
      environmentId: linked.environmentId,
      projectId: linked.id,
      id: ThreadId.make("delegated-task"),
      delegatedFrom: { ...parentRef, title: parent.title },
    });
    const childRef = scopeThreadRef(child.environmentId, child.id);
    stack.defer(() => ThreadUndo.invalidate("settle", scopedThreadKey(childRef)));

    vi.mocked(useProjects).mockReturnValue([local, linked]);
    vi.mocked(useQuietThreadShells).mockReturnValue([first, parent, next, child]);
    vi.mocked(useDelegatedUnderParent).mockReturnValue(new Set([threadKey(childRef)]));
    vi.mocked(useThreadRouteTarget).mockReset();
    vi.mocked(readEnvironmentServerConfigLoaded).mockReturnValue(true);
    let childShell = child;
    vi.mocked(readThreadShell).mockImplementation((ref) =>
      scopedThreadKey(ref) === scopedThreadKey(childRef)
        ? childShell
        : ([first, parent, next].find((thread) => thread.id === ref.threadId) ?? null),
    );
    const settle = vi.fn().mockImplementation(() => {
      childShell = { ...child, settledOverride: "settled", settledAt: child.createdAt };
      return Promise.resolve(AsyncResult.success(undefined));
    });
    vi.mocked(useOrchestrationCommand).mockReturnValue(settle);
    stack.defer(() => {
      vi.mocked(useProjects).mockReset();
      vi.mocked(useQuietThreadShells).mockReset();
      vi.mocked(useDelegatedUnderParent).mockReset();
      vi.mocked(readEnvironmentServerConfigLoaded).mockReset();
      vi.mocked(readThreadShell).mockReset();
      vi.mocked(useOrchestrationCommand).mockReset();
    });

    const root = createRootRoute({
      component: () => (
        <SidebarProvider>
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </SidebarProvider>
      ),
    });
    const router = createRouter({
      routeTree: root.addChildren([
        createRoute({ getParentRoute: () => root, path: "/" }),
        createRoute({ getParentRoute: () => root, path: "/$environmentId/$threadId" }),
      ]),
      history: createMemoryHistory({ initialEntries: [`/${linked.environmentId}/${child.id}`] }),
      disableGlobalCatchBoundary: true,
    });
    await using screen = await render(<RouterProvider router={router} />, {
      // The sidebar reads the thread params from this router.
      router: false,
    });
    const row = (ref: ScopedThreadRef) =>
      screen.container.querySelector(`[data-sidebar-row="${scopedThreadKey(ref)}"]`);
    expect(row(parentRef)).toHaveAttribute("aria-current", "page");
    expect(row(childRef)).toBeNull();

    await act(() => expect(settleAndAdvance(childRef)).toBe(true));

    expect(settle).toHaveBeenCalledExactlyOnceWith({
      environmentId: linked.environmentId,
      input: { threadId: child.id },
    });
    await vi.waitFor(() =>
      expect(router.state.location.pathname).toBe(`/${local.environmentId}/${next.id}`),
    );
  });
  it.each([
    { change: "deleted", apply: () => [] },
    {
      change: "settled",
      apply: (thread: EnvironmentThreadShell) => [
        { ...thread, settledOverride: "settled" as const, settledAt: thread.createdAt },
      ],
    },
  ])("skips a next thread $change elsewhere while the settle was pending", async ({ apply }) => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, sidebarWorkingShelfEnabled: false });

    const local = project("local-work");
    const current = { ...threadShell(local.id, 0), activeOrderKey: "aa" };
    const changed = { ...threadShell(local.id, 1), activeOrderKey: "ba" };
    const remaining = { ...threadShell(local.id, 2), activeOrderKey: "ca" };
    const currentRef = scopeThreadRef(current.environmentId, current.id);
    stack.defer(() => ThreadUndo.invalidate("settle", scopedThreadKey(currentRef)));

    let shells: ReadonlyArray<EnvironmentThreadShell> = [current, changed, remaining];
    const shellListeners = new Set<() => void>();
    vi.mocked(useProjects).mockReturnValue([local]);
    vi.mocked(useQuietThreadShells).mockImplementation(() =>
      useSyncExternalStore(
        (listener) => {
          shellListeners.add(listener);
          return () => shellListeners.delete(listener);
        },
        () => shells,
      ),
    );
    vi.mocked(useThreadRouteTarget).mockReset();
    vi.mocked(readEnvironmentServerConfigLoaded).mockReturnValue(true);
    let currentShell = current;
    vi.mocked(readThreadShell).mockImplementation((ref) =>
      scopedThreadKey(ref) === scopedThreadKey(currentRef)
        ? currentShell
        : (shells.find((thread) => thread.id === ref.threadId) ?? null),
    );
    const settled = Promise.withResolvers<void>();
    const settle = vi.fn().mockImplementation(async () => {
      await settled.promise;
      currentShell = { ...current, settledOverride: "settled", settledAt: current.createdAt };
      return AsyncResult.success(undefined);
    });
    vi.mocked(useOrchestrationCommand).mockReturnValue(settle);
    stack.defer(() => {
      vi.mocked(useProjects).mockReset();
      vi.mocked(useQuietThreadShells).mockReset();
      vi.mocked(readEnvironmentServerConfigLoaded).mockReset();
      vi.mocked(readThreadShell).mockReset();
      vi.mocked(useOrchestrationCommand).mockReset();
    });

    const root = createRootRoute({
      component: () => (
        <SidebarProvider>
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </SidebarProvider>
      ),
    });
    const router = createRouter({
      routeTree: root.addChildren([
        createRoute({ getParentRoute: () => root, path: "/" }),
        createRoute({ getParentRoute: () => root, path: "/$environmentId/$threadId" }),
      ]),
      history: createMemoryHistory({ initialEntries: [`/${local.environmentId}/${current.id}`] }),
      disableGlobalCatchBoundary: true,
    });
    await using screen = await render(<RouterProvider router={router} />, {
      // The sidebar reads the thread params from this router.
      router: false,
    });
    const row = (thread: EnvironmentThreadShell) =>
      screen.container.querySelector(
        `[data-sidebar-row="${scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))}"]`,
      );
    expect(row(current)).toHaveAttribute("aria-current", "page");

    await act(() => expect(settleAndAdvance(currentRef)).toBe(true));
    expect(settle).toHaveBeenCalledOnce();
    await act(() => {
      shells = [current, ...apply(changed), remaining];
      for (const listener of shellListeners) listener();
    });
    await act(() => settled.resolve());

    await vi.waitFor(() =>
      expect(router.state.location.pathname).toBe(`/${local.environmentId}/${remaining.id}`),
    );
  });
});

describe("sidebar thread menu", () => {
  it("tells the menu whether the keyboard opened it", async () => {
    const activeProject = project("active");
    const thread = threadShell(activeProject.id, 0);
    const threadRef = { environmentId: activeProject.environmentId, threadId: thread.id };
    const show = vi.fn().mockResolvedValue(null);
    vi.mocked(readLocalApi).mockReturnValue({ contextMenu: { show } } as unknown as LocalApi);
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([thread]);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef });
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
      routeThreadRef: threadRef,
    });
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const row = screen.getByText("Thread 0").first();
    await expect.element(row).toBeInTheDocument();
    row.element().closest<HTMLElement>("[data-sidebar-row]")!.focus();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await vi.waitFor(() => expect(show).toHaveBeenCalledTimes(1));
    expect(show.mock.lastCall?.[2]).toBe("keyboard");
    await userEvent.click(row, { button: "right" });
    await vi.waitFor(() => expect(show).toHaveBeenCalledTimes(2));
    expect(show.mock.lastCall?.[2]).toBe("mouse");
  });
});

function MobileSheetProbe() {
  const { openMobile, setOpenMobile } = useSidebar();
  return (
    <button type="button" onClick={() => setOpenMobile(true)}>
      {openMobile ? "Sheet open" : "Sheet closed"}
    </button>
  );
}

async function usePhoneViewport() {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(390, 844);
  return { [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height) };
}

describe("sidebar thread menu on a phone", () => {
  it("closes the sheet when New thread on branch starts the thread", async () => {
    await using _viewport = await usePhoneViewport();
    const activeProject = project("active");
    const thread = makeThreadFixture({
      environmentId: EnvironmentId.make("local"),
      id: ThreadId.make("thread-branch"),
      projectId: activeProject.id,
      title: "Branch thread",
      branch: "feature/login",
    });
    const threadRef = { environmentId: activeProject.environmentId, threadId: thread.id };
    const show = vi.fn().mockResolvedValue("new-thread-on-branch");
    const startThread = vi.fn().mockResolvedValue(null);
    vi.mocked(readLocalApi).mockReturnValue({ contextMenu: { show } } as unknown as LocalApi);
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([thread]);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: {
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
      },
      defaultProjectFallbackReady: true,
      handleNewThread: startThread,
      routeDraftId: null,
      routeThreadRef: threadRef,
    });
    await using screen = await render(
      <SidebarProvider>
        <MobileSheetProbe />
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Sheet closed" }));
    await expect.element(screen.getByRole("button", { name: "Sheet open" })).toBeInTheDocument();
    await userEvent.click(screen.getByText("Branch thread").first(), { button: "right" });
    await vi.waitFor(() => expect(startThread).toHaveBeenCalledTimes(1));
    expect(startThread.mock.lastCall?.[1]).toMatchObject({ branch: "feature/login" });
    await expect.element(screen.getByRole("button", { name: "Sheet closed" })).toBeInTheDocument();
  });

  it("closes the sheet when Add project opens the picker, as New thread does", async () => {
    await using _viewport = await usePhoneViewport();
    vi.mocked(useProjects).mockReturnValue([]);
    vi.mocked(useQuietThreadShells).mockReturnValue([]);
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: null,
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: null,
    });
    vi.mocked(openCommandPalette).mockClear();
    await using screen = await render(
      <SidebarProvider>
        <MobileSheetProbe />
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Sheet closed" }));
    await userEvent.click(screen.getByRole("button", { name: "Add project" }));
    expect(openCommandPalette).toHaveBeenCalledExactlyOnceWith({ open: "add-project" });
    await expect.element(screen.getByRole("button", { name: "Sheet closed" })).toBeInTheDocument();
  });
});

describe("sidebar selection menu", () => {
  it("counts only the selected threads Settle will settle", async () => {
    const activeProject = project("active");
    const activeThread = threadShell(activeProject.id, 0);
    const settledThread = makeThreadFixture({
      environmentId: activeProject.environmentId,
      projectId: activeProject.id,
      id: ThreadId.make("thread-1"),
      title: "Thread 1",
      settledOverride: "settled",
      settledAt: "2026-01-01T00:00:00.000Z",
    });
    const settledRef = { environmentId: activeProject.environmentId, threadId: settledThread.id };
    const show = vi.fn().mockResolvedValue(null);
    vi.mocked(readLocalApi).mockReturnValue({ contextMenu: { show } } as unknown as LocalApi);
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([activeThread, settledThread]);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef: settledRef });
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
      routeThreadRef: settledRef,
    });
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    await expect.element(screen.getByText("Thread 1").first()).toBeInTheDocument();
    const selection = useThreadSelectionStore.getState();
    selection.clearSelection();
    selection.toggleThread(
      scopedThreadKey(scopeThreadRef(activeProject.environmentId, activeThread.id)),
    );
    selection.toggleThread(scopedThreadKey(settledRef));
    await userEvent.click(screen.getByText("Thread 0").first(), { button: "right" });
    await vi.waitFor(() => expect(show).toHaveBeenCalledTimes(1));
    const settleItem = show.mock.lastCall?.[0].find((item: { id: string }) => item.id === "settle");
    expect(settleItem?.label).toBe("Settle (1)");
    selection.clearSelection();
  });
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

  it("retries a failed page without revealing another one", async () => {
    // Threads below `loaded` are listed; a page past them fails while `failing` is set.
    let loaded = 0;
    let failing = false;
    const originalShelf = vi.mocked(shelfHooks.useOlderSettledShelf).getMockImplementation()!;
    using _shelf = vi.spyOn(shelfHooks, "useOlderSettledShelf").mockImplementation((input) => {
      const [, setVersion] = useState(0);
      if (!failing) loaded = Math.max(loaded, input.visibleCount);
      return {
        ...originalShelf(input),
        isListed: (thread) => Number(thread.id.split("-")[1]) < loaded,
        failed: input.visibleCount > loaded,
        retry: () => {
          if (input.visibleCount <= loaded) return;
          failing = false;
          setVersion((version) => version + 1);
        },
      };
    });
    const activeProject = project("active");
    const threads = Array.from({ length: 70 }, (_, index) =>
      makeThreadFixture({
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
        id: ThreadId.make(`settled-${String(index).padStart(2, "0")}`),
        title: `Settled thread ${index}`,
        settledOverride: "settled",
        settledAt: "2026-01-01T00:00:00.000Z",
      }),
    );
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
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
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const shelf = screen.container.querySelector<HTMLElement>(
      '[data-sidebar-row="shelf:settled"]',
    )!;
    if (shelf.getAttribute("aria-expanded") === "false") await act(() => shelf.click());
    const settledRows = () =>
      screen.container.querySelectorAll(
        '[data-sidebar-parent="shelf:settled"][data-sidebar-row]:not([data-sidebar-row="settled:more"])',
      ).length;
    const retryButton = screen.getByRole("button", {
      name: "Could not load older threads. Retry",
      exact: true,
    });
    const moreButton = screen.getByRole("button", { name: /^Show \d+ more$/ });

    await expect.element(moreButton).toBeInTheDocument();
    expect(settledRows()).toBe(10);

    failing = true;
    await act(() => (moreButton.element() as HTMLButtonElement).click());
    await expect.element(retryButton).toBeInTheDocument();
    expect(settledRows()).toBe(10);
    await act(() => (retryButton.element() as HTMLButtonElement).click());
    await expect.element(moreButton).toBeInTheDocument();
    expect(settledRows()).toBe(35);
  });
});

async function useDesktopViewport() {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(1280, 800);
  return { [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height) };
}

/** Elements that poke out of the card, which would paint over the card next to it. */
function overflowingParts(card: HTMLElement) {
  const box = card.getBoundingClientRect();
  return [...card.querySelectorAll<HTMLElement>("*")].flatMap((node) => {
    const rect = node.getBoundingClientRect();
    const past = Math.max(
      rect.right - box.right,
      box.left - rect.left,
      rect.bottom - box.bottom,
      box.top - rect.top,
    );
    return rect.width > 0 && rect.height > 0 && past > 0.5
      ? [`${Math.round(past)}px ${node.outerHTML.slice(0, 60)}`]
      : [];
  });
}

describe("sidebar thread card layout", () => {
  const states = ["plain", "long", "linked", "working", "pinned"] as const;
  const RUNNING_TERMINALS = ["term-1"];
  // Heights per thread state, in the order above, including the li's py-0.5.
  it.each([
    { name: "default", layout: {}, heights: [82, 82, 82, 82, 82] },
    // Heights are measured back at the 16px default, so the card must scale with its contents.
    {
      name: "default, 20px interface font",
      layout: {},
      fontSize: 20,
      heights: [82, 82, 82, 82, 82],
    },
    {
      name: "title beside the project icon",
      layout: {
        top: ["projectIcon", "title", "spacer", "time"],
        middle: ["projectName"],
        bottom: ["branch", "spacer", "terminals", "pullRequest", "issues", "agents"],
      },
      heights: [82, 82, 82, 82, 82],
    },
    {
      name: "everything on one line",
      layout: {
        top: [
          "projectIcon",
          "projectName",
          "title",
          "branch",
          "terminals",
          "pullRequest",
          "issues",
          "agents",
          "spacer",
          "time",
        ],
        middle: [],
        bottom: [],
        hidden: ["environment"],
      },
      heights: [40, 40, 40, 40, 40],
    },
    {
      name: "fixed height",
      layout: {
        top: ["projectIcon", "projectName", "spacer"],
        middle: ["title"],
        bottom: ["branch", "spacer", "agents"],
        // An older layout that kept only one line still means a fixed height.
        keep: ["bottom"],
      },
      heights: [82, 82, 82, 82, 82],
    },
    {
      // A kept line with nothing on it still folds.
      name: "fixed height, title on top, empty middle",
      layout: {
        top: ["projectIcon", "title", "time"],
        middle: [],
        bottom: ["branch", "spacer", "pullRequest", "agents"],
        hidden: ["projectName", "terminals", "issues"],
        keep: ["middle", "bottom"],
      },
      heights: [58, 58, 58, 58, 58],
    },
    {
      name: "fixed height with only the title",
      layout: {
        top: [],
        middle: ["title"],
        bottom: [],
        hidden: [
          "projectIcon",
          "projectName",
          "branch",
          "agents",
          "environment",
          "terminals",
          "subagents",
          "pullRequest",
          "issues",
        ],
        keep: ["middle", "bottom"],
      },
      heights: [64, 64, 64, 64, 64],
    },
    {
      name: "fixed height with only agents under the title",
      layout: {
        top: ["projectIcon", "projectName"],
        middle: ["title"],
        bottom: ["spacer", "agents"],
        hidden: ["branch", "terminals", "pullRequest", "issues", "time"],
        keep: ["middle", "bottom"],
      },
      heights: [82, 82, 82, 82, 82],
    },
    {
      // The time keeps a sparse card's last line, so that line never folds.
      name: "time on the bottom line",
      layout: {
        top: ["projectIcon", "projectName"],
        middle: ["title"],
        bottom: ["branch", "spacer", "time"],
      },
      heights: [82, 82, 82, 82, 82],
    },
    {
      // Under Fit, only the long title takes a second line; the hint stays at one line.
      name: "title wrapping onto two lines",
      layout: { middle: ["title:wrap"] },
      heights: [82, 102, 82, 82, 82],
      reserved: [82, 82, 82, 82, 82],
    },
    {
      // Same height reserves the second line on every card.
      name: "title wrapping, same height",
      layout: { middle: ["title:wrap"], keep: ["middle", "bottom"] },
      heights: [102, 102, 102, 102, 102],
    },
    {
      // On the top line hover controls narrow the title, so it reserves both lines to not jump.
      name: "title wrapping on the top line",
      layout: {
        top: ["projectIcon", "title:wrap", "time"],
        middle: [],
        bottom: ["environment:wide", "spacer", "pullRequest", "agents"],
        hidden: ["projectName"],
      },
      heights: [78, 78, 78, 78, 78],
    },
    {
      // With the time hidden, a status still shows, at the end of the top line.
      name: "time hidden",
      layout: {
        top: ["projectIcon", "projectName", "spacer"],
        middle: ["title"],
        bottom: ["branch", "spacer", "terminals", "pullRequest", "issues", "agents"],
        hidden: ["time"],
      },
      heights: [82, 82, 82, 82, 82],
    },
    {
      // A time that ends the top line sits in the status slot, even after agents fold into it.
      name: "title on top, agents folding into its line",
      layout: {
        top: ["projectIcon", "title", "time"],
        middle: [],
        bottom: ["branch", "agents"],
        hidden: ["projectName", "terminals", "pullRequest", "issues", "environment"],
      },
      heights: [40, 58, 58, 58, 58],
    },
    {
      name: "compact forms",
      layout: {
        top: ["projectIcon", "projectName", "branch:compact", "spacer", "time"],
        middle: ["title", "environment:compact"],
        bottom: ["terminals", "pullRequest", "issues", "spacer", "agents"],
      },
      heights: [64, 64, 82, 64, 64],
    },
    {
      name: "spacers in odd places",
      layout: {
        top: ["spacer", "spacer", "projectIcon", "time", "spacer"],
        middle: ["spacer", "title", "spacer", "agents"],
        bottom: ["spacer", "projectName", "spacer", "branch", "spacer"],
      },
      heights: [82, 82, 82, 82, 82],
    },
    {
      name: "empty middle, title on the bottom line",
      layout: {
        top: ["projectIcon", "projectName", "spacer", "time"],
        middle: [],
        bottom: ["title", "branch", "pullRequest", "issues", "agents"],
      },
      heights: [62, 62, 62, 62, 62],
    },
    // Threads on two machines show the environment; the long thread lives on the second one.
    {
      name: "two environments, default layout",
      layout: {},
      heights: [82, 82, 82, 82, 82],
      environments: 2,
    },
    {
      name: "two environments, wide environment on the bottom line",
      layout: {
        top: ["projectIcon", "projectName", "spacer", "time"],
        middle: ["title"],
        bottom: ["environment:wide", "branch", "spacer", "pullRequest", "issues", "agents"],
      },
      heights: [82, 82, 82, 82, 82],
      environments: 2,
    },
    {
      name: "two environments, wide environment crowding the title's line",
      layout: {
        top: ["projectIcon", "title", "environment:wide", "spacer", "time"],
        middle: [],
        bottom: ["branch", "spacer", "pullRequest", "agents"],
      },
      heights: [40, 58, 58, 58, 58],
      environments: 2,
    },
  ])("$name: every card fits the height it reserves", async (row) => {
    const { layout, heights } = row;
    const environments = "environments" in row ? row.environments : 1;
    const scale = ("fontSize" in row ? row.fontSize : 16) / 16;
    await using _viewport = await useDesktopViewport();
    using stack = new DisposableStack();
    const root = document.documentElement;
    const previousFontSize = root.style.fontSize;
    root.style.fontSize = `${16 * scale}px`;
    stack.defer(() => {
      root.style.fontSize = previousFontSize;
    });
    const style = document.createElement("style");
    style.textContent = appCss;
    document.head.append(style);
    stack.defer(() => style.remove());
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, sidebarRowLayout: layout });
    const shortProject = project("web");
    const longName = "a-project-name-long-enough-to-crowd-any-line-it-is-placed-on";
    const remoteId = EnvironmentId.make("remote");
    const remoteLabel = "Studio Mac mini in the back office";
    const longProject = {
      ...project("long"),
      title: longName,
      ...(environments === 2 && { environmentId: remoteId }),
    };
    const environmentId = shortProject.environmentId;
    vi.mocked(useEnvironmentIdentities).mockReturnValue([
      { environmentId, label: "This Mac" },
      ...(environments === 2 ? [{ environmentId: remoteId, label: remoteLabel }] : []),
    ]);
    stack.defer(() => vi.mocked(useEnvironmentIdentities).mockRestore());
    const thread = (state: (typeof states)[number]) =>
      makeThreadFixture({
        environmentId: state === "long" ? longProject.environmentId : environmentId,
        id: ThreadId.make(`thread-${state}`),
        projectId: state === "long" ? longProject.id : shortProject.id,
        title:
          state === "long"
            ? "A thread title long enough that it can never fit on one sidebar line at all"
            : `Thread ${state}`,
        branch:
          state === "long"
            ? "feature/a-branch-name-long-enough-to-crowd-the-line-it-sits-on-too"
            : state === "plain"
              ? null
              : "fix/login",
        pinnedAt: state === "pinned" ? "2026-01-01T00:00:00.000Z" : null,
        ...(state === "working" && {
          runtime: {
            status: "running" as const,
            activeRunId: null,
            providerInstanceId: ProviderInstanceId.make("codex"),
            providerName: "Codex",
            lastError: null,
            updatedAt: "2026-01-01T00:00:00.000Z",
          },
        }),
        ...(state === "linked" && {
          pullRequests: [
            {
              host: "github.com",
              repository: "pingdotgg/t3code",
              number: 4242,
              url: "https://github.com/pingdotgg/t3code/pull/4242",
              source: "manual" as const,
              linkedAt: "2026-01-01T00:00:00.000Z",
              snapshot: null,
              stack: null,
            },
          ],
          issues: [
            {
              tracker: IssueTrackerKind.make("github"),
              host: "github.com",
              scope: "pingdotgg/t3code",
              key: "123",
              projectId: shortProject.id,
              url: "https://github.com/pingdotgg/t3code/issues/123",
              source: "manual" as const,
              linkedAt: "2026-01-01T00:00:00.000Z",
              displayKey: "#123",
              title: "Login redirect loops",
            },
          ],
        }),
      });
    vi.mocked(useThreadRunningTerminalIds).mockImplementation(({ threadId }) =>
      threadId === ThreadId.make("thread-linked") ? RUNNING_TERMINALS : [],
    );
    stack.defer(() => vi.mocked(useThreadRunningTerminalIds).mockRestore());
    // A server config is what lets rows show linked pull requests and issues.
    const serverConfig = {
      environment: { capabilities: {} },
    } as unknown as EnvironmentServerConfig;
    vi.mocked(useServerConfigs).mockReturnValue(
      new Map([
        [environmentId, serverConfig],
        [remoteId, serverConfig],
      ]),
    );
    vi.mocked(useProjects).mockReturnValue([shortProject, longProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(states.map(thread));
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: { environmentId, projectId: shortProject.id },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: null,
    });
    await using screen = await render(
      <SidebarProvider>
        {/* The app sidebar's width, so crowded lines have to fit it. */}
        <div className="flex w-64 min-w-0 flex-col overflow-hidden">
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </div>
      </SidebarProvider>,
    );
    await expect.element(screen.getByTestId("sidebar-project-folder").first()).toBeVisible();
    for (const state of states) {
      await expect.element(screen.getByText(thread(state).title).first()).toBeVisible();
    }
    if (!("hidden" in layout && layout.hidden.includes("pullRequest"))) {
      await expect.element(screen.getByRole("link", { name: /PR #4242/ })).toBeInTheDocument();
    }
    for (const [index, state] of states.entries()) {
      const item = screen.container.querySelector<HTMLElement>(
        `[data-thread-item$="thread-${state}"]`,
      )!;
      const card = item.querySelector<HTMLElement>("[data-testid=sidebar-row-card] > div")!;
      const reserved =
        Number.parseFloat(getComputedStyle(item).containIntrinsicSize.replace("auto ", "")) / scale;
      expect(Math.round(item.getBoundingClientRect().height / scale), state).toBe(heights[index]);
      expect(reserved + 4, `${state} reserved`).toBe(
        ("reserved" in row ? row.reserved : heights)[index],
      );
      expect(overflowingParts(card), state).toEqual([]);
      if ("top" in layout && layout.top.at(-1) === "time") {
        const inlineTime = card.querySelector(":scope > div:first-child > .tabular-nums");
        expect(inlineTime, `${state}: time outside the status slot`).toBeNull();
      }
      if (state === "working") {
        // The status takes the time's place: on its line, or the top line when the time is hidden.
        const timeLine =
          (["middle", "bottom"] as const).find(
            (line) =>
              line in layout && (layout as Record<string, string[]>)[line]!.includes("time"),
          ) ?? "top";
        const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
        let working: Node | null = null;
        while (working === null && walker.nextNode()) {
          if (walker.currentNode.textContent === "Working") working = walker.currentNode;
        }
        const lines = [...card.children];
        const statusLine = lines.findIndex((line) => line.contains(working));
        expect(statusLine, "working: line holding the status").toBe(
          timeLine === "top" ? 0 : timeLine === "bottom" ? lines.length - 1 : 1,
        );
      }
      // The environment shows wherever the layout places it, as on main, even with one machine.
      const resolved = resolveSidebarRowLayout(layout);
      const placesEnvironment = (["top", "middle", "bottom"] as const).some((line) =>
        resolved[line].some((token) => token.id === "environment"),
      );
      const environmentLabel = state === "long" && environments === 2 ? remoteLabel : "This Mac";
      const showsEnvironment =
        card.querySelector(`[aria-label="${environmentLabel}"]`) !== null ||
        card.textContent?.includes(environmentLabel) === true;
      expect(showsEnvironment, `${state}: environment shown`).toBe(placesEnvironment);
      const title = screen.getByText(thread(state).title, { exact: true }).first().element();
      expect(title.getBoundingClientRect().width, state).toBeGreaterThan(0);
      // Hover swaps the status label for the row's controls.
      await userEvent.hover(card);
      expect(overflowingParts(card), `${state} hovered`).toEqual([]);
    }
  });
});

it("folds ordinary projects independently, keeps all their threads and groups multi-project search results", async () => {
  using stack = new DisposableStack();
  const previous = getClientSettings();
  stack.defer(() => __setClientSettingsForTests(previous));
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: false });
  const first = project("Atlas");
  const second = project("Vega");
  vi.mocked(useProjects).mockReturnValue([first, second, project("Empty")]);
  vi.mocked(useQuietThreadShells).mockReturnValue([
    ...Array.from({ length: 8 }, (_, i) => threadShell(first.id, i)),
    threadShell(second.id, 8),
  ]);
  vi.mocked(useThreadRouteTarget).mockReturnValue(null);
  await using screen = await render(
    <SidebarProvider>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>,
  );
  const atlas = screen.getByRole("button", { name: /^Atlas/ });
  const vega = screen.getByRole("button", { name: /^Vega/ });
  await expect.element(atlas).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByTestId("sidebar-project-folder").elements()).toHaveLength(2);
  await expect.element(screen.getByText("Thread 7", { exact: true }).first()).toBeVisible();
  await userEvent.click(atlas);
  await expect.element(atlas).toHaveAttribute("aria-expanded", "false");
  await expect.element(screen.getByText("Thread 7", { exact: true })).not.toBeInTheDocument();
  await expect.element(screen.getByText("Thread 8", { exact: true }).first()).toBeVisible();
  const search = screen.getByRole("combobox", { name: "Search threads" });
  await search.fill("Thread");
  await expect.element(atlas).toHaveAttribute("aria-expanded", "true");
  await userEvent.click(atlas);
  await userEvent.click(vega);
  await expect.element(vega).toHaveAttribute("aria-expanded", "false");
  const results = screen.getByRole("listbox", { name: "Thread search results" });
  expect(results.getByRole("option").elements()).toHaveLength(0);
  await userEvent.click(vega);
  await expect.element(results.getByRole("option")).toBeVisible();
  await search.fill("Thread 8");
  expect(screen.getByTestId("sidebar-project-folder").elements()).toHaveLength(0);
  await search.fill("");
  await expect.element(atlas).toHaveAttribute("aria-expanded", "false");
  await userEvent.click(atlas);
  await expect.element(screen.getByText("Thread 7", { exact: true }).first()).toBeVisible();
});

it("groups the active and settled shelves when opening Settled reveals a second project", async () => {
  using stack = new DisposableStack();
  const previous = getClientSettings();
  stack.defer(() => __setClientSettingsForTests(previous));
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: false });
  const atlas = project("Atlas");
  const vega = project("Vega");
  vi.mocked(useProjects).mockReturnValue([atlas, vega]);
  vi.mocked(useQuietThreadShells).mockReturnValue([
    threadShell(atlas.id, 0),
    { ...threadShell(vega.id, 1), settledOverride: "settled" },
  ]);
  vi.mocked(useServerConfigs).mockReturnValue(
    new Map([
      [atlas.environmentId, { environment: { capabilities: {} } } as EnvironmentServerConfig],
    ]),
  );
  vi.mocked(useThreadRouteTarget).mockReturnValue(null);
  await using screen = await render(
    <SidebarProvider>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>,
  );
  const shelf = screen.getByRole("button", { name: /^Settled/ });
  await expect.element(shelf).toHaveAttribute("aria-expanded", "false");
  expect(screen.getByTestId("sidebar-project-folder").elements()).toHaveLength(0);
  await userEvent.click(shelf);
  const vegaHeader = screen.getByRole("button", { name: /^Vega/ });
  await expect.element(vegaHeader).toHaveAttribute("aria-expanded", "true");
  await userEvent.click(vegaHeader);
  await expect.element(screen.getByText("Thread 1", { exact: true })).not.toBeInTheDocument();
  await expect.element(screen.getByText("Thread 0", { exact: true }).first()).toBeVisible();
  await userEvent.click(shelf);
  await expect.element(screen.getByTestId("sidebar-project-folder")).not.toBeInTheDocument();
});

it.each(["conversations", "Agents"])(
  "excludes active snoozes from Hot until wake in %s",
  async (view) => {
    using stack = new DisposableStack();
    stack.defer(() => {
      for (const key of ["hot", "agents-hot", "agents-view"])
        localStorage.removeItem("t4:sidebar-" + key);
    });
    using _clock = fakeTimers();
    vi.setSystemTime(new Date("2026-11-25T10:00:00Z"));
    const { agentsProject } = await import("./sidebar/sidebarFilters");
    const scope =
      view === "Agents"
        ? { ...project(agentsProject.projectId), environmentId: agentsProject.environmentId }
        : project("hot-project");
    vi.mocked(useProjects).mockReturnValue([scope]);
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);
    vi.mocked(useServerConfigs).mockReturnValue(
      new Map([
        [
          scope.environmentId,
          { environment: { capabilities: {} } } as unknown as EnvironmentServerConfig,
        ],
      ]),
    );
    const row = (title: string) =>
      makeThreadFixture({
        id: ThreadId.make(title),
        title,
        environmentId: scope.environmentId,
        projectId: scope.id,
        latestUserMessageAt: "2026-11-25T09:55:00Z",
      });
    const snoozedAt = "2026-11-25T09:59:00Z";
    const timed = {
      ...row("Probe timed"),
      snoozedAt,
      snoozedUntil: "2026-11-25T10:00:12Z",
      lastVisitedAt: "2026-11-25T09:00:00Z",
      latestRun: {
        runId: RunId.make("unseen-completion"),
        status: "completed" as const,
        assistantMessageId: null,
        requestedAt: "2026-11-25T09:54:00Z",
        startedAt: "2026-11-25T09:55:00Z",
        completedAt: "2026-11-25T09:56:00Z",
      },
    };
    const indefinite = {
      ...row("Probe indefinite"),
      snoozedAt,
      snoozedUntil: INDEFINITE_SNOOZE_UNTIL,
      hasPendingUserInput: true,
      pendingUserInputAt: "2026-11-25T09:58:00Z",
    };
    const control = row("Probe control");
    vi.mocked(useQuietThreadShells).mockReturnValue([timed, indefinite, control]);
    const tree = () => (
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>
    );
    await using screen = await render(tree());
    if (view === "Agents")
      await userEvent.click(
        screen.getByRole("button", { name: "Direction agentique", exact: true }),
      );
    const listText = () =>
      screen.container.querySelector('[data-slot="scroll-area-viewport"]')!.textContent;
    const shelf = screen.getByRole("button", { name: /^Snoozed/ });
    await userEvent.click(shelf);
    expect(listText()).toContain(timed.title);
    expect(listText()).toContain(indefinite.title);

    const hot = screen.getByRole("button", { name: /^Hot:/ });
    await userEvent.click(hot);
    await expect.element(hot).toHaveAttribute("aria-pressed", "true");
    const search = screen.getByRole("combobox", { name: "Search threads" });
    await search.fill("Probe");
    const results = screen.getByRole("listbox", { name: "Thread search results" });
    await expect.element(results).toBeInTheDocument();
    expect(results.element().textContent).toContain(control.title);
    expect(results.element().textContent).not.toContain(timed.title);
    expect(results.element().textContent).not.toContain(indefinite.title);
    await search.fill("");
    expect(listText()).toContain(control.title);
    expect(listText()).not.toContain("Snoozed");
    expect(listText()).not.toContain(timed.title);
    expect(listText()).not.toContain(indefinite.title);

    await act(() =>
      vi.advanceTimersByTime(
        Date.parse(timed.snoozedUntil) - vi.getMockedSystemTime()!.getTime() - 1,
      ),
    );
    expect(listText()).not.toContain(timed.title);
    await act(() => vi.advanceTimersByTime(1));
    expect(listText()).toContain(timed.title);
    expect(listText()).not.toContain(indefinite.title);
    vi.mocked(useQuietThreadShells).mockReturnValue([
      timed,
      { ...indefinite, snoozedAt: null, snoozedUntil: null },
      control,
    ]);
    await screen.rerender(tree());
    expect(listText()).toContain(indefinite.title);
  },
);

it("preserves the machine, age, search and independent Hot toggles across Direction agentique", async () => {
  using stack = new DisposableStack();
  stack.defer(() => {
    for (const key of ["age", "machine", "hot", "agents-hot", "agents-view"])
      localStorage.removeItem("t4:sidebar-" + key);
  });
  const { agentsProject } = await import("./sidebar/sidebarFilters");
  const { useEnvironmentIdentities } = await import("../state/environments");
  const mac = { ...project(agentsProject.projectId), environmentId: agentsProject.environmentId };
  // This remote copy has the exact same id and title as the Mac project.
  const distant = { ...mac, environmentId: EnvironmentId.make("remote") };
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
  const age = screen.getByRole("combobox", { name: "Thread age" });
  const agents = screen.getByRole("button", { name: "Direction agentique", exact: true });
  const hot = screen.getByRole("button", { name: /^Hot:/ });
  const search = screen.getByRole("combobox", { name: "Search threads" });
  await expect
    .element(screen.getByText("Remote active", { exact: true }).first())
    .toBeInTheDocument();
  expect(screen.getByText(titles[1]!, { exact: true }).query()).toBeNull();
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
  expect(screen.getByText("Remote active", { exact: true }).query()).toBeNull();
  await expect.element(agents).toHaveAttribute("aria-pressed", "true");
  const list = screen.container.querySelector('[data-slot="scroll-area-viewport"]')!;
  const order = ["Directeurs", titles[2], "Agents", titles[1], "Divers", titles[0]].map((text) =>
    list.textContent!.indexOf(text!),
  );
  expect(order.every((n, i) => n >= 0 && (i === 0 || n > order[i - 1]!))).toBe(true);
  expect(list.textContent).not.toContain("Direction factory");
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

it("shows one Direction entity at a time and remembers the chosen one", async () => {
  using stack = new DisposableStack();
  localStorage.setItem("t4:sidebar-agents-view", "true");
  stack.defer(() => localStorage.removeItem("t4:sidebar-agents-view"));
  stack.defer(() => localStorage.removeItem("t4:sidebar-direction-entity"));
  const { directionEntities } = await import("./sidebar/sidebarFilters");
  const [emax, imagine, agents] = directionEntities;
  vi.mocked(useProjects).mockReturnValue(
    directionEntities.map(({ project: ref }) => ({
      ...project(ref.projectId),
      environmentId: ref.environmentId,
    })),
  );
  vi.mocked(useThreadRouteTarget).mockReturnValue(null);
  vi.mocked(useQuietThreadShells).mockReturnValue([
    makeThreadFixture({
      ...emax.project,
      id: ThreadId.make("emax-1"),
      title: "Directeur commercial — EMAX Conseils — semaine du 14/12",
      latestUserMessageAt: "2026-12-13T09:00:00Z",
    }),
    makeThreadFixture({
      ...agents.project,
      id: ThreadId.make("agents-1"),
      title: "Aiguilleur",
      latestUserMessageAt: "2026-12-13T09:00:00Z",
    }),
  ]);
  await using screen = await render(
    <SidebarProvider>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>,
  );
  const position = (label: string) => screen.getByRole("button", { name: label, exact: true });
  await expect.element(position("Agents")).toHaveAttribute("aria-pressed", "true");
  await expect.element(screen.getByText("Aiguilleur", { exact: true })).toBeInTheDocument();
  expect(screen.container.textContent).not.toContain("Directeur commercial");

  await position(emax.label).click();
  await expect
    .element(screen.getByText("Directeur commercial — EMAX Conseils — semaine du 14/12"))
    .toBeInTheDocument();
  await expect.element(screen.getByText("Aiguilleur", { exact: true })).not.toBeInTheDocument();
  expect(localStorage.getItem("t4:sidebar-direction-entity")).toBe(JSON.stringify("emax"));

  await position(imagine.label).click();
  await expect.element(screen.getByText("No threads found")).toBeInTheDocument();
  await expect
    .element(screen.getByText("Directeur commercial — EMAX Conseils — semaine du 14/12"))
    .not.toBeInTheDocument();
});

it("files factory threads under Direction factory in a fixed order, pinned or not, in the list and in search", async () => {
  using stack = new DisposableStack();
  localStorage.setItem("t4:sidebar-agents-view", "true");
  stack.defer(() => localStorage.removeItem("t4:sidebar-agents-view"));
  const { agentsProject } = await import("./sidebar/sidebarFilters");
  const mac = { ...project(agentsProject.projectId), environmentId: agentsProject.environmentId };
  vi.mocked(useProjects).mockReturnValue([mac]);
  vi.mocked(useThreadRouteTarget).mockReturnValue(null);
  const row = (title: string, index: number, pinOrderKey: string | null = null) => ({
    ...makeThreadFixture({
      ...agentsProject,
      id: ThreadId.make("factory-" + index),
      title,
      latestUserMessageAt: "2026-11-25T09:47:00Z",
    }),
    ...(pinOrderKey === null ? {} : { pinnedAt: "2026-11-25T09:00:00.000Z", pinOrderKey }),
  });
  vi.mocked(useQuietThreadShells).mockReturnValue([
    row("Corriger le build", 0),
    row("Factory — Expert recette", 1, "a0"),
    row("Factory — autre", 2, "a1"),
    row("Agent anti-oubli", 3),
    row("Factory — Expert QA", 4),
    row("factory — directeur produit", 5),
    row("Comité de direction", 6),
    row("Factory — Expert technique", 7),
  ]);
  await using screen = await render(
    <SidebarProvider>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>,
  );
  const section = [
    "Direction factory",
    "factory — directeur produit",
    "Factory — Expert technique",
    "Factory — Expert QA",
    "Factory — Expert recette",
    "Factory — autre",
  ];
  const inOrder = (text: string, expected: ReadonlyArray<string>) => {
    const positions = expected.map((part) => text.indexOf(part));
    expect(positions.every((n, i) => n >= 0 && (i === 0 || n > positions[i - 1]!))).toBe(true);
  };
  await expect
    .element(screen.getByText("Factory — Expert QA", { exact: true }).first())
    .toBeInTheDocument();
  const list = screen.container.querySelector('[data-slot="scroll-area-viewport"]')!;
  inOrder(list.textContent!, [
    "Directeurs",
    "Comité de direction",
    ...section,
    "Agents",
    "Agent anti-oubli",
    "Divers",
    "Corriger le build",
  ]);
  await screen.getByRole("combobox", { name: "Search threads" }).fill("Factory");
  const results = screen.getByRole("listbox", { name: "Thread search results" });
  await expect.element(results).toBeInTheDocument();
  inOrder(results.element().textContent!, section);
});

it("opens factory profiles from the keyboard in their fixed order when their pins are reversed", async () => {
  using stack = new DisposableStack();
  localStorage.setItem("t4:sidebar-agents-view", "true");
  stack.defer(() => localStorage.removeItem("t4:sidebar-agents-view"));
  const previousSettings = getClientSettings();
  stack.defer(() => __setClientSettingsForTests(previousSettings));
  __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
  using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
  const { agentsProject } = await import("./sidebar/sidebarFilters");
  const mac = { ...project(agentsProject.projectId), environmentId: agentsProject.environmentId };
  vi.mocked(useProjects).mockReturnValue([mac]);
  // Follow the router, so traversal steps from the thread it just opened.
  vi.mocked(useThreadRouteTarget).mockImplementation(() => {
    const [, environmentId, threadId] = useLocation({ select: (l) => l.pathname }).split("/");
    return environmentId && threadId
      ? {
          kind: "server",
          threadRef: scopeThreadRef(EnvironmentId.make(environmentId), ThreadId.make(threadId)),
        }
      : null;
  });
  stack.defer(() => vi.mocked(useThreadRouteTarget).mockReset());
  const row = (id: string, title: string, pinOrderKey: string | null = null) => ({
    ...makeThreadFixture({
      ...agentsProject,
      id: ThreadId.make(id),
      title,
      latestUserMessageAt: "2026-11-25T09:47:00Z",
    }),
    ...(pinOrderKey === null ? {} : { pinnedAt: "2026-11-25T09:00:00.000Z", pinOrderKey }),
  });
  vi.mocked(useQuietThreadShells).mockReturnValue([
    row("agent", "Agent anti-oubli"),
    row("recette", "Factory — Expert recette", "a0"),
    row("qa", "Factory — Expert QA", "a1"),
    row("technique", "Factory — Expert technique", "a2"),
    row("produit", "Factory — Directeur produit", "a3"),
    row("autre", "Factory — autre"),
    row("comite", "Comité de direction"),
  ]);
  await using screen = await render(
    <SidebarProvider>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>,
  );
  await expect
    .element(screen.getByText("Factory — Expert QA", { exact: true }).first())
    .toBeInTheDocument();
  const opened = () => screen.router!.state.location.pathname.split("/").at(-1);
  const order = ["comite", "produit", "technique", "qa", "recette", "autre", "agent"];
  for (const id of order.toReversed()) {
    await userEvent.keyboard("{Control>}{Shift>}{BracketLeft}{/Shift}{/Control}");
    await vi.waitFor(() => expect(opened()).toBe(id));
  }
  await userEvent.keyboard("{Control>}2{/Control}");
  await vi.waitFor(() => expect(opened()).toBe("produit"));
});

it("shelves a snoozed and a settled factory profile, then returns the first under Direction factory when it wakes", async () => {
  using stack = new DisposableStack();
  localStorage.setItem("t4:sidebar-agents-view", "true");
  stack.defer(() => localStorage.removeItem("t4:sidebar-agents-view"));
  using _clock = fakeTimers();
  vi.setSystemTime(new Date("2026-11-25T10:00:00Z"));
  const { agentsProject } = await import("./sidebar/sidebarFilters");
  const mac = { ...project(agentsProject.projectId), environmentId: agentsProject.environmentId };
  vi.mocked(useProjects).mockReturnValue([mac]);
  vi.mocked(useThreadRouteTarget).mockReturnValue(null);
  vi.mocked(useServerConfigs).mockReturnValue(
    new Map([
      [
        mac.environmentId,
        { environment: { capabilities: {} } } as unknown as EnvironmentServerConfig,
      ],
    ]),
  );
  stack.defer(() => vi.mocked(useServerConfigs).mockReset());
  const row = (id: string, title: string) =>
    makeThreadFixture({
      ...agentsProject,
      id: ThreadId.make(id),
      title,
      latestUserMessageAt: "2026-11-25T09:47:00Z",
    });
  const snoozedUntil = "2026-11-25T10:00:12Z";
  vi.mocked(useQuietThreadShells).mockReturnValue([
    row("produit", "Factory — Directeur produit"),
    { ...row("qa", "Factory — Expert QA"), snoozedAt: "2026-11-25T09:59:00Z", snoozedUntil },
    {
      ...row("recette", "Factory — Expert recette"),
      settledOverride: "settled",
      settledAt: "2026-11-25T09:58:00Z",
    },
    row("technique", "Factory — Expert technique"),
  ]);
  await using screen = await render(
    <SidebarProvider>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>,
  );
  await userEvent.click(screen.getByRole("button", { name: /^Snoozed/ }));
  await userEvent.click(screen.getByRole("button", { name: /^Settled/ }));
  const list = screen.container.querySelector('[data-slot="scroll-area-viewport"]')!;
  const titles = [
    "Factory — Directeur produit",
    "Factory — Expert technique",
    "Factory — Expert QA",
    "Factory — Expert recette",
  ];
  const headers = ["Directeurs", "Direction factory", "Agents", "Divers", "Snoozed", "Settled"];
  const occurrences = (text: string, part: string) => {
    const found: number[] = [];
    for (let at = text.indexOf(part); at !== -1; at = text.indexOf(part, at + part.length))
      found.push(at);
    return found;
  };
  // Removed rows fade out as inert clones (Sidebar.motion.ts); they are not listed.
  const listedText = () => {
    const walker = document.createTreeWalker(list, NodeFilter.SHOW_TEXT);
    let text = "";
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode())
      if (!node.parentElement?.closest("[inert]")) text += node.textContent;
    return text;
  };
  // Every listed row, under the last header before it, so a row shown twice counts twice.
  const groups = () => {
    const text = listedText();
    const marks = [
      ...headers.flatMap((header) => occurrences(text, header).map((at) => ({ at, header }))),
      ...titles.flatMap((title) => occurrences(text, title).map((at) => ({ at, title }))),
    ].toSorted((a, b) => a.at - b.at);
    const result: Array<[string, string[]]> = [];
    for (const mark of marks) {
      if ("header" in mark) result.push([mark.header, []]);
      else result.at(-1)![1].push(mark.title);
    }
    return result.filter(([, rows]) => rows.length > 0);
  };
  await expect
    .element(screen.getByText("Factory — Expert recette", { exact: true }).first())
    .toBeInTheDocument();
  expect(groups()).toEqual([
    ["Direction factory", ["Factory — Directeur produit", "Factory — Expert technique"]],
    ["Snoozed", ["Factory — Expert QA"]],
    ["Settled", ["Factory — Expert recette"]],
  ]);
  await act(() =>
    vi.advanceTimersByTime(Date.parse(snoozedUntil) - vi.getMockedSystemTime()!.getTime() - 1),
  );
  expect(groups()[1]).toEqual(["Snoozed", ["Factory — Expert QA"]]);
  await act(() => vi.advanceTimersByTime(1));
  expect(groups()).toEqual([
    [
      "Direction factory",
      ["Factory — Directeur produit", "Factory — Expert technique", "Factory — Expert QA"],
    ],
    ["Settled", ["Factory — Expert recette"]],
  ]);
});

it("shows a factory thread without role headers outside Direction agentique, in the list and in search", async () => {
  const atlas = project("Atlas");
  vi.mocked(useProjects).mockReturnValue([atlas]);
  vi.mocked(useThreadRouteTarget).mockReturnValue(null);
  vi.mocked(useQuietThreadShells).mockReturnValue(
    ["Factory — Expert QA", "Comité de direction", "Corriger le build"].map((title, index) => ({
      ...threadShell(atlas.id, index),
      title,
    })),
  );
  await using screen = await render(
    <SidebarProvider>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>,
  );
  await expect
    .element(screen.getByText("Factory — Expert QA", { exact: true }).first())
    .toBeInTheDocument();
  const list = screen.container.querySelector('[data-slot="scroll-area-viewport"]')!;
  for (const header of ["Directeurs", "Direction factory", "Agents", "Divers"])
    expect(list.textContent).not.toContain(header);
  await screen.getByRole("combobox", { name: "Search threads" }).fill("Factory");
  const results = screen.getByRole("listbox", { name: "Thread search results" });
  await expect.element(results.getByText("Factory — Expert QA")).toBeInTheDocument();
  expect(results.element().textContent).not.toContain("Direction factory");
});

it("keeps Agents available as a destination when only its remote namesake is connected", async () => {
  using stack = new DisposableStack();
  stack.defer(() => localStorage.removeItem("t4:sidebar-agents-view"));
  const { agentsProject } = await import("./sidebar/sidebarFilters");
  const remote = {
    ...project(agentsProject.projectId),
    environmentId: EnvironmentId.make("remote"),
  };
  vi.mocked(useProjects).mockReturnValue([remote]);
  vi.mocked(useQuietThreadShells).mockReturnValue([
    { ...threadShell(remote.id, 0), environmentId: remote.environmentId },
  ]);
  vi.mocked(useThreadRouteTarget).mockReturnValue(null);
  await using screen = await render(
    <SidebarProvider>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>,
  );
  const toggle = screen.getByRole("button", { name: "Direction agentique", exact: true });
  await userEvent.click(toggle);
  await expect.element(screen.getByText("Environment unavailable")).toBeVisible();
  expect(screen.getByText("Thread 0", { exact: true }).query()).toBeNull();
  await expect
    .element(screen.getByRole("button", { name: "New thread", exact: true }))
    .toBeDisabled();
  await userEvent.click(toggle);
  await expect.element(screen.getByText("Thread 0", { exact: true }).first()).toBeVisible();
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
  const scope = screen.getByRole("combobox", { name: "Thread age" });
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
