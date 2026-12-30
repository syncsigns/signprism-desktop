// When the signer's hands rise to sign, and when they come to rest. Pure: frames in, state out.

/** One look at the camera: the height of each wrist seen, 0 at the top of the frame and 1 at the bottom. */
export interface HandFrame {
  tMs: number;
  hands: { wristY: number }[];
  /** The tracker could not look: no frame yet, an error, or closed. No hands, but not because none were there. */
  unusable?: true;
}

/**
 * A hand is up when its wrist is above `upY` (a smaller y). `riseMs` up starts signing; `restMs` with no hand up
 * ends it; `noHandsHintMs` of waiting shows the hint to tap the key instead.
 *
 * Set once from the saved takes on 2026-12-16, from 0.8 and 900 ms. With
 * the camera close or below the face, signing happens at the bottom of the frame (wrists as low as 1.05 in one take),
 * so 0.8 ended that take early. 1.1 counts any hand in view whose wrist is not far below the edge: the hands are at
 * rest when they leave the picture. The same take dropped its hands out of view
 * for 1.1 to 1.3 seconds three times in mid-message, so 900 ms also ended it early.
 */
export const HAND_DEFAULTS = { upY: 1.1, riseMs: 150, restMs: 1500, noHandsHintMs: 5000 };
export type HandSettings = typeof HAND_DEFAULTS;

export interface HandActivity {
  phase: "waiting" | "signing" | "rested";
  /**
   * The first frame of the hand going up that started signing. Null while signing when the hands were already up at
   * the first frame seen: they rose before the tracker first looked (its files still loading), and when is not known.
   */
  riseAtMs: number | null;
  /** The first frame of the hands being down that ended signing. */
  restAtMs: number | null;
  /** True after `noHandsHintMs` of waiting. */
  hint: boolean;
  /** The first frame seen. */
  startMs: number | null;
  /** While waiting, the first frame of the hand being up now; while signing, of the hands being down now. */
  sinceMs: number | null;
  /**
   * The hands are known to be down: seen with no hand up, without a break, for as long as the tracker was blind (from
   * `cameraAtMs` to the first frame seen), never less than riseMs nor more than restMs. A rise from then on is seen as
   * it happens; before, when the hands rose is not known (riseAtMs null).
   */
  downSeen: boolean;
  /** While waiting and the hands are not yet known to be down, the first frame of their being down now. */
  downSinceMs: number | null;
  /** When the camera started, on the frames' clock; null when not known (the tracker counts as never blind). */
  cameraAtMs: number | null;
}

export const initialHandActivity: HandActivity = { phase: "waiting", riseAtMs: null, restAtMs: null, hint: false, startMs: null, sinceMs: null, downSeen: false, downSinceMs: null, cameraAtMs: null };

export function reduceHandActivity(s: HandActivity, f: HandFrame, cfg: HandSettings = HAND_DEFAULTS): HandActivity {
  if (s.phase === "rested") return s;
  const up = f.hands.some((h) => h.wristY < cfg.upY);
  const startMs = s.startMs ?? f.tMs;

  if (s.phase === "waiting") {
    const hint = f.tMs - startMs >= cfg.noHandsHintMs;
    if (!up) {
      if (s.downSeen) return { ...s, startMs, sinceMs: null, hint };
      const downSinceMs = s.downSinceMs ?? f.tMs;
      const blindMs = s.cameraAtMs === null ? 0 : startMs - s.cameraAtMs;
      const downSeen = f.tMs - downSinceMs >= Math.min(cfg.restMs, Math.max(cfg.riseMs, blindMs));
      return { ...s, startMs, sinceMs: null, downSeen, downSinceMs: downSeen ? null : downSinceMs, hint };
    }
    const sinceMs = s.sinceMs ?? f.tMs;
    if (f.tMs - sinceMs >= cfg.riseMs) return { ...s, startMs, phase: "signing", riseAtMs: s.downSeen ? sinceMs : null, sinceMs: null, downSinceMs: null, hint: false };
    return { ...s, startMs, sinceMs, downSinceMs: null };
  }

  // Signing. Hands held up, however still, never end it.
  if (up) return { ...s, sinceMs: null };
  const sinceMs = s.sinceMs ?? f.tMs;
  if (f.tMs - sinceMs >= cfg.restMs) return { ...s, phase: "rested", restAtMs: sinceMs, sinceMs: null };
  return { ...s, sinceMs };
}
