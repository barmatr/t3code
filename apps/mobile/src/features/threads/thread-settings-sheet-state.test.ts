import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import { vi } from "vite-plus/test";

import {
  ProviderDriverKind,
  ProviderInstanceId,
  UsageLimitSourceId,
  type ProviderOptionSelection,
  type ServerProvider,
  type UsageLimitSourceSnapshots,
} from "@t3tools/contracts";
import { getProviderOptionDescriptors } from "@t3tools/shared/model";

import type { ModelOption } from "../../lib/modelOptions";
import { appAtomRegistry } from "../../state/atom-registry";
import { modelOptionMemoryAtom } from "../../state/use-composer-drafts";
import {
  rememberModelOptions,
  withRememberedModelOptions,
} from "../../state/use-model-option-memory";
import {
  canCommitPendingModel,
  favoriteCatalogModels,
  pendingModelAfterPress,
  subscriptionUsedPercent,
  usageGaugeTone,
  visibleCatalogModels,
} from "./thread-settings-sheet-state";

function modelOption(
  model: string,
  options: ReadonlyArray<ProviderOptionSelection> = [],
): ModelOption {
  return {
    key: `codex:${model}`,
    label: model,
    subtitle: "",
    providerKey: "codex",
    providerLabel: "Codex",
    providerDriver: "codex",
    isDefault: false,
    isLegacy: false,
    capabilities: {
      optionDescriptors: [
        {
          id: "effort",
          label: "Reasoning",
          type: "select",
          options: [
            { id: "medium", label: "Medium", isDefault: true },
            { id: "high", label: "High" },
          ],
          currentValue: "medium",
        },
        {
          id: "serviceTier",
          label: "Service Tier",
          type: "select",
          options: [
            { id: "default", label: "Standard", isDefault: true },
            { id: "priority", label: "Fast" },
          ],
          currentValue: "default",
        },
      ],
    },
    selection: {
      instanceId: ProviderInstanceId.make("codex"),
      model,
      options,
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  appAtomRegistry.set(modelOptionMemoryAtom, {});
});

describe("thread settings sheet state", () => {
  it("preserves in-progress edits when the staged model is pressed again", () => {
    rememberModelOptions("codex", "gpt-next", [{ id: "effort", value: "medium" }]);
    const pending = modelOption("gpt-next", [{ id: "effort", value: "high" }]);

    expect(
      pendingModelAfterPress({
        current: pending,
        pressed: modelOption("gpt-next"),
        pressedIsApplied: false,
        restoreSelection: withRememberedModelOptions,
      })?.selection.options,
    ).toEqual([{ id: "effort", value: "high" }]);
  });

  it("previews remembered options before Save when switching models", () => {
    const remembered = [
      { id: "effort", value: "high" },
      { id: "serviceTier", value: "priority" },
    ];
    rememberModelOptions("codex", "gpt-other", remembered);
    const pressed = modelOption("gpt-other");

    const pending = pendingModelAfterPress({
      current: modelOption("gpt-next"),
      pressed,
      pressedIsApplied: false,
      restoreSelection: withRememberedModelOptions,
    });

    expect(pending?.selection).toEqual({ ...pressed.selection, options: remembered });
    const preview = getProviderOptionDescriptors({
      caps: pressed.capabilities!,
      selections: pending?.selection.options,
    });
    expect(preview.map(({ id, currentValue }) => ({ id, value: currentValue }))).toEqual(
      remembered,
    );
    expect(pending?.selection).toEqual(withRememberedModelOptions(pressed.selection));
  });

  it("keeps catalog defaults for scheduled-task picks even when options are remembered", () => {
    rememberModelOptions("codex", "gpt-other", [
      { id: "effort", value: "high" },
      { id: "serviceTier", value: "priority" },
    ]);
    const pressed = modelOption("gpt-other");

    const pending = pendingModelAfterPress({
      current: modelOption("gpt-next"),
      pressed,
      pressedIsApplied: false,
    });

    expect(pending?.selection).toEqual(pressed.selection);
    const preview = getProviderOptionDescriptors({
      caps: pressed.capabilities!,
      selections: pending?.selection.options,
    });
    expect(preview.map(({ id, currentValue }) => ({ id, value: currentValue }))).toEqual([
      { id: "effort", value: "medium" },
      { id: "serviceTier", value: "default" },
    ]);
  });

  // regression: #16816 sync model favorites and visibility across clients
  it("cannot select a hidden model exposed only for visibility management", () => {
    const pending = modelOption("gpt-next");
    expect(
      canCommitPendingModel(pending, [
        { providerKey: "codex", providerLabel: "Codex", models: [{ ...pending, isHidden: true }] },
      ]),
    ).toBe(false);
  });

  it("cannot save a staged model after sign-out removes it from the catalog", () => {
    const pending = modelOption("gemini-native");
    const group = { providerKey: "codex", providerLabel: "Codex", models: [pending] };

    expect(canCommitPendingModel(pending, [group])).toBe(true);
    expect(canCommitPendingModel(pending, [])).toBe(false);
    expect(
      canCommitPendingModel(pending, [
        {
          ...group,
          models: [{ ...pending, isUnavailable: true }],
        },
      ]),
    ).toBe(false);
  });

  it("finds legacy models by search without enabling Show legacy models", () => {
    const current = modelOption("gpt-next");
    const legacy = { ...modelOption("claude-opus-4-8"), label: "Claude Opus 4.8", isLegacy: true };
    const visible = (query: string) =>
      visibleCatalogModels({
        models: [current, legacy],
        providerLabel: "Codex",
        query,
        favoriteKeys: new Set(),
        favoritesOnly: false,
        showLegacy: false,
        isDisplayed: () => false,
      }).map((model) => model.label);

    expect(visible("")).toEqual(["gpt-next"]);
    expect(visible("   ")).toEqual(["gpt-next"]);
    expect(visible("Claude Opus 4.8")).toEqual(["Claude Opus 4.8"]);
  });

  it("collects favorites across providers in catalog order", () => {
    const codexFav = modelOption("gpt-6.2-sol");
    const codexOther = modelOption("gpt-6-luna");
    const unavailableFav: ModelOption = {
      ...modelOption("grok-build"),
      key: "fx:grok-build",
      subtitle: "Grok subscription",
      providerKey: "fx",
      providerLabel: "fx",
      providerDriver: "fx",
      selection: { instanceId: ProviderInstanceId.make("fx"), model: "grok-build" },
    };
    const claudeFav: ModelOption = {
      ...modelOption("claude-opus-5-5"),
      key: "claude:claude-opus-5-5",
      label: "Claude Opus 5.5",
      providerKey: "claude",
      providerLabel: "Claude",
      providerDriver: "claudeAgent",
      isLegacy: true,
      selection: {
        instanceId: ProviderInstanceId.make("claude"),
        model: "claude-opus-5-5",
        options: [],
      },
    };
    const providerGroups = [
      { providerKey: "codex", providerLabel: "Codex", models: [codexOther, codexFav] },
      { providerKey: "claude", providerLabel: "Claude", models: [claudeFav] },
      {
        providerKey: "fx",
        providerLabel: "fx",
        models: [unavailableFav],
        subProviders: [{ name: "Grok subscription", unavailableReason: "Signed out." }],
      },
    ];
    const favoriteKeys = new Set([codexFav.key, claudeFav.key, unavailableFav.key]);

    expect(favoriteCatalogModels(providerGroups, favoriteKeys).map((model) => model.key)).toEqual([
      codexFav.key,
      claudeFav.key,
    ]);
    expect(favoriteCatalogModels(providerGroups, new Set())).toEqual([]);
  });
});

describe("subscription usage gauge", () => {
  const now = Date.parse("2026-12-11T15:00:00Z");
  const checkedAt = "2026-12-11T14:59:00Z";
  const window = (
    kind: "session" | "weekly" | "monthly" | "other",
    usedPercent: number,
    extra: { resetsAt?: string; modelIds?: ReadonlyArray<string> } = {},
  ) => ({ id: kind, kind, label: kind, usedPercent, ...extra });
  const provider = (
    instanceId: string,
    overrides: Partial<ServerProvider> & {
      windows?: ReadonlyArray<ReturnType<typeof window>>;
    } = {},
  ): ServerProvider => {
    const { windows, ...rest } = overrides;
    return {
      instanceId: ProviderInstanceId.make(instanceId),
      driver: ProviderDriverKind.make("claudeAgent"),
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt,
      models: [],
      slashCommands: [],
      skills: [],
      ...(windows ? { usageLimits: { checkedAt, windows } } : {}),
      ...rest,
    };
  };
  const usedPercent = (
    providers: ReadonlyArray<ServerProvider>,
    instanceId: string,
    sources: UsageLimitSourceSnapshots = [],
    model?: string,
  ) => subscriptionUsedPercent({ providers, sources, instanceId, now, model });

  it("shows the most consumed session or weekly window the instance reports", () => {
    expect(
      usedPercent(
        [
          provider("e2", {
            windows: [window("session", 12), window("weekly", 81), window("monthly", 99)],
          }),
        ],
        "e2",
      ),
    ).toBe(81);
  });

  it("is unknown when T4 reads the usage nowhere", () => {
    expect(usedPercent([], "e2")).toBeNull();
    expect(usedPercent([provider("e2")], "e2")).toBeNull();
    expect(usedPercent([provider("e2", { windows: [window("monthly", 40)] })], "e2")).toBeNull();
    // Another instance's probe says nothing about this one, even on the same driver.
    expect(
      usedPercent([provider("emax", { windows: [window("session", 50)] }), provider("e2")], "e2"),
    ).toBeNull();
  });

  it("pools the hub accounts an instance is routed to, like the Usage screen", () => {
    const hub = {
      id: UsageLimitSourceId.make("hub"),
      kind: "cliproxy" as const,
      label: "CLI Proxy",
      origin: "http://hub.local:8317",
      checkedAt,
      accounts: [
        {
          id: "a.json",
          driver: ProviderDriverKind.make("claudeAgent"),
          usageLimits: { checkedAt, windows: [window("session", 20), window("weekly", 70)] },
        },
        {
          id: "b.json",
          driver: ProviderDriverKind.make("claudeAgent"),
          usageLimits: { checkedAt, windows: [window("session", 60), window("weekly", 30)] },
        },
        {
          id: "c.json",
          driver: ProviderDriverKind.make("codex"),
          usageLimits: { checkedAt, windows: [window("session", 99)] },
        },
      ],
    };
    const routed = provider("e3", {
      auth: { status: "authenticated", endpoint: "http://hub.local:8317" },
    });
    // Session 40 % and weekly 50 % across the two Claude accounts; the Codex account is not routed.
    expect(usedPercent([routed], "e3", [hub], "claude-opus-5-5")).toBe(50);
    // An instance that does not send its requests to the hub does not read it.
    expect(usedPercent([provider("e2")], "e2", [hub])).toBeNull();
  });

  it("reads the HTTP quota accounts that name the instance", () => {
    const http = {
      id: UsageLimitSourceId.make("quota"),
      kind: "http" as const,
      label: "Quota",
      checkedAt,
      accounts: [],
      quotaAccounts: [
        {
          id: "ag",
          label: "Antigravity",
          providerInstanceId: ProviderInstanceId.make("antigravity"),
          windows: [window("weekly", 64)],
        },
        { id: "other", label: "Other", windows: [window("weekly", 99)] },
      ],
    };
    expect(usedPercent([provider("antigravity")], "antigravity", [http])).toBe(64);
    expect(usedPercent([provider("e2")], "e2", [http])).toBeNull();
  });

  it("ignores windows past their reset and windows of other models", () => {
    const e3 = provider("e3", {
      windows: [
        window("session", 100, { resetsAt: "2026-12-11T14:00:00Z" }),
        window("weekly", 95, { modelIds: ["claude-fable-5-2"] }),
        window("weekly", 30, { resetsAt: "2026-12-14T00:00:00Z" }),
      ],
    });
    expect(usedPercent([e3], "e3", [], "claude-opus-5-5")).toBe(30);
    expect(usedPercent([e3], "e3", [], "claude-fable-5-2")).toBe(95);
  });

  it("turns orange from 75 % and red past 90 %", () => {
    expect(usageGaugeTone(74.9)).toBe("ok");
    expect(usageGaugeTone(75)).toBe("warning");
    expect(usageGaugeTone(90)).toBe("warning");
    expect(usageGaugeTone(90.1)).toBe("critical");
    expect(usageGaugeTone(100)).toBe("critical");
  });
});
