import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { useProjects } from "../../state/entities";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { useVisibleProjects } from "../../state/use-visible-projects";
import { useHomeProjectFilter } from "../home/use-home-project-filter";
import { moveShownProject } from "./move-project.logic";

/** Moves one of the shown projects in the saved order; hidden and filtered ones keep their place. */
export function useMoveProject() {
  const projects = useProjects();
  const visibleProjects = useVisibleProjects();
  const { selectedEnvironmentId, projectGroupingMode } = useHomeProjectFilter();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const save = useAtomCommand(saveMobilePreferences);
  return {
    ready: AsyncResult.isSuccess(preferences) && !preferences.waiting,
    move: (visibleKeys: readonly string[], key: string, to: number) =>
      save({
        transform: (current) => ({
          projectPickerOrder: moveShownProject({
            projects,
            visibleProjects,
            selectedEnvironmentId,
            projectGroupingMode,
            visibleKeys,
            key,
            to,
            previous: current.projectPickerOrder ?? [],
          }),
        }),
      }),
  };
}
