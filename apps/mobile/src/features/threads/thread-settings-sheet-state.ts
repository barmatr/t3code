import type { ModelOption, ProviderGroup } from "../../lib/modelOptions";
import type {
  ModelSelection,
  ProviderInstanceId,
  ServerProvider,
  ServerProviderUsageWindow,
  UsageLimitSourceSnapshots,
} from "@t3tools/contracts";
import {
  collectLimitPools,
  hubRoutes,
  instanceHubs,
  type LimitAccount,
} from "@t3tools/shared/usageLimits";

export function modelFavoriteKey(provider: ProviderInstanceId, model: string): string {
  return `${provider}:${model}`;
}

export function favoritesFirst(
  models: ReadonlyArray<ModelOption>,
  favoriteKeys: ReadonlySet<string>,
): ReadonlyArray<ModelOption> {
  const favorites: ModelOption[] = [];
  const others: ModelOption[] = [];
  for (const model of models) {
    (favoriteKeys.has(model.key) ? favorites : others).push(model);
  }
  return [...favorites, ...others];
}

export function modelMatchesCatalogQuery(input: {
  readonly model: ModelOption;
  readonly providerLabel: string;
  readonly query: string;
}): boolean {
  const query = input.query.trim().toLocaleLowerCase();
  if (query.length === 0) {
    return true;
  }

  return [
    input.model.label,
    input.model.subtitle,
    input.model.selection.model,
    input.providerLabel,
  ].some((value) => value.toLocaleLowerCase().includes(query));
}

export function favoriteCatalogModels(
  providerGroups: ReadonlyArray<ProviderGroup>,
  favoriteKeys: ReadonlySet<string>,
): ReadonlyArray<ModelOption> {
  if (favoriteKeys.size === 0) {
    return [];
  }
  return providerGroups.flatMap((group) =>
    group.models.filter(
      (model) =>
        favoriteKeys.has(model.key) &&
        !group.subProviders?.some(
          (subProvider) =>
            subProvider.name === model.subtitle && subProvider.unavailableReason !== undefined,
        ),
    ),
  );
}

export function visibleCatalogModels(input: {
  readonly models: ReadonlyArray<ModelOption>;
  readonly providerLabel: string;
  readonly query: string;
  readonly favoriteKeys: ReadonlySet<string>;
  readonly favoritesOnly: boolean;
  readonly showLegacy: boolean;
  readonly isDisplayed: (model: ModelOption) => boolean;
}): ReadonlyArray<ModelOption> {
  const catalogModels =
    input.showLegacy || input.favoritesOnly || input.query.trim().length > 0
      ? input.models
      : input.models.filter(
          (model) =>
            !model.isLegacy || input.isDisplayed(model) || input.favoriteKeys.has(model.key),
        );
  return favoritesFirst(
    catalogModels.filter(
      (model) =>
        (!input.favoritesOnly || input.favoriteKeys.has(model.key)) &&
        modelMatchesCatalogQuery({
          model,
          providerLabel: input.providerLabel,
          query: input.query,
        }),
    ),
    input.favoriteKeys,
  );
}

export function pendingModelAfterPress(input: {
  readonly current: ModelOption | null;
  readonly pressed: ModelOption;
  readonly pressedIsApplied: boolean;
  readonly restoreSelection?: (selection: ModelSelection) => ModelSelection;
}): ModelOption | null {
  if (input.pressedIsApplied) {
    return null;
  }
  if (input.current?.key === input.pressed.key) {
    return input.current;
  }
  return input.restoreSelection
    ? { ...input.pressed, selection: input.restoreSelection(input.pressed.selection) }
    : input.pressed;
}

export function canCommitPendingModel(
  pending: ModelOption,
  groups: ReadonlyArray<ProviderGroup>,
): boolean {
  return groups.some((group) =>
    group.models.some(
      (model) => model.key === pending.key && !model.isUnavailable && !model.isHidden,
    ),
  );
}

export function providerSectionIsCollapsed(input: {
  readonly defaultExpanded: boolean;
  readonly hasExpansionOverride: boolean;
  readonly isNarrowed: boolean;
}): boolean {
  if (input.isNarrowed) {
    return false;
  }
  return input.defaultExpanded ? input.hasExpansionOverride : !input.hasExpansionOverride;
}

/**
 * Wide enough for the model list and the current model's options side by side: a phone in
 * landscape, an unfolded Duo, an iPad form sheet (580pt). Portrait iPhones (440pt at most) and a
 * folded Duo (466pt) keep one column.
 */
export const THREAD_SETTINGS_TWO_COLUMN_MIN_WIDTH = 560;

export type UsageGaugeTone = "ok" | "warning" | "critical";

type UsageWindowScope = Pick<
  ServerProviderUsageWindow,
  "kind" | "usedPercent" | "resetsAt" | "modelIds" | "providerIds"
>;

/** A session or weekly window that still applies to this pick: not past its reset, not another model's. */
function windowCountsForPick(window: UsageWindowScope, now: number, model: string | undefined) {
  return (
    (window.kind === "session" || window.kind === "weekly") &&
    (window.modelIds === undefined || (model !== undefined && window.modelIds.includes(model))) &&
    (window.providerIds === undefined ||
      (model !== undefined && window.providerIds.includes(model.split("/")[0] ?? ""))) &&
    (!window.resetsAt ||
      !Number.isFinite(Date.parse(window.resetsAt)) ||
      Date.parse(window.resetsAt) > now)
  );
}

/**
 * The most consumed session or weekly window of an instance's subscription, read where the Usage
 * screen reads it: the instance's own probe, the hub accounts it is routed to (pooled like the
 * Usage screen), and the HTTP quota accounts that name it. Null when T4 knows none of them.
 */
export function subscriptionUsedPercent(input: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly sources: UsageLimitSourceSnapshots;
  readonly instanceId: string;
  readonly now: number;
  readonly model?: string | undefined;
}): number | null {
  const provider = input.providers.find((candidate) => candidate.instanceId === input.instanceId);
  if (!provider) return null;
  const counts = (window: UsageWindowScope) => windowCountsForPick(window, input.now, input.model);
  const clamp = (percent: number) => Math.min(100, Math.max(0, percent));
  // A failed probe keeps its last windows, which still tell how much is spent.
  const percents = (provider.usageLimits?.windows ?? [])
    .filter(counts)
    .map((window) => clamp(window.usedPercent));

  const hubs = instanceHubs(provider, input.sources);
  if (hubs.length > 0) {
    const routes = hubRoutes(hubs, provider.driver, input.model ?? null);
    const accounts: LimitAccount[] = hubs.flatMap((source) =>
      source.accounts.filter(routes).map((account) => ({
        key: `${source.id}:${account.id}`,
        driver: account.driver,
        displayName: null,
        email: account.email,
        plan: account.plan,
        accentColor: undefined,
        environments: [],
        sourceLabel: source.label,
        redeem: null,
        limits: { ...account.usageLimits, windows: account.usageLimits.windows.filter(counts) },
      })),
    );
    for (const pool of collectLimitPools(accounts, input.now)) {
      for (const window of pool.windows) {
        if (window.kind === "session" || window.kind === "weekly") {
          percents.push(clamp(window.usedPercent));
        }
      }
    }
  }

  for (const source of input.sources) {
    if (source.kind !== "http") continue;
    for (const account of source.quotaAccounts ?? []) {
      if (account.providerInstanceId !== input.instanceId) continue;
      percents.push(...account.windows.filter(counts).map((window) => clamp(window.usedPercent)));
    }
  }
  return percents.length === 0 ? null : Math.max(...percents);
}

export function usageGaugeTone(usedPercent: number): UsageGaugeTone {
  if (usedPercent > 90) return "critical";
  return usedPercent >= 75 ? "warning" : "ok";
}
