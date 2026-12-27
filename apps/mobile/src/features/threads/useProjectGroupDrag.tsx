import { useAtomValue } from "@effect/atom-react";
import type { LegendListRef } from "@legendapp/list/react-native";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Haptics from "expo-haptics";
import { useMessages } from "gt-react-native";
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
  type RefObject,
} from "react";
import { View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Reanimated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { useProjects } from "../../state/entities";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useMobileProjectGroupingSettings } from "../../state/project-grouping";
import { useProjectPickerScopes } from "../../state/project-visibility";
import { moveVisibleProjectScope } from "../../state/project-visibility.logic";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildHomeProjectScopes } from "../home/homeThreadList";
import {
  projectDragDestination,
  projectDragGroups,
  projectDragOffset,
  type ProjectDragGroup,
} from "./project-group-drag.logic";

type Item = { readonly key: string; readonly type: string };
interface Drag<ItemT> {
  readonly items: readonly ItemT[];
  readonly previewItems: readonly ItemT[];
  readonly groups: readonly ProjectDragGroup[];
  readonly from: number;
  readonly to: number;
}
interface ActiveDrag<ItemT> extends Drag<ItemT> {
  readonly startScroll: number;
  readonly originY: number;
  translation: number;
  fingerY: number;
}

export function useProjectGroupDrag<ItemT extends Item>(
  items: readonly ItemT[],
  listRef: RefObject<LegendListRef | null>,
  disabled = false,
  topInset = 0,
) {
  const projects = useProjects();
  const grouping = useMobileProjectGroupingSettings();
  const messages = useMessages();
  const scopes = useProjectPickerScopes(
    buildHomeProjectScopes(
      {
        projects,
        environmentId: null,
        projectGroupingMode: grouping.sidebarProjectGroupingMode,
      },
      messages,
    ),
  );
  const preferences = useAtomValue(mobilePreferencesAtom);
  const save = useAtomCommand(saveMobilePreferences);
  const ready = AsyncResult.isSuccess(preferences) && !preferences.waiting && !disabled;
  const containerRef = useRef<ComponentRef<typeof View>>(null);
  const [viewportHeight, setViewportHeight] = useState(800);
  const viewport = useRef({ top: 0, height: 0 });
  const active = useRef<ActiveDrag<ItemT> | null>(null);
  const [drag, setDrag] = useState<Drag<ItemT> | null>(null);
  const overlayY = useSharedValue(0);
  const overlayStyle = useAnimatedStyle(() => ({ transform: [{ translateY: overlayY.value }] }));
  const headers = items.filter((item) => item.type === "list-project-header");
  const commit = (keys: readonly string[], key: string, to: number) =>
    save({
      transform: (current) => ({
        projectPickerOrder: moveVisibleProjectScope(
          scopes,
          keys.map((key) => key.slice("list-project:".length)),
          key.slice("list-project:".length),
          to,
          current.projectPickerOrder ?? [],
        ),
      }),
    });
  const update = useEffectEvent((translation: number, fingerY: number) => {
    const current = active.current;
    const state = listRef.current?.getState();
    if (!current || !state) return;
    current.translation = translation;
    current.fingerY = fingerY;
    overlayY.set(current.originY + translation);
    const to = projectDragDestination(
      current.groups,
      current.from,
      translation + state.scroll - current.startScroll,
    );
    if (to !== current.to) {
      active.current = { ...current, to };
      setDrag({
        items: current.items,
        previewItems: current.previewItems,
        groups: current.groups,
        from: current.from,
        to,
      });
      void Haptics.selectionAsync();
    }
  });
  const start = (key: string, absoluteY: number, localY: number) => {
    const state = listRef.current?.getState();
    if (!ready || !state || headers.length < 2) return;
    const groups = projectDragGroups(items, state.positionAtIndex, state.sizeAtIndex);
    const from = groups.findIndex((group) => group.key === key);
    if (from < 0) return;
    const originY = absoluteY - localY - viewport.current.top;
    const group = groups[from]!;
    const previewItems = items
      .slice(group.start, group.end)
      .filter(
        (_item, index) =>
          state.positionAtIndex(group.start + index) - group.top < viewport.current.height,
      );
    const next = {
      items,
      previewItems,
      groups,
      from,
      to: from,
      startScroll: state.scroll,
      originY,
      translation: 0,
      fingerY: absoluteY,
    };
    active.current = next;
    overlayY.set(originY);
    setDrag({ items, previewItems, groups, from, to: from });
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };
  const finish = (cancelled: boolean) => {
    const current = active.current;
    active.current = null;
    setDrag(null);
    if (current && !cancelled && current.from !== current.to) {
      commit(
        current.groups.map((group) => group.key),
        current.groups[current.from]!.key,
        current.to,
      );
    }
  };
  const dragging = drag !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scroll the native list only while a held project reaches a viewport edge; cancel on release or unmount
  useEffect(() => {
    if (!dragging) return;
    const timer = setInterval(() => {
      const current = active.current;
      const state = listRef.current?.getState();
      if (!current || !state) return;
      const y = current.fingerY - viewport.current.top;
      const edge = 72;
      const speed =
        y < edge
          ? -Math.min(14, (edge - y) / 4)
          : y > viewport.current.height - edge
            ? Math.min(14, (y - viewport.current.height + edge) / 4)
            : 0;
      if (speed !== 0) {
        void listRef.current?.scrollToOffset({
          offset: Math.max(
            -topInset,
            Math.min(state.contentLength - state.scrollLength, state.scroll + speed),
          ),
          animated: false,
        });
        update(current.translation, current.fingerY);
      }
    }, 16);
    return () => {
      clearInterval(timer);
      active.current = null;
    };
  }, [dragging, listRef, topInset]);
  const held = drag?.groups[drag.from];
  const row = (key: string) => {
    if (!drag || !held) return { hidden: false, offset: 0 };
    const itemIndex = drag.items.findIndex((item) => item.key === key);
    const index = drag.groups.findIndex(
      (group) => itemIndex >= group.start && itemIndex < group.end,
    );
    return {
      hidden: index === drag.from,
      offset: projectDragOffset(index, drag.from, drag.to, held.height),
    };
  };
  return [
    containerRef,
    {
      onLayout: () =>
        containerRef.current?.measureInWindow((_x, y, _width, height) => {
          viewport.current = { top: y, height };
          setViewportHeight(height);
        }),
      dragging,
      items: drag?.items ?? items,
      alwaysRender: held ? { keys: [held.key] } : undefined,
      row,
      header: (key: string): ProjectGroupDragHandleProps | undefined => {
        const index = headers.findIndex((header) => header.key === key);
        if (!ready || headers.length < 2 || index < 0) return undefined;
        return {
          onStart: (absoluteY, y) => start(key, absoluteY, y),
          onMove: update,
          onEnd: finish,
          canMoveUp: index > 0,
          canMoveDown: index < headers.length - 1,
          onStep: (direction) =>
            commit(
              headers.map((header) => header.key),
              key,
              index + direction,
            ),
        };
      },
      overlay: (render: (item: ItemT) => ReactNode) =>
        drag && held ? (
          <Reanimated.View
            pointerEvents="none"
            accessible={false}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            className="absolute left-0 right-0 top-0 overflow-hidden rounded-xl border border-accent bg-grouped-card"
            style={[
              overlayStyle,
              {
                zIndex: 10,
                maxHeight: viewportHeight,
                opacity: 0.96,
                elevation: 8,
                shadowColor: "#000",
                shadowOpacity: 0.2,
                shadowRadius: 12,
                shadowOffset: { width: 0, height: 4 },
              },
            ]}
          >
            {drag.previewItems.map((item) => (
              <View key={item.key}>{render(item)}</View>
            ))}
          </Reanimated.View>
        ) : null,
    },
  ] as const;
}

export interface ProjectGroupDragHandleProps {
  readonly onStart: (absoluteY: number, y: number) => void;
  readonly onMove: (translation: number, absoluteY: number) => void;
  readonly onEnd: (cancelled: boolean) => void;
  readonly canMoveUp: boolean;
  readonly canMoveDown: boolean;
  readonly onStep: (direction: -1 | 1) => void;
}

export function ProjectGroupDragHandle(
  props: ProjectGroupDragHandleProps & { readonly children: ReactNode },
) {
  const onStart = useEffectEvent(props.onStart);
  const onMove = useEffectEvent(props.onMove);
  const onEnd = useEffectEvent(props.onEnd);
  const [gesture] = useState(() =>
    Gesture.Pan()
      .minDistance(0)
      .activateAfterLongPress(350)
      .shouldCancelWhenOutside(false)
      .runOnJS(true)
      .onStart((event) => onStart(event.absoluteY, event.y))
      .onUpdate((event) => onMove(event.translationY, event.absoluteY))
      .onFinalize((_event, success) => onEnd(!success)),
  );
  return (
    <GestureDetector gesture={gesture}>
      <View collapsable={false} className="min-w-0 flex-1">
        {props.children}
      </View>
    </GestureDetector>
  );
}

export function ProjectGroupDragRow(props: {
  readonly hidden: boolean;
  readonly offset: number;
  readonly children: ReactNode;
}) {
  const { offset, hidden } = props;
  const style = useAnimatedStyle(() => ({
    opacity: hidden ? 0 : 1,
    transform: [
      { translateY: withTiming(offset, { duration: 160, reduceMotion: ReduceMotion.System }) },
    ],
  }));
  return <Reanimated.View style={style}>{props.children}</Reanimated.View>;
}
