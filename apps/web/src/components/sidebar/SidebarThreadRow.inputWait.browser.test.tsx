import "~/index.css";
import { resolveSidebarRowLayout } from "@t3tools/client-runtime/thread-row-layout";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { ProviderInstanceId, RunId, ThreadId } from "@t3tools/contracts";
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

function Row(props: {
  readonly title: string;
  readonly thread: Partial<EnvironmentThreadShell>;
  readonly variant?: "card" | "folder";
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
    wokeAt: null,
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

it("shows how long a question has waited, minute by minute, and leaves other statuses alone", async () => {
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
      <Row title="Child question" thread={{ pendingSubagentRequest: "user_input" }} />
      <Row title="Approval row" thread={{ ...asked(50 * MINUTE), hasPendingApprovals: true }} />
      <Row title="Done row" thread={{ latestRun: finished, lastVisitedAt: at(2 * MINUTE) }} />
      <Row
        title="Running"
        thread={{
          runtime: {
            status: "running",
            activityStartedAt: at(192_000),
          } as EnvironmentThreadShell["runtime"],
        }}
      />
      <Row title="Answered" thread={{ lastVisitedAt: at(0) }} />
    </ul>,
  );
  const names = () =>
    [...screen.container.querySelectorAll("[data-thread-item] [aria-label], [data-thread-item]")]
      .map((element) => element.getAttribute("aria-label"))
      .filter((label) => label !== null && / · |Input|Approval|Done|Answered/.test(label));
  const text = (title: string) =>
    [...screen.container.querySelectorAll<HTMLElement>("[data-thread-item]")]
      .find((row) => row.textContent!.includes(title))!
      .textContent!.replace(title, "");

  expect(text("Seconds")).toContain("<1m");
  expect(text("Minutes")).toContain("50m");
  expect(text("Read hours")).toContain("2h");
  expect(text("Days")).toContain("3d");
  expect(text("Folder")).toContain("50m");
  for (const title of ["Seconds", "Minutes", "Read hours", "Days", "Folder"])
    expect(text(title)).not.toContain("Input");
  expect(text("Child question")).toContain("Input");
  expect(text("Approval row")).toContain("Approval");
  expect(text("Done row")).toContain("Done");
  expect(text("Running")).toContain("Working3m");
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
