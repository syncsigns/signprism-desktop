import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { AfterPackContext } from "electron-builder";
import { asarEntries, handsProblems } from "./hands";
import type { AsarEntry } from "./hands";
import { NOTICES_PACKED } from "./notices";

/**
 * Electron's own Info.plist asks macOS for the microphone, audio capture and Bluetooth. This app uses
 * none of them, and the microphone is never requested, so those strings do not ship.
 */
const UNUSED = ["NSMicrophoneUsageDescription", "NSAudioCaptureUsageDescription", "NSBluetoothAlwaysUsageDescription", "NSBluetoothPeripheralUsageDescription"];

export function withoutUsageDescriptions(plist: string): string {
  return UNUSED.reduce(
    (text, key) => text.replace(new RegExp(`[ \\t]*<key>${key}</key>\\s*<string>[^<]*</string>\\n?`), ""),
    plist,
  );
}

/**
 * libuiohook's notice and the license texts it needs (builder-config.ts copies the folder to the packed resources):
 * the key listener's binary has libuiohook built in, so an app without them may not be given to anyone.
 */
export const LIBUIOHOOK_FOLDER = "licenses/libuiohook";
export const LIBUIOHOOK_FILES = ["NOTICE.txt", "LGPL-3.0.txt", "GPL-3.0.txt"] as const;

/** The app-in-front helper (builder-config.ts' extraResources), in the app's resources folder. */
const HELPER = { darwin: "get-windows/main", win32: "get-windows/node-get-windows.node" } as const;

/**
 * What is wrong with the packed app, in words for whoever builds it: the app-in-front helper is missing, or the key
 * listener's binary is missing for this system and chip, or one for another is there, or libuiohook's notice and
 * license texts are not with it, or the third-party notices are missing or empty, or the hand tracker's files are not
 * in the asar as core has them.
 */
export function packedProblems(
  app: { platform: "darwin" | "win32"; arch: string; resources: string },
  fs: { exists(path: string): boolean; list(path: string): string[]; asar(path: string): Map<string, AsarEntry>; size(path: string): number },
): string[] {
  const problems: string[] = [];
  const helper = `${app.resources}/${HELPER[app.platform]}`;
  if (!fs.exists(helper)) {
    problems.push(
      app.platform === "win32"
        ? `The app-in-front helper is missing: ${helper}. get-windows fetches it in its install script; let that script run (onlyBuiltDependencies in pnpm-workspace.yaml) and install again on Windows.`
        : `The app-in-front helper is missing: ${helper}. It comes in the get-windows package as node_modules/get-windows/main; install again.`,
    );
  }
  const own = `${app.platform}-${app.arch}`;
  const found = fs.list(`${app.resources}/app.asar.unpacked/node_modules/uiohook-napi/prebuilds`);
  if (!found.includes(own)) problems.push(`The key listener's binary for ${own} is missing from app.asar.unpacked (uiohook-napi's prebuilds).`);
  const others = found.filter((f) => f !== own);
  if (others.length > 0) problems.push(`The key listener's binaries for other systems or chips were packed: ${others.join(", ")}. Only ${own} belongs in this app.`);
  const licenses = LIBUIOHOOK_FILES.map((f) => `${app.resources}/${LIBUIOHOOK_FOLDER}/${f}`).filter((f) => !fs.exists(f));
  if (licenses.length > 0) {
    problems.push(`libuiohook's license files are missing from the packed resources: ${licenses.join(", ")}. builder-config.ts' extraResources copies them from resources/${LIBUIOHOOK_FOLDER}.`);
  }
  // The notices of the bundled and packed packages (build/notices.ts): their licenses ask for them to go with the app.
  const notices = `${app.resources}/${NOTICES_PACKED}`;
  if (!fs.exists(notices)) problems.push(`The third-party notices are missing from the packed resources: ${notices}. The build writes them (electron.vite.config.ts) and builder-config.ts' extraResources copies them; run pnpm build first.`);
  else if (fs.size(notices) === 0) problems.push(`The third-party notices in the packed resources are empty: ${notices}. Run pnpm build again.`);
  const packed = fs.asar(`${app.resources}/app.asar`);
  problems.push(...handsProblems(packed));
  const stray = [...new Set([...packed.keys()].map((p) => p.split("/")[0]!).filter((top) => !SHIPPED.has(top)))].sort();
  if (stray.length > 0) problems.push(`The asar holds more than the build: ${stray.join(", ")}. Only out, resources, package.json and node_modules belong in it (builder-config.ts' files).`);
  return problems;
}

/** The asar's top level: the build, the menu bar icons, package.json, and the key listener's module. */
const SHIPPED = new Set(["out", "resources", "package.json", "node_modules"]);

const ARCHES: Record<number, string> = { 0: "ia32", 1: "x64", 2: "armv7l", 3: "arm64", 4: "universal" };

/** Runs before the app is signed, so the signature covers the cleaned file. Fails the build when a native part is wrong. */
export default async function afterPack(context: AfterPackContext): Promise<void> {
  const platform = context.electronPlatformName;
  if (platform !== "darwin" && platform !== "win32") return;
  const resources =
    platform === "darwin"
      ? join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, "Contents", "Resources")
      : join(context.appOutDir, "resources");
  const problems = packedProblems(
    { platform, arch: ARCHES[context.arch] ?? String(context.arch), resources },
    {
      exists: existsSync,
      list: (path) => (existsSync(path) ? readdirSync(path) : []),
      asar: (path) => (existsSync(path) ? asarEntries(readFileSync(path)) : new Map()),
      size: (path) => (existsSync(path) ? statSync(path).size : 0),
    },
  );
  if (problems.length > 0) throw new Error(`The packed app is not whole:\n- ${problems.join("\n- ")}`);
  if (platform !== "darwin") return;
  const file = join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, "Contents", "Info.plist");
  await writeFile(file, withoutUsageDescriptions(await readFile(file, "utf8")));
}
