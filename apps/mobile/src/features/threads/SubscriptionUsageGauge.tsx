import { useGT } from "gt-react-native";
import { View } from "react-native";
import Svg, { Circle } from "react-native-svg";

import { usageGaugeTone, type UsageGaugeTone } from "./thread-settings-sheet-state";

const TONE_COLORS: Record<UsageGaugeTone, string> = {
  ok: "#22c55e",
  warning: "#f59e0b",
  critical: "#ef4444",
};
const TRACK_COLOR = "rgba(128, 128, 128, 0.35)";
export const SUBSCRIPTION_USAGE_GAUGE_SIZE = 16;

/**
 * A ring that fills as the provider's subscription is spent; full means nothing is left. A gray
 * dashed ring says T4 does not know the usage, so an absent ring never reads as an oversight.
 */
export function SubscriptionUsageGauge(props: {
  readonly usedPercent: number | null;
  readonly size?: number;
}) {
  const gt = useGT();
  const size = props.size ?? SUBSCRIPTION_USAGE_GAUGE_SIZE;
  const strokeWidth = 3.5;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const usedPercent =
    props.usedPercent !== null && Number.isFinite(props.usedPercent)
      ? Math.max(0, Math.min(100, props.usedPercent))
      : null;
  const filled = (circumference * (usedPercent ?? 0)) / 100;
  return (
    <View
      accessible
      accessibilityLabel={
        usedPercent !== null
          ? gt`Subscription used: ${{ usedPercent: Math.round(usedPercent) }}%`
          : gt`Subscription usage unknown`
      }
      accessibilityRole="image"
      className="shrink-0"
      testID={
        usedPercent !== null ? "subscription-usage-gauge" : "subscription-usage-gauge-unknown"
      }
    >
      <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={TRACK_COLOR}
          strokeWidth={strokeWidth}
          strokeDasharray={
            usedPercent !== null ? undefined : `${circumference / 12} ${circumference / 12}`
          }
        />
        {usedPercent !== null && filled > 0 ? (
          <Circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={TONE_COLORS[usageGaugeTone(usedPercent)]}
            strokeWidth={strokeWidth}
            strokeDasharray={`${filled} ${circumference}`}
            strokeLinecap="butt"
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
          />
        ) : null}
      </Svg>
    </View>
  );
}
