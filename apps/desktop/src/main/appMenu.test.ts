import { describe, expect, test } from "vitest";
import { strings } from "@signtype/core";
import { menuDefaults, menuTemplate } from "./appMenu";
import type { MenuItem } from "./appMenu";

/** Every role in the menu, at any depth. */
function roles(items: MenuItem[]): string[] {
  return items.flatMap((item) => [...(item.role ? [item.role] : []), ...(item.submenu ? roles(item.submenu) : [])]);
}

const EDIT = ["undo", "redo", "cut", "copy", "paste", "selectAll"];

describe("the app's menu", () => {
  test("on a Mac: the app menu with Quit, and an Edit menu so copy and paste work in the check panel's field", () => {
    const menu = menuTemplate({ platform: "darwin", packaged: true, appName: "SignPrism" });
    expect(menu[0]).toMatchObject({ label: "SignPrism" });
    expect(roles([menu[0]!])).toEqual(["quit"]);
    expect(menu[1]).toMatchObject({ label: strings.menu.edit });
    expect(roles([menu[1]!])).toEqual(EDIT);
    expect(menu).toHaveLength(2);
  });

  test("on Windows: the Edit menu alone (no menu bar shows on the panel)", () => {
    const menu = menuTemplate({ platform: "win32", packaged: true, appName: "SignPrism" });
    expect(roles(menu)).toEqual(EDIT);
  });

  test("a packaged app has no close, no reload and no developer tools", () => {
    for (const platform of ["darwin", "win32"] as const) {
      const all = roles(menuTemplate({ platform, packaged: true, appName: "SignPrism" }));
      for (const role of ["close", "reload", "forceReload", "toggleDevTools", "viewMenu", "windowMenu", "fileMenu", "editMenu", "appMenu"]) {
        expect(all, `${platform} ${role}`).not.toContain(role);
      }
    }
  });

  test("the developer tools are there only when run from source", () => {
    expect(roles(menuTemplate({ platform: "darwin", packaged: false, appName: "SignPrism" }))).toContain("toggleDevTools");
    expect(roles(menuTemplate({ platform: "darwin", packaged: false, appName: "SignPrism" }))).not.toContain("close");
  });

  test("every word is from strings.ts or named by the system", () => {
    const labels = (items: MenuItem[]): string[] => items.flatMap((i) => [...(i.label ? [i.label] : []), ...(i.submenu ? labels(i.submenu) : [])]);
    expect(labels(menuTemplate({ platform: "darwin", packaged: true, appName: "SignPrism" }))).toEqual(["SignPrism", strings.menu.edit]);
  });
});

describe("the items macOS adds to a menu named Edit", () => {
  test("on a Mac, Start Dictation and Emoji & Symbols are turned off, through the app's own registered defaults", () => {
    expect(menuDefaults("darwin")).toEqual({ NSDisabledDictationMenuItem: true, NSDisabledCharacterPaletteMenuItem: true });
  });

  test("nothing to turn off on Windows", () => {
    expect(menuDefaults("win32")).toBeNull();
  });
});
