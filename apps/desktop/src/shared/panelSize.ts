// The panel's size at each stage. The window is exactly the panel: the page sets its width by stage, measures its
// height, and the main process sizes and places the window to match (panel.ts).
import type { Stage } from "@signtype/core";

/** The same widths as the browser version's panels. */
export const PANEL_WIDTH = { camera: 380, check: 700, other: 440 } as const;

export function panelWidth(stage: Stage, finishing: boolean): number {
  if (finishing || stage === "camera" || stage === "signing") return PANEL_WIDTH.camera;
  if (stage === "check" || stage === "shaping") return PANEL_WIDTH.check;
  return PANEL_WIDTH.other;
}

/** The camera image: full height, and the least it may shrink to on a short screen. */
export const CAMERA_FULL = 232;
export const CAMERA_MIN = 104;
/** The place for English while signing, under the image: three lines and the gap, or two on a short panel. */
export const WELL_ROOM = 136;
export const WELL_ROOM_SHORT = 108;
/**
 * Everything on the camera panel but the image and the English: header, timer, destinations, buttons, gaps, padding.
 * Measured on the panel with English while signing and its three destinations (scripts/realtime/desktop.browser.test.ts).
 */
export const CAMERA_REST = 327;
/** The panel's margin from the screen's edges, above and below (panelWindow.ts MARGIN). */
const SCREEN_MARGIN = 16;

/**
 * The camera image's height and the English's room, for a screen this tall (its work area), so that the whole camera
 * panel, Done included, is on screen. With English while signing (`live`) a panel that cannot hold the full image and
 * three lines is short: two lines are kept, then the image gives way, down to CAMERA_MIN.
 */
export function cameraLayout(screenHeight: number, live: boolean): { cameraPx: number; wellPx: number; short: boolean } {
  const room = screenHeight - 2 * SCREEN_MARGIN;
  const short = live && room < CAMERA_REST + CAMERA_FULL + WELL_ROOM;
  const wellPx = live ? (short ? WELL_ROOM_SHORT : WELL_ROOM) : 0;
  const cameraPx = Math.max(CAMERA_MIN, Math.min(CAMERA_FULL, Math.floor(room - CAMERA_REST - wellPx)));
  return { cameraPx, wellPx, short };
}
