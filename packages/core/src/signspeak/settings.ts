// How the app sends signing to Sign-Speak. Set from the measurements of 2026-12-16 unless a line says otherwise.
import type { Tier } from "../types";

export interface SignSpeakSettings {
  /** The model a recorded take is sent to. */
  tier: Tier;
  /** The model that makes the final text of a live session. */
  realtimeTier: Tier;
  /** The model that makes the text shown while the signer is still signing; null uses `realtimeTier` for it too. */
  interimTier: Tier | null;
  /** What the recorder asks the browser for. */
  mimeType: string;
  bitsPerSecond: number;
  /** Whether the last moments of a recording are trimmed before sending. */
  cutTail: boolean;
  /** Whether the hands coming to rest end a take. */
  handsEndTakes: boolean;
  /** Whether English forms while the signer signs (settled by the live measurement). */
  live: boolean;
}

/**
 * The most a recorded take may weigh, in bytes. The server refuses more (its own copy of this number is checked
 * against this one in its tests): with the form around it, the request must stay under Vercel's 4.5 MB.
 * In Chromium on 2026-12-16, 30 s of a saved signing take played as the camera made 3.1 to 3.8 MB as MP4 at
 * bitsPerSecond; busy made-up frames made 5.1 to 8.4 MB at 1, 0.75 and 0.5 Mb/s alike, as the encoder held its own
 * quality. A lower rate would not keep a take under this, so the recorder checks the size itself.
 */
export const MAX_TAKE_BYTES = 4_300_000;

export const SIGNSPEAK: SignSpeakSettings = {
  tier: "iris.5.glance",
  realtimeTier: "iris.5.glance",
  // A lighter interim model showed no clear gain at the same price: a live call is billed at the dearer model.
  interimTier: null,
  // Provisional: H.264 kept a sentence VP9 lost, in two tries each.
  mimeType: "video/mp4",
  // Target 1 Mbps to keep recorded clips within the upload limit. Live sessions use a separate encoder.
  bitsPerSecond: 1_000_000,
  cutTail: false,
  // Hands at rest can resemble signing. End the clip on a tap or at the 30-second cap.
  handsEndTakes: false,
  live: true,
};
