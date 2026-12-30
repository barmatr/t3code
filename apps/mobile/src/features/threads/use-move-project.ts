import { useAtomValue } from "@effect/atom-react";
import { pickableProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMessages } from "gt-react-native";

import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { moveVisibleProjectScope } from "../../state/project-visibility.logic";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildHomeProjectScopes } from "../home/homeThreadList";
import { useHomeProjectFilter } from "../home/use-home-project-filter";

/** Moves one of the shown projects in the saved order; hidden and filtered ones keep their place. */
export function useMoveProject() {
  const messages = useMessages();
  const { allProjects, scopes, projectGroupingMode } = useHomeProjectFilter();
  const all = pickableProjectGroups(
    buildHomeProjectScopes(
      { projects: allProjects, environmentId: null, projectGroupingMode },
      messages,
    ),
  );
  const preferences = useAtomValue(mobilePreferencesAtom);
  const save = useAtomCommand(saveMobilePreferences);
  return {
    ready: AsyncResult.isSuccess(preferences) && !preferences.waiting,
    move: (visibleKeys: readonly string[], key: string, to: number) => {
      const visible = visibleKeys.flatMap(
        (visibleKey) => scopes.find((scope) => scope.key === visibleKey) ?? [],
      );
      return save({
        transform: (current) => ({
          projectPickerOrder: moveVisibleProjectScope(
            all,
            visible,
            key,
            to,
            current.projectPickerOrder ?? [],
          ),
        }),
      });
    },
  };
}
