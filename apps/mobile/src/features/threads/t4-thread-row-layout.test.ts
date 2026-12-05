import { describe, expect, it } from "vite-plus/test";
import { resolveSidebarRowLayout } from "@t3tools/client-runtime/thread-row-layout";
import { adaptT4ThreadRowLayout, T4_DEFAULT_THREAD_ROW_LAYOUT } from "./t4-thread-row-layout";

describe("T4 default rows", () => {
  it("keeps metadata beside a single-environment title but gives larger text two lines", () => {
    const layout = resolveSidebarRowLayout({}, T4_DEFAULT_THREAD_ROW_LAYOUT);
    const compact = adaptT4ThreadRowLayout(layout, true, 1);
    expect(compact.top.map((token) => token.id)).toEqual([
      "projectIcon",
      "environment",
      "title",
      "time",
      "agents",
    ]);
    expect(compact.top.find((token) => token.id === "title")?.form).toBe("truncate");
    const large = adaptT4ThreadRowLayout(layout, true, 1.4);
    expect(large.top.find((token) => token.id === "title")?.form).toBe("wrap");
    expect(large.middle.map((token) => token.id)).toEqual(["time", "agents"]);
    expect(adaptT4ThreadRowLayout(layout, false, 1)).toBe(layout);
  });
  it("preserves a saved arrangement at every text size", () => {
    const custom = resolveSidebarRowLayout(
      { top: ["title:wrap", "time"], bottom: ["agents"], hidden: ["projectIcon", "environment"] },
      T4_DEFAULT_THREAD_ROW_LAYOUT,
    );
    expect(adaptT4ThreadRowLayout(custom, true, 1)).toBe(custom);
    expect(adaptT4ThreadRowLayout(custom, true, 2)).toBe(custom);
  });
});
