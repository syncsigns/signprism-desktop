// The page's backend: every request goes to the main process, which holds the backend and its token or keys. The page
// sends a take's bytes, English and the live call's offer and candidates; it never sees a key, a token or an address.
import { BackendError, MAX_TAKE_BYTES } from "@signtype/core";
import type { Backend, LiveCallAnswer, SpokenOutcome, Take, VideoMessage } from "@signtype/core";
import type { BackendReply } from "../../main/backendHost";

export type HostCall = (method: string, args: unknown[]) => Promise<BackendReply>;

export function createIpcBackend(call: HostCall): Backend {
  async function ask<T>(method: string, ...args: unknown[]): Promise<T> {
    let r: BackendReply;
    try {
      r = await call(method, args);
    } catch {
      throw new BackendError("upstream", "The app did not answer.");
    }
    if (r.ok) return r.value as T;
    const e = new BackendError(r.code, "Refused by the backend.");
    e.unbilled = r.unbilled;
    throw e;
  }
  const notHere = async (): Promise<never> => {
    throw new BackendError("upstream", "Not offered in the desktop app yet.");
  };

  /** A take as the main process takes it: its bytes, refused here (unbilled) past the cap. */
  async function clip(take: Take) {
    if (take.blob.size > MAX_TAKE_BYTES) {
      const e = new BackendError("take_too_large", "The take is larger than a take may be.");
      e.unbilled = true;
      throw e;
    }
    return { id: take.id, mimeType: take.mimeType, durationMs: take.durationMs, bytes: new Uint8Array(await take.blob.arrayBuffer()) };
  }

  return {
    allowance: () => ask("allowance"),
    async translate(take, opts) {
      return ask("translate", await clip(take), { hint: opts.hint });
    },
    shape: (input) => ask("shape", input),
    translateTo: (input) => ask("translateTo", { english: input.english, language: input.language, names: input.names, withBack: input.withBack }),
    translateBack: (input) => ask("translateBack", { text: input.text, language: input.language }),
    prepare: (input) => ask("prepare", input),
    summarize: (text) => ask("summarize", text),
    // Main sends it only while corrections are on (Privacy).
    feedback: (correction) => ask("feedback", correction),
    signEnglish: notHere,
    // The clips go to the video host from the main process, which keeps them going while the panel is down; the
    // page gets the link. Links are deleted from settings (the main process), not from here.
    // With a voice: the server makes the spoken version after the link; how it went is asked for apart, for the done
    // panel, and is "failed" on any trouble.
    // What the link leaves out (Message mix) goes only when something is: without video, no clip is read or sent.
    async createVideoMessage({ takes, english, voiceId, leftOut }) {
      const clips = await Promise.all(takes.map(async ({ take, phrases }) => ({ ...(await clip(take)), phrases })));
      const parts = leftOut && (leftOut.video === false || leftOut.text === false) ? { leftOut: { ...(leftOut.video === false ? { video: false } : {}), ...(leftOut.text === false ? { text: false } : {}) } } : {};
      const made = await ask<VideoMessage>("createVideoMessage", { english, takes: clips, ...(voiceId ? { voiceId } : {}), ...parts });
      return voiceId ? { ...made, spoken: ask<SpokenOutcome>("spoken", made.id).catch((): SpokenOutcome => "failed") } : made;
    },
    deleteVideoMessage: notHere,
    openLive: (input) => ask("openLive", { takeId: input.takeId }),
    // On "started", the seconds our server reserved for the take, the most it may run; nothing else is passed on.
    async markLive(input) {
      try {
        const marked = await ask<{ ok?: unknown; reservedSeconds?: unknown }>("markLive", input);
        if (marked?.ok !== true) return { ok: false };
        const reserved = marked.reservedSeconds;
        if (reserved === undefined) return { ok: true };
        if (typeof reserved !== "number" || !Number.isFinite(reserved) || reserved <= 0) return { ok: false };
        return { ok: true, reservedSeconds: reserved };
      } catch {
        return { ok: false };
      }
    },
    async liveCall(grant, request) {
      try {
        return await ask<LiveCallAnswer>("liveCall", grant.liveId, request);
      } catch {
        return { ok: false, why: "failed" };
      }
    },
  };
}
