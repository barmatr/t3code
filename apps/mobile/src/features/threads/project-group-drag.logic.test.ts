import { expect, it } from "vite-plus/test";
import {
  projectDragGroups,
  projectDragDestination,
  projectDragOffset,
} from "./project-group-drag.logic";

it("moves whole groups with unequal heights, including collapsed groups, before the settled shelf", () => {
  const items = [
    { key: "a", type: "list-project-header" },
    { key: "a-thread", type: "list-thread" },
    { key: "b", type: "list-project-header" },
    { key: "c", type: "list-project-header" },
    { key: "c-pending", type: "list-pending" },
    { key: "settled", type: "list-settled-shelf" },
  ];
  const positions = [0, 52, 140, 192, 244, 340];
  const sizes = [52, 88, 52, 52, 96, 52];
  const groups = projectDragGroups(
    items,
    (index) => positions[index]!,
    (index) => sizes[index]!,
  );
  expect(groups).toEqual([
    { key: "a", start: 0, end: 2, top: 0, height: 140 },
    { key: "b", start: 2, end: 3, top: 140, height: 52 },
    { key: "c", start: 3, end: 5, top: 192, height: 148 },
  ]);
  expect(projectDragDestination(groups, 0, 25)).toBe(0);
  expect(projectDragDestination(groups, 0, 26)).toBe(1);
  expect(projectDragDestination(groups, 0, 126)).toBe(2);
  expect(projectDragDestination(groups, 2, -122)).toBe(0);
  expect(projectDragDestination(groups, 2, 1000)).toBe(2);
  expect(projectDragDestination(groups, 0, -1000)).toBe(0);
  expect(groups.map((_, index) => projectDragOffset(index, 0, 2, 140))).toEqual([0, -140, -140]);
  expect(projectDragOffset(-1, 0, 2, 140)).toBe(0);
  expect(groups.map((_, index) => projectDragOffset(index, 2, 0, 148))).toEqual([148, 148, 0]);
});
