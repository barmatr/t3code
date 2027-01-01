import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  type InstanceUsage,
  type InstanceUsageWindow,
  instanceUsageReader,
} from "@t3tools/shared/usageLimits";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { memo, useState } from "react";

import { cn } from "~/lib/utils";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useNowMinute } from "../../hooks/useNowMinute";
import { environmentPresentations } from "../../state/presentation";

export type InstanceUsageLookup = (instanceId: string, model?: string) => InstanceUsage | null;

/**
 * T4: reads each instance's usage from the Usage screen's own rows (all environments), as of when
 * the caller mounted, so a window that resets while the picker is open keeps its last reading.
 */
export function useInstanceUsage(
  environmentId: EnvironmentId | null,
  /** A long-lived trigger passes a ticking clock instead. */
  now?: number,
): InstanceUsageLookup {
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const [mountedAt] = useState(() => Date.now());
  const read = instanceUsageReader(presentations, now ?? mountedAt);
  return (instanceId, model) =>
    environmentId === null ? null : read(environmentId, instanceId, model ?? null);
}

/**
 * Same thresholds and colors as T4 Mobile's ring. The Usage screen's bars share it, so a pool
 * reads the same there as in the model picker; it sets `currentColor`.
 */
export function usageToneClass(usedPercent: number): string {
  if (usedPercent > 75) return "text-red-500";
  return usedPercent > 50 ? "text-amber-500" : "text-green-500";
}

/** In the Usage screen's words: "in 1d 7h", or "now" for a window past its reset. */
function formatReset(resetsAt: string | undefined, now: number): string | null {
  const at = resetsAt === undefined ? Number.NaN : Date.parse(resetsAt);
  if (!Number.isFinite(at)) return null;
  return at <= now ? "now" : `in ${formatDuration(at - now)}`;
}

function windowLine(name: string, window: InstanceUsageWindow | null, now: number) {
  if (!window) return null;
  const reset = formatReset(window.resetsAt, now);
  const used = Math.round(window.usedPercent);
  return reset ? `${name}: ${used}% used · resets ${reset}` : `${name}: ${used}% used`;
}

/** The hover text: session and week spent, and when each resets. */
export function describeInstanceUsage(usage: InstanceUsage | null, now = Date.now()): string {
  // oxlint-disable-next-line t3code/no-untranslated-copy -- fixed T4 interface wording
  if (!usage) return "Usage unknown: no limit on the Usage screen applies to this model.";
  const partial = usage.usedPercent === null;
  return [
    windowLine("Session", usage.session, now) ?? (partial ? "Session: unknown" : null),
    windowLine("Week", usage.weekly, now) ?? (partial ? "Week: unknown" : null),
  ]
    .filter((line) => line !== null)
    .join("\n");
}

/**
 * A ring that fills as the subscription is spent; full means nothing is left. A gray dashed ring
 * says the usage is unknown, so a missing reading never passes for an empty one.
 */
export const ModelUsageRing = memo(function ModelUsageRing(props: {
  readonly usedPercent: number | null;
  readonly size?: number;
  readonly className?: string;
  /** Native hover text, such as the session and week. */
  readonly title?: string | undefined;
}) {
  const size = props.size ?? 14;
  const strokeWidth = size >= 14 ? 3 : 2.5;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const usedPercent =
    props.usedPercent !== null && Number.isFinite(props.usedPercent)
      ? Math.max(0, Math.min(100, props.usedPercent))
      : null;
  const filled = (circumference * (usedPercent ?? 0)) / 100;
  const label =
    usedPercent === null
      ? "Subscription usage unknown"
      : `Subscription used: ${Math.round(usedPercent)}%`;
  const ring = (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label={label}
      data-usage-ring={usedPercent === null ? "unknown" : String(Math.round(usedPercent))}
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke="currentColor"
        className="text-muted-foreground/40"
        strokeWidth={strokeWidth}
        strokeDasharray={
          usedPercent === null ? `${circumference / 12} ${circumference / 12}` : undefined
        }
      />
      {usedPercent !== null && filled > 0 ? (
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="currentColor"
          className={usageToneClass(usedPercent)}
          strokeWidth={strokeWidth}
          strokeDasharray={`${filled} ${circumference}`}
          strokeLinecap="butt"
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      ) : null}
    </svg>
  );
  if (!props.title)
    return <span className={cn("inline-flex shrink-0", props.className)}>{ring}</span>;
  // Composer controls and list items turn off pointer events on SVGs, so the span carries the hover.
  return (
    <SharedTooltipTrigger
      render={<span className={cn("inline-flex shrink-0", props.className)} />}
      label={<span className="whitespace-pre-line">{props.title}</span>}
      align="center"
    >
      {ring}
    </SharedTooltipTrigger>
  );
});

/** T4: the composer trigger's ring, kept current by the minute; mounted only where it shows. */
export function ComposerModelUsageRing(props: {
  readonly environmentId: EnvironmentId | null;
  readonly instanceId: string;
  readonly model: string;
  readonly size: number;
}) {
  const now = Date.parse(`${useNowMinute()}:00.000Z`);
  const usage = useInstanceUsage(props.environmentId, now)(props.instanceId, props.model);
  return (
    <ModelUsageRing
      usedPercent={usage?.usedPercent ?? null}
      size={props.size}
      title={describeInstanceUsage(usage, now)}
    />
  );
}
