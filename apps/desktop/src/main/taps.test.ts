import { describe, expect, test } from "vitest";
import { HOLD_MS, initialTaps, MAX_TAP_MS, parseTap, quietKey, reduceTaps, REPEAT_GAP_MS } from "./taps";
import type { KeyEvent, TapState } from "./taps";

const MAC = { signKey: "RightOption", signToMeKey: "RightOption+RightShift", maxTapMs: MAX_TAP_MS };

/** Feeds the events in order and gives every key that fired. */
function run(events: [tMs: number, key: string, down: boolean][], cfg = MAC): string[] {
  let state: TapState = initialTaps();
  const fired: string[] = [];
  for (const [tMs, key, down] of events) {
    const e: KeyEvent = { tMs, key, down };
    const result = reduceTaps(state, e, cfg);
    state = result.state;
    if (result.fired) fired.push(result.fired);
  }
  return fired;
}

describe("reduceTaps", () => {
  test("the tap is 400 ms at most", () => {
    expect(MAX_TAP_MS).toBe(400);
  });

  test("the sign key down and up within 400 ms, alone, fires sign", () => {
    expect(run([[1000, "RightOption", true], [1150, "RightOption", false]])).toEqual(["sign"]);
    expect(run([[0, "RightOption", true], [400, "RightOption", false]])).toEqual(["sign"]);
  });

  test("the sign key held 600 ms does not fire", () => {
    expect(run([[0, "RightOption", true], [600, "RightOption", false]])).toEqual([]);
  });

  test("a held key's repeats are one tap, timed from the first down", () => {
    expect(run([[0, "RightOption", true], [100, "RightOption", true], [150, "RightOption", true], [200, "RightOption", false]])).toEqual(["sign"]);
    // The repeats do not restart the clock: held 600 ms in all, it does not fire.
    expect(run([[0, "RightOption", true], [300, "RightOption", true], [500, "RightOption", true], [600, "RightOption", false]])).toEqual([]);
  });

  test("a sign key whose key-up was missed does not swallow the next tap", () => {
    // Down at 0, its up never seen (say the screen locked); 12 s later the person taps it.
    expect(run([[0, "RightOption", true], [12_000, "RightOption", true], [12_120, "RightOption", false]])).toEqual(["sign"]);
    // Even 3 s later: no key repeats that slowly, so a down after a silence is a new press.
    expect(run([[0, "RightOption", true], [3_000, "RightOption", true], [3_100, "RightOption", false]])).toEqual(["sign"]);
    expect(REPEAT_GAP_MS).toBeLessThan(3_000);
  });

  test("a key really held for long, with its repeats, is never a tap when let go", () => {
    const events: [number, string, boolean][] = [[0, "F13", true]];
    for (let t = 500; t <= 12_000; t += 33) events.push([t, "F13", true]);
    events.push([12_010, "F13", false]);
    expect(run(events, { ...MAC, signKey: "F13" })).toEqual([]);
  });

  test("a modifier let go after a long hold frees the sign key at once", () => {
    // Left Shift held from 0 (no repeats on a Mac); the sign key tapped at 11 s does nothing; Shift let go, the next tap works.
    expect(run([[0, "Modifier", true], [11_000, "RightOption", true], [11_100, "RightOption", false], [11_500, "Modifier", false], [12_000, "RightOption", true], [12_100, "RightOption", false]])).toEqual(["sign"]);
  });

  test("another key whose key-up was missed is forgotten when that key goes down again", () => {
    expect(run([[0, "Other", true], [5_000, "Other", true], [5_050, "Other", false], [6_000, "RightOption", true], [6_100, "RightOption", false]])).toEqual(["sign"]);
  });

  test("the sign key with a letter pressed in between does not fire (it was used as a modifier)", () => {
    expect(run([[0, "RightOption", true], [50, "Other", true], [90, "Other", false], [150, "RightOption", false]])).toEqual([]);
    // The letter released after the sign key: still not a tap.
    expect(run([[0, "RightOption", true], [50, "Other", true], [120, "RightOption", false], [160, "Other", false]])).toEqual([]);
  });

  test("a click while the sign key is down does not fire either", () => {
    expect(run([[0, "RightOption", true], [50, "Mouse", true], [80, "Mouse", false], [150, "RightOption", false]])).toEqual([]);
  });

  test("the sign key and Right Shift together fire signToMe, and not sign", () => {
    expect(run([[0, "RightOption", true], [40, "RightShift", true], [200, "RightShift", false], [230, "RightOption", false]])).toEqual(["signToMe"]);
    expect(run([[0, "RightShift", true], [40, "RightOption", true], [200, "RightOption", false], [210, "RightShift", false]])).toEqual(["signToMe"]);
  });

  test("the pair held too long fires nothing", () => {
    expect(run([[0, "RightOption", true], [40, "RightShift", true], [600, "RightShift", false], [620, "RightOption", false]])).toEqual([]);
  });

  test("typing with Right Shift alone fires nothing", () => {
    expect(run([[0, "RightShift", true], [30, "Other", true], [60, "Other", false], [90, "RightShift", false]])).toEqual([]);
    expect(run([[0, "RightShift", true], [90, "RightShift", false]])).toEqual([]);
  });

  test("an ordinary key fires nothing, and a tap after it still fires", () => {
    expect(run([[0, "Other", true], [50, "Other", false], [500, "RightOption", true], [600, "RightOption", false]])).toEqual(["sign"]);
  });

  test("two taps in a row fire twice", () => {
    expect(run([[0, "RightOption", true], [100, "RightOption", false], [900, "RightOption", true], [1000, "RightOption", false]])).toEqual(["sign", "sign"]);
  });

  test("a release with no press seen fires nothing", () => {
    expect(run([[0, "RightOption", false]])).toEqual([]);
  });

  test("an ordinary key whose release was missed (the screen locked as it was typed) does not block a tap 3 s later", () => {
    expect(run([[0, "Other", true], [3_000, "RightOption", true], [3_100, "RightOption", false]])).toEqual(["sign"]);
  });

  test("an ordinary key held and repeating still spoils a tap", () => {
    const events: [number, string, boolean][] = [[0, "Other", true]];
    for (let t = 500; t <= 5_000; t += 33) events.push([t, "Other", true]);
    events.push([5_010, "RightOption", true], [5_100, "RightOption", false], [5_200, "Other", false]);
    expect(run(events)).toEqual([]);
  });

  test("a modifier held for 12 s, then the sign key, does not fire (a Mac modifier sends no repeats)", () => {
    expect(run([[0, "Modifier", true], [12_000, "RightOption", true], [12_100, "RightOption", false]])).toEqual([]);
  });

  test("a modifier whose release was missed no longer blocks after 30 s", () => {
    expect(HOLD_MS).toBe(30_000);
    expect(run([[0, "Modifier", true], [30_500, "RightOption", true], [30_600, "RightOption", false]])).toEqual(["sign"]);
    // A tap key that is a modifier, and a mouse button, the same.
    expect(run([[0, "RightShift", true], [29_000, "RightOption", true], [29_100, "RightOption", false]])).toEqual([]);
    expect(run([[0, "RightShift", true], [31_000, "RightOption", true], [31_100, "RightOption", false]])).toEqual(["sign"]);
    expect(run([[0, "Mouse", true], [10_000, "RightOption", true], [10_100, "RightOption", false]])).toEqual([]);
    expect(run([[0, "Mouse", true], [31_000, "RightOption", true], [31_100, "RightOption", false]])).toEqual(["sign"]);
  });

  test("a key let go late, after it was forgotten, changes nothing", () => {
    expect(run([[0, "Other", true], [3_000, "RightOption", true], [3_050, "Other", false], [3_100, "RightOption", false]])).toEqual(["sign"]);
  });

  test("Windows keys: Right Control alone fires sign, with Right Shift signToMe", () => {
    const win = { signKey: "RightControl", signToMeKey: "RightControl+RightShift", maxTapMs: MAX_TAP_MS };
    expect(run([[0, "RightControl", true], [100, "RightControl", false]], win)).toEqual(["sign"]);
    expect(run([[0, "RightControl", true], [20, "RightShift", true], [100, "RightControl", false], [110, "RightShift", false]], win)).toEqual(["signToMe"]);
    expect(run([[0, "RightOption", true], [100, "RightOption", false]], win)).toEqual([]);
  });

  test("an F key can be the sign key", () => {
    const f = { signKey: "F13", signToMeKey: "F14", maxTapMs: MAX_TAP_MS };
    expect(run([[0, "F13", true], [100, "F13", false], [500, "F14", true], [600, "F14", false]], f)).toEqual(["sign", "signToMe"]);
  });

  test("a key setting that is a shortcut, not a tap, never fires here", () => {
    const shortcut = { signKey: "Alt+Shift+S", signToMeKey: "Alt+Shift+A", maxTapMs: MAX_TAP_MS };
    expect(run([[0, "RightOption", true], [100, "RightOption", false]], shortcut)).toEqual([]);
  });

  test("the state holds the keys down and nothing about the keys already released", () => {
    let state = initialTaps();
    for (const [tMs, key, down] of [[0, "Other", true], [20, "Other", false], [40, "RightOption", true]] as const) {
      state = reduceTaps(state, { tMs, key, down }, MAC).state;
    }
    expect(Object.keys(state.down)).toEqual(["RightOption"]);
    expect(JSON.stringify(state)).not.toContain("Other");
  });
});

describe("parseTap", () => {
  test("reads one tap key or a pair joined by +", () => {
    expect(parseTap("RightOption")).toEqual(["RightOption"]);
    expect(parseTap("RightOption+RightShift")).toEqual(["RightOption", "RightShift"]);
    for (const key of ["RightControl", "RightCommand", "RightShift", "F13", "F19"]) expect(parseTap(key)).toEqual([key]);
  });

  test("a shortcut, an unknown key or nothing is not a tap", () => {
    for (const setting of ["Alt+Shift+S", "F12", "F20", "LeftOption", "", "RightOption+", "RightOption+RightOption", "Other", "Mouse"]) {
      expect(parseTap(setting), setting).toBeNull();
    }
  });
});

describe("quietKey", () => {
  /** The state after these events. */
  const after = (events: [tMs: number, key: string, down: boolean][]) => {
    let state: TapState = initialTaps();
    for (const [tMs, key, down] of events) state = reduceTaps(state, { tMs, key, down }, MAC).state;
    return state;
  };

  test("an ordinary key down alone, not seen since: when it went down", () => {
    expect(quietKey(after([[100, "Other", true]]), 1100)).toBe(100);
  });

  test("one that has repeated is held for real: none", () => {
    expect(quietKey(after([[100, "Other", true], [600, "Other", true]]), 1100)).toBeNull();
  });

  test("a modifier, a tap key or a mouse button down, alone or with it: none", () => {
    expect(quietKey(after([[100, "Modifier", true]]), 1100)).toBeNull();
    expect(quietKey(after([[100, "F13", true]]), 1100)).toBeNull();
    expect(quietKey(after([[100, "RightOption", true]]), 1100)).toBeNull();
    expect(quietKey(after([[100, "Other", true], [150, "Modifier", true]]), 1100)).toBeNull();
    expect(quietKey(after([[100, "Other", true], [150, "Mouse", true]]), 1100)).toBeNull();
  });

  test("nothing down, or the key already forgotten: none", () => {
    expect(quietKey(initialTaps(), 0)).toBeNull();
    expect(quietKey(after([[100, "Other", true]]), 100 + REPEAT_GAP_MS + 1)).toBeNull();
  });
});
