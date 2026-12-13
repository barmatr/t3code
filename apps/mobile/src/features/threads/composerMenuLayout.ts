export const COMPOSER_MENU_GAP = 8;
// In short columns the project and environment pickers move down from the hero.
export const SHORT_DRAFT_VIEWPORT_HEIGHT = 380;
export const MENU_ROW_HEIGHT = 44;
const HEADING_SPACE = 32;
const TWO_RESULTS_AND_HEADING = 2 * MENU_ROW_HEIGHT + HEADING_SPACE;

export function composerMenuLayout(viewportHeight: number, bodyHeight: number) {
  // Leave one gap above the composer and another below the navigation bar.
  const available = viewportHeight - 2 * COMPOSER_MENU_GAP;
  const maxHeight = Math.max(0, available - bodyHeight);
  const showHeading = maxHeight >= TWO_RESULTS_AND_HEADING;
  const listSpace = maxHeight - (showHeading ? HEADING_SPACE : 2);
  const rows = Math.max(1, Math.min(4, Math.floor(listSpace / MENU_ROW_HEIGHT)));
  return {
    maxHeight,
    listHeight: rows * MENU_ROW_HEIGHT,
    hideDraftControls: viewportHeight < SHORT_DRAFT_VIEWPORT_HEIGHT,
    maxEditorHeight: Math.max(0, available - TWO_RESULTS_AND_HEADING),
    showHeading,
  };
}
