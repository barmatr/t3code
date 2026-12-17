import { createContext, useContext, useEffect } from "react";
import { View } from "react-native";
import Reanimated, {
  Easing,
  ReduceMotion,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { SymbolView } from "../../components/ui/AppSymbol";
import type { ThreadTemperature } from "./thread-temperature";

export const THREAD_FLAME_COLOR = "#f97316";
const FLAME_IGNITION_MS = 600;

/** Which list a row sits in, and whether that list is on screen. */
export const ThreadListFlameContext = createContext<{
  readonly listKey: string;
  readonly visible: boolean;
}>({ listKey: "default", visible: true });

// Flames each list has already lit, keyed by list, thread and reply. A list that
// remounts or comes back on screen lights only replies that arrived meanwhile.
const litFlames = new Set<string>();

function IgnitingFlame(props: { readonly flameKey: string; readonly size: number }) {
  const { listKey, visible } = useContext(ThreadListFlameContext);
  const key = `${listKey}|${props.flameKey}`;
  const progress = useSharedValue(visible && !litFlames.has(key) ? 0 : 1);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts a one-shot native animation when a new reply's flame first shows in a visible list
  useEffect(() => {
    if (!visible || litFlames.has(key)) return;
    litFlames.add(key);
    progress.value = 0;
    progress.value = withTiming(1, {
      duration: FLAME_IGNITION_MS,
      easing: Easing.out(Easing.cubic),
      reduceMotion: ReduceMotion.System,
    });
  }, [key, progress, visible]);
  const style = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0, 0.4, 1], [0.15, 1, 1]),
    transform: [{ scale: interpolate(progress.value, [0, 0.55, 1], [0.35, 1.3, 1]) }],
  }));
  return (
    <Reanimated.View style={style}>
      <SymbolView
        name={{ ios: "flame.fill", android: "local_fire_department" }}
        size={props.size}
        tintColor={THREAD_FLAME_COLOR}
        type="monochrome"
      />
    </Reanimated.View>
  );
}

/** The mark before a thread title: flame, ember ring, snowflake, or nothing. */
export function ThreadTemperatureMarker(props: {
  readonly temperature: ThreadTemperature;
  /** Changes with each reply, so a new reply lights again. */
  readonly flameKey: string;
  readonly lineHeight: number;
  readonly mutedTintClassName: string;
}) {
  if (props.temperature === "neutral") return null;
  return (
    <View
      className="items-center justify-center"
      style={{ height: props.lineHeight, minWidth: 14 }}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
    >
      {props.temperature === "hot" ? (
        <IgnitingFlame flameKey={props.flameKey} size={14} />
      ) : props.temperature === "ember" ? (
        <View
          style={{
            width: 8,
            height: 8,
            borderRadius: 4,
            borderWidth: 1.5,
            borderColor: THREAD_FLAME_COLOR,
          }}
        />
      ) : (
        <SymbolView
          name={{ ios: "snowflake", android: "ac_unit" }}
          size={12}
          tintColorClassName={props.mutedTintClassName}
          type="monochrome"
        />
      )}
    </View>
  );
}
