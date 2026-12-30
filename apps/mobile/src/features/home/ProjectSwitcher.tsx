import { useAtomValue } from "@effect/atom-react";
import { memberIconFallbacks } from "@t3tools/client-runtime/state/project-grouping";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useMemo, useRef, useState, type ComponentRef } from "react";
import { Modal, Pressable, ScrollView, View } from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Reanimated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle } from "react-native-svg";

import { ProjectFavicon } from "../../components/ProjectFavicon";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { searchThreadShellsAtom } from "../../state/threads";
import { useMoveProject } from "../threads/use-move-project";
import { useThreadInputMarkers } from "../threads/use-thread-input-markers";
import type { HomeProjectScope } from "./homeThreadList";
import {
  countProjectThreads,
  NO_THREADS,
  PROJECT_CARD_COMPACT_HEIGHT,
  projectGridDestination,
  projectGridHeight,
  projectGridLayout,
  projectGridShift,
  projectGridSlot,
  sumThreadCounts,
  threadsInProjects,
  type ProjectGrid,
  type ThreadCounts,
} from "./project-switcher.logic";
import { useHomeProjectFilter } from "./use-home-project-filter";

export const SWITCHER_ACCENT = "#818cf8";
const HEADER_COLOR = "#101326";
const ALL_PROJECTS_KEY = "t4:all-projects";
// x and y as fractions of the header, then the radius and opacity.
const STARS = [
  [0.05, 0.62, 0.9, 0.5],
  [0.12, 0.24, 0.8, 0.7],
  [0.33, 0.14, 0.7, 0.5],
  [0.41, 0.7, 0.8, 0.45],
  [0.52, 0.32, 0.7, 0.6],
  [0.6, 0.78, 0.9, 0.5],
  [0.69, 0.2, 0.9, 0.7],
  [0.78, 0.56, 1.4, 0.8],
  [0.86, 0.84, 0.7, 0.5],
  [0.94, 0.3, 0.8, 0.6],
] as const;

export function ProjectScopeIcon(props: {
  readonly scope: HomeProjectScope;
  readonly size: number;
}) {
  const { representative, projects, title } = props.scope;
  return (
    <ProjectFavicon
      environmentId={representative.environmentId}
      workspaceRoot={representative.workspaceRoot}
      faviconPath={representative.faviconPath}
      projectIcon={representative.projectIcon}
      projectTitle={title}
      size={props.size}
      fallbackProjects={memberIconFallbacks(projects, representative, representative)}
    />
  );
}

/** T4: the Mac's Option+Tab project switcher, opened from the "+" beside the title. */
export function ProjectSwitcher(props: {
  readonly visible: boolean;
  readonly onClose: () => void;
}) {
  return (
    <Modal
      visible={props.visible}
      transparent
      animationType="fade"
      supportedOrientations={["portrait", "landscape", "landscape-left", "landscape-right"]}
      onRequestClose={props.onClose}
    >
      <GestureHandlerRootView style={{ flex: 1 }}>
        {/* A Modal covers the whole window, so it measures its own safe area. */}
        <SafeAreaProvider style={{ flex: 1 }}>
          <SwitcherWindow onClose={props.onClose} />
        </SafeAreaProvider>
      </GestureHandlerRootView>
    </Modal>
  );
}

function SwitcherWindow(props: { readonly onClose: () => void }) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  return (
    <View
      className="flex-1 justify-center bg-backdrop"
      style={{
        paddingTop: Math.max(insets.top, 8),
        paddingBottom: Math.max(insets.bottom, 8),
        paddingLeft: Math.max(insets.left, 8),
        paddingRight: Math.max(insets.right, 8),
      }}
    >
      <Pressable
        accessibilityLabel={gt`Close`}
        className="absolute inset-0"
        onPress={props.onClose}
      />
      <View
        pointerEvents="box-none"
        className="flex-1 justify-center"
        onLayout={(event) => {
          const { width, height } = event.nativeEvent.layout;
          setSize({ width, height });
        }}
      >
        {size ? <SwitcherPanel {...size} onClose={props.onClose} /> : null}
      </View>
    </View>
  );
}

function SwitcherPanel(props: {
  readonly width: number;
  readonly height: number;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { scopes, selectedProjectKey, setSelectedProjectKey } = useHomeProjectFilter();
  const allThreads = useAtomValue(searchThreadShellsAtom);
  // Reading the markers can load a thread's history, so only the shown projects ask for theirs.
  const threads = useThreadInputMarkers(
    useMemo(() => threadsInProjects(allThreads, scopes), [allThreads, scopes]),
  );
  const [openedAt] = useState(() => new Date().toISOString());
  const counts = countProjectThreads(threads, scopes, openedAt);
  const total = sumThreadCounts(counts.values());
  const border = 1;
  const grid = projectGridLayout({ width: props.width - 2 * border, height: props.height });
  const compact = grid.cardHeight === PROJECT_CARD_COMPACT_HEIGHT;
  const selected = scopes.find((scope) => scope.key === selectedProjectKey);
  const choose = (key: string | null) => {
    setSelectedProjectKey(key);
    props.onClose();
  };
  return (
    <View
      accessibilityViewIsModal
      className="overflow-hidden rounded-3xl bg-sheet-solid"
      style={{ maxHeight: props.height, borderWidth: border, borderColor: "#818cf861" }}
    >
      <SwitcherHeader compact={compact} width={props.width} onClose={props.onClose} />
      <ProjectCards
        grid={grid}
        scopes={scopes}
        counts={counts}
        total={total}
        selectedKey={selected?.key ?? null}
        onChoose={choose}
      />
      <View
        className="flex-row items-center justify-between gap-3 border-t border-border px-4"
        style={{ paddingVertical: compact ? 5 : 9 }}
      >
        <View className="min-w-0 shrink flex-row items-center gap-2">
          <View
            style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: SWITCHER_ACCENT }}
          />
          <Text numberOfLines={1} className="shrink text-xs font-t3-medium text-foreground">
            {selected?.title ?? gt`All projects`}
          </Text>
        </View>
        <View className="flex-row items-center gap-2">
          <Text className="text-xs text-foreground-muted">
            {/* oxlint-disable-next-line t3code/no-untranslated-copy -- fixed T4 interface wording */}
            {"🚀 Powered by "}
            {/* oxlint-disable-next-line t3code/no-untranslated-copy -- proper name */}
            <Text className="text-xs font-t3-bold text-foreground">Raobar</Text>
          </Text>
          <Image
            source={require("../../../assets/raobar-avatar.png")}
            // oxlint-disable-next-line t3code/no-untranslated-copy -- fixed T4 interface wording
            accessibilityLabel="Portrait of Raobar"
            style={{
              width: 28,
              height: 28,
              borderRadius: 14,
              borderWidth: 1,
              borderColor: "#818cf8a6",
            }}
          />
        </View>
      </View>
    </View>
  );
}

function SwitcherHeader(props: {
  readonly compact: boolean;
  readonly width: number;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const height = props.compact ? 48 : 92;
  return (
    <View
      className="flex-row items-center justify-between pl-4 pr-1"
      style={{ height, backgroundColor: HEADER_COLOR }}
    >
      <Svg
        width={props.width}
        height={height}
        pointerEvents="none"
        style={{ position: "absolute", left: 0, top: 0 }}
      >
        {STARS.map(([x, y, radius, opacity]) => (
          <Circle
            key={x}
            cx={x * props.width}
            cy={y * height}
            r={radius}
            fill="#c7d0ff"
            opacity={opacity}
          />
        ))}
      </Svg>
      <View
        className={cn("min-w-0 shrink", props.compact && "flex-row items-baseline gap-3")}
        pointerEvents="none"
      >
        <Text
          allowFontScaling={false}
          className="font-t3-bold"
          style={{ fontSize: 10, letterSpacing: 1.8, color: "#c1c9f8" }}
        >
          {/* oxlint-disable-next-line t3code/no-untranslated-copy -- fixed T4 interface wording */}
          T4 · WORKSPACES
        </Text>
        <Text
          allowFontScaling={false}
          accessibilityRole="header"
          className="font-t3-bold"
          style={{ fontSize: props.compact ? 17 : 21, letterSpacing: -0.6, color: "#f5f6ff" }}
        >
          {/* oxlint-disable-next-line t3code/no-untranslated-copy -- fixed T4 interface wording */}
          Switch project
        </Text>
        <Text
          allowFontScaling={false}
          numberOfLines={1}
          className="shrink"
          style={{ fontSize: 12.5, color: "#c4c7dc" }}
        >
          {/* oxlint-disable-next-line t3code/no-untranslated-copy -- fixed T4 interface wording */}
          One project at a time. Hold a card to move it.
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Close`}
        className="h-11 w-11 items-center justify-center active:opacity-60"
        onPress={props.onClose}
      >
        <SymbolView name="xmark" size={15} weight="semibold" tintColor="#c4c7dc" />
      </Pressable>
    </View>
  );
}

interface Drag {
  readonly key: string;
  readonly from: number;
  readonly to: number;
}

function ProjectCards(props: {
  readonly grid: ProjectGrid;
  readonly scopes: ReadonlyArray<HomeProjectScope>;
  readonly counts: ReadonlyMap<string, ThreadCounts>;
  readonly total: ThreadCounts;
  readonly selectedKey: string | null;
  readonly onChoose: (key: string | null) => void;
}) {
  const gt = useGT();
  const { grid } = props;
  const { ready, move } = useMoveProject();
  // A drop shows at once and holds only until the official order changes: when the save lands, or
  // when an environment brings its projects back.
  const official = props.scopes.map((scope) => scope.key).join("\n");
  const [dropped, setDropped] = useState<{
    readonly official: string;
    readonly keys: readonly string[];
  } | null>(null);
  const scopes =
    dropped?.official === official
      ? [...props.scopes].sort((a, b) => dropped.keys.indexOf(a.key) - dropped.keys.indexOf(b.key))
      : props.scopes;
  const keys = scopes.map((scope) => scope.key);

  const [drag, setDrag] = useState<Drag | null>(null);
  const active = useRef<(Drag & { startScroll: number; dx: number; dy: number; y: number }) | null>(
    null,
  );
  const dragX = useSharedValue(0);
  const dragY = useSharedValue(0);
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const viewportRef = useRef<ComponentRef<typeof View>>(null);
  const viewport = useRef({ top: 0, height: 0 });
  const scroll = useRef(0);
  const contentHeight = projectGridHeight(grid, scopes.length + 1);

  const start = (key: string, y: number) => {
    const from = keys.indexOf(key);
    if (!ready || from < 0 || keys.length < 2) return;
    dragX.set(0);
    dragY.set(0);
    active.current = { key, from, to: from, startScroll: scroll.current, dx: 0, dy: 0, y };
    setDrag({ key, from, to: from });
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };
  const update = useEffectEvent((dx: number, dy: number, y: number) => {
    const current = active.current;
    if (!current) return;
    const travelled = dy + scroll.current - current.startScroll;
    dragX.set(dx);
    dragY.set(travelled);
    const to = projectGridDestination(grid, keys.length, current.from, dx, travelled);
    active.current = { ...current, dx, dy, y, to };
    if (to !== current.to) {
      setDrag({ key: current.key, from: current.from, to });
      void Haptics.selectionAsync();
    }
  });
  const finish = (cancelled: boolean) => {
    const current = active.current;
    active.current = null;
    setDrag(null);
    if (!current || cancelled || current.from === current.to) return;
    const next = keys.filter((key) => key !== current.key);
    next.splice(current.to, 0, current.key);
    setDropped({ official, keys: next });
    void move(keys, current.key, current.to);
  };
  const dragging = drag !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the native view while a held card stays near an edge; stops on release or unmount
  useEffect(() => {
    if (!dragging) return;
    const timer = setInterval(() => {
      const current = active.current;
      if (!current) return;
      const y = current.y - viewport.current.top;
      const { height } = viewport.current;
      const edge = 56;
      const speed =
        y < edge
          ? -Math.min(12, (edge - y) / 4)
          : y > height - edge
            ? Math.min(12, (y - height + edge) / 4)
            : 0;
      const offset = Math.max(0, Math.min(contentHeight - height, scroll.current + speed));
      if (speed === 0 || offset === scroll.current) return;
      scroll.current = offset;
      scrollRef.current?.scrollTo({ y: offset, animated: false });
      update(current.dx, current.dy, current.y);
    }, 16);
    return () => clearInterval(timer);
  }, [dragging, contentHeight, active, scroll]);

  const slot = drag ? projectGridSlot(grid, drag.to) : null;
  return (
    <View
      ref={viewportRef}
      collapsable={false}
      className="shrink"
      style={{ height: contentHeight }}
      onLayout={() =>
        viewportRef.current?.measureInWindow((_x, top, _width, height) => {
          viewport.current = { top, height };
        })
      }
    >
      <ScrollView
        ref={scrollRef}
        scrollEnabled={!dragging}
        scrollEventThrottle={16}
        onScroll={(event) => {
          if (!active.current) scroll.current = event.nativeEvent.contentOffset.y;
        }}
        contentContainerStyle={{ height: contentHeight }}
      >
        {slot ? (
          <View
            style={{
              position: "absolute",
              left: slot.x,
              top: slot.y,
              width: grid.cardWidth,
              height: grid.cardHeight,
              borderRadius: 12,
              borderWidth: 1.5,
              borderStyle: "dashed",
              borderColor: SWITCHER_ACCENT,
              backgroundColor: "#818cf812",
            }}
          />
        ) : null}
        {scopes.map((scope, index) => (
          <CardPlace
            key={scope.key}
            grid={grid}
            index={drag ? projectGridShift(index, drag.from, drag.to) : index}
            origin={index}
            held={drag?.key === scope.key}
            dragX={dragX}
            dragY={dragY}
            onStart={(y) => start(scope.key, y)}
            onMove={update}
            onEnd={finish}
          >
            <ProjectCard
              grid={grid}
              label={scope.title}
              scope={scope}
              counts={props.counts.get(scope.key) ?? NO_THREADS}
              selected={props.selectedKey === scope.key}
              held={drag?.key === scope.key}
              onPress={() => props.onChoose(scope.key)}
            />
          </CardPlace>
        ))}
        <View
          key={ALL_PROJECTS_KEY}
          style={{
            position: "absolute",
            left: projectGridSlot(grid, scopes.length).x,
            top: projectGridSlot(grid, scopes.length).y,
          }}
        >
          <ProjectCard
            grid={grid}
            label={gt`All projects`}
            scope={null}
            counts={props.total}
            selected={props.selectedKey === null}
            held={false}
            onPress={() => props.onChoose(null)}
          />
        </View>
      </ScrollView>
    </View>
  );
}

function CardPlace(props: {
  readonly grid: ProjectGrid;
  readonly index: number;
  readonly origin: number;
  readonly held: boolean;
  readonly dragX: SharedValue<number>;
  readonly dragY: SharedValue<number>;
  readonly onStart: (y: number) => void;
  readonly onMove: (dx: number, dy: number, y: number) => void;
  readonly onEnd: (cancelled: boolean) => void;
  readonly children: React.ReactNode;
}) {
  const { held, dragX, dragY } = props;
  const target = projectGridSlot(props.grid, props.index);
  const origin = projectGridSlot(props.grid, props.origin);
  const onStart = useEffectEvent(props.onStart);
  const onMove = useEffectEvent(props.onMove);
  const onEnd = useEffectEvent(props.onEnd);
  const [gesture] = useState(() =>
    Gesture.Pan()
      .minDistance(0)
      .activateAfterLongPress(350)
      .shouldCancelWhenOutside(false)
      .runOnJS(true)
      .onStart((event) => onStart(event.absoluteY))
      .onUpdate((event) => onMove(event.translationX, event.translationY, event.absoluteY))
      .onFinalize((_event, success) => onEnd(!success)),
  );
  const style = useAnimatedStyle(() => {
    const timing = { duration: 180, reduceMotion: ReduceMotion.System };
    return {
      zIndex: held ? 2 : 0,
      transform: held
        ? [
            { translateX: origin.x + dragX.value },
            { translateY: origin.y + dragY.value },
            { rotate: "3deg" },
            { scale: 1.05 },
          ]
        : [
            { translateX: withTiming(target.x, timing) },
            { translateY: withTiming(target.y, timing) },
            { rotate: "0deg" },
            { scale: 1 },
          ],
    };
  });
  return (
    <GestureDetector gesture={gesture}>
      <Reanimated.View
        collapsable={false}
        style={[
          {
            position: "absolute",
            left: 0,
            top: 0,
            width: props.grid.cardWidth,
            height: props.grid.cardHeight,
          },
          style,
        ]}
      >
        {props.children}
      </Reanimated.View>
    </GestureDetector>
  );
}

function ProjectCard(props: {
  readonly grid: ProjectGrid;
  readonly label: string;
  readonly scope: HomeProjectScope | null;
  readonly counts: ThreadCounts;
  readonly selected: boolean;
  readonly held: boolean;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const { grid, counts, selected, held } = props;
  const compact = grid.cardHeight === PROJECT_CARD_COMPACT_HEIGHT;
  const iconSize = compact ? 36 : 42;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ selected }}
      onPress={props.onPress}
      className={cn("items-center active:opacity-70", held ? "bg-sheet-solid" : "bg-grouped-card")}
      style={{
        width: grid.cardWidth,
        height: grid.cardHeight,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: selected || held ? SWITCHER_ACCENT : "#8a8a9a33",
        paddingTop: compact ? 9 : 13,
        paddingHorizontal: 8,
        ...(held
          ? {
              shadowColor: "#000",
              shadowOpacity: 0.35,
              shadowRadius: 14,
              shadowOffset: { width: 0, height: 8 },
            }
          : {}),
      }}
    >
      {selected ? (
        <View
          pointerEvents="none"
          className="absolute inset-0"
          style={{ borderRadius: 11, backgroundColor: "#818cf81f" }}
        />
      ) : null}
      {selected ? (
        <View
          className="absolute items-center justify-center"
          style={{
            top: 7,
            right: 7,
            width: 15,
            height: 15,
            borderRadius: 8,
            backgroundColor: SWITCHER_ACCENT,
          }}
        >
          <SymbolView name="checkmark" size={8} weight="bold" tintColor={HEADER_COLOR} />
        </View>
      ) : null}
      {props.scope ? (
        <ProjectScopeIcon scope={props.scope} size={iconSize} />
      ) : (
        <View
          className="items-center justify-center"
          style={{
            width: iconSize,
            height: iconSize,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: "#818cf840",
            backgroundColor: "#818cf814",
          }}
        >
          <SymbolView name="square.grid.2x2" size={20} tintColor={SWITCHER_ACCENT} />
        </View>
      )}
      <View
        className="w-full items-center justify-center"
        style={{ height: 30, marginTop: compact ? 5 : 8 }}
      >
        <Text
          allowFontScaling={false}
          numberOfLines={2}
          className="text-center font-t3-bold text-foreground"
          style={{ fontSize: 12, lineHeight: 15 }}
        >
          {props.label}
        </Text>
      </View>
      <View
        className="w-full"
        style={{
          marginTop: compact ? 5 : 7,
          paddingTop: compact ? 4 : 6,
          borderTopWidth: 1,
          borderTopColor: "#8a8a9a26",
        }}
      >
        <CountRow
          label={gt({ context: "thread status, waiting for user input" })`Input`}
          icon="questionmark.circle.fill"
          textClassName="text-adaptive-indigo-600-300"
          tintClassName="accent-adaptive-indigo-600-300"
          value={counts.input}
        />
        <CountRow
          label={gt({ context: "thread status" })`Working`}
          icon="circle.dashed"
          textClassName="text-adaptive-sky-600-400"
          tintClassName="accent-adaptive-sky-600-400"
          value={counts.working}
        />
        <CountRow
          label={gt({ context: "thread status, turn finished" })`Done`}
          icon="checkmark.circle.fill"
          textClassName="text-adaptive-emerald-700-300"
          tintClassName="accent-adaptive-emerald-700-300"
          value={counts.done}
        />
      </View>
    </Pressable>
  );
}

function CountRow(props: {
  readonly label: string;
  readonly icon: "questionmark.circle.fill" | "circle.dashed" | "checkmark.circle.fill";
  readonly textClassName: string;
  readonly tintClassName: string;
  readonly value: number;
}) {
  const empty = props.value === 0;
  return (
    <View
      className="flex-row items-center"
      style={{ height: 16, gap: 4, opacity: empty ? 0.45 : 1 }}
    >
      <SymbolView
        name={props.icon}
        size={11}
        tintColorClassName={empty ? "accent-foreground-muted" : props.tintClassName}
        type="monochrome"
      />
      <Text
        allowFontScaling={false}
        numberOfLines={1}
        className={cn(
          "min-w-0 flex-1 font-t3-medium",
          empty ? "text-foreground-muted" : props.textClassName,
        )}
        style={{ fontSize: 11, lineHeight: 15 }}
      >
        {props.label}
      </Text>
      <Text
        allowFontScaling={false}
        className="font-t3-bold text-foreground"
        style={{ fontSize: 11.5, lineHeight: 15 }}
      >
        {props.value}
      </Text>
    </View>
  );
}
