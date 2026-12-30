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

/**
 * Moves one of the `visible` scopes among the slots they hold in the saved order. Those scopes carry
 * only the copies the user sees, so a filtered-out environment keeps its own order. `all` seeds the
 * projects that were never ordered.
 */
export function moveVisibleProjectScope(
  all: ReadonlyArray<ProjectScope>,
  visible: ReadonlyArray<ProjectScope>,
  key: string,
  to: number,
  previous: readonly string[],
): readonly string[] {
  const from = visible.findIndex((scope) => scope.key === key);
  if (from < 0 || from === to) return previous;
  const reordered = [...visible];
  const [moved] = reordered.splice(from, 1);
  reordered.splice(Math.max(0, Math.min(reordered.length, to)), 0, moved!);
  const refKeys = (scope: ProjectScope) =>
    scope.projectRefs.map((ref) => scopedProjectKey(ref.environmentId, ref.projectId));
  const visibleKeyByRef = new Map(
    visible.flatMap((scope) => refKeys(scope).map((ref) => [ref, scope.key] as const)),
  );
  const slots = new Set<string>();
  let index = 0;
  return [...new Set([...previous, ...all.flatMap(refKeys), ...visible.flatMap(refKeys)])].flatMap(
    (ref) => {
      const scopeKey = visibleKeyByRef.get(ref);
      if (scopeKey === undefined) return [ref];
      // The copies of a project shown as one share the slot of the first.
      if (slots.has(scopeKey)) return [];
      slots.add(scopeKey);
      return refKeys(reordered[index++]!);
    },
  );
}
