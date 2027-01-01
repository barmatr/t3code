import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";

import { environmentPresentations } from "./presentation";
import { anyServerAnswersWrapped } from "./wrapped-servers";

const wrappedSupportedAtom = Atom.make((get) =>
  anyServerAnswersWrapped(get(environmentPresentations.presentationsAtom).values()),
).pipe(Atom.withLabel("wrapped-supported"));

/** T4: Wrapped is offered only when a connected server can answer it, as on the Mac. */
export function useWrappedSupported() {
  return useAtomValue(wrappedSupportedAtom);
}
