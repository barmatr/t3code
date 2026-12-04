import { useAtomValue } from "@effect/atom-react";
import { providerInstanceInitials } from "@t3tools/client-runtime/state/provider-instance-display";
import { collectLimitAccounts } from "@t3tools/shared/usageLimits";
import { ChartNoAxesColumnIcon } from "lucide-react";
import { memo } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { environmentPresentations } from "../../state/presentation";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { providerClients } from "../settings/providerDriverMeta";
import { SidebarMenuButton, SidebarMenuItem } from "../ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { darkAccentShade, groupChipsByProvider, weeklyUsageChips } from "./sidebarUsageGauge.logic";

function useWeeklyUsageChips() {
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const now = Date.parse(`${useNowMinute()}:00.000Z`);
  return weeklyUsageChips(collectLimitAccounts(presentations), presentations, now);
}

/**
 * T4: in place of the Usage icon, one grey logo per provider followed by each of its accounts:
 * the instance initials on a very dark shade of the instance color, then the weekly share used
 * ("60%"). The Usage icon comes back when no account reports a week.
 */
export const SidebarUsageGauge = memo(function SidebarUsageGauge({
  onClick,
}: {
  readonly onClick: () => void;
}) {
  const chips = useWeeklyUsageChips();
  if (chips.length === 0) {
    return (
      <SidebarMenuItem className="shrink-0">
        <Tooltip>
          <TooltipTrigger
            render={
              // oxlint-disable-next-line t3code/no-untranslated-copy -- fixed T4 interface wording
              <SidebarMenuButton aria-label="Usage" onClick={onClick} size="icon">
                <ChartNoAxesColumnIcon />
              </SidebarMenuButton>
            }
          />
          {/* oxlint-disable-next-line t3code/no-untranslated-copy -- fixed T4 interface wording */}
          <TooltipPopup side="top">Usage</TooltipPopup>
        </Tooltip>
      </SidebarMenuItem>
    );
  }

  const named = chips.map((chip) => {
    const provider = providerClients.get(chip.driver)?.label ?? String(chip.driver);
    const used = chip.usedPercent === null ? "–" : `${chip.usedPercent}%`;
    return {
      ...chip,
      iconName: chip.displayName ?? provider,
      name: chip.displayName ? `${provider} ${chip.displayName}` : provider,
      used,
      // oxlint-disable-next-line t3code/no-untranslated-copy -- fixed T4 interface wording
      detail: chip.usedPercent === null ? "limits unavailable" : `${used} of the week used`,
    };
  });

  return (
    <SidebarMenuItem className="min-w-0 shrink">
      <Tooltip>
        <TooltipTrigger
          render={
            <SidebarMenuButton
              // oxlint-disable-next-line t3code/no-untranslated-copy -- fixed T4 interface wording
              aria-label={`Usage: ${named.map((chip) => `${chip.name} ${chip.detail}`).join(", ")}`}
              onClick={onClick}
            >
              <span className="flex min-w-0 items-center gap-1.5 overflow-hidden">
                {groupChipsByProvider(named).map((group) => (
                  <span key={group.driver} className="inline-flex shrink-0 items-center gap-0.5">
                    <ProviderInstanceIcon
                      driverKind={group.driver}
                      displayName={group.chips[0]?.iconName ?? String(group.driver)}
                      size="compact"
                      className="size-4 grayscale"
                      iconClassName="fill-current text-sidebar-foreground/80"
                    />
                    {group.chips.map((chip) => {
                      const shade = darkAccentShade(chip.accentColor);
                      return (
                        <span key={chip.key} className="inline-flex items-center gap-0.5">
                          {chip.displayName ? (
                            <span
                              className={
                                shade
                                  ? "rounded-full px-0.75 text-4xs font-semibold leading-3.5 text-white"
                                  : "rounded-full border border-sidebar-border px-0.75 text-4xs font-semibold leading-3 text-sidebar-foreground"
                              }
                              style={shade ? { backgroundColor: shade } : undefined}
                              aria-hidden
                            >
                              {providerInstanceInitials(chip.displayName)}
                            </span>
                          ) : null}
                          <span className="text-2xs font-medium tracking-tight text-sidebar-foreground/80 tabular-nums">
                            {chip.usedPercent === null ? (
                              chip.used
                            ) : (
                              <>
                                {chip.usedPercent}
                                <span className="text-4xs">%</span>
                              </>
                            )}
                          </span>
                        </span>
                      );
                    })}
                  </span>
                ))}
              </span>
            </SidebarMenuButton>
          }
        />
        <TooltipPopup side="top">
          <div className="flex flex-col gap-0.5">
            {/* oxlint-disable-next-line t3code/no-untranslated-copy -- fixed T4 interface wording */}
            <span className="font-medium">Usage · weekly limits used</span>
            {named.map((chip) => (
              <span key={chip.key} className="tabular-nums">
                {chip.name}: {chip.detail}
              </span>
            ))}
          </div>
        </TooltipPopup>
      </Tooltip>
    </SidebarMenuItem>
  );
});
