import {
  isDefaultSidebarRowLayout,
  resolveSidebarRowLayout,
  type SidebarRowLayout,
} from "@t3tools/client-runtime/thread-row-layout";

export const T4_DEFAULT_THREAD_ROW_LAYOUT = {
  top: ["projectIcon", "title:wrap", "time"],
  middle: [],
  bottom: ["environment:wide", "spacer", "pullRequest", "agents"],
  hidden: ["projectName", "branch:wide", "subagents", "issues"],
  keep: [],
} as const;

/** Only the default adapts; an explicitly rearranged card keeps the user's choices. */
export function adaptT4ThreadRowLayout(
  layout: SidebarRowLayout,
  singleEnvironment: boolean,
  fontScale: number,
): SidebarRowLayout {
  if (!isDefaultSidebarRowLayout(layout, T4_DEFAULT_THREAD_ROW_LAYOUT)) return layout;
  if (fontScale > 1.3)
    return resolveSidebarRowLayout(
      {
        ...T4_DEFAULT_THREAD_ROW_LAYOUT,
        top: ["projectIcon", "title:wrap"],
        middle: ["time", "agents"],
        bottom: [singleEnvironment ? "environment:compact" : "environment:wide", "pullRequest"],
      },
      T4_DEFAULT_THREAD_ROW_LAYOUT,
    );
  if (!singleEnvironment) return layout;
  return resolveSidebarRowLayout(
    {
      ...T4_DEFAULT_THREAD_ROW_LAYOUT,
      top: ["projectIcon", "environment:compact", "title:truncate", "time", "agents"],
      bottom: ["pullRequest"],
    },
    T4_DEFAULT_THREAD_ROW_LAYOUT,
  );
}
