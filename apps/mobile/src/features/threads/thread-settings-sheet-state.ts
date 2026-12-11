import type { ModelOption, ProviderGroup } from "../../lib/modelOptions";
import type { ModelSelection, ProviderInstanceId, ServerProvider } from "@t3tools/contracts";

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

/**
 * The most consumed session or weekly window of an instance's subscription, or null when T3 has
 * none. A window scoped to other models, or past its reset, says nothing about this pick.
 */
export function subscriptionUsedPercent(
  provider: Pick<ServerProvider, "usageLimits"> | undefined,
  now: number,
  model?: string,
): number | null {
  // A failed probe keeps its last windows, which still tell how much is spent.
  const percents = (provider?.usageLimits?.windows ?? [])
    .filter(
      (window) =>
        (window.kind === "session" || window.kind === "weekly") &&
        (window.modelIds === undefined ||
          (model !== undefined && window.modelIds.includes(model))) &&
        (window.providerIds === undefined ||
          (model !== undefined && window.providerIds.includes(model.split("/")[0] ?? ""))) &&
        (!window.resetsAt ||
          !Number.isFinite(Date.parse(window.resetsAt)) ||
          Date.parse(window.resetsAt) > now),
    )
    .map((window) => Math.min(100, Math.max(0, window.usedPercent)));
  return percents.length === 0 ? null : Math.max(...percents);
}

export function usageGaugeTone(usedPercent: number): UsageGaugeTone {
  if (usedPercent > 90) return "critical";
  return usedPercent >= 75 ? "warning" : "ok";
}
