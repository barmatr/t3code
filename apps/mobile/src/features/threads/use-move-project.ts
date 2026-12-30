import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMessages } from "gt-react-native";

import { useProjects } from "../../state/entities";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useMobileProjectGroupingSettings } from "../../state/project-grouping";
import { useProjectPickerScopes } from "../../state/project-visibility";
import { moveVisibleProjectScope } from "../../state/project-visibility.logic";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildHomeProjectScopes } from "../home/homeThreadList";

/** Moves one of the shown projects in the saved order; hidden and filtered ones keep their place. */
export function useMoveProject() {
  const projects = useProjects();
  const grouping = useMobileProjectGroupingSettings();
  const messages = useMessages();
  const scopes = useProjectPickerScopes(
    buildHomeProjectScopes(
      {
        projects,
        environmentId: null,
        projectGroupingMode: grouping.sidebarProjectGroupingMode,
      },
      messages,
    ),
  );
  const preferences = useAtomValue(mobilePreferencesAtom);
  const save = useAtomCommand(saveMobilePreferences);
  return {
    ready: AsyncResult.isSuccess(preferences) && !preferences.waiting,
    move: (visibleKeys: readonly string[], key: string, to: number) =>
      save({
        transform: (current) => ({
          projectPickerOrder: moveVisibleProjectScope(
            scopes,
            visibleKeys,
            key,
            to,
            current.projectPickerOrder ?? [],
          ),
        }),
      }),
  };
}
