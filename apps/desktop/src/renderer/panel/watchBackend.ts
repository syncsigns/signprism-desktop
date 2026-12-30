// What the panel learns from the backend's answers, as they pass: our server in practice (from the allowance, and from
// each take's English, which our server marks), the time left, whether video messages are made, and an invitation
// refused or used up. Each is told before the answer goes on to the session, so the panel never shows practice English
// without its note. Each answer sets the truth both ways: a good one, with time left, says the invitation has not
// ended, whatever was known before.
import { BackendError } from "@signtype/core";
import type { Backend } from "@signtype/core";

export type { Ended } from "../../main/connection";
import type { Ended } from "../../main/connection";

export interface Watch {
  practice(yes: boolean): void;
  /** The time left a read said. The desktop panel takes its caps from the main process instead (quiet reads only). */
  remaining?(seconds: number): void;
  /** The invitation has ended, its time is used up, or (null) it is good. */
  ended(why: Ended | null): void;
  /** Our server makes video messages now (it has a video host and is not in practice), as the allowance says. */
  videoMessages?(yes: boolean): void;
  voicemail?(yes: boolean): void;
  /** The voices a video message's spoken version may be in, for this invitation, as the allowance says: often none. */
  spokenVoices?(ids: string[]): void;
  /** The most characters one spoken version may be, as the allowance says; null when it does not (an older server). */
  spokenLongest?(most: number | null): void;
  /** Our server refused a request for the invitation's time or access: told only from a refusal, never from a read. */
  refused?(why: Ended): void;
}

const endedBy = (e: unknown): Ended | null =>
  e instanceof BackendError ? (e.code === "invitation_needed" ? "ended" : e.code === "allowance_spent" ? "spent" : null) : null;

export function watchBackend(inner: Backend, watch: Watch): Backend {
  function seen<A extends unknown[], T>(fn: (...args: A) => Promise<T>, after?: (value: T) => void) {
    return async (...args: A): Promise<T> => {
      try {
        const value = await fn(...args);
        after?.(value);
        return value;
      } catch (e) {
        const why = endedBy(e);
        if (why) {
          watch.refused?.(why);
          watch.ended(why);
        }
        throw e;
      }
    };
  }
  return {
    ...inner,
    allowance: seen(inner.allowance.bind(inner), (a) => {
      watch.practice(a.practice === true);
      watch.videoMessages?.(a.videoMessages === true);
      watch.voicemail?.(a.videoMessages === true && a.voicemail === true && !a.practice);
      watch.spokenVoices?.(a.videoMessages === true ? (a.spokenVoices ?? []) : []);
      watch.spokenLongest?.(a.spokenLongest ?? null);
      if (a.remainingSeconds !== null) watch.remaining?.(a.remainingSeconds);
      // Time left says the invitation is good. A read of 0 by itself says nothing: during a live clip it is short by
      // what our server holds for it. Whether it is used up is the main process's to judge (with nothing open), and
      // it tells the panel.
      if (a.remainingSeconds === null || a.remainingSeconds > 0) watch.ended(null);
    }),
    translate: seen(inner.translate.bind(inner), (t) => {
      if (t.practice === true) watch.practice(true);
      watch.ended(null);
    }),
    openLive: seen(inner.openLive.bind(inner)),
    shape: seen(inner.shape.bind(inner)),
    translateTo: seen(inner.translateTo.bind(inner)),
    translateBack: seen(inner.translateBack.bind(inner)),
    prepare: seen(inner.prepare.bind(inner)),
  };
}
