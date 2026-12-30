import type { ScopedProjectRef } from "@t3tools/contracts/environment";

import { scopedProjectKey } from "../lib/scopedEntities";
import type { Preferences } from "../persistence/mobile-preferences";

interface ProjectScope {
  readonly key: string;
  readonly projectRefs: ReadonlyArray<ScopedProjectRef>;
}

export function orderProjectScopes<T extends ProjectScope>(
  scopes: ReadonlyArray<T>,
  order: readonly string[],
): ReadonlyArray<T> {
  if (order.length === 0) return scopes;
  const positions = new Map(order.map((key, index) => [key, index]));
  const rank = (scope: T) =>
    Math.min(
      ...scope.projectRefs.map(
        (ref) => positions.get(scopedProjectKey(ref.environmentId, ref.projectId)) ?? Infinity,
      ),
    );
  return scopes
    .map((scope, index) => ({ scope, index, rank: rank(scope) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ scope }) => scope);
}

export function projectVisibilityPatch(
  current: Preferences,
  scope: ProjectScope,
  visible: boolean,
): Partial<Preferences> {
  const keys = scope.projectRefs.map((ref) => scopedProjectKey(ref.environmentId, ref.projectId));
  const hidden = new Set(current.hiddenProjectKeys);
  for (const key of keys) {
    if (visible) hidden.delete(key);
    else hidden.add(key);
  }
  const selected = current.threadListFilters?.projectKey;
  return {
    hiddenProjectKeys: [...hidden],
    ...(!visible &&
    selected != null &&
    (selected === scope.key || keys.includes(selected)) &&
    current.threadListFilters
      ? { threadListFilters: { ...current.threadListFilters, projectKey: null } }
      : {}),
  };
}

export function moveProjectScope(
  scopes: ReadonlyArray<ProjectScope>,
  key: string,
  to: number,
  previous: readonly string[],
): readonly string[] {
  const from = scopes.findIndex((scope) => scope.key === key);
  if (from < 0) return previous;
  const next = [...scopes];
  const [moved] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(next.length, to)), 0, moved!);
  const keys = next.flatMap((scope) =>
    scope.projectRefs.map((ref) => scopedProjectKey(ref.environmentId, ref.projectId)),
  );
  const known = new Set(keys);
  return [...keys, ...previous.filter((key) => !known.has(key))];
}

const refKeys = (scope: ProjectScope) =>
  scope.projectRefs.map((ref) => scopedProjectKey(ref.environmentId, ref.projectId));

/**
 * The saved order with every project in it. The missing ones follow, placed so that neither the full
 * list nor any single environment changes: a project shared by two environments can stand elsewhere
 * in each.
 */
export function completeProjectOrder(
  all: ReadonlyArray<ProjectScope>,
  byEnvironment: ReadonlyArray<ReadonlyArray<ProjectScope>>,
  previous: readonly string[],
): readonly string[] {
  const saved = new Set(previous);
  const groupByRef = new Map(
    all.flatMap((scope) => refKeys(scope).map((ref) => [ref, scope.key] as const)),
  );
  const groupOf = (scope: ProjectScope) => groupByRef.get(refKeys(scope)[0]!);
  const placed = new Set<string | undefined>([undefined]);
  for (const ref of previous) placed.add(groupByRef.get(ref));
  // Each environment gives its projects in the order it lists them.
  const queues = byEnvironment.map((scopes) =>
    scopes.filter((scope) => !refKeys(scope).some((ref) => saved.has(ref))),
  );
  const order = [...previous];
  const takePlaced = () => {
    for (const queue of queues)
      while (queue.length > 0 && placed.has(groupOf(queue[0]!)))
        order.push(...refKeys(queue.shift()!));
  };
  takePlaced();
  for (const scope of all) {
    if (
      placed.has(scope.key) ||
      !queues.some((queue) => queue[0] && groupOf(queue[0]) === scope.key)
    )
      continue;
    placed.add(scope.key);
    takePlaced();
  }
  for (const queue of queues) order.push(...queue.flatMap(refKeys));
  return [...new Set([...order, ...all.flatMap(refKeys)])];
}

/**
 * Moves one of the `visible` scopes among the slots they hold in a complete order. Those scopes carry
 * only the copies the user sees, so a filtered-out environment keeps its own order.
 */
export function moveVisibleProjectScope(
  order: readonly string[],
  visible: ReadonlyArray<ProjectScope>,
  key: string,
  to: number,
): readonly string[] {
  const from = visible.findIndex((scope) => scope.key === key);
  if (from < 0 || from === to) return order;
  const reordered = [...visible];
  const [moved] = reordered.splice(from, 1);
  reordered.splice(Math.max(0, Math.min(reordered.length, to)), 0, moved!);
  const visibleKeyByRef = new Map(
    visible.flatMap((scope) => refKeys(scope).map((ref) => [ref, scope.key] as const)),
  );
  const slots = new Set<string>();
  let index = 0;
  return order.flatMap((ref) => {
    const scopeKey = visibleKeyByRef.get(ref);
    if (scopeKey === undefined) return [ref];
    // The copies of a project shown as one share the slot of the first.
    if (slots.has(scopeKey)) return [];
    slots.add(scopeKey);
    return refKeys(reordered[index++]!);
  });
}
