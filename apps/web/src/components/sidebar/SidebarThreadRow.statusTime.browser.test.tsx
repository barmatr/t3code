import "~/index.css";
import { resolveSidebarRowLayout } from "@t3tools/client-runtime/thread-row-layout";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ComponentProps } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { act, fakeTimers, render } from "../../../test/render";
import { makeThreadFixture } from "../../test-fixtures";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import { SidebarThreadRow } from "./SidebarThreadRow";

const NOW = Date.parse("2026-12-21T20:00:00.000Z");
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
// The one-line row Raoul uses.
const layout = resolveSidebarRowLayout({
  top: ["projectIcon", "environment:compact", "time", "title:truncate", "spacer", "agents"],
  middle: [],
  bottom: [],
  hidden: ["projectName", "branch:wide", "subagents", "issues", "pullRequest", "terminals"],
});
const noop = () => {};
const runtime = (status: string, more: object = {}) =>
  ({ status, ...more }) as EnvironmentThreadShell["runtime"];
const ended = (status: "completed" | "failed", msAgo: number) => ({
  latestRun: { ...finished, status, completedAt: at(msAgo) },
  lastVisitedAt: at(msAgo + MINUTE),
  // A rename since: the row was written, but its status did not start again.
  updatedAt: at(0),
});
const HOUR = 60 * MINUTE;
const rowText = (container: Element, title: string) =>
  [...container.querySelectorAll<HTMLElement>("[data-thread-item]")]
    .find((row) => row.textContent!.includes(title))!
    .textContent!.replace(title, "");
const rowName = (container: Element, title: string) =>
  [...container.querySelectorAll("[data-thread-item] [aria-label], [data-thread-item]")]
    .map((element) => element.getAttribute("aria-label"))
    .find((label) => label?.startsWith(`${title},`));

/** Every status with a known start: its thread, and the name and time its row shows. */
const DATED: ReadonlyArray<{
  readonly name: string;
  readonly time: string;
  readonly thread: Partial<EnvironmentThreadShell>;
  readonly wokeAt?: string;
}> = [
  { name: "Done", time: "2h", thread: ended("completed", 2 * HOUR) },
  {
    name: "Failed",
    time: "12m",
    thread: { ...ended("failed", 12 * MINUTE), runtime: runtime("failed") },
  },
  {
    name: "Limited",
    time: "3h",
    thread: {
      ...ended("failed", 3 * HOUR),
      runtime: runtime("failed", { lastErrorClass: "usage_limit" }),
    },
  },
  {
    name: "Approval",
    time: "50m",
    thread: { hasPendingApprovals: true, pendingApprovalAt: at(50 * MINUTE) },
  },
  {
    name: "Request",
    time: "5m",
    thread: { pendingGuestMessageCount: 1, pendingGuestMessageAt: at(5 * MINUTE) },
  },
  { name: "Input", time: "3d", thread: asked(72 * HOUR) },
  {
    name: "Woke",
    time: "7m",
    thread: { snoozedUntil: at(7 * MINUTE), lastVisitedAt: at(24 * HOUR) },
    wokeAt: at(7 * MINUTE),
  },
  {
    name: "Working",
    time: "3m",
    thread: { runtime: runtime("running", { activityStartedAt: at(3 * MINUTE) }) },
  },
  {
    name: "Waiting",
    time: "9m",
    thread: { runtime: runtime("idle"), latestRun: { ...finished, completedAt: at(9 * MINUTE) } },
  },
];

/** What keeps its word: no known start, a connection state, or an icon shared with Working. */
const WORDED: ReadonlyArray<{
  readonly title: string;
  readonly text: string;
  readonly thread: Partial<EnvironmentThreadShell>;
  readonly wokeAt?: string;
}> = [
  { title: "No failure time", text: "Failed", thread: { runtime: runtime("failed") } },
  {
    title: "No limit time",
    text: "Limited",
    thread: { runtime: runtime("failed", { lastErrorClass: "usage_limit" }) },
  },
  { title: "No approval time", text: "Approval", thread: { hasPendingApprovals: true } },
  { title: "No question time", text: "Input", thread: { pendingSubagentRequest: "user_input" } },
  { title: "No guest time", text: "Request", thread: { pendingGuestMessageCount: 1 } },
  {
    title: "No wake time",
    text: "Woke",
    thread: { snoozedUntil: at(-HOUR), lastVisitedAt: at(24 * HOUR) },
    wokeAt: at(7 * MINUTE),
  },
  { title: "No work time", text: "Working", thread: { remoteWorking: true } },
  {
    title: "Toward a goal",
    text: "Goal3m",
    thread: {
      goal: { status: "active" } as EnvironmentThreadShell["goal"],
      runtime: runtime("running", { activityStartedAt: at(3 * MINUTE) }),
    },
  },
  {
    title: "Preparing",
    text: "Setting up3m",
    thread: { runtime: runtime("preparing", { activityStartedAt: at(3 * MINUTE) }) },
  },
  ...(["connecting", "reconnecting", "offline"] as const).map((connectionPhase) => ({
    title: `Link ${connectionPhase}`,
    text: connectionPhase[0]!.toUpperCase() + connectionPhase.slice(1),
    thread: {
      connectionPhase,
      runtime: runtime("running", { activityStartedAt: at(3 * MINUTE) }),
    },
  })),
];

function Row(props: {
  readonly title: string;
  readonly thread: Partial<EnvironmentThreadShell>;
  readonly variant?: "card" | "folder";
  readonly wokeAt?: string;
  readonly onAcknowledgeWoke?: () => void;
}) {
  const thread = makeThreadFixture({
    id: ThreadId.make(props.title),
    title: props.title,
    latestUserMessageAt: at(9 * 60 * MINUTE),
    runtime: null,
    ...props.thread,
  });
  const row = {
    thread,
    variant: props.variant ?? "card",
    layout,
    variantAction: "settle",
    settlementSupported: true,
    snoozeSupported: true,
    pinningSupported: true,
    isPinned: false,
    dropVerb: null,
    dragOverPinned: false,
    sweepAction: null,
    snoozeWakeLabelText: null,
    wokeAt: props.wokeAt ?? null,
    onAcknowledgeWoke: props.onAcknowledgeWoke ?? noop,
    isActive: false,
    isRouteThread: false,
    readOpensPullRequestsInRightPanel: () => false,
    jumpLabel: null,
    environmentLabel: "MacBook",
    environmentMachine: "laptop",
    project: null,
    projectDisplayName: null,
    providerEntryByInstanceId: new Map([
      [
        ProviderInstanceId.make("codex"),
        { instanceId: ProviderInstanceId.make("codex"), driverKind: "codex", models: [] },
      ],
    ]),
    timestampFormat: "24-hour",
    onThreadClick: noop,
    onThreadActivate: noop,
    onContextMenu: noop,
    isRenaming: false,
    renamingTitle: "",
  } as unknown as ComponentProps<typeof SidebarThreadRow>;
  return <SidebarThreadRow {...row} />;
}

it("shows how long a question has waited, minute by minute", async () => {
  using _clock = fakeTimers();
  vi.setSystemTime(NOW);
  await using screen = await render(
    <ul className="dark w-96 bg-sidebar p-1 text-sidebar-foreground">
      <Row title="Seconds" thread={asked(30_000)} />
      <Row title="Minutes" thread={asked(50 * MINUTE)} />
      <Row
        title="Read hours"
        thread={{ ...asked(120 * MINUTE), latestRun: finished, lastVisitedAt: at(0) }}
      />
      <Row title="Days" thread={asked(3 * 24 * 60 * MINUTE)} />
      <Row title="Folder" variant="folder" thread={asked(50 * MINUTE)} />
      <Row
        title="Child question"
        thread={{ pendingSubagentRequest: "user_input", pendingSubagentRequestAt: at(12 * MINUTE) }}
      />
      <Row title="Answered" thread={{ lastVisitedAt: at(0) }} />
    </ul>,
  );
  const names = () =>
    [...screen.container.querySelectorAll("[data-thread-item] [aria-label], [data-thread-item]")]
      .map((element) => element.getAttribute("aria-label"))
      .filter((label) => label !== null && / · |Input|Answered/.test(label));
  const text = (title: string) => rowText(screen.container, title);

  expect(text("Seconds")).toContain("<1m");
  expect(text("Minutes")).toContain("50m");
  expect(text("Read hours")).toContain("2h");
  expect(text("Days")).toContain("3d");
  expect(text("Folder")).toContain("50m");
  expect(text("Child question")).toContain("12m");
  for (const title of ["Seconds", "Minutes", "Read hours", "Days", "Folder", "Child question"])
    expect(text(title)).not.toContain("Input");
  expect(text("Answered")).toContain("9h");
  expect(names()).toEqual(
    expect.arrayContaining(["Seconds, Input · <1m", "Minutes, Input · 50m", "Days, Input · 3d"]),
  );

  await act(() => vi.advanceTimersByTime(MINUTE));
  expect(text("Minutes")).toContain("51m");
  expect(text("Folder")).toContain("51m");
  expect(text("Read hours")).toContain("2h");
  expect(names()).toContain("Minutes, Input · 51m");
});

it("names the wait in the hover card", async () => {
  using _clock = fakeTimers({ now: NOW });
  await using screen = await render(
    <SharedTooltipProvider>
      <ul className="dark w-96 bg-sidebar p-1 text-sidebar-foreground">
        <Row title="Hovered" thread={asked(120 * MINUTE)} />
      </ul>
    </SharedTooltipProvider>,
  );
  await userEvent.hover(screen.getByText("Hovered"));
  await act(() => vi.advanceTimersByTime(2_000));
  await expect.element(page.getByText("Input · 2h")).toBeVisible();
});

it.each(["card", "folder"] as const)(
  "says how long every status has lasted in a %s row, and names it for speech",
  async (variant) => {
    using _clock = fakeTimers();
    vi.setSystemTime(NOW);
    await using screen = await render(
      <ul className="dark w-96 bg-sidebar p-1 text-sidebar-foreground">
        {DATED.map(({ name, thread, wokeAt }) => (
          <Row
            key={name}
            title={`${name} row`}
            variant={variant}
            thread={thread}
            {...(wokeAt === undefined ? {} : { wokeAt })}
          />
        ))}
        {WORDED.map(({ title, thread, wokeAt }) => (
          <Row
            key={title}
            title={title}
            variant={variant}
            thread={thread}
            {...(wokeAt === undefined ? {} : { wokeAt })}
          />
        ))}
      </ul>,
    );
    for (const { name, time } of DATED) {
      const text = rowText(screen.container, `${name} row`);
      expect(text).toContain(time);
      // Woke stays in the page for screen readers, out of sight.
      if (name !== "Woke") expect(text).not.toContain(name);
      expect(rowName(screen.container, `${name} row`)).toBe(`${name} row, ${name} · ${time}`);
    }
    for (const { title, text } of WORDED) {
      // A folder row has no room for the word and a timer.
      expect(rowText(screen.container, title)).toContain(
        variant === "folder" ? text.replace("3m", "") : text,
      );
    }
    await act(() => vi.advanceTimersByTime(MINUTE));
    expect(rowText(screen.container, "Failed row")).toContain("13m");
    expect(rowText(screen.container, "Working row")).toContain("4m");
    expect(rowName(screen.container, "Woke row")).toBe("Woke row, Woke · 8m");
  },
);

it("keeps the wake time beside its menu, which dismisses it", async () => {
  using _clock = fakeTimers({ now: NOW });
  const onAcknowledgeWoke = vi.fn();
  const woke = DATED.find(({ name }) => name === "Woke")!;
  await using screen = await render(
    <ul className="dark w-96 bg-sidebar p-1 text-sidebar-foreground">
      <Row
        title="Back"
        thread={woke.thread}
        wokeAt={woke.wokeAt!}
        onAcknowledgeWoke={onAcknowledgeWoke}
      />
    </ul>,
  );
  await expect.element(screen.getByRole("button", { name: "Back, Woke · 7m" })).toBeVisible();
  await expect.element(screen.getByText("7m", { exact: true })).toBeVisible();
  await userEvent.hover(screen.getByText("Back", { exact: true }));
  await userEvent.click(screen.getByRole("button", { name: "Woke from snooze" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Dismiss Woke notification" }));
  expect(onAcknowledgeWoke).toHaveBeenCalledExactlyOnceWith(expect.anything(), woke.wokeAt);
});

it.each(["Done", "Working"])("names %s and its time in the hover card", async (name) => {
  using _clock = fakeTimers({ now: NOW });
  const { thread, time } = DATED.find((status) => status.name === name)!;
  await using screen = await render(
    <SharedTooltipProvider>
      <ul className="dark w-96 bg-sidebar p-1 text-sidebar-foreground">
        <Row title="Hovered" thread={thread} />
      </ul>
    </SharedTooltipProvider>,
  );
  await userEvent.hover(screen.getByText("Hovered"));
  await act(() => vi.advanceTimersByTime(2_000));
  await expect.element(page.getByText(`${name} · ${time}`)).toBeVisible();
});
