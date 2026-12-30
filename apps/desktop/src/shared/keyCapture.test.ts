import { describe, expect, test } from "vitest";
import { createKeyCapture } from "./keyCapture";
import type { CaptureResult, PressedKey } from "./keyCapture";

const key = (code: string, mods: Partial<PressedKey> = {}): PressedKey => ({ code, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...mods });

/** Presses each key down in order, then lets them go in the same order; gives what the capture made of it. */
function press(platform: NodeJS.Platform, ...keys: PressedKey[]): CaptureResult | null {
  const capture = createKeyCapture(platform);
  let result: CaptureResult | null = null;
  for (const k of keys) result = capture.down(k) ?? result;
  for (const k of keys) result = capture.up(k) ?? result;
  return result;
}

describe("a new sign key, pressed", () => {
  test("a right-hand modifier tapped alone is a tap key", () => {
    expect(press("darwin", key("AltRight", { altKey: true }))).toEqual({ ok: true, setting: "RightOption" });
    expect(press("win32", key("ControlRight", { ctrlKey: true }))).toEqual({ ok: true, setting: "RightControl" });
    expect(press("darwin", key("MetaRight", { metaKey: true }))).toEqual({ ok: true, setting: "RightCommand" });
    expect(press("darwin", key("F15"))).toEqual({ ok: true, setting: "F15" });
  });

  test("two tap keys together are one setting, as the key listener reads it", () => {
    expect(press("darwin", key("AltRight", { altKey: true }), key("ShiftRight", { altKey: true, shiftKey: true }))).toEqual({
      ok: true,
      setting: "RightOption+RightShift",
    });
  });

  test("a combination with Control, Option or Command is a shortcut, named as Electron registers it", () => {
    expect(press("darwin", key("AltLeft", { altKey: true }), key("ShiftLeft", { altKey: true, shiftKey: true }), key("KeyS", { altKey: true, shiftKey: true }))).toEqual({
      ok: true,
      setting: "Alt+Shift+S",
    });
    expect(press("win32", key("ControlLeft", { ctrlKey: true }), key("Digit9", { ctrlKey: true }))).toEqual({ ok: true, setting: "Control+9" });
    expect(press("darwin", key("MetaLeft", { metaKey: true }), key("F5", { metaKey: true }))).toEqual({ ok: true, setting: "Command+F5" });
  });

  test("a key that types, alone or with Shift only, is not offered: it would take that letter from every app", () => {
    expect(press("darwin", key("KeyS"))).toEqual({ ok: false, why: "notOffered" });
    expect(press("darwin", key("ShiftLeft", { shiftKey: true }), key("KeyS", { shiftKey: true }))).toEqual({ ok: false, why: "notOffered" });
    // A left-hand modifier alone is used with every shortcut.
    expect(press("win32", key("ControlLeft", { ctrlKey: true }))).toEqual({ ok: false, why: "notOffered" });
  });

  test("three tap keys, or a tap key with a key that types, are not one setting", () => {
    expect(press("darwin", key("AltRight"), key("ShiftRight"), key("MetaRight"))).toEqual({ ok: false, why: "notOffered" });
    expect(press("darwin", key("AltRight", { altKey: true }), key("KeyA", { altKey: true }))).toEqual({ ok: true, setting: "Alt+A" });
  });

  test("nothing is decided while a key is still down", () => {
    const capture = createKeyCapture("darwin");
    expect(capture.down(key("AltRight", { altKey: true }))).toBeNull();
    expect(capture.down(key("ShiftRight", { shiftKey: true }))).toBeNull();
    expect(capture.up(key("AltRight"))).toBeNull();
    expect(capture.up(key("ShiftRight"))).toEqual({ ok: true, setting: "RightOption+RightShift" });
  });

  test("a held key's repeats are one press", () => {
    const capture = createKeyCapture("darwin");
    capture.down(key("F13"));
    capture.down(key("F13"));
    capture.down(key("F13"));
    expect(capture.up(key("F13"))).toEqual({ ok: true, setting: "F13" });
  });

  test("Escape alone cancels", () => {
    expect(press("darwin", key("Escape"))).toEqual({ ok: false, why: "cancel" });
  });

  test("a release with nothing seen down (the press began before the capture) decides nothing", () => {
    const capture = createKeyCapture("darwin");
    expect(capture.up(key("AltRight"))).toBeNull();
  });
});
