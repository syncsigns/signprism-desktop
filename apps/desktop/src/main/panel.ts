// The one panel window: made once, never closed until the app quits. What it does is in panelController.ts; this file
// gives it the real window and the window's events.
import { BrowserWindow, screen } from "electron";
import { createPanelController } from "./panelController";
import type { Panel } from "./panelController";
import { MATERIAL, panelOptions } from "./panelWindow";
import type { Shortcuts } from "./shortcuts";

export type { Panel } from "./panelController";
export { DONE_MS } from "./panelController";

export interface PanelDeps {
  preload: string;
  url: string;
  platform: NodeJS.Platform;
  /** Whether the window has the system's blur material (hasMaterial). */
  material: boolean;
  shortcuts: Shortcuts;
  /** Gives the window the keyboard, with Electron's focus as its first step (platform.ts takeKeyboard). */
  takeKeyboard?: (focus: () => void) => void;
  /** The window is about to give up the keyboard by the app's own doing (panelController.ts). */
  lettingGo?: () => void;
  /** Each time the window is given the keyboard (the e2e run counts them). */
  focused?: () => void;
}

export function createPanel(d: PanelDeps): Panel & { window: BrowserWindow } {
  const win = new BrowserWindow(panelOptions(d.preload, { platform: d.platform, material: d.material }));
  // A load that fails leaves the page to the next tap, which loads it again (panelController.ts).
  const load = () => void win.loadURL(d.url).catch(() => panel.loadFailed());
  const panel: Panel = createPanelController(
    {
      isDestroyed: () => win.isDestroyed(),
      isVisible: () => win.isVisible(),
      isFocused: () => win.isFocused(),
      hide: () => win.hide(),
      showInactive: () => win.showInactive(),
      show: () => win.show(),
      // Only as the panel comes to the keyboard: a resize after never takes the front from an app the person chose.
      focus: (entering) => {
        d.focused?.();
        if (entering && d.takeKeyboard) d.takeKeyboard(() => win.focus());
        else win.focus();
      },
      setFocusable: (focusable) => win.setFocusable(focusable),
      setBounds: (bounds) => win.setBounds(bounds),
      setMaterial: (on) => {
        if (d.platform === "darwin") win.setVibrancy(on ? MATERIAL.macVibrancy : null);
        else if (d.platform === "win32") win.setBackgroundMaterial(on ? MATERIAL.windows : "none");
      },
      load,
      send: (channel, ...args) => win.webContents.send(channel, ...args),
    },
    {
      platform: d.platform,
      material: d.material,
      shortcuts: d.shortcuts,
      workArea: () => screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea,
      now: () => performance.now(),
      lettingGo: d.lettingGo,
    },
  );

  // Cmd+W, Alt+F4 and the like cancel the take; the window stays for the next tap. Quitting lets it close.
  win.on("close", (event) => {
    if (panel.closeRequested()) event.preventDefault();
  });
  win.on("closed", () => panel.closed());
  // A crashed page: let Escape go, hide, and load it again (panelController.ts guards against a loop).
  win.webContents.on("render-process-gone", () => panel.gone());
  load();

  return Object.assign(panel, { window: win });
}
