import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import type { LimitAccount, LimitPresentations } from "@t3tools/shared/usageLimits";
import { describe, expect, it } from "vite-plus/test";

import {
  darkAccentShade,
  groupChipsByProvider,
  type WeeklyUsageChip,
  weeklyUsageChips,
} from "./sidebarUsageGauge.logic";

const NOW = Date.parse("2026-11-17T12:00:00.000Z");
const NONE: LimitPresentations = new Map();

const account = (key: string, windows: ServerProviderUsageWindow[]) =>
  ({
    key,
    driver: "codex",
    displayName: "EMAX",
    limits: { checkedAt: "2026-11-17T11:59:00.000Z", windows },
  }) as unknown as LimitAccount;

const window = (overrides: Partial<ServerProviderUsageWindow>) =>
  ({
    id: "secondary",
    kind: "weekly",
    label: "Weekly",
    usedPercent: 60,
    resetsAt: "2026-11-20T00:00:00.000Z",
    ...overrides,
  }) as ServerProviderUsageWindow;

describe("weeklyUsageChips", () => {
  it("uses only the reported Gemini week, and leaves absent or expired readings unknown", () => {
    const other = window({ id: "3p-weekly", usedPercent: 94 });
    const gemini = window({ id: "gemini-weekly", usedPercent: 10.9 });
    const chip = (windows: ServerProviderUsageWindow[]) =>
      weeklyUsageChips(
        [{ ...account("agy", windows), driver: ProviderDriverKind.make("antigravity") }],
        NONE,
        NOW,
      )[0]?.usedPercent;
    expect(chip([other, gemini])).toBe(11);
    expect(chip([other])).toBeNull();
    expect(chip([{ ...gemini, usedPercent: 0 }])).toBe(0);
    expect(chip([{ ...gemini, resetsAt: "2026-11-17T11:00:00.000Z" }])).toBeNull();
  });

  it("shows the account-wide weekly share used, ignoring session windows", () => {
    const chips = weeklyUsageChips(
      [account("a", [window({ id: "primary", kind: "session", usedPercent: 90 }), window({})])],
      NONE,
      NOW,
    );
    expect(chips.map((chip) => [chip.key, chip.usedPercent])).toEqual([["a", 60]]);
  });

  it("prefers the window that covers every model over a model-scoped week", () => {
    const chips = weeklyUsageChips(
      [
        account("a", [
          window({ id: "seven_day_fable", usedPercent: 95, modelIds: ["fable"] }),
          window({ id: "seven_day", usedPercent: 41.6 }),
        ]),
      ],
      NONE,
      NOW,
    );
    expect(chips[0]?.usedPercent).toBe(42);
  });

  it("counts a week past its reset as unused and skips accounts without a week", () => {
    const chips = weeklyUsageChips(
      [
        account("a", [window({ resetsAt: "2026-11-17T11:00:00.000Z" })]),
        account("b", [window({ kind: "session" })]),
      ],
      NONE,
      NOW,
    );
    expect(chips.map((chip) => [chip.key, chip.usedPercent])).toEqual([["a", 0]]);
  });

  it("keeps a chip without a number for an account whose limits could not be read", () => {
    const presentations = new Map([
      [
        "env",
        {
          entry: { target: { label: "Mac" } },
          serverConfig: {
            providers: [
              {
                instanceId: "claudeAgent",
                driver: "claudeAgent",
                displayName: "EMAX",
                enabled: true,
                installed: true,
                usageLimits: {
                  checkedAt: "2026-11-17T11:59:00.000Z",
                  windows: [],
                  unavailable: { reason: "probeFailed" },
                },
              },
              {
                instanceId: "codex",
                driver: "codex",
                displayName: "EMAX",
                enabled: true,
                installed: true,
              },
            ],
          },
        },
      ],
    ]) as unknown as LimitPresentations;
    const chips = weeklyUsageChips([account("env:codex", [window({})])], presentations, NOW);
    expect(chips.map((chip) => [chip.key, chip.driver, chip.usedPercent])).toEqual([
      ["env:claudeAgent", "claudeAgent", null],
      ["env:codex", "codex", 60],
    ]);
  });
});

describe("groupChipsByProvider", () => {
  it("puts each provider's accounts under one entry, in chip order", () => {
    const chip = (key: string, driver: string) => ({ key, driver }) as unknown as WeeklyUsageChip;
    const groups = groupChipsByProvider([
      chip("a", "claudeAgent"),
      chip("b", "claudeAgent"),
      chip("c", "codex"),
    ]);
    expect(groups.map((group) => [group.driver, group.chips.map((c) => c.key)])).toEqual([
      ["claudeAgent", ["a", "b"]],
      ["codex", ["c"]],
    ]);
  });
});

describe("darkAccentShade", () => {
  it("keeps the hue and brings the color to a very dark lightness", () => {
    expect(darkAccentShade("#437005")).toBe("#294403");
    expect(darkAccentShade("#a6e3a1")).toBe("#133710");
    expect(darkAccentShade("#111111")).toBe("#111111");
    expect(darkAccentShade(undefined)).toBeNull();
    expect(darkAccentShade("green")).toBeNull();
  });
});
