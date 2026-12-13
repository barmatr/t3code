import { describe, expect, it } from "vite-plus/test";

import { composerMenuLayout } from "./composerMenuLayout";

describe("composer suggestions", () => {
  it("keeps results below the header in a landscape Duo column with the keyboard up", () => {
    const viewport = 669 - 82 - 327 - 6;
    const menu = composerMenuLayout(viewport, 114);
    expect(menu.hideDraftControls).toBe(true);
    expect(menu.maxEditorHeight).toBeLessThan(160);
    expect(menu.listHeight).toBe(88);
    expect(menu.maxHeight).toBeGreaterThanOrEqual(2 * 44);
    expect(669 - 327 - 6 - 114 - 8 - menu.maxHeight).toBeGreaterThanOrEqual(82 + 8);
  });

  it("reclaims heading space for a short list and never asks for a negative height", () => {
    const landscape = composerMenuLayout(440 - 78 - 224 - 6, 62);
    expect(landscape).toMatchObject({ showHeading: false, listHeight: 44, maxHeight: 54 });
    expect(composerMenuLayout(200, 104)).toMatchObject({ maxHeight: 80, showHeading: false });
    expect(composerMenuLayout(180, 190).maxHeight).toBe(0);
  });

  it("keeps the pickers and full list in portrait and follows changes to the draft height", () => {
    const viewport = 956 - 116 - 347 - 6;
    const portrait = composerMenuLayout(viewport, 208);
    expect(portrait.hideDraftControls).toBe(false);
    expect(portrait.showHeading).toBe(true);
    expect(portrait.listHeight).toBe(176);
    expect(portrait.maxHeight).toBeGreaterThanOrEqual(4 * 44 + 32);
    expect(composerMenuLayout(viewport, 148).maxHeight).toBe(portrait.maxHeight + 60);
  });
});
