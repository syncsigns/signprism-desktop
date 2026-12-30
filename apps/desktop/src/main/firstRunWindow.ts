// The first run's window: a small solid panel in the middle of the screen, focusable, so its buttons work from the
// keyboard. On a Mac it walks the person to the Accessibility permission; on both systems it shows how to sign.
import type { BrowserWindowConstructorOptions, Rectangle } from "electron";
import { MARGIN } from "./panelWindow";
import { windowOptions } from "./window-options";

export const FIRST_RUN_WIDTH = 520;

/** `icon`: the app's icon, for the taskbar on Windows (a Mac window shows none). */
export function firstRunOptions(preload: string, platform: NodeJS.Platform, icon?: string): BrowserWindowConstructorOptions {
  const base = windowOptions(preload);
  return {
    ...base,
    width: FIRST_RUN_WIDTH,
    height: 560,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    roundedCorners: true,
    center: true,
    // It is a window of its own, in the taskbar on Windows, so it can be found again behind System Settings.
    skipTaskbar: false,
    ...(platform === "darwin" ? { hiddenInMissionControl: false } : {}),
    ...(icon && platform !== "darwin" ? { icon } : {}),
  };
}

/** Whether the first run shows at launch: until it is done, and on a Mac whenever typing is not yet allowed. */
export function wantsFirstRun(o: { platform: NodeJS.Platform; firstRunDone: boolean; canType: boolean }): boolean {
  return !o.firstRunDone || (o.platform === "darwin" && !o.canType);
}

const overlaps = (a: Rectangle, b: Rectangle) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** The least height the first run's window is cut to beside the panel: its heading, a few lines, and its buttons. */
const LEAST_HEIGHT = 320;

/**
 * Where the first run's window goes so that the panel (a link's question, the code box) does not cover it, inside the
 * work area: left of the panel, else above it, else below it (the panel is at the top of the screen, so this is the
 * usual one), and when it is too tall for that, below it and cut to what is left, its page scrolling. Null when they
 * do not overlap, or when there is no room for both.
 */
export function clearOfPanel(firstRun: Rectangle, panel: Rectangle, workArea: Rectangle): Rectangle | null {
  if (!overlaps(firstRun, panel)) return null;
  const left = Math.min(firstRun.x, panel.x - MARGIN - firstRun.width);
  if (left >= workArea.x + MARGIN) return { ...firstRun, x: left };
  const up = Math.min(firstRun.y, panel.y - MARGIN - firstRun.height);
  if (up >= workArea.y + MARGIN) return { ...firstRun, y: up };
  const down = Math.max(firstRun.y, panel.y + panel.height + MARGIN);
  const room = workArea.y + workArea.height - MARGIN - down;
  if (room >= firstRun.height) return { ...firstRun, y: down };
  if (room >= LEAST_HEIGHT) return { ...firstRun, y: down, height: room };
  return null;
}

/**
 * Where the first run's window goes when its page tells its height: in the middle of the work area, no taller than it,
 * and clear of the panel if one is up. The height can come after the panel showed, so this, not only the panel's own show, keeps them
 * apart.
 */
export function firstRunBounds(size: { width: number; height: number }, workArea: Rectangle, panel: Rectangle | null): Rectangle {
  // Never taller than the screen gives, a margin kept at each end: the page's words then scroll, its buttons in view.
  const height = Math.max(1, Math.min(size.height, workArea.height - 2 * MARGIN));
  const middle = {
    x: workArea.x + Math.round((workArea.width - size.width) / 2),
    y: workArea.y + Math.max(0, Math.round((workArea.height - height) / 2)),
    width: size.width,
    height,
  };
  return (panel && clearOfPanel(middle, panel, workArea)) ?? middle;
}
