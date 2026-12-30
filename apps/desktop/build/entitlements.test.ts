import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const plist = readFileSync(new URL("./entitlements.mac.plist", import.meta.url), "utf8");

describe("entitlements.mac.plist", () => {
  test("holds the camera", () => {
    expect(plist).toMatch(/<key>com\.apple\.security\.device\.camera<\/key>\s*<true\/>/);
  });

  test("never asks for the microphone", () => {
    expect(plist).not.toMatch(/audio-input|microphone/i);
  });

  test("holds what hardened Electron needs to run, and nothing else", () => {
    const keys = [...plist.matchAll(/<key>([^<]+)<\/key>/g)].map((m) => m[1]).sort();
    expect(keys).toEqual([
      "com.apple.security.cs.allow-jit",
      "com.apple.security.cs.allow-unsigned-executable-memory",
      "com.apple.security.device.camera",
    ]);
  });
});
