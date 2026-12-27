import type { UsageLimitsReport } from "@t3tools/contracts/providerUsageLimits";
import { limitsNotice } from "@t3tools/shared/usageLimitsCopy";

/**
 * T4: Raoul does not follow these quotas where limits are listed. Alerts, the model picker's
 * rings, the sidebar gauge and the limit calculation still read them.
 */
export const HIDDEN_LIMIT_WINDOW_IDS: ReadonlySet<string> = new Set([
  "seven_day_fable",
  "gemini-5h",
]);

export const shownLimitWindows = <W extends { readonly id: string }>(windows: readonly W[]) =>
  windows.filter((window) => !HIDDEN_LIMIT_WINDOW_IDS.has(window.id));

/** The report without accounts that would only show a name, or null when nothing is left. */
export function shownLimitsReport(report: UsageLimitsReport | null): UsageLimitsReport | null {
  if (report === null) return null;
  const accounts = report.accounts.filter(
    ({ limits }) =>
      limitsNotice(limits) !== null ||
      shownLimitWindows(limits.windows).length > 0 ||
      limits.externalUsage ||
      limits.resetCredits,
  );
  return accounts.length > 0 || report.notices.length > 0 ? { ...report, accounts } : null;
}
