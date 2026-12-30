// Estimated credits per minute of input, based on the December 16, 2026 rate card.
// These estimates ignore promotional pricing. Check your account for actual charges.
import type { Tier } from "../types";

export const TIERS: readonly Tier[] = ["iris.5.glimpse", "iris.5.glance", "iris.5.view", "iris.5.gaze"];

export const RATES = {
  recognize: { "iris.5.glimpse": 0.2, "iris.5.glance": 0.5, "iris.5.view": 0.8, "iris.5.gaze": 1.2 },
  realtime: { "iris.5.glimpse": 0.3, "iris.5.glance": 1, "iris.5.view": 1.6, "iris.5.gaze": 2.4 },
  produce: 1.6,
} as const satisfies { recognize: Record<Tier, number>; realtime: Record<Tier, number>; produce: number };

export type CallKind = "recognize" | "realtime" | "produce";

/** A live call whose interim model differs from its final one is billed at the dearer of the two. */
export function dearerTier(tier: Tier, interim: Tier | null): Tier {
  return interim !== null && RATES.realtime[interim] > RATES.realtime[tier] ? interim : tier;
}

/** Thousandths of a credit for `seconds` of input, rounded up to a whole thousandth. */
export function milliCredits(kind: CallKind, tier: Tier | null, seconds: number): number {
  if (!Number.isFinite(seconds) || seconds < 0) throw new RangeError("seconds must be a length of 0 or more");
  let perMinute: number;
  if (kind === "produce") perMinute = RATES.produce;
  else if (tier === null) throw new RangeError(`a ${kind} call needs a tier`);
  else perMinute = RATES[kind][tier];
  // Whole thousandths a minute times seconds; the small allowance keeps float dust (85.00000000000001) from rounding up.
  return Math.max(0, Math.ceil((Math.round(perMinute * 1000) * seconds) / 60 - 1e-9));
}
