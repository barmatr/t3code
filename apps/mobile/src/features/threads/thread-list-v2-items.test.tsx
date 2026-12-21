import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { resolveSidebarRowLayout } from "@t3tools/client-runtime/thread-row-layout";
import { RunId, ThreadId } from "@t3tools/contracts";
import { act, type ComponentProps, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { makeThreadShellFixture } from "../../test-fixtures";
import { T4_DEFAULT_THREAD_ROW_LAYOUT } from "./t4-thread-row-layout";
import { ThreadListV2Row } from "./thread-list-v2-items";
import { buildThreadListV2Items, buildThreadListV2ListItems } from "./threadListV2";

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
vi.mock("./CustomSnoozeSheet", () => ({ CustomSnoozeSheet: () => null }));
vi.mock("../../state/atom-registry", () => ({ appAtomRegistry: {} }));
vi.mock("../../state/thread-order", () => ({ threadArrangementOpenAtom: {} }));
vi.mock("../../state/threads", () => ({
  threadEnvironment: { pendingSyncAtom: () => ({}), visit: {}, markUnread: {} },
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => vi.fn() }));
vi.mock("./use-visible-second-clock", () => ({ useVisibleSecondClock: () => Date.now() }));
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
const finished = {
  runId: RunId.make("run"),
  status: "completed" as const,
  requestedAt: at(3 * MINUTE),
  startedAt: at(3 * MINUTE),
  completedAt: at(MINUTE),
  assistantMessageId: null,
};

it("shows how long a question has waited, and leaves the other statuses alone", async () => {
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
    const item = buildThreadListV2ListItems({
      items: buildThreadListV2Items({
        threads: [thread],
        environmentId: null,
        searchQuery: "",
        now,
      }).items,
      pendingTasks: [],
      snoozeLabelNow: now,
    })[0]!;
    if (item.type !== "v2-thread") throw new Error("Expected a thread row");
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
    } as unknown as ComponentProps<typeof ThreadListV2Row>;
    await act(async () => root.render(<ThreadListV2Row {...props} />));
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
    icon: "questionmark.bubble",
    text,
    indigo: true,
    spoken: `Revue, Input · ${text}`,
  });

  expect(await show(asked(30_000))).toEqual(input("<1m"));
  expect(await show(asked(50 * MINUTE))).toEqual(input("50m"));
  expect(
    await show({ ...asked(120 * MINUTE), latestRun: finished, lastVisitedAt: at(0) }),
  ).toMatchObject({ text: "2h", indigo: true });
  expect(await show(asked(3 * 24 * 60 * MINUTE))).toEqual(input("3d"));
  expect(await show(asked(50 * MINUTE), NOW + MINUTE)).toEqual(input("51m"));

  // Raoul answered: the label goes, and a read thread shows its age again.
  expect(await show({ lastVisitedAt: at(0) })).toMatchObject({ icon: null, text: "50m" });
  // A child thread's question reaches this row without a time.
  expect(await show({ pendingSubagentRequest: "user_input" })).toMatchObject({ text: "Input" });
  expect(await show({ ...asked(50 * MINUTE), hasPendingApprovals: true })).toMatchObject({
    icon: "exclamationmark.shield",
    text: "Approval",
    indigo: false,
  });
  expect(await show({ latestRun: finished, lastVisitedAt: at(2 * MINUTE) })).toMatchObject({
    icon: "checkmark.circle",
    text: "Done",
  });
  expect(
    await show({
      latestRun: { ...finished, status: "running", completedAt: null, startedAt: at(192_000) },
      runtime: {
        status: "running",
        activityStartedAt: at(192_000),
      } as EnvironmentThreadShell["runtime"],
    }),
  ).toMatchObject({ icon: "circle.dashed", text: "3m" });
});
