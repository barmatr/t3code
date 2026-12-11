import { useGT } from "gt-react-native";
import { View } from "react-native";
import Svg, { Circle } from "react-native-svg";

import { usageGaugeTone, type UsageGaugeTone } from "./thread-settings-sheet-state";

const TONE_COLORS: Record<UsageGaugeTone, string> = {
  ok: "#22c55e",
  warning: "#f59e0b",
  critical: "#ef4444",
};
const TRACK_COLOR = "rgba(128, 128, 128, 0.3)";

/** A ring that fills as the provider's subscription is spent; full means nothing is left. */
export function SubscriptionUsageGauge(props: {
  readonly usedPercent: number;
  readonly size?: number;
}) {
  const gt = useGT();
  const size = props.size ?? 12;
  const strokeWidth = 2.5;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const usedPercent = Math.round(props.usedPercent);
  const filled = (circumference * Math.min(100, Math.max(0, props.usedPercent))) / 100;
  return (
    <View
      accessible
      accessibilityLabel={gt`Subscription used: ${{ usedPercent }}%`}
      accessibilityRole="image"
      className="shrink-0"
      testID="subscription-usage-gauge"
    >
      <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={TRACK_COLOR}
          strokeWidth={strokeWidth}
        />
        {filled > 0 ? (
          <Circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={TONE_COLORS[usageGaugeTone(props.usedPercent)]}
            strokeWidth={strokeWidth}
            strokeDasharray={`${filled} ${circumference}`}
            strokeLinecap={filled >= circumference ? "butt" : "round"}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
          />
        ) : null}
      </Svg>
    </View>
  );
}
