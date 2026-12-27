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

export function moveVisibleProjectScope(
  scopes: ReadonlyArray<ProjectScope>,
  visibleKeys: readonly string[],
  key: string,
  to: number,
  previous: readonly string[],
): readonly string[] {
  const byKey = new Map(scopes.map((scope) => [scope.key, scope]));
  const visible = visibleKeys.flatMap((key) => {
    const scope = byKey.get(key);
    return scope ? [scope] : [];
  });
  const from = visible.findIndex((scope) => scope.key === key);
  if (from < 0 || from === to) return previous;
  const reordered = [...visible];
  const [moved] = reordered.splice(from, 1);
  reordered.splice(Math.max(0, Math.min(reordered.length, to)), 0, moved!);
  const movingKeys = new Set(visible.map((scope) => scope.key));
  const scopeByRef = new Map(
    scopes.flatMap((scope) =>
      scope.projectRefs.map(
        (ref) => [scopedProjectKey(ref.environmentId, ref.projectId), scope] as const,
      ),
    ),
  );
  const complete: { key: string; refs: readonly string[] }[] = [];
  const seen = new Set<string>();
  for (const ref of previous) {
    const scope = scopeByRef.get(ref);
    const scopeKey = scope?.key ?? ref;
    if (seen.has(scopeKey)) continue;
    seen.add(scopeKey);
    complete.push({
      key: scopeKey,
      refs: scope
        ? scope.projectRefs.map((ref) => scopedProjectKey(ref.environmentId, ref.projectId))
        : [ref],
    });
  }
  for (const scope of scopes) {
    if (seen.has(scope.key)) continue;
    seen.add(scope.key);
    complete.push({
      key: scope.key,
      refs: scope.projectRefs.map((ref) => scopedProjectKey(ref.environmentId, ref.projectId)),
    });
  }
  let index = 0;
  // Slots belong to project groups, which may contain several environment copies.
  return complete.flatMap((scope) =>
    movingKeys.has(scope.key)
      ? reordered[index++]!.projectRefs.map((ref) =>
          scopedProjectKey(ref.environmentId, ref.projectId),
        )
      : scope.refs,
  );
}
