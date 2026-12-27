import { plural, part } from "gt-react-native";
// T4 : bandeau d'alerte en haut de l'écran, au-dessus de tout (feuilles natives comprises).
import { useAtomValue } from "@effect/atom-react";
import * as Haptics from "expo-haptics";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT } from "gt-react-native";
import { useCallback, useEffect, useState } from "react";
import { AccessibilityInfo, Platform, Pressable, useWindowDimensions, View } from "react-native";
import {
  GestureDetector,
  GestureHandlerRootView,
  usePanGesture,
} from "react-native-gesture-handler";
import Animated, {
  Easing,
  type EntryAnimationsValues,
  FadeOut,
  ReduceMotion,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FullWindowOverlay } from "react-native-screens";
import { useResolveClassNames } from "uniwind";

import { type AppSymbolName, SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { MOBILE_MOTION } from "../../lib/designTokens";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";
import { dismissInAppAlert, inAppAlertsAtom, openInAppAlert } from "./inAppAlerts";
import {
  alertFamily,
  type InAppAlertBanner as Banner,
  type InAppAlertFamily,
  type InAppAlertKind,
  resolveInAppAlertSettings,
} from "./inAppAlertModel";

type Translate = ReturnType<typeof useGT>;

/** What waits on the user stays longer than a finished turn. */
const DURATION_MS: Record<InAppAlertFamily, number> = {
  attention: 16_000,
  failure: 16_000,
  completion: 10_000,
};
const MAX_WIDTH = 520;
const SWIPE_TIMING = { duration: 160, reduceMotion: ReduceMotion.System };
const ENTER_TIMING = {
  duration: MOBILE_MOTION.enter + 80,
  easing: Easing.out(Easing.cubic),
  reduceMotion: ReduceMotion.System,
};
const EXITING = FadeOut.duration(MOBILE_MOTION.exit).reduceMotion(ReduceMotion.System);

const KIND_STYLE: Record<
  InAppAlertKind,
  { readonly icon: AppSymbolName; readonly colorClassName: string }
> = {
  approval: { icon: "exclamationmark.shield", colorClassName: "text-warning-foreground" },
  input: { icon: "questionmark.bubble", colorClassName: "text-adaptive-indigo-600-300" },
  request: { icon: "person.crop.circle", colorClassName: "text-adaptive-fuchsia-600-300" },
  failed: { icon: "exclamationmark.circle", colorClassName: "text-danger-foreground" },
  limited: { icon: "exclamationmark.circle", colorClassName: "text-warning-foreground" },
  completion: { icon: "checkmark.circle", colorClassName: "text-adaptive-emerald-700-300" },
};

const FAMILY_STYLE: Record<
  InAppAlertFamily,
  { readonly icon: AppSymbolName; readonly colorClassName: string }
> = {
  attention: { icon: "bell.badge", colorClassName: "text-warning-foreground" },
  failure: { icon: "exclamationmark.circle", colorClassName: "text-danger-foreground" },
  completion: { icon: "checkmark.circle", colorClassName: "text-adaptive-emerald-700-300" },
};

function kindTitle(kind: InAppAlertKind, gt: Translate): string {
  switch (kind) {
    case "approval":
      return gt({ context: "in-app banner title" })`Approval needed`;
    case "input":
      return gt({ context: "in-app banner title, the agent asked a question" })`Answer needed`;
    case "request":
      return gt({ context: "in-app banner title" })`Guest request`;
    case "failed":
      return gt({ context: "in-app banner title" })`Thread failed`;
    case "limited":
      return gt({ context: "in-app banner title" })`Usage limit reached`;
    case "completion":
      return gt({ context: "in-app banner title, the agent's turn ended" })`Thread finished`;
  }
}

function groupTitle(family: InAppAlertFamily, count: number, gt: Translate): string {
  switch (family) {
    case "attention":
      return gt`${plural({ count: count }, { one: part`${{ count: count }} thread is waiting for you`, other: part`${{ count: count }} threads are waiting for you` })}`;
    case "failure":
      return gt`${plural({ count: count }, { one: part`${{ count: count }} thread failed`, other: part`${{ count: count }} threads failed` })}`;
    case "completion":
      return gt`${plural({ count: count }, { one: part`${{ count: count }} thread finished`, other: part`${{ count: count }} threads finished` })}`;
  }
}

interface BannerText {
  readonly icon: AppSymbolName;
  readonly colorClassName: string;
  readonly title: string;
  readonly body: string;
  readonly detail: string | null;
  readonly action: string;
  readonly hint: string;
}

function bannerText(banner: Banner, gt: Translate): BannerText {
  if (banner.type === "single") {
    const { alert } = banner;
    return {
      ...KIND_STYLE[alert.kind],
      title: kindTitle(alert.kind, gt),
      body: alert.threadTitle,
      detail: alert.detail,
      action: gt({ context: "in-app banner button, opens the thread" })`Open`,
      hint: gt`Opens the thread`,
    };
  }
  return {
    ...FAMILY_STYLE[banner.family],
    title: groupTitle(banner.family, banner.alerts.length, gt),
    body: banner.alerts.map((alert) => alert.threadTitle).join(" · "),
    detail: null,
    action: gt({ context: "in-app banner button, shows the waiting threads" })`View`,
    hint: gt`Shows Chats`,
  };
}

function bannerFamily(banner: Banner): InAppAlertFamily {
  return banner.type === "single" ? alertFamily(banner.alert.kind) : banner.family;
}

/** Mounted once at the app's root; shows the alert the coordinator chose, if any. */
export function InAppAlertHost() {
  const state = useAtomValue(inAppAlertsAtom);
  if (state.banner === null) return null;
  const banner = <InAppAlertBannerView key={state.bannerId} banner={state.banner} />;
  return Platform.OS === "ios" ? <FullWindowOverlay>{banner}</FullWindowOverlay> : banner;
}

function InAppAlertBannerView(props: { readonly banner: Banner }) {
  const { banner } = props;
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const haptics = AsyncResult.isSuccess(preferences)
    ? resolveInAppAlertSettings(preferences.value.inAppAlerts).haptics
    : true;
  const text = bannerText(banner, gt);
  const { color: accentColor } = useResolveClassNames(text.colorClassName);
  const family = bannerFamily(banner);
  const translation = useSharedValue(0);

  const dismiss = () => dismissInAppAlert(appAtomRegistry);
  const open = () => openInAppAlert(appAtomRegistry, banner);
  // UIKit can skip glass on a moving host; like Toast, remount the surface once it has landed.
  const [glassReady, setGlassReady] = useState(Platform.OS !== "ios");
  const finishEntering = useCallback(() => setGlassReady(true), []);
  const entering = (values: EntryAnimationsValues) => {
    "worklet";
    return {
      initialValues: { originY: -(values.targetHeight + 12) },
      animations: { originY: withTiming(values.targetOriginY, ENTER_TIMING) },
      callback: (finished: boolean) => {
        if (finished) runOnJS(finishEntering)();
      },
    };
  };

  const announcement = `${text.title}. ${text.body}`;
  // The host keys each banner by its id, so this runs once per banner: the vibration setting is
  // the only input that can change while it shows, and toggling it just replays the cue.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- each banner announces itself once, by vibration and to VoiceOver, then closes on its own after a while
  useEffect(() => {
    if (haptics) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    AccessibilityInfo.announceForAccessibility(announcement);
    const timer = setTimeout(() => dismissInAppAlert(appAtomRegistry), DURATION_MS[family]);
    return () => clearTimeout(timer);
  }, [announcement, family, haptics]);

  const gesture = usePanGesture({
    activeOffsetY: [-8, 8],
    failOffsetX: [-14, 14],
    onUpdate: (event) => {
      // Upward follows the finger; downward resists, so the banner never leaves its place.
      translation.set(event.translationY < 0 ? event.translationY : event.translationY * 0.15);
    },
    onDeactivate: (event) => {
      if (!event.canceled && (event.translationY < -24 || event.velocityY < -600)) {
        translation.set(
          withTiming(-200, SWIPE_TIMING, (finished) => {
            if (finished) runOnJS(dismiss)();
          }),
        );
      } else {
        translation.set(withTiming(0, SWIPE_TIMING));
      }
    },
  });
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translation.value }],
  }));

  const horizontal = Math.max(12, (width - MAX_WIDTH) / 2);
  return (
    <GestureHandlerRootView
      pointerEvents="box-none"
      style={{ position: "absolute", top: 0, left: 0, right: 0 }}
    >
      <Animated.View
        entering={entering}
        exiting={EXITING}
        pointerEvents="box-none"
        style={{ marginTop: insets.top + 6, marginHorizontal: horizontal }}
      >
        <GestureDetector gesture={gesture}>
          <Animated.View collapsable={false} style={animatedStyle}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                text.detail
                  ? `${text.title}. ${text.body}. ${text.detail}`
                  : `${text.title}. ${text.body}`
              }
              accessibilityHint={text.hint}
              accessibilityActions={[{ name: "dismiss", label: gt`Dismiss` }]}
              onAccessibilityAction={({ nativeEvent }) => {
                if (nativeEvent.actionName === "dismiss") dismiss();
              }}
              onAccessibilityEscape={dismiss}
              onPress={open}
              className="active:opacity-80"
            >
              <GlassSurface
                key={glassReady ? "settled" : "entering"}
                className="px-3.5 py-3"
                style={{ borderRadius: 24, borderWidth: 2, borderColor: accentColor }}
              >
                <View className="flex-row items-center gap-3">
                  <View className="size-9 items-center justify-center rounded-full bg-subtle">
                    <SymbolView name={text.icon} size={20} tintColor={accentColor} />
                  </View>
                  <View className="min-w-0 flex-1">
                    <AppText
                      textRole="label"
                      className="font-t3-semibold text-foreground-muted"
                      numberOfLines={1}
                    >
                      {text.title}
                    </AppText>
                    <AppText textRole="footnote" className="font-t3-semibold" numberOfLines={1}>
                      {text.body}
                    </AppText>
                    {text.detail ? (
                      <AppText textRole="label" className="text-foreground-muted" numberOfLines={1}>
                        {text.detail}
                      </AppText>
                    ) : null}
                  </View>
                  <View className="rounded-full bg-subtle px-3 py-1.5">
                    <AppText textRole="label" className="font-t3-semibold text-foreground">
                      {text.action}
                    </AppText>
                  </View>
                </View>
              </GlassSurface>
            </Pressable>
          </Animated.View>
        </GestureDetector>
      </Animated.View>
    </GestureHandlerRootView>
  );
}
