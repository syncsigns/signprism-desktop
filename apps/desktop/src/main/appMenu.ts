// The app's menu. The panel has no menu bar, but on a Mac the menu is where Cmd+C, Cmd+V, Cmd+X, Cmd+A and Cmd+Z come
// from in the check panel's field, so it holds an Edit menu. It holds nothing that closes or reloads the panel or opens
// the developer tools in a packaged app: Electron's own menu would give Cmd+W, Cmd+R and those tools.
import { strings } from "@signtype/core";

/** The part of Electron's MenuItemConstructorOptions used here. */
export interface MenuItem {
  label?: string;
  role?: "quit" | "undo" | "redo" | "cut" | "copy" | "paste" | "selectAll" | "toggleDevTools";
  type?: "separator";
  submenu?: MenuItem[];
}

export function menuTemplate(o: { platform: NodeJS.Platform; packaged: boolean; appName: string }): MenuItem[] {
  const edit: MenuItem = {
    label: strings.menu.edit,
    submenu: [
      { role: "undo" },
      { role: "redo" },
      { type: "separator" },
      { role: "cut" },
      { role: "copy" },
      { role: "paste" },
      { role: "selectAll" },
      // Run from source only: the developer tools, for whoever works on the app.
      ...(o.packaged ? [] : [{ type: "separator" } as const, { role: "toggleDevTools" } as const]),
    ],
  };
  // On a Mac the first menu is the app's, named by the system; Quit is its one item ("Quit SignPrism", the system's words).
  return o.platform === "darwin" ? [{ label: o.appName, submenu: [{ role: "quit" }] }, edit] : [edit];
}

/**
 * AppKit adds "Start Dictation…" and "Emoji & Symbols" to any menu titled Edit; the first is against the copy rules,
 * and neither belongs in this app. AppKit leaves them out when these two keys are true in the app's defaults. Electron
 * documents `systemPreferences.registerDefaults` (the registration domain: nothing is written to disk); the two key
 * names are AppKit's, not in Electron's docs. They must be in place before the menu is set (index.ts).
 */
export function menuDefaults(platform: NodeJS.Platform): Record<string, boolean> | null {
  return platform === "darwin" ? { NSDisabledDictationMenuItem: true, NSDisabledCharacterPaletteMenuItem: true } : null;
}
