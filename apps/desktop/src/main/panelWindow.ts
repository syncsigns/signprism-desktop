// The panel window: how it is made and how it behaves at each stage. Only what can be decided without a window is
// here; panel.ts drives the real one.
//
// The glass. In a desktop window, CSS blur reaches only what is inside the window, so blurring the apps behind the
// panel is the system's job: `vibrancy` on a Mac and `backgroundMaterial: "acrylic"` on Windows 11 22H2 and later
// (Electron 45's docs: setBackgroundMaterial is "only supported on Windows 11 22H2 and up"). The page then drops its
// own backdrop-filter and draws only the tint and the glows over the material. Electron masks a frameless window's
// vibrancy to 9 pt corners (native_window_mac.mm, UpdateVibrancyRadii), and Windows 11 rounds a frameless window to
// 8 px, so with the material the camera panel's corners follow the window's (panel.css).
import type { BrowserWindowConstructorOptions, Rectangle } from "electron";
import type { Stage } from "@signtype/core";
import { windowOptions } from "./window-options";

/** Windows 11 22H2, the first build with a system backdrop Electron can set. */
const WINDOWS_ACRYLIC_BUILD = 22621;

/**
 * Whether the window gets the system's blur material behind the camera panel. False on Windows 10 and the first
 * Windows 11, on other systems, and when the person has asked their system for less transparency; the renderer then
 * sets data-glass="off" and draws the camera panel solid.
 */
export function hasMaterial(o: { platform: NodeJS.Platform; release: string; reducedTransparency: boolean }): boolean {
  if (o.reducedTransparency) return false;
  if (o.platform === "darwin") return true;
  if (o.platform === "win32") {
    const build = Number(o.release.split(".")[2]);
    return Number.isInteger(build) && build >= WINDOWS_ACRYLIC_BUILD;
  }
  return false;
}

/** The Mac material: neutral, and always drawn as active, since the panel never activates the app. */
const MAC_VIBRANCY = "under-window";

export function panelOptions(preload: string, o: { platform: NodeJS.Platform; material: boolean }): BrowserWindowConstructorOptions {
  const base = windowOptions(preload);
  const options: BrowserWindowConstructorOptions = {
    ...base,
    width: 380,
    height: 540,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    roundedCorners: true,
    // It starts unable to take focus: the camera panel must leave the keyboard with the app the English goes to.
    focusable: false,
    webPreferences: { ...base.webPreferences, backgroundThrottling: false },
  };
  if (o.platform === "darwin") {
    // A panel: shown and even focused without activating the app, so the app in front stays in front.
    Object.assign(options, { type: "panel", acceptFirstMouse: true, hiddenInMissionControl: true });
    if (o.material) Object.assign(options, { vibrancy: MAC_VIBRANCY, visualEffectState: "active" });
  } else if (o.platform === "win32") {
    // A tool window: no taskbar button and no place in Alt+Tab.
    options.type = "toolbar";
    if (o.material) options.backgroundMaterial = "acrylic";
  }
  return options;
}

/** The corner radius the system gives the frameless window with its material: 9 pt on a Mac, 8 px on Windows 11. */
export function windowRadius(platform: NodeJS.Platform): number {
  return platform === "darwin" ? 9 : 8;
}

/**
 * Whether every panel, solid ones too, is drawn with the window's own corners: on Windows with the material, which
 * stays behind every stage there (panelController.ts), so no corner of a solid panel shows it.
 */
export function windowCornersEverywhere(platform: NodeJS.Platform, material: boolean): boolean {
  return platform === "win32" && material;
}

export const MATERIAL = { macVibrancy: MAC_VIBRANCY, windows: "acrylic" } as const;

export type PanelMode = "hidden" | "inactive" | "focused";

/** The panels that need the keyboard: the check panel, the notice, and the panels that ask what to do next. */
const FOCUSED = new Set<Stage>(["check", "notice", "error", "noHands"]);

/**
 * How the window behaves at a stage. "inactive": shown without taking focus, the keyboard left with the app in front
 * (Escape held as a global key while holdsEscape says so). "focused": the panel takes the keyboard so Enter, Tab and Edit work there.
 * `finishing`: the camera panel stays after Done while a live take's English is finished.
 */
export function modeFor(stage: Stage, finishing: boolean): PanelMode {
  if (stage === "idle") return "hidden";
  if (finishing) return "inactive";
  return FOCUSED.has(stage) ? "focused" : "inactive";
}

/**
 * Whether Escape is held for the whole system: only while the camera is on, and while a live take's English is finished
 * after Done. At every other stage Escape is the app in front's again, and Cancel is a button on the panel.
 */
export function holdsEscape(stage: Stage, finishing: boolean): boolean {
  return finishing || stage === "camera" || stage === "signing";
}

/** Only the camera panel is glass. The check panel, the note and every other panel are solid. */
export function wantsMaterial(stage: Stage, finishing: boolean): boolean {
  return finishing || stage === "camera" || stage === "signing";
}

/** The panel's distance from the screen's edges. */
export const MARGIN = 16;

/** A window's size as it fits the screen's work area inside the margin, in whole pixels. */
function fitted(workArea: Rectangle, size: { width: number; height: number }): { width: number; height: number } {
  return {
    width: Math.min(Math.ceil(size.width), workArea.width - 2 * MARGIN),
    height: Math.min(Math.ceil(size.height), workArea.height - 2 * MARGIN),
  };
}

/**
 * Where the panel goes: the top of the screen's work area, in the middle, cut to fit inside the margin. That is under
 * the camera on most screens, keeping the signer's gaze close to the lens. The panel stays centered as it resizes.
 */
export function placement(workArea: Rectangle, size: { width: number; height: number }): Rectangle {
  const { width, height } = fitted(workArea, size);
  return { x: workArea.x + Math.floor((workArea.width - width) / 2), y: workArea.y + MARGIN, width, height };
}

/** Where the note after typing goes: the bottom right corner of the screen's work area, cut to fit inside the margin. */
export function cornerPlacement(workArea: Rectangle, size: { width: number; height: number }): Rectangle {
  const { width, height } = fitted(workArea, size);
  return { x: workArea.x + workArea.width - width - MARGIN, y: workArea.y + workArea.height - height - MARGIN, width, height };
}
