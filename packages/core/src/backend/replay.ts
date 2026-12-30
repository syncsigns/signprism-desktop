// A backend that plays back saved answers and calls nothing: for tests, the panels' harness, and development.
import { BackendError } from "../errors";
import { missingIn } from "../shape/language";
import { unshaped } from "../shape/shape";
import type { ErrorCode } from "../errors";
import type { Backend, Shaped, Translation } from "../types";

export interface ReplayFixture {
  translation: Translation;
  /** What shaping gives for this take; without it, the take's English as translated. */
  shaped?: Shaped;
  /** Translate fails with this code instead. */
  error?: ErrorCode;
}

export interface ReplayOptions {
  /** How long each answer takes, in milliseconds. */
  delayMs?: { translate?: number; shape?: number; language?: number };
  /**
   * What each other language gives, by its code: the result, and its translation back. A language not here fails, as
   * it does on a server with no model.
   */
  languages?: Partial<Record<string, { text: string; back: string | null }>>;
}

const wait = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Each translate gives the next fixture, in turn, with the take's own id; shaping gives the shaped text of the fixture
 * last translated, if it has one.
 */
export function createReplayBackend(fixtures: ReplayFixture[], opts: ReplayOptions = {}): Backend {
  if (fixtures.length === 0) throw new Error("createReplayBackend needs at least one fixture");
  let next = 0;
  let last: ReplayFixture | null = null;
  return {
    async allowance() {
      return { remainingSeconds: null, avatarAvailable: false, videoMessages: false };
    },
    async translate(take) {
      const fixture = fixtures[next++ % fixtures.length]!;
      await wait(opts.delayMs?.translate);
      if (fixture.error) throw new BackendError(fixture.error, "replay");
      last = fixture;
      return { ...fixture.translation, takeId: take.id };
    },
    async shape(input) {
      await wait(opts.delayMs?.shape);
      return input.preset !== "exact" && last?.shaped ? last.shaped : unshaped(input);
    },
    async translateTo({ english, language, names, withBack }) {
      await wait(opts.delayMs?.language);
      const made = opts.languages?.[language];
      return made ? { text: made.text, back: withBack ? made.back : null, missing: missingIn(english, made.text, names) } : null;
    },
    async translateBack({ text, language }) {
      await wait(opts.delayMs?.language);
      const made = opts.languages?.[language];
      return made && made.text === text ? made.back : null;
    },
    async prepare() {
      return { question: null, subject: null };
    },
    async signEnglish() {
      throw new BackendError("upstream", "replay has no signed clips");
    },
    async summarize(text) {
      return text;
    },
    async createVideoMessage() {
      throw new BackendError("upstream", "replay makes no video messages");
    },
    async deleteVideoMessage() {
      return { videoRemoved: true };
    },
    // The saved example's segments are not the person's: nothing is posted.
    async feedback() {},
    async openLive() {
      return null;
    },
    async markLive() {
      return { ok: false };
    },
    async liveCall() {
      return { ok: false, why: "gone" };
    },
  };
}
