import { expect, test } from "vitest";
import { dearerTier, milliCredits, RATES, TIERS } from "./rates";
import { SIGNSPEAK } from "./settings";

test("a 10-second take on glance costs 84 thousandths of a credit; 10 seconds live on glance cost 167", () => {
  expect(milliCredits("recognize", "iris.5.glance", 10)).toBe(84);
  expect(milliCredits("realtime", "iris.5.glance", 10)).toBe(167);
});

test("the rate card of 2026-12-16, in credits a minute", () => {
  expect(RATES).toEqual({
    recognize: { "iris.5.glimpse": 0.2, "iris.5.glance": 0.5, "iris.5.view": 0.8, "iris.5.gaze": 1.2 },
    realtime: { "iris.5.glimpse": 0.3, "iris.5.glance": 1, "iris.5.view": 1.6, "iris.5.gaze": 2.4 },
    produce: 1.6,
  });
  expect(TIERS).toEqual(["iris.5.glimpse", "iris.5.glance", "iris.5.view", "iris.5.gaze"]);
});

test("rounds up to a whole thousandth, and never up from a float's dust", () => {
  expect(milliCredits("produce", null, 10)).toBe(267);
  expect(milliCredits("recognize", "iris.5.glance", 60)).toBe(500);
  expect(milliCredits("recognize", "iris.5.glance", 10.2)).toBe(85);
  expect(milliCredits("recognize", "iris.5.glimpse", 0.001)).toBe(1);
  expect(milliCredits("recognize", "iris.5.glance", 0)).toBe(0);
});

test("a recognition or live call needs a tier, and seconds must be a real length", () => {
  expect(() => milliCredits("recognize", null, 10)).toThrow(/tier/);
  expect(() => milliCredits("realtime", null, 10)).toThrow(/tier/);
  expect(() => milliCredits("recognize", "iris.5.glance", -1)).toThrow(/seconds/);
  expect(() => milliCredits("recognize", "iris.5.glance", Number.NaN)).toThrow(/seconds/);
});

test("a live call with two models is billed at the dearer one", () => {
  expect(dearerTier("iris.5.glance", "iris.5.glimpse")).toBe("iris.5.glance");
  expect(dearerTier("iris.5.glimpse", "iris.5.view")).toBe("iris.5.view");
  expect(dearerTier("iris.5.glance", null)).toBe("iris.5.glance");
});

test("SIGNSPEAK holds what was measured on 2026-12-16", () => {
  expect(SIGNSPEAK).toEqual({
    tier: "iris.5.glance", realtimeTier: "iris.5.glance", interimTier: null,
    mimeType: "video/mp4", bitsPerSecond: 1_000_000, cutTail: false, handsEndTakes: false, live: true,
  });
});
