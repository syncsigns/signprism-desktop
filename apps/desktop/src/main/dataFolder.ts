// This app's own data folder: the app's name in the system's folder for app data (%APPDATA%\SignPrism on Windows,
// ~/Library/Application Support/SignPrism on a Mac). Set before anything reads it. Electron's default is the package's
// name, "@signtype/desktop", which is not the app's: data kept there by an earlier version is moved once.
import { existsSync, readdirSync, renameSync, rmdirSync } from "node:fs";
import { join } from "node:path";

/** The package's name, Electron's default for the folder before: two folders, one inside the other. */
export const OLD_FOLDER = ["@signtype", "desktop"] as const;

export function dataFolder(appData: string, name: string): string {
  return join(appData, name);
}

/** Moves the old folder to the app's own, only when the old one is there and the new one is not. Never throws. */
export function moveOldData(
  appData: string,
  name: string,
  fs: { exists(path: string): boolean; rename(from: string, to: string): void } = { exists: existsSync, rename: renameSync },
): "moved" | "kept" | "none" {
  const old = join(appData, ...OLD_FOLDER);
  const own = dataFolder(appData, name);
  try {
    if (!fs.exists(old)) return "none";
    if (fs.exists(own)) return "kept";
    fs.rename(old, own);
  } catch {
    return "none";
  }
  // The folder above, when nothing else is in it.
  try {
    const above = join(appData, OLD_FOLDER[0]);
    if (readdirSync(above).length === 0) rmdirSync(above);
  } catch {
    // Left as it is.
  }
  return "moved";
}
