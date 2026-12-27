import { useAtomValue } from "@effect/atom-react";
import {
  resolveSidebarRowLayout,
  withoutSidebarRowItem,
} from "@t3tools/client-runtime/thread-row-layout";
import { DEFAULT_THREAD_SWIPES } from "@t3tools/client-runtime/state/thread-list";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMemo } from "react";

import { T4_DEFAULT_THREAD_ROW_LAYOUT } from "./t4-thread-row-layout";
import { mobilePreferencesAtom } from "../../state/preferences";

const EMPTY_LAYOUT = {};

/** The thread list card layout saved on this device, resolved against mobile's defaults. */
export function useThreadRowLayout() {
  const stored = useAtomValue(mobilePreferencesAtom, (preferences) =>
    AsyncResult.isSuccess(preferences)
      ? (preferences.value.threadRowLayout ?? EMPTY_LAYOUT)
      : EMPTY_LAYOUT,
  );
  // The thread list does not track terminals, so the item never takes a line here.
  return useMemo(
    () =>
      withoutSidebarRowItem(
        resolveSidebarRowLayout(stored, T4_DEFAULT_THREAD_ROW_LAYOUT),
        "terminals",
      ),
    [stored],
  );
}

export function useThreadSwipes() {
  return useAtomValue(mobilePreferencesAtom, (preferences) =>
    AsyncResult.isSuccess(preferences)
      ? (preferences.value.threadSwipes ?? DEFAULT_THREAD_SWIPES)
      : DEFAULT_THREAD_SWIPES,
  );
}
