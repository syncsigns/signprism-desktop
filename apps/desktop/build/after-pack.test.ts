import { describe, expect, test } from "vitest";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { LIBUIOHOOK_FILES, LIBUIOHOOK_FOLDER, packedProblems, withoutUsageDescriptions } from "./after-pack";
import { HANDS_FILES, HANDS_SOURCE } from "./hands";
import type { AsarEntry } from "./hands";

/** The app's asar as packed whole: the hand tracker's files, as core has them. */
const whole = (): Map<string, AsarEntry> =>
  new Map(HANDS_FILES.map((n) => [`out/renderer/hands/${n}`, { size: 1, sha256: createHash("sha256").update(readFileSync(join(HANDS_SOURCE, n))).digest("hex") }]));

const plist = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
\t<key>CFBundleName</key>
\t<string>SignPrism</string>
\t<key>NSAudioCaptureUsageDescription</key>
\t<string>This app needs access to audio capture</string>
\t<key>NSBluetoothAlwaysUsageDescription</key>
\t<string>This app needs access to Bluetooth</string>
\t<key>NSCameraUsageDescription</key>
\t<string>To see your signing.</string>
\t<key>NSMicrophoneUsageDescription</key>
\t<string>This app needs access to the microphone</string>
</dict>
</plist>
`;

describe("withoutUsageDescriptions", () => {
  const cleaned = withoutUsageDescriptions(plist);

  test("drops the microphone, audio capture and Bluetooth strings Electron ships with", () => {
    expect(cleaned).not.toMatch(/Microphone|AudioCapture|Bluetooth/);
  });

  test("keeps the camera string and everything else", () => {
    expect(cleaned).toContain("<key>NSCameraUsageDescription</key>");
    expect(cleaned).toContain("<string>To see your signing.</string>");
    expect(cleaned).toContain("<key>CFBundleName</key>");
  });
});

describe("packedProblems", () => {
  const MAC = { platform: "darwin" as const, arch: "arm64", resources: "/R" };
  const WIN = { platform: "win32" as const, arch: "x64", resources: "/R" };
  const prebuilds = (r: string) => `${r}/app.asar.unpacked/node_modules/uiohook-napi/prebuilds`;
  /** libuiohook's notice and the two license texts, in the packed resources. */
  const licenses = ["NOTICE.txt", "LGPL-3.0.txt", "GPL-3.0.txt"].map((f) => `/R/licenses/libuiohook/${f}`);
  /** The third-party notices (build/notices.ts), beside them. */
  const notices = "/R/licenses/THIRD-PARTY-NOTICES.txt";
  const size = () => 1000;

  test("libuiohook's notice and both license texts must be in the packed resources, on both systems", () => {
    expect(LIBUIOHOOK_FOLDER).toBe("licenses/libuiohook");
    // The folder builder-config.ts copies holds those three files and no other.
    expect([...LIBUIOHOOK_FILES].sort()).toEqual(readdirSync(join(__dirname, "..", "resources", LIBUIOHOOK_FOLDER)).sort());
    for (const [app, helper] of [
      [MAC, "/R/get-windows/main"],
      [WIN, "/R/get-windows/node-get-windows.node"],
    ] as const) {
      const own = `${app.platform}-${app.arch}`;
      const present = new Set([helper, ...licenses, notices]);
      expect(packedProblems(app, { exists: (p) => present.has(p), list: () => [own], asar: whole, size }), app.platform).toEqual([]);
      for (const missing of licenses) {
        const files = new Set([...present].filter((f) => f !== missing));
        const problems = packedProblems(app, { exists: (p) => files.has(p), list: () => [own], asar: whole, size });
        expect(problems, `${app.platform} ${missing}`).toEqual([expect.stringContaining(`libuiohook's license files are missing from the packed resources: ${missing}`)]);
      }
    }
  });

  // Final desktop review I1: the bundled MIT and Apache-2.0 code shipped without its notices.
  test("the third-party notices must be in the packed resources, and not empty, on both systems", () => {
    for (const [app, helper] of [
      [MAC, "/R/get-windows/main"],
      [WIN, "/R/get-windows/node-get-windows.node"],
    ] as const) {
      const own = `${app.platform}-${app.arch}`;
      const without = new Set([helper, ...licenses]);
      expect(packedProblems(app, { exists: (p) => without.has(p), list: () => [own], asar: whole, size }), app.platform).toEqual([
        expect.stringContaining(`The third-party notices are missing from the packed resources: ${notices}`),
      ]);
      const present = new Set([...without, notices]);
      expect(packedProblems(app, { exists: (p) => present.has(p), list: () => [own], asar: whole, size: () => 0 }), app.platform).toEqual([
        expect.stringContaining(`The third-party notices in the packed resources are empty: ${notices}`),
      ]);
    }
  });

  test("a whole Mac app has no problems", () => {
    const files = new Set(["/R/get-windows/main", ...licenses, notices]);
    expect(packedProblems(MAC, { exists: (p) => files.has(p), list: (p) => (p === prebuilds("/R") ? ["darwin-arm64"] : []), asar: whole, size })).toEqual([]);
  });

  test("a whole Windows app has no problems", () => {
    const files = new Set(["/R/get-windows/node-get-windows.node", ...licenses, notices]);
    expect(packedProblems(WIN, { exists: (p) => files.has(p), list: () => ["win32-x64"], asar: whole, size })).toEqual([]);
  });

  test("a missing app-in-front helper is named, with what to do", () => {
    const exists = (p: string) => licenses.includes(p) || p === notices;
    const mac = packedProblems(MAC, { exists, list: () => ["darwin-arm64"], asar: whole, size });
    expect(mac).toHaveLength(1);
    expect(mac[0]).toContain("get-windows/main");
    const win = packedProblems(WIN, { exists, list: () => ["win32-x64"], asar: whole, size });
    expect(win[0]).toContain("node-get-windows.node");
    expect(win[0]).toContain("install script");
  });

  test("the key listener's binary for another system or chip, or none for this one, is a problem", () => {
    const exists = () => true;
    expect(packedProblems(MAC, { exists, list: () => ["darwin-arm64", "darwin-x64", "win32-x64"], asar: whole, size })[0]).toContain("darwin-x64, win32-x64");
    expect(packedProblems(MAC, { exists, list: () => [], asar: whole, size })[0]).toContain("darwin-arm64");
  });

  test("the hand tracker's files are looked for in the app's asar, and must be core's pinned ones", () => {
    const files = new Set(["/R/get-windows/main", ...licenses, notices]);
    const asked: string[] = [];
    const none = packedProblems(MAC, { exists: (p) => files.has(p), list: () => ["darwin-arm64"], asar: (p) => (asked.push(p), new Map()), size });
    expect(asked).toEqual(["/R/app.asar"]);
    expect(none).toHaveLength(4);
    expect(none[0]).toContain("vision_wasm_internal.js is missing");
  });

  test("anything in the asar but the build, its icons, package.json and node_modules is a problem: sources and tests stay out", () => {
    const files = new Set(["/R/get-windows/main", ...licenses, notices]);
    const packed = whole();
    for (const extra of ["src/main/index.ts", "e2e/launch.ts", "test-results/.last-run.json", "release/mac/x.app/y", "scripts/dist.mts", "resources/tray.png", "package.json", "node_modules/uiohook-napi/package.json"]) {
      packed.set(extra, { size: 1, sha256: null });
    }
    const problems = packedProblems(MAC, { exists: (p) => files.has(p), list: () => ["darwin-arm64"], asar: () => packed, size });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("e2e, release, scripts, src, test-results");
  });
});
