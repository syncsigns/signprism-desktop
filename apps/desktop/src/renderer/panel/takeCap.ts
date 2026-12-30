// The cap the panel gives each clip as it starts, from the invitation's seconds as the main process knows them: from a
// read made with nothing of the invitation's open, never one made during a clip. A clip keeps the cap it started with
// (core never shortens a running one). With a person's own Sign-Speak
// key saved, a clip still on the invitation is never given more than our server holds for it: it is lifted only once
// our server itself has refused this invitation (its live grant or a recording), when the clip goes on the key from its
// start. A read of the time left never lifts it.
import { MIN_SIGNING_MS } from "@signtype/core/ui";

export interface CapFacts {
  /**
   * The invitation's seconds left, from the main process (ConnectionInfo.timeLeft): read with nothing of its own open.
   * Null with no limit (own keys), and before any such read: the clip then has the 30-second limit, and our server's
   * own refusal judges it.
   */
  remaining: number | null;
  /** A Sign-Speak key is saved and readable: the main process moves to it when our server refuses the invitation. */
  keyReady: boolean;
  /** Our server refused this invitation (allowance_spent or invitation_needed), as its answer said: never from a read. */
  refused: boolean;
}

/**
 * The cap in ms, or undefined for none (30 seconds). With a key saved and fewer than 3 seconds left, the cap is 3
 * seconds, so the tap still opens the camera: our server then refuses the live session (it grants none under 3
 * seconds), and the key takes the clip, its cap lifted. Without the floor, the person's tap would open nothing. It
 * never gives a clip on our live grant more than our server holds: a grant comes only with 3 seconds or more left, and
 * holds what is left up to 30 (unless another device used the seconds since the read, as with no key). A recording our
 * server cannot cover it refuses, and the key takes that over (the held recording, sent once more).
 */
export function clipCap(f: CapFacts): number | undefined {
  if (f.remaining === null) return undefined;
  if (!f.keyReady) return f.remaining * 1000;
  if (f.refused) return undefined;
  return Math.max(f.remaining * 1000, MIN_SIGNING_MS);
}
