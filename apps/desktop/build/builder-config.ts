import type { Configuration } from "electron-builder";
import { brandFrom, strings } from "@signtype/core";
import afterPack, { LIBUIOHOOK_FOLDER } from "./after-pack";
import { adHocSigner } from "./mac-signing";
import { NOTICES_BUILT, NOTICES_PACKED } from "./notices";

type Env = Readonly<Record<string, string | undefined>>;

const ENTITLEMENTS = "build/entitlements.mac.plist";

/**
 * What ships. Each system's `files` repeats it: a system's list of exclusions alone makes electron-builder start from
 * every file in the folder (sources, tests, an earlier build's output), which after-pack.ts now refuses.
 */
const SHIPPED = ["out/**/*", `!${NOTICES_BUILT}`, "resources/*.png", "package.json"];

// The key listener's prebuilt binaries are in folders named for the system and chip ("darwin-arm64", "win32-x64").
// electron-builder fills in ${arch} for each app it builds.
const PREBUILDS = "**/node_modules/uiohook-napi/prebuilds";
const keyListenerOwn = (system: "darwin" | "win32") => `${PREBUILDS}/${system}-\${arch}/**`;
const keyListenerOthers = (system: "darwin" | "win32") => `!${PREBUILDS}/!(${system}-\${arch}){,/**}`;
/**
 * The key listener's binary has libuiohook built in, under the LGPL 3.0: its notice, the license, and the GPL 3.0 the
 * license adds to go with the app on both systems (uiohook-napi's own package carries only its MIT license). after-pack.ts
 * refuses a packed app without them.
 */
const LIBUIOHOOK_LICENSES = { from: `resources/${LIBUIOHOOK_FOLDER}`, to: LIBUIOHOOK_FOLDER };
/**
 * The notices of every package bundled or packed (build/notices.ts), written by the build and kept beside libuiohook's
 * licenses, out of the asar. after-pack.ts refuses a packed app without them.
 */
const NOTICES = { from: NOTICES_BUILT, to: NOTICES_PACKED };

/**
 * The installer settings. This is code, not a YAML file, because the product name, the link scheme and the
 * camera text come from `@signtype/core` and a YAML file cannot read them.
 */
/**
 * `nsisInclude`: the Windows installer's own steps for the link scheme (installer-script.ts), as a file; scripts/dist.mts
 * writes it. Without it the installer registers no scheme, and only the app's first start does.
 *
 * `adHoc`: the Mac build has no signing identity to use (mac-signing.ts' signingPlan). electron-builder then signs the
 * apps ad hoc ("-"), after after-pack.ts and the fuses and before the .dmg and .zip are made, without the hardened
 * runtime: its library check refuses code that has no team, which is all an ad hoc app has (electron-builder's own note
 * on `identity`). Without it, nothing about signing changes.
 */
export function createBuilderConfig(
  env: Env,
  { notarize, nsisInclude, adHoc = false }: { notarize: boolean; nsisInclude?: string; adHoc?: boolean },
): Configuration {
  const brand = brandFrom(env);
  return {
    appId: "com.syncsigns.signprism",
    productName: brand.name,
    directories: { output: "release" },
    // The build output holds the whole app, workspace packages bundled in, and the menu bar icons sit beside it. Nothing else ships.
    files: SHIPPED,
    asar: true,
    afterPack,
    // Closes what lets another process run the signed binary and inherit its camera permission, and
    // refuses any app code but the signed asar. The installers are built by electron-builder, which flips these.
    electronFuses: {
      runAsNode: false,
      enableNodeOptionsEnvironmentVariable: false,
      enableNodeCliInspectArguments: false,
      enableEmbeddedAsarIntegrityValidation: true,
      onlyLoadAppFromAsar: true,
      // The page comes from the app's own scheme (src/main/appProtocol.ts), so file:// needs no extra privileges.
      grantFileProtocolExtraPrivileges: false,
    },
    // The key listener (uiohook-napi) ships prebuilt N-API binaries for each system and chip; nothing is compiled.
    // Each app keeps only its own (see each system below), and after-pack.ts checks it.
    npmRebuild: false,
    protocols: [{ name: brand.name, schemes: [brand.scheme] }],
    mac: {
      category: "public.app-category.productivity",
      // The app's icon: the SignPrism logo on a white tile, made from the mark by scripts/make-app-icons.mjs.
      icon: "resources/icon.icns",
      target: [
        { target: "dmg", arch: ["arm64", "x64"] },
        { target: "zip", arch: ["arm64", "x64"] },
      ],
      // Only this chip's key listener binary, kept out of the asar so it can be loaded (and is signed with the app).
      files: [...SHIPPED, keyListenerOthers("darwin")],
      asarUnpack: [keyListenerOwn("darwin")],
      hardenedRuntime: !adHoc,
      ...(adHoc ? { identity: "-", sign: adHocSigner() } : {}),
      gatekeeperAssess: false,
      entitlements: ENTITLEMENTS,
      entitlementsInherit: ENTITLEMENTS,
      notarize: notarize && !adHoc,
      // get-windows' helper program, which tells the app in front (src/main/frontmost.ts). It is signed with the app.
      extraResources: [
        { from: "node_modules/get-windows/main", to: "get-windows/main" },
        { from: "node_modules/get-windows/license", to: "get-windows/license" },
        LIBUIOHOOK_LICENSES,
        NOTICES,
      ],
      extendInfo: {
        LSUIElement: true,
        NSCameraUsageDescription: strings.permissions.camera,
      },
    },
    win: {
      target: [{ target: "nsis", arch: ["x64"] }],
      icon: "resources/icon.ico",
      files: [...SHIPPED, keyListenerOthers("win32")],
      asarUnpack: [keyListenerOwn("win32")],
      // get-windows' addon for Windows, fetched by its install script on the Windows build machine; after-pack.ts fails
      // the build when it is missing.
      extraResources: [
        { from: "node_modules/get-windows/lib/binding/napi-9-win32-unknown-${arch}/node-get-windows.node", to: "get-windows/node-get-windows.node" },
        { from: "node_modules/get-windows/license", to: "get-windows/license" },
        LIBUIOHOOK_LICENSES,
        NOTICES,
      ],
    },
    nsis: {
      installerIcon: "resources/icon.ico",
      uninstallerIcon: "resources/icon.ico",
      oneClick: false,
      perMachine: false,
      allowToChangeInstallationDirectory: true,
      // The Start menu entry: on Windows the tray icon is often hidden in the overflow, so starting the app again from
      // here is the way to its settings (a second start opens them).
      createStartMenuShortcut: true,
      shortcutName: brand.name,
      ...(nsisInclude ? { include: nsisInclude } : {}),
    },
    artifactName: "${productName}-${version}-${os}-${arch}.${ext}",
  };
}
