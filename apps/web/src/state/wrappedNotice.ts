import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";

import { environmentPresentations, environmentSummaries } from "./presentation";

const wrappedSupportedAtom = Atom.make((get) =>
  get(environmentSummaries.environmentIdsAtom).some(
    (environmentId) =>
      get(environmentPresentations.presentationAtom(environmentId))?.serverConfig?.environment
        .capabilities.wrappedHistory === true,
  ),
).pipe(Atom.withLabel("wrapped-supported"));

/** T4: Wrapped has no footer button, and is offered only when a server can answer it. */
export function useWrappedSupported() {
  return useAtomValue(wrappedSupportedAtom);
}
