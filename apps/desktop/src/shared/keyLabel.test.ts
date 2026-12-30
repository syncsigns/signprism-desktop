import { describe, expect, test } from "vitest";
import { strings } from "@signtype/core";
import { keyLabel } from "./keyLabel";

describe("a key's name, as the first run shows it", () => {
  test("tap keys by their words, F keys as they are", () => {
    expect(keyLabel("RightOption", "darwin")).toBe(strings.keys.RightOption);
    expect(keyLabel("RightControl", "win32")).toBe(strings.keys.RightControl);
    expect(keyLabel("RightOption+RightShift", "darwin")).toBe(`${strings.keys.RightOption}+${strings.keys.RightShift}`);
    expect(keyLabel("F13", "win32")).toBe("F13");
  });

  test("the fallback shortcut: Alt is Option on a Mac", () => {
    expect(keyLabel("Alt+Shift+S", "darwin")).toBe(`${strings.keys.macAlt}+Shift+S`);
    expect(keyLabel("Alt+Shift+S", "win32")).toBe("Alt+Shift+S");
  });

  test("on Windows the keys go by Windows' names: Right Alt, the right Windows key, Win", () => {
    expect(keyLabel("RightOption", "win32")).toBe(strings.keys.winRightAlt);
    expect(keyLabel("RightCommand", "win32")).toBe(strings.keys.winRightWindows);
    expect(keyLabel("Control+Super+D", "win32")).toBe(`Control+${strings.keys.winSuper}+D`);
    expect(keyLabel("Control+Command+D", "darwin")).toBe("Control+Command+D");
  });
});
