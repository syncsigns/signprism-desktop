import { describe, expect, test } from "vitest";
import { MIN_SIGNING_MS } from "@signtype/core/ui";
import { clipCap } from "./takeCap";

describe("clipCap", () => {
  test("with no key, the invitation's seconds, as before: under 3 there is no signing", () => {
    expect(clipCap({ remaining: 12, keyReady: false, refused: false })).toBe(12_000);
    expect(clipCap({ remaining: 2, keyReady: false, refused: false })).toBe(2000);
    expect(clipCap({ remaining: 0, keyReady: false, refused: true })).toBe(0);
    expect(clipCap({ remaining: null, keyReady: false, refused: false })).toBeUndefined();
  });

  test("with a key saved, a clip on our grant is still cut at the seconds our server holds: a read never lifts it", () => {
    // Our server holds what is left, up to 30 seconds: the cap is that, never the 30 a lifted cap would give.
    expect(clipCap({ remaining: 12, keyReady: true, refused: false })).toBe(12_000);
    expect(clipCap({ remaining: 5, keyReady: true, refused: false })).toBe(5000);
    // Under 3 seconds left: 3, the least our server ever grants a live clip, so the tap still opens the camera and our
    // server's refusal hands the clip to the key.
    expect(clipCap({ remaining: 0, keyReady: true, refused: false })).toBe(MIN_SIGNING_MS);
    expect(clipCap({ remaining: 2, keyReady: true, refused: false })).toBe(MIN_SIGNING_MS);
  });

  test("lifted only once our server itself refused the invitation, with a key saved: that clip is on the key", () => {
    expect(clipCap({ remaining: 0, keyReady: true, refused: true })).toBeUndefined();
    expect(clipCap({ remaining: 2, keyReady: true, refused: true })).toBeUndefined();
  });
});
