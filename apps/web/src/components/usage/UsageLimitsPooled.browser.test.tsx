import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { CHATGPT_USAGE_URL } from "@t3tools/shared/usageLimits";
import { describe, expect, it } from "vite-plus/test";

import "~/index.css";

import { render } from "../../../test/render";
import { UsageLimitsPooled } from "./UsageLimitsPooled";

const checkedAt = "2026-10-25T16:00:00.000Z";

function managedChatGpt(instanceId: string, displayName: string): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make("codex"),
    displayName,
    enabled: true,
    installed: true,
    version: "0.164.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt,
      windows: [],
      unavailable: { reason: "unsupported", message: "Track usage in ChatGPT." },
      externalUsage: { label: "ChatGPT usage", url: CHATGPT_USAGE_URL },
    },
  };
}

describe("UsageLimitsPooled ChatGPT usage card", () => {
  it("names the managed connections it covers", async () => {
    const presentations = new Map([
      [
        EnvironmentId.make("desk"),
        {
          entry: { target: { label: "Desk" } },
          serverConfig: {
            providers: [
              managedChatGpt("chatgpt_work", "ChatGPT Work"),
              managedChatGpt("chatgpt_personal", "ChatGPT Personal"),
            ],
          },
        },
      ],
    ]);
    await using screen = await render(
      <UsageLimitsPooled presentations={presentations} now={Date.parse(checkedAt)} />,
    );

    await expect
      .element(screen.getByText("ChatGPT Work on Desk, ChatGPT Personal on Desk"))
      .toBeVisible();
    await expect
      .element(screen.getByText("View usage in ChatGPT with your connected account."))
      .toBeVisible();
  });
});

describe("UsageLimitsPooled next refill", () => {
  it("skips elapsed resets while waiting for refreshed account data", async () => {
    function account(instanceId: string, usedPercent: number, resetsAt: string): ServerProvider {
      return {
        ...managedChatGpt(instanceId, instanceId),
        usageLimits: {
          checkedAt,
          windows: [{ id: "weekly", label: "Weekly", kind: "weekly", usedPercent, resetsAt }],
        },
      };
    }
    const presentations = new Map([
      [
        EnvironmentId.make("desk"),
        {
          entry: { target: { label: "Desk" } },
          serverConfig: {
            providers: [
              account("Work", 20, "2026-10-25T17:00:00.000Z"),
              account("Personal", 60, "2026-10-25T18:00:00.000Z"),
            ],
          },
        },
      ],
    ]);
    await using screen = await render(
      <UsageLimitsPooled presentations={presentations} now={Date.parse("2026-10-25T17:30:00Z")} />,
    );
    await expect.element(screen.getByText("↻ +30%", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("↻ +30% in 30m")).toBeVisible();

    await screen.rerender(
      <UsageLimitsPooled presentations={presentations} now={Date.parse("2026-10-25T18:00:00Z")} />,
    );
    await expect.element(screen.getByText(/^↻ \+\d+%$/)).not.toBeInTheDocument();
  });
});

describe("UsageLimitsPooled reads like the model picker's ring", () => {
  it("fills each bar with what is used, says only what is used, and colors it by use", async () => {
    function claude(instanceId: string, displayName: string, usedPercent: number): ServerProvider {
      return {
        ...managedChatGpt(instanceId, displayName),
        driver: ProviderDriverKind.make("claudeAgent"),
        accentColor: "#22c55e",
        usageLimits: {
          checkedAt,
          windows: [{ id: "weekly", label: "Weekly", kind: "weekly", usedPercent }],
        },
      };
    }
    const presentations = new Map([
      [
        EnvironmentId.make("desk"),
        {
          entry: { target: { label: "Desk" } },
          serverConfig: {
            providers: [claude("emax", "EMAX", 94), claude("e3", "E3externe", 31)],
          },
        },
      ],
    ]);
    await using screen = await render(
      <UsageLimitsPooled presentations={presentations} now={Date.parse(checkedAt)} />,
    );

    await expect.element(screen.getByText("used", { exact: true })).toBeVisible();
    const nearlySpent = screen.getByRole("button", { name: /^EMAX: 6% left, 94% used/ });
    await expect.element(nearlySpent).toBeInTheDocument();
    const nearlySpentFill = nearlySpent.element().querySelector<HTMLElement>(".bg-current");
    expect(nearlySpentFill?.style.width).toBe("94%");
    expect(nearlySpentFill?.classList).toContain("text-red-500");
    expect(nearlySpent.element().textContent).toContain("94% used");
    const barelyUsed = screen.getByRole("button", { name: /^E3externe: 69% left, 31% used/ });
    const barelyUsedFill = barelyUsed.element().querySelector<HTMLElement>(".bg-current");
    expect(barelyUsedFill?.style.width).toBe("31%");
    expect(barelyUsedFill?.classList).toContain("text-green-500");
    expect(screen.container.textContent).toContain("EMAX94% used");
    expect(screen.container.textContent).not.toContain("left");
  });
});

describe("UsageLimitsPooled pace tick", () => {
  it("stops short of a percentage it lands on, so the figure stays whole", async () => {
    const now = Date.parse(checkedAt);
    function codex(instanceId: string, usedPercent: number, resetsInHours: number): ServerProvider {
      return {
        ...managedChatGpt(instanceId, instanceId),
        usageLimits: {
          checkedAt,
          windows: [
            {
              id: "weekly",
              label: "Weekly",
              kind: "weekly",
              usedPercent,
              windowDurationMins: 7 * 24 * 60,
              resetsAt: new Date(now + resetsInHours * 3_600_000).toISOString(),
            },
          ],
          resetCredits: { availableCount: 1 },
        },
      };
    }
    const presentations = new Map([
      [
        EnvironmentId.make("desk"),
        {
          entry: { target: { label: "Desk" } },
          serverConfig: {
            // Three narrow bars early in the week, as in the report: 40%, 39% and 32% elapsed.
            providers: [
              codex("EMAX", 38, 100),
              codex("E2externe", 2, 102),
              codex("E3externe", 5, 114),
            ],
          },
        },
      ],
    ]);
    const container = document.createElement("div");
    container.style.width = "1000px";
    await using screen = await render(
      <UsageLimitsPooled presentations={presentations} now={now} />,
      { container },
    );

    const bar = screen.getByRole("button", { name: /^E3externe: 95% left, 5% used/ });
    const percent = bar.getByText("5% used", { exact: true });
    await expect.element(percent).toBeVisible();
    const figure = percent.element().getBoundingClientRect();
    const ticks = [...bar.element().querySelectorAll<HTMLElement>("[data-pace-tick]")].map((tick) =>
      tick.getBoundingClientRect(),
    );
    expect(ticks.length).toBeGreaterThan(0);
    for (const tick of ticks) {
      const middle = tick.left + tick.width / 2;
      expect(middle).toBeGreaterThan(figure.left);
      expect(middle).toBeLessThan(figure.right);
      expect(tick.height).toBeGreaterThan(2);
      expect(tick.bottom <= figure.top || tick.top >= figure.bottom).toBe(true);
    }
  });
});
