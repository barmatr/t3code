import { describe, expect, it } from "vite-plus/test";
import {
  NAVIGATION_TAB_ORDER,
  navigationCustomizationAvailable,
  moveNavigationTab,
  overflowNavigationTabs,
  enabledNavigationTabs,
  hiddenNavigationTabsWithSharedSlot,
  sharedSlotAbsentee,
  toggleNavigationTabVisibility,
  resolveSelectedNavigationTab,
  resolveNavigationTabOrder,
  selectedNavigationTab,
  visibleNavigationTabs,
} from "./navigation-tab-order";

describe("navigation tab order", () => {
  it("enables customization only above four registered sections, excluding Settings", () => {
    // Chats, the three Direction tabs, issues and usage: one more than the bar holds.
    expect(navigationCustomizationAvailable()).toBe(true);
    expect(navigationCustomizationAvailable(3)).toBe(false);
    expect(navigationCustomizationAvailable(4)).toBe(false);
    expect(navigationCustomizationAvailable(5)).toBe(true);
    expect(navigationCustomizationAvailable(6)).toBe(true);
  });

  it("fills missing sections and drops removed placeholders, duplicates, and Settings", () => {
    expect(
      resolveNavigationTabOrder(["usage", "home", "inbox", "settings", "usage", null]),
    ).toEqual(["threads", "directionEmax", "directionImagine", "pullRequests", "issues", "usage"]);
    expect(resolveNavigationTabOrder()).toEqual(NAVIGATION_TAB_ORDER);
  });

  it("puts the entity tabs before Agents in an order saved before they existed", () => {
    expect(resolveNavigationTabOrder(["usage", "threads", "pullRequests", "issues"])).toEqual([
      "usage",
      "threads",
      "directionEmax",
      "directionImagine",
      "pullRequests",
      "issues",
    ]);
    expect(resolveNavigationTabOrder(["pullRequests", "threads", "issues", "usage"])).toEqual([
      "pullRequests",
      "threads",
      "directionEmax",
      "directionImagine",
      "issues",
      "usage",
    ]);
  });

  it("gives the bar Chats, EMAX, Imagine-App and Agents, and Usage to Settings", () => {
    const absent = [sharedSlotAbsentee("threads", undefined)];
    expect(visibleNavigationTabs(undefined, absent)).toEqual([
      "threads",
      "directionEmax",
      "directionImagine",
      "pullRequests",
    ]);
    expect(overflowNavigationTabs(undefined, absent)).toEqual(["usage"]);
    expect(visibleNavigationTabs(undefined, [sharedSlotAbsentee("issues", undefined)])).toEqual([
      "threads",
      "directionEmax",
      "directionImagine",
      "issues",
    ]);
  });

  it("lets Issues take the shared slot when Agents is hidden", () => {
    expect(hiddenNavigationTabsWithSharedSlot([], "threads", undefined)).toEqual(["issues"]);
    expect(hiddenNavigationTabsWithSharedSlot(["pullRequests"], "threads", undefined)).toEqual([
      "pullRequests",
    ]);
    expect(
      visibleNavigationTabs(
        undefined,
        hiddenNavigationTabsWithSharedSlot(["pullRequests"], "threads", undefined),
      ),
    ).toEqual(["threads", "directionEmax", "directionImagine", "issues"]);
  });

  it("gives the shared slot to the open list, or else the one opened last", () => {
    expect(sharedSlotAbsentee("issues", "pullRequests")).toBe("pullRequests");
    expect(sharedSlotAbsentee("pullRequests", "issues")).toBe("issues");
    expect(sharedSlotAbsentee("threads", "issues")).toBe("pullRequests");
    expect(sharedSlotAbsentee("usage", undefined)).toBe("issues");
  });

  it("moves a section without changing the relative order of the others", () => {
    for (const tab of NAVIGATION_TAB_ORDER) {
      for (let position = 0; position < NAVIGATION_TAB_ORDER.length; position++) {
        const order = moveNavigationTab(NAVIGATION_TAB_ORDER, tab, position);
        expect(order[position]).toBe(tab);
        expect(order.filter((other) => other !== tab)).toEqual(
          NAVIGATION_TAB_ORDER.filter((other) => other !== tab),
        );
      }
    }
  });

  it("keeps Settings selected during editing", () => {
    // Pull requests and issues share a place, so the bar is always given one of them as hidden.
    const absent = ["issues"];
    expect(selectedNavigationTab(undefined, "threads", true)).toBe("settings");
    expect(selectedNavigationTab(undefined, "pullRequests", false, absent)).toBe("pullRequests");
    expect(selectedNavigationTab(undefined, "usage", false, absent)).toBe("settings");
    expect(selectedNavigationTab(undefined, "usage", false, absent, 2)).toBe("settings");
  });

  it("removes hidden sections from navigation and restores their saved positions", () => {
    const order = moveNavigationTab(undefined, "usage", 0);
    const hidden = toggleNavigationTabVisibility([], "usage");
    expect(enabledNavigationTabs(order, hidden)).toEqual([
      "threads",
      "directionEmax",
      "directionImagine",
      "pullRequests",
      "issues",
    ]);
    expect(toggleNavigationTabVisibility(hidden, "usage")).toEqual([]);
    expect(visibleNavigationTabs(order, [], 6)).toEqual(order);
    expect(enabledNavigationTabs(undefined, ["home", "inbox", "settings"])).toEqual(
      NAVIGATION_TAB_ORDER,
    );
  });

  it("falls back when the selected section is hidden, including when all are hidden", () => {
    expect(resolveSelectedNavigationTab(undefined, ["threads"], "threads")).toBe("directionEmax");
    expect(resolveSelectedNavigationTab(undefined, ["threads"], "usage")).toBe("usage");
    expect(
      resolveSelectedNavigationTab(undefined, NAVIGATION_TAB_ORDER, "threads"),
    ).toBeUndefined();
  });
});
