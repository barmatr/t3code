import { useState } from "react";

/**
 * Shows a drop at once, until the official order changes: when the save lands, or when an
 * environment brings its projects back. A drop that has ended never returns.
 */
export function useDroppedOrder<T extends { readonly key: string }>(scopes: ReadonlyArray<T>) {
  const official = scopes.map((scope) => scope.key).join("\n");
  const [dropped, setDropped] = useState<{
    readonly official: string;
    readonly keys: readonly string[];
  } | null>(null);
  const ended = dropped !== null && dropped.official !== official;
  if (ended) setDropped(null);
  const shown =
    dropped === null || ended
      ? scopes
      : [...scopes].sort((a, b) => dropped.keys.indexOf(a.key) - dropped.keys.indexOf(b.key));
  return [shown, (keys: readonly string[]) => setDropped({ official, keys })] as const;
}
