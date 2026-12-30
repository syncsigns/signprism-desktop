import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, expect, test } from "vitest";
import { brand, brandFrom, strings } from "@signtype/core";
import afterPack from "./after-pack";
import { createBuilderConfig } from "./builder-config";

const require = createRequire(import.meta.url);
const config = createBuilderConfig({}, { notarize: false });

describe("createBuilderConfig", () => {
  test("takes the product name from the brand", () => {
    expect(config.productName).toBe(brandFrom({}).name);
    expect(createBuilderConfig({ STT_NAME: "Handsy" }, { notarize: false }).productName).toBe("Handsy");
  });

  test("registers the link scheme from the brand", () => {
    expect(config.protocols).toEqual([{ name: brandFrom({}).name, schemes: [brandFrom({}).scheme] }]);
  });

  test("the Windows installer takes its own steps for the link scheme from the file it is given", () => {
    expect(config.nsis?.include).toBeUndefined();
    expect(createBuilderConfig({}, { notarize: false, nsisInclude: "/made/up/installer.nsh" }).nsis?.include).toBe("/made/up/installer.nsh");
  });

  test("takes the camera text from core, and asks for no microphone", () => {
    const info = config.mac?.extendInfo as Record<string, unknown>;
    expect(info.NSCameraUsageDescription).toBe(strings.permissions.camera);
    expect(info.NSCameraUsageDescription).toBe("To see your signing.");
    expect(Object.keys(info).filter((key) => /microphone|audio/i.test(key))).toEqual([]);
  });

  test("has no Dock icon on Mac", () => {
    expect((config.mac?.extendInfo as Record<string, unknown>).LSUIElement).toBe(true);
  });

  test("uses the hardened runtime and the entitlements file", () => {
    expect(config.mac?.hardenedRuntime).toBe(true);
    expect(config.mac?.entitlements).toBe("build/entitlements.mac.plist");
    expect(config.mac?.entitlementsInherit).toBe("build/entitlements.mac.plist");
  });

  test("builds Mac for arm64 and x64 as separate files, and Windows as an x64 NSIS installer", () => {
    const targets = (config.mac?.target as { target: string; arch: string[] }[]).map((t) => [t.target, t.arch]);
    expect(targets).toEqual([
      ["dmg", ["arm64", "x64"]],
      ["zip", ["arm64", "x64"]],
    ]);
    expect(config.win?.target).toEqual([{ target: "nsis", arch: ["x64"] }]);
  });

  test("the Windows installer adds a Start menu entry under the app's name (tray icons are often hidden there)", () => {
    expect(config.nsis?.createStartMenuShortcut).toBe(true);
    expect(config.nsis?.shortcutName).toBe(brand.name);
    expect(config.nsis?.menuCategory).toBeFalsy();
  });

  test("packs into asar, and ships only the build output", () => {
    expect(config.asar).toBe(true);
    expect(config.files).toEqual(["out/**/*", "!out/licenses/THIRD-PARTY-NOTICES.txt", "resources/*.png", "package.json"]);
    expect(config.appId).toBe("com.syncsigns.signprism");
  });

  test("a build with an identity signs as electron-builder finds it: no identity set, no signer of ours", () => {
    expect(config.mac?.identity).toBeUndefined();
    expect(config.mac?.sign).toBeUndefined();
    expect(createBuilderConfig({}, { notarize: true, adHoc: false }).mac).toMatchObject({ hardenedRuntime: true, notarize: true });
    expect(createBuilderConfig({}, { notarize: true, adHoc: false }).mac?.identity).toBeUndefined();
  });

  test("a build with no identity is signed ad hoc by electron-builder after after-pack.ts and the fuses, through a signer that never uses a keychain identity", () => {
    const adHoc = createBuilderConfig({}, { notarize: false, adHoc: true });
    expect(adHoc.mac?.identity).toBe("-");
    expect(typeof adHoc.mac?.sign).toBe("function");
    expect(adHoc.afterPack).toBe(afterPack);
    expect(adHoc.mac?.notarize).toBe(false);
  });

  test("an ad hoc build goes without the hardened runtime, whose library check refuses code with no team, and keeps the entitlements", () => {
    const adHoc = createBuilderConfig({}, { notarize: false, adHoc: true });
    expect(adHoc.mac?.hardenedRuntime).toBe(false);
    expect(adHoc.mac?.entitlements).toBe("build/entitlements.mac.plist");
    expect(adHoc.mac?.entitlementsInherit).toBe("build/entitlements.mac.plist");
  });

  test("notarizes only when told to", () => {
    expect(createBuilderConfig({}, { notarize: true }).mac?.notarize).toBe(true);
    expect(createBuilderConfig({}, { notarize: false }).mac?.notarize).toBe(false);
  });

  test("strips Electron's default usage strings before signing", () => {
    expect(config.afterPack).toBe(afterPack);
  });

  test("flips the Electron fuses so nothing else can run the signed binary or its camera permission", () => {
    expect(config.electronFuses).toEqual({
      runAsNode: false,
      enableNodeOptionsEnvironmentVariable: false,
      enableNodeCliInspectArguments: false,
      enableEmbeddedAsarIntegrityValidation: true,
      onlyLoadAppFromAsar: true,
      // The page is served from the app's own scheme, so file:// keeps none of its old privileges.
      grantFileProtocolExtraPrivileges: false,
    });
  });

  test("the key listener ships only the prebuilt binary for the system and chip built, unpacked so it loads; nothing is compiled", () => {
    expect(config.npmRebuild).toBe(false);
    expect(config.asarUnpack).toBeUndefined();
    expect(config.mac?.files).toEqual(["out/**/*", "!out/licenses/THIRD-PARTY-NOTICES.txt", "resources/*.png", "package.json", "!**/node_modules/uiohook-napi/prebuilds/!(darwin-${arch}){,/**}"]);
    expect(config.mac?.asarUnpack).toEqual(["**/node_modules/uiohook-napi/prebuilds/darwin-${arch}/**"]);
    expect(config.win?.files).toEqual(["out/**/*", "!out/licenses/THIRD-PARTY-NOTICES.txt", "resources/*.png", "package.json", "!**/node_modules/uiohook-napi/prebuilds/!(win32-${arch}){,/**}"]);
    expect(config.win?.asarUnpack).toEqual(["**/node_modules/uiohook-napi/prebuilds/win32-${arch}/**"]);
  });

  test("the frontmost app helper goes in as an extra resource: the Mac program, and the Windows addon", () => {
    const licenses = { from: "resources/licenses/libuiohook", to: "licenses/libuiohook" };
    const notices = { from: "out/licenses/THIRD-PARTY-NOTICES.txt", to: "licenses/THIRD-PARTY-NOTICES.txt" };
    expect(config.mac?.extraResources).toEqual([
      { from: "node_modules/get-windows/main", to: "get-windows/main" },
      { from: "node_modules/get-windows/license", to: "get-windows/license" },
      licenses,
      notices,
    ]);
    expect(config.win?.extraResources).toEqual([
      { from: "node_modules/get-windows/lib/binding/napi-9-win32-unknown-${arch}/node-get-windows.node", to: "get-windows/node-get-windows.node" },
      { from: "node_modules/get-windows/license", to: "get-windows/license" },
      licenses,
      notices,
    ]);
  });

  // Final desktop review I1.
  test("the third-party notices the build writes go beside libuiohook's licenses on both systems, and not in the asar", () => {
    const shipped = { from: "out/licenses/THIRD-PARTY-NOTICES.txt", to: "licenses/THIRD-PARTY-NOTICES.txt" };
    expect(config.mac?.extraResources).toContainEqual(shipped);
    expect(config.win?.extraResources).toContainEqual(shipped);
    for (const files of [config.files, config.mac?.files, config.win?.files]) expect(files).toContain("!out/licenses/THIRD-PARTY-NOTICES.txt");
  });

  test("the key listener's libuiohook goes with the app on both systems: its notice, the LGPL 3.0, and the GPL 3.0 it refers to", () => {
    const shipped = { from: "resources/licenses/libuiohook", to: "licenses/libuiohook" };
    expect(config.mac?.extraResources).toContainEqual(shipped);
    expect(config.win?.extraResources).toContainEqual(shipped);
    const file = (name: string) => readFileSync(new URL(`../resources/licenses/libuiohook/${name}`, import.meta.url), "utf8");
    expect(file("LGPL-3.0.txt")).toMatch(/^\s*GNU LESSER GENERAL PUBLIC LICENSE\s+Version 3, 29 June 2007/);
    expect(file("GPL-3.0.txt")).toMatch(/^\s*GNU GENERAL PUBLIC LICENSE\s+Version 3, 29 June 2007/);
    const notice = file("NOTICE.txt");
    expect(notice).toContain("libuiohook");
    expect(notice).toContain("https://github.com/kwhat/libuiohook");
    expect(notice).toContain("LGPL-3.0.txt");
    expect(notice).toContain("GPL-3.0.txt");
    // libuiohook's own copyright line, as its source files have it (two spaces before All Rights Reserved), and no
    // version of the package that brings it, which would go stale.
    const source = readFileSync(join(dirname(require.resolve("uiohook-napi/package.json")), "libuiohook", "src", "logger.c"), "utf8");
    const line = source.split(/\r?\n/).map((l) => l.replace(/^\s*\*\s?/, "")).find((l) => l.startsWith("Copyright (C)"));
    expect(line).toBe("Copyright (C) 2006-2023 Alexander Barker.  All Rights Reserved.");
    // Whatever line ends the checkout gives the file (git on Windows may write CRLF): as checked out, and as CRLF.
    for (const text of [notice, notice.replace(/\r?\n/g, "\r\n")]) expect(text.split(/\r?\n/)).toContain(line);
    expect(notice).not.toMatch(/\d+\.\d+\.\d+/);
  });

  test("the app, the installer and the uninstaller have the app's icon (made from the mark), and the files exist", () => {
    expect(config.mac?.icon).toBe("resources/icon.icns");
    expect(config.win?.icon).toBe("resources/icon.ico");
    expect(config.nsis).toMatchObject({ installerIcon: "resources/icon.ico", uninstallerIcon: "resources/icon.ico" });
    const ico = readFileSync(new URL("../resources/icon.ico", import.meta.url));
    // An icon file holding 16 to 256 pixel images (256 is written as 0).
    expect(ico.readUInt16LE(2)).toBe(1);
    const sizes = Array.from({ length: ico.readUInt16LE(4) }, (_, i) => ico.readUInt8(6 + 16 * i) || 256);
    expect(sizes).toContain(16);
    expect(sizes).toContain(32);
    expect(sizes).toContain(256);
    const icns = readFileSync(new URL("../resources/icon.icns", import.meta.url));
    expect(icns.toString("ascii", 0, 4)).toBe("icns");
    expect(icns.readUInt32BE(4)).toBe(icns.length);
    // The window icon ships with the app (resources/*.png).
    expect(config.files).toContain("resources/*.png");
    expect(() => readFileSync(new URL("../resources/icon.png", import.meta.url))).not.toThrow();
  });

  test("the entitlements file named exists", () => {
    expect(() => readFileSync(new URL("./entitlements.mac.plist", import.meta.url))).not.toThrow();
  });
});
