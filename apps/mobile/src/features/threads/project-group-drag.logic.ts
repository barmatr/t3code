export interface ProjectDragGroup {
  readonly key: string;
  readonly start: number;
  readonly end: number;
  readonly top: number;
  readonly height: number;
}

export function projectDragGroups(
  items: readonly { readonly key: string; readonly type: string }[],
  position: (index: number) => number,
  size: (index: number) => number,
): ProjectDragGroup[] {
  const groups: ProjectDragGroup[] = [];
  for (let index = 0; index < items.length; index++) {
    const item = items[index]!;
    if (item.type !== "list-project-header") continue;
    let end = index + 1;
    while (end < items.length && ["list-thread", "list-pending"].includes(items[end]!.type)) end++;
    const top = position(index);
    groups.push({
      key: item.key,
      start: index,
      end,
      top,
      height: position(end - 1) + size(end - 1) - top,
    });
  }
  return groups;
}

export function projectDragDestination(
  groups: readonly ProjectDragGroup[],
  from: number,
  translation: number,
): number {
  const step = translation > 0 ? 1 : -1;
  let to = from;
  let distance = Math.abs(translation);
  while (to + step >= 0 && to + step < groups.length) {
    const height = groups[to + step]!.height;
    if (distance < height / 2) break;
    distance -= height;
    to += step;
  }
  return to;
}

export function projectDragOffset(index: number, from: number, to: number, height: number): number {
  if (from < to && index > from && index <= to) return -height;
  if (from > to && index < from && index >= to) return height;
  return 0;
}
