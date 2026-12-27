import { expect, it } from "vite-plus/test";
import { render } from "../../../test/render";
import { ModelUsageRing } from "./ModelUsageRing";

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

it("draws the consumed arc with the matching color at picker, sidebar and trigger sizes", async () => {
  const colors = { green: "text-green-500", orange: "text-amber-500", red: "text-red-500" };
  await using screen = await render(
    <>
      {[12, 14].flatMap((size) =>
        cases.map(([used]) => (
          <div key={size + "-" + used} data-testid={size + "-" + used}>
            <ModelUsageRing size={size} usedPercent={used} />
          </div>
        )),
      )}
    </>,
  );
  for (const size of [12, 14])
    for (const [used, tone] of cases) {
      const svg = screen
        .getByTestId(size + "-" + used)
        .element()
        .querySelector("svg")!;
      const [track, arc] = svg.querySelectorAll("circle");
      if (used === null || used === 0) {
        expect(arc).toBeUndefined();
        expect(track!.hasAttribute("stroke-dasharray")).toBe(used === null);
        continue;
      }
      const length = Number(arc!.getAttribute("stroke-dasharray")!.split(" ")[0]);
      expect(length / (2 * Math.PI * Number(arc!.getAttribute("r")))).toBeCloseTo(used / 100, 8);
      expect(arc!.getAttribute("stroke-linecap")).toBe("butt");
      expect(arc!.classList.contains(colors[tone])).toBe(true);
    }
});
