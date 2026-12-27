import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { resolveSidebarRowLayout } from "@t3tools/client-runtime/thread-row-layout";
import { RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { act, type ComponentProps, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { makeThreadShellFixture } from "../../test-fixtures";
import { T4_DEFAULT_THREAD_ROW_LAYOUT } from "./t4-thread-row-layout";
import { ThreadListRow } from "./thread-list-items";
import {
  buildThreadListItems,
  buildThreadListRowItems,
} from "@t3tools/client-runtime/state/thread-list";
import { withStatusTimeLabels } from "./threadListFollowUp";

type Children = { readonly children?: ReactNode };

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  View: ({ children }: Children) => <div>{children}</div>,
  Pressable: ({ children }: Children) => <div>{children}</div>,
  Text: ({ children }: Children) => <span>{children}</span>,
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
}));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ navigate: vi.fn() }) }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => false }));
vi.mock("../../components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("../../components/ui/RowPressable", () => ({
  RowPressable: ({ children, accessibilityLabel }: Children & { accessibilityLabel: string }) => (
    <div role="button" aria-label={accessibilityLabel}>
      {children}
    </div>
  ),
}));
vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: (props: { name: string; tintColorClassName?: string }) => (
    <i data-symbol={props.name} className={props.tintColorClassName} />
  ),
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children, className }: Children & { className?: string }) => (
    <span className={className}>{children}</span>
  ),
}));
vi.mock("../../components/ui/Menu", () => ({ Menu: ({ children }: Children) => children }));
vi.mock("../../components/EnvironmentMachineSymbol", () => ({
  EnvironmentMachineSymbol: () => null,
}));
vi.mock("../../components/ProjectFavicon", () => ({ ProjectFavicon: () => null }));
vi.mock("../../components/ProviderIcon", () => ({
  ProviderIcon: () => null,
  ProviderInstanceIcon: () => null,
}));
vi.mock("./useProjectGroupDrag", () => ({ ProjectGroupDragHandle: () => null }));
vi.mock("./ThreadGroupEditSheet", () => ({
  ThreadGroupIcon: () => null,
  ThreadGroupTint: () => null,
}));
vi.mock("./threadGroupActions", () => ({}));
vi.mock("../keyboard/ThreadJumpHintBadge", () => ({ ThreadJumpHintBadge: () => null }));
vi.mock("../../components/ui/useControlTheme", () => ({ useControlTheme: () => ({}) }));
vi.mock("../../lib/clock", () => ({ useNowAfter: () => Date.now() }));
vi.mock("./CustomSnoozeSheet", () => ({ CustomSnoozeSheet: () => null }));
vi.mock("../../state/atom-registry", () => ({ appAtomRegistry: {} }));
vi.mock("../../state/thread-order", () => ({ threadArrangementOpenAtom: {} }));
vi.mock("../../state/threads", () => ({
  staleThreadRowEnvironmentIdsAtom: {},
  threadEnvironment: { pendingSyncAtom: () => ({}), visit: {}, markUnread: {} },
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => vi.fn() }));
vi.mock("./use-visible-second-clock", () => ({
  useVisibleSecondClock: (_active: boolean, select?: (nowMs: number) => number) =>
    select ? select(Date.now()) : Date.now(),
}));
vi.mock("../../lib/copyTextWithHaptic", () => ({ copyTextWithHaptic: vi.fn() }));
vi.mock("../../lib/copyThreadReference", () => ({ copyThreadReference: vi.fn() }));
vi.mock("../../lib/useUniwindTheme", () => ({ useUniwindTheme: () => "dark" }));
vi.mock("../../i18n/formattingLocale", () => ({ useFormattingLocale: () => "en" }));
vi.mock("../../state/pending-new-tasks-model", () => ({}));
vi.mock("../../state/queries", () => ({ useBranches: vi.fn() }));
vi.mock("./use-new-task-project-defaults", () => ({ useNewTaskProjectDefaults: vi.fn() }));
vi.mock("../../state/thread-pr-presentation", () => ({ resolveThreadPrBadgeAction: vi.fn() }));
vi.mock("../../state/use-thread-pr", () => ({ useThreadPr: () => null }));
vi.mock("../home/swipe-row-activation", () => ({ useSwipeRowDormant: () => false }));
vi.mock("../home/thread-swipe-actions", () => ({
  ThreadSwipeable: ({ children }: { children: (close: () => void) => ReactNode }) =>
    children(() => {}),
}));
vi.mock("./useThreadWorkspace", () => ({ useCanMoveThreadWorkspace: () => false }));
vi.mock("./turnThreadIntoProject", () => ({
  canTurnThreadIntoProject: () => false,
  turnThreadIntoProject: vi.fn(),
}));
vi.mock("./queued-message-icon", () => ({ QueuedMessageIcon: () => null }));
vi.mock("./thread-temperature-marker", () => ({ ThreadTemperatureMarker: () => null }));
vi.mock("./thread-search-match", () => ({ ThreadSearchMatchExcerpt: () => null }));
vi.mock("./ThreadHostPressureIcon", () => ({
  ThreadHostPressureIcon: () => null,
  showThreadHostPressureNote: vi.fn(),
  useThreadHostPressureNote: () => null,
}));
vi.mock("../settings/appearance/useScaledTextRole", () => ({
  useScaledTextRole: () => ({ fontSize: 16, lineHeight: 22 }),
}));
vi.mock("../pull-requests/pullRequestGlyphs", () => ({ PullRequestGlyph: () => null }));
vi.mock("../pull-requests/pullRequestStatus", () => ({ pullRequestStatus: vi.fn() }));

const NOW = Date.UTC(2026, 11, 21, 20);
const MINUTE = 60_000;
const at = (msAgo: number) => new Date(NOW - msAgo).toISOString();
const asked = (msAgo: number) => ({
  hasPendingUserInput: true,
  pendingUserInputAt: at(msAgo),
});
const runtime = (status: string, more: object = {}) =>
  ({ status, ...more }) as EnvironmentThreadShell["runtime"];
const finished = {
  runId: RunId.make("run"),
  status: "completed" as const,
  requestedAt: at(3 * MINUTE),
  startedAt: at(3 * MINUTE),
  completedAt: at(MINUTE),
  assistantMessageId: null,
};

const HOUR = 60 * MINUTE;
const ended = (status: "completed" | "failed", msAgo: number) => ({
  latestRun: { ...finished, status, completedAt: at(msAgo) },
  lastVisitedAt: at(msAgo + MINUTE),
  // A rename since: the row was written, but its status did not start again.
  updatedAt: at(0),
});

it("shows how long every status has lasted, and keeps the word of an undated one", async () => {
  vi.useFakeTimers({ now: NOW });
  using _timers = { [Symbol.dispose]: () => vi.useRealTimers() };
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
  const container = document.createElement("div");
  const root = createRoot(container);
  using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
  const noop = () => {};
  const layout = resolveSidebarRowLayout({}, T4_DEFAULT_THREAD_ROW_LAYOUT);
  const show = async (overrides: Partial<EnvironmentThreadShell>, nowMs = NOW) => {
    vi.setSystemTime(nowMs);
    const thread = makeThreadShellFixture({
      id: ThreadId.make("row"),
      title: "Revue",
      latestUserMessageAt: at(50 * MINUTE),
      ...overrides,
    });
    const now = new Date(nowMs).toISOString();
    const item = withStatusTimeLabels(
      buildThreadListRowItems({
        ...buildThreadListItems({
          threads: [thread],
          environmentId: null,
          searchQuery: "",
          now,
        }),
        pendingTasks: [],
      }),
    )[0]!;
    if (item.type !== "list-thread") throw new Error("Expected a thread row");
    const props = {
      thread,
      variant: item.item.variant,
      wokeAt: item.item.wokeAt,
      timeLabel: item.timeLabel,
      rowLayout: layout,
      project: null,
      providers: undefined,
      providerInstance: null,
      environmentLabel: null,
      onSelectThread: noop,
    } as unknown as ComponentProps<typeof ThreadListRow>;
    await act(async () => root.render(<ThreadListRow {...props} />));
    const row = container.querySelector('[role="button"]')!;
    const icon = row.querySelector("[data-symbol]");
    return {
      icon: icon?.getAttribute("data-symbol") ?? null,
      text: icon ? icon.nextElementSibling!.textContent : row.textContent!.replace("Revue", ""),
      indigo: icon?.nextElementSibling?.className.includes("indigo") ?? false,
      spoken: row.getAttribute("aria-label"),
    };
  };
  const input = (text: string) => ({
    icon: "questionmark.circle.fill",
    text,
    indigo: true,
    spoken: `Revue, Input · ${text}`,
  });

  expect(await show(asked(30_000))).toEqual(input("now"));
  expect(await show(asked(50 * MINUTE))).toEqual(input("50m"));
  expect(
    await show({ ...asked(120 * MINUTE), latestRun: finished, lastVisitedAt: at(0) }),
  ).toMatchObject({ text: "2h", indigo: true });
  expect(await show(asked(3 * 24 * 60 * MINUTE))).toEqual(input("3d"));
  expect(await show(asked(50 * MINUTE), NOW + MINUTE)).toEqual(input("51m"));

  // Raoul answered: the label goes, and a read thread shows its age again.
  expect(await show({ lastVisitedAt: at(0) })).toMatchObject({ icon: null, text: "50m" });
  // A child thread's question shows on its parent with the child's time.
  expect(
    await show({ pendingSubagentRequest: "user_input", pendingSubagentRequestAt: at(12 * MINUTE) }),
  ).toEqual(input("12m"));

  const woke = { snoozedUntil: at(7 * MINUTE), lastVisitedAt: at(24 * HOUR) };
  const failed = { ...ended("failed", 12 * MINUTE), runtime: runtime("failed") };
  const usageLimit = { lastErrorClass: "usage_limit" };
  const working = runtime("running", { activityStartedAt: at(192_000) });
  const dated: ReadonlyArray<[string, string, string, Partial<EnvironmentThreadShell>]> = [
    ["Done", "checkmark.circle.fill", "2h", ended("completed", 2 * HOUR)],
    ["Failed", "exclamationmark.circle.fill", "12m", failed],
    [
      "Limited",
      "exclamationmark.circle.fill",
      "3h",
      { ...ended("failed", 3 * HOUR), runtime: runtime("failed", usageLimit) },
    ],
    [
      "Approval",
      "exclamationmark.shield.fill",
      "50m",
      { ...asked(2 * HOUR), hasPendingApprovals: true, pendingApprovalAt: at(50 * MINUTE) },
    ],
    [
      "Request",
      "person.fill",
      "5m",
      { pendingGuestMessageCount: 1, pendingGuestMessageAt: at(5 * MINUTE) },
    ],
    ["Woke", "alarm.fill", "7m", woke],
    ["Working", "circle.dashed", "3m", { runtime: working }],
    [
      "Waiting",
      "circle.dashed.inset.filled",
      "9m",
      { runtime: runtime("idle"), latestRun: { ...finished, completedAt: at(9 * MINUTE) } },
    ],
  ];
  for (const [name, icon, text, thread] of dated)
    expect(await show(thread)).toMatchObject({
      icon,
      // Work in progress keeps T3's word beside its live timer.
      text: name === "Working" || name === "Waiting" ? `${name} ${text}` : text,
      spoken: expect.stringContaining(`Revue, ${name} · ${text}`),
    });
  // A minute later, with no new event.
  expect(await show(failed, NOW + MINUTE)).toMatchObject({ text: "13m" });

  const worded: ReadonlyArray<[string, Partial<EnvironmentThreadShell>]> = [
    ["Failed", { runtime: runtime("failed") }],
    ["Limited", { runtime: runtime("failed", usageLimit) }],
    ["Approval", { hasPendingApprovals: true }],
    ["Input", { pendingSubagentRequest: "user_input" }],
    ["Request", { pendingGuestMessageCount: 1 }],
    ["Offline", { connectionPhase: "offline", runtime: working }],
    ["Connecting", { connectionPhase: "connecting", runtime: working }],
    ["Reconnecting", { connectionPhase: "reconnecting", runtime: working }],
  ];
  for (const [word, thread] of worded)
    expect(await show(thread)).toMatchObject({ text: word, spoken: `Revue, ${word}` });
  expect(
    await show({ goal: { status: "active" } as EnvironmentThreadShell["goal"], runtime: working }),
  ).toMatchObject({ text: "Goal 3m", spoken: "Revue, Goal · 3m" });
});
