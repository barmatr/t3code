import { describe, expect, it } from "vite-plus/test";
import {
  effectiveHiddenNavigationTabs,
  overflowNavigationTabs,
  resolveNavigationTabOrder,
  visibleNavigationTabs,
} from "./navigation-tab-order";

const DIRECTION = ["directionEmax", "directionImagine"] as const;

describe("navigation tab order", () => {
  it("keeps the other shared entry available when its remembered holder is hidden", () => {
    const hidden = effectiveHiddenNavigationTabs(
      ["usage", "pullRequests"],
      "threads",
      "pullRequests",
    );
    expect(visibleNavigationTabs(undefined, hidden)).toEqual(["threads", ...DIRECTION, "issues"]);
    const activeHidden = effectiveHiddenNavigationTabs(["issues"], "issues", "issues");
    expect(visibleNavigationTabs(undefined, activeHidden)).toEqual([
      "threads",
      ...DIRECTION,
      "pullRequests",
    ]);
    expect(
      visibleNavigationTabs(
        undefined,
        effectiveHiddenNavigationTabs(["issues", "pullRequests"], "threads", "issues"),
      ),
    ).toEqual(["threads", ...DIRECTION, "usage"]);
  });

  it("gives the bar Chats, EMAX, Imagine-App and Agents, and Usage to Settings", () => {
    const hidden = effectiveHiddenNavigationTabs([], "threads", undefined);
    expect(visibleNavigationTabs(undefined, hidden)).toEqual([
      "threads",
      ...DIRECTION,
      "pullRequests",
    ]);
    expect(overflowNavigationTabs(undefined, hidden)).toEqual(["usage"]);
  });

  it("puts the entity tabs before Agents in an order saved before they existed", () => {
    expect(resolveNavigationTabOrder(["usage", "threads", "pullRequests", "issues"])).toEqual([
      "usage",
      "threads",
      ...DIRECTION,
      "pullRequests",
      "issues",
    ]);
    expect(
      resolveNavigationTabOrder(["usage", "home", "inbox", "settings", "usage", null]),
    ).toEqual(["threads", ...DIRECTION, "pullRequests", "issues", "usage"]);
  });
});
