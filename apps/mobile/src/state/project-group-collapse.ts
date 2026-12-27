import * as Atom from "effect/reactivity/Atom";

// Replis de la session, partagés entre les listes ; aucun changement des filtres enregistrés.
export const collapsedProjectGroupsAtom = Atom.make<ReadonlySet<string>>(new Set<string>()).pipe(
  Atom.keepAlive,
);
