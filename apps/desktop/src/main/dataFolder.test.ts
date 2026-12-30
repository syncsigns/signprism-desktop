import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { dataFolder, moveOldData } from "./dataFolder";

let appData = "";
afterEach(() => rmSync(appData, { recursive: true, force: true }));
const fresh = () => (appData = mkdtempSync(join(tmpdir(), "signtype-appdata-")));

describe("the app's own data folder", () => {
  test("is the app's name in the system's folder for app data, never the package's name", () => {
    expect(dataFolder("/x/AppData/Roaming", "SignPrism")).toBe(join("/x/AppData/Roaming", "SignPrism"));
  });

  test("data kept under the package's name (Electron's default before) is moved there once, and the empty folder above it goes", () => {
    fresh();
    mkdirSync(join(appData, "@signtype", "desktop"), { recursive: true });
    writeFileSync(join(appData, "@signtype", "desktop", "settings.json"), "{}");
    expect(moveOldData(appData, "SignPrism")).toBe("moved");
    expect(readFileSync(join(appData, "SignPrism", "settings.json"), "utf8")).toBe("{}");
    expect(existsSync(join(appData, "@signtype"))).toBe(false);
  });

  test("when the app's own folder is there already, nothing is moved and nothing deleted", () => {
    fresh();
    mkdirSync(join(appData, "@signtype", "desktop"), { recursive: true });
    mkdirSync(join(appData, "SignPrism"));
    expect(moveOldData(appData, "SignPrism")).toBe("kept");
    expect(existsSync(join(appData, "@signtype", "desktop"))).toBe(true);
  });

  test("with no old folder, nothing happens; the folder above is left when it holds anything else", () => {
    fresh();
    expect(moveOldData(appData, "SignPrism")).toBe("none");
    mkdirSync(join(appData, "@signtype", "desktop"), { recursive: true });
    mkdirSync(join(appData, "@signtype", "other"));
    expect(moveOldData(appData, "SignPrism")).toBe("moved");
    expect(existsSync(join(appData, "@signtype", "other"))).toBe(true);
  });

  test("a move that fails (another start moved it first) is not an error", () => {
    expect(moveOldData(join(tmpdir(), "signtype-no-such-folder"), "SignPrism", { rename: () => { throw new Error("gone"); }, exists: (p) => p.endsWith("desktop") })).toBe("none");
  });
});
