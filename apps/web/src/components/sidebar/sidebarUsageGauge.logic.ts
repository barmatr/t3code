import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import type { LimitAccount, LimitPresentations } from "@t3tools/shared/usageLimits";

export interface WeeklyUsageChip {
  readonly key: string;
  readonly driver: LimitAccount["driver"];
  readonly displayName: string | null;
  readonly accentColor: string | undefined;
  /** Null when the account's limits could not be read. */
  readonly usedPercent: number | null;
}

/** The account-wide weekly window; model-scoped ones (such as Claude's Fable-only week) only stand in when it is missing. */
function weeklyWindow(account: LimitAccount): ServerProviderUsageWindow | undefined {
  const weekly = account.limits.windows.filter((window) => window.kind === "weekly");
  if (account.driver === "antigravity")
    return weekly.find((window) => window.id === "gemini-weekly");
  return (
    weekly.find((window) => window.modelIds === undefined && window.providerIds === undefined) ??
    weekly.toSorted((left, right) => right.usedPercent - left.usedPercent)[0]
  );
}

/**
 * T4 sidebar: one chip per account, with the share of its week already used.
 * A week whose reset has passed counts as unused until the next probe. Accounts whose
 * limits could not be read keep a chip without a number, so a missing account is visible.
 */
export function weeklyUsageChips(
  accounts: readonly LimitAccount[],
  presentations: LimitPresentations,
  now: number,
): readonly WeeklyUsageChip[] {
  const chips: WeeklyUsageChip[] = accounts.flatMap((account) => {
    const window = weeklyWindow(account);
    if (!window && account.driver !== "antigravity") return [];
    const resetsAt = window?.resetsAt === undefined ? Number.NaN : Date.parse(window.resetsAt);
    const expired = Number.isFinite(resetsAt) && resetsAt <= now;
    let used = window?.usedPercent ?? null;
    if (expired) used = account.driver === "antigravity" ? null : 0;
    return [
      {
        key: account.key,
        driver: account.driver,
        displayName: account.displayName,
        accentColor: account.accentColor,
        usedPercent: used === null ? null : Math.round(Math.max(0, Math.min(100, used))),
      },
    ];
  });
  const listed = new Set(accounts.map((account) => account.key));
  for (const [environmentId, presentation] of presentations) {
    for (const provider of presentation.serverConfig?.providers ?? []) {
      const key = `${environmentId}:${provider.instanceId}`;
      const limits = provider.usageLimits;
      if (!provider.enabled || !provider.installed || !limits || listed.has(key)) continue;
      const showUnknown =
        limits.unavailable?.reason === "probeFailed" ||
        provider.driver === "antigravity" ||
        (provider.driver === "claudeAgent" &&
          provider.auth.status === "authenticated" &&
          limits.unavailable?.reason === "unsupported");
      if (!showUnknown) continue;
      chips.push({
        key,
        driver: provider.driver,
        displayName: provider.displayName?.trim() || null,
        accentColor: provider.accentColor,
        usedPercent: null,
      });
    }
  }
  // Group by provider so each account keeps its place whatever the probe order.
  return chips.toSorted(
    (left, right) =>
      String(left.driver).localeCompare(String(right.driver)) ||
      (left.displayName ?? "").localeCompare(right.displayName ?? ""),
  );
}

/** One provider logo per group, followed by each of its accounts. Keeps the chips' order. */
export function groupChipsByProvider<Chip extends Pick<WeeklyUsageChip, "driver">>(
  chips: readonly Chip[],
): ReadonlyArray<{ readonly driver: Chip["driver"]; readonly chips: readonly Chip[] }> {
  const groups = new Map<Chip["driver"], Chip[]>();
  for (const chip of chips) {
    const group = groups.get(chip.driver);
    if (group) group.push(chip);
    else groups.set(chip.driver, [chip]);
  }
  return [...groups].map(([driver, grouped]) => ({ driver, chips: grouped }));
}

/**
 * The instance accent (#rrggbb) brought to a very dark lightness (14%), hue and saturation kept, so the
 * sidebar badge reads at a glance even when the configured color is a light one. Null for a
 * missing or malformed color.
 */
export function darkAccentShade(
  accentColor: string | undefined,
  targetLightness = 0.14,
): string | null {
  const hex = accentColor?.trim();
  if (!hex || !/^#[0-9a-fA-F]{6}$/u.test(hex)) return null;
  const [r, g, b] = [1, 3, 5].map(
    (offset) => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255,
  ) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const l = (max + min) / 2;
  const saturation = delta === 0 ? 0 : delta / (1 - Math.abs(2 * l - 1));
  // Never lighten a color that is already darker than the target.
  const lightness = Math.min(l, targetLightness);
  const hue =
    delta === 0
      ? 0
      : max === r
        ? 60 * (((g - b) / delta + 6) % 6)
        : max === g
          ? 60 * ((b - r) / delta + 2)
          : 60 * ((r - g) / delta + 4);
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const x = chroma * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = lightness - chroma / 2;
  const [r1, g1, b1] =
    hue < 60
      ? [chroma, x, 0]
      : hue < 120
        ? [x, chroma, 0]
        : hue < 180
          ? [0, chroma, x]
          : hue < 240
            ? [0, x, chroma]
            : hue < 300
              ? [x, 0, chroma]
              : [chroma, 0, x];
  const toHex = (value: number) =>
    Math.round((value + m) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${toHex(r1)}${toHex(g1)}${toHex(b1)}`;
}
