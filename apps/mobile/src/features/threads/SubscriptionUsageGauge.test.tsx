import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";
import type { ReactNode } from "react";
import { SubscriptionUsageGauge } from "./SubscriptionUsageGauge";

vi.mock("react-native", () => ({
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("react-native-svg", () => ({ default: "svg", Circle: "circle" }));
vi.mock("gt-react-native", () => ({ useGT: () => () => "Usage" }));

const cases = [
  [0, "green"],
  [49.9, "green"],
  [50, "green"],
  [50.1, "orange"],
  [68, "orange"],
  [74.9, "orange"],
  [75, "orange"],
  [75.1, "red"],
  [100, "red"],
  [null, "unknown"],
] as const;

it("draws the same consumed fraction and color for model, provider and composer rings", () => {
  const colors = { green: "#22c55e", orange: "#f59e0b", red: "#ef4444" };
  for (const size of [14, 16])
    for (const [used, tone] of cases) {
      const host = document.createElement("div");
      host.innerHTML = renderToStaticMarkup(
        <SubscriptionUsageGauge size={size} usedPercent={used} />,
      );
      const [track, arc] = host.querySelectorAll("circle");
      if (used === null || used === 0) {
        expect(arc).toBeUndefined();
        expect(track!.hasAttribute("stroke-dasharray")).toBe(used === null);
        continue;
      }
      const length = Number(arc!.getAttribute("stroke-dasharray")!.split(" ")[0]);
      expect(length / (2 * Math.PI * Number(arc!.getAttribute("r")))).toBeCloseTo(used / 100, 8);
      expect(arc!.getAttribute("stroke-linecap")).toBe("butt");
      expect(arc!.getAttribute("stroke")).toBe(colors[tone]);
    }
});
