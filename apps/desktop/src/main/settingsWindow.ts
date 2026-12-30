// The settings window: an ordinary window with a title bar, which takes the keyboard, solid navy, not glass. One at a
// time; opening it again brings it forward at the section asked for. Closing it leaves the app running in the menu bar
// or tray. On a Mac, while it is open, the app has a place in the app switcher (and so a Dock icon); it goes again when
// the window closes.
import type { BrowserWindowConstructorOptions } from "electron";
import { strings } from "@signtype/core";
import { CHANNELS } from "../shared/channels";
import { SECTIONS } from "../shared/sections";
import type { Section } from "../shared/sections";
import { windowOptions } from "./window-options";

export { isSection } from "../shared/sections";

/** The navy the page is drawn on, so the window never flashes white as it opens. */
const NAVY = "#0C1126";

/** `icon`: the app's icon, for the title bar and the taskbar on Windows (a Mac window shows none). */
export function settingsOptions(preload: string, platform: NodeJS.Platform, icon?: string): BrowserWindowConstructorOptions {
  const base = windowOptions(preload);
  return {
    ...base,
    title: strings.settings.windowTitle,
    width: 860,
    height: 660,
    minWidth: 700,
    minHeight: 520,
    show: false,
    frame: true,
    focusable: true,
    resizable: true,
    minimizable: true,
    maximizable: true,
    fullscreenable: false,
    backgroundColor: NAVY,
    skipTaskbar: false,
    center: true,
    // No menu bar on the window on Windows: the app has no menu of its own there.
    autoHideMenuBar: true,
    ...(platform === "darwin" ? { titleBarStyle: "default" as const } : {}),
    ...(icon && platform !== "darwin" ? { icon } : {}),
  };
}

/** The parts of a BrowserWindow this uses. */
export interface SettingsWindowLike {
  isDestroyed(): boolean;
  show(): void;
  focus(): void;
  loadURL(url: string): Promise<void>;
  on(event: "closed" | "blur", fn: () => void): void;
  once(event: "ready-to-show", fn: () => void): void;
  webContents: { send(channel: string, ...args: unknown[]): void; on(event: "render-process-gone", fn: () => void): void };
}

export function createSettingsWindow(d: {
  make(): SettingsWindowLike;
  /** The settings page's address. */
  url: string;
  /** On a Mac, a place in the app switcher while the window is open. */
  inSwitcher(on: boolean): void;
  /**
   * The window lost the keyboard, closed, or its page went: whatever the page was waiting for (a new sign key) ends
   * here, since a page that is closing or gone may never say so.
   */
  away?(): void;
}) {
  let win: SettingsWindowLike | null = null;
  const open = (section: Section = SECTIONS[0]) => {
    if (win && !win.isDestroyed()) {
      win.webContents.send(CHANNELS.settingsSection, section);
      d.inSwitcher(true);
      win.show();
      win.focus();
      return;
    }
    const made = d.make();
    win = made;
    d.inSwitcher(true);
    made.on("closed", () => {
      if (win === made) win = null;
      d.inSwitcher(false);
      d.away?.();
    });
    made.on("blur", () => d.away?.());
    made.webContents.on("render-process-gone", () => d.away?.());
    made.once("ready-to-show", () => {
      made.show();
      made.focus();
    });
    void made.loadURL(`${d.url}#${section}`).catch(() => {});
  };
  return {
    open,
    isOpen: () => win !== null && !win.isDestroyed(),
    /** The window, while it is open, for the main process to tell it of changes. */
    window: () => (win && !win.isDestroyed() ? win : null),
  };
}
