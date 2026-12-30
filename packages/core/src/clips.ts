// Signed clips accompany the notice, setup steps, and review choices.
// The site serves them to people with a valid invitation at
// {site}/api/clips/{id}; they are not in this repo. Until a file is there, or with no invitation, the text stands alone;
// no part of the app waits for one.

/** The seven, in the order a person meets them. A file's name is its id and ".mp4". */
export const CLIP_IDS = ["notice", "how-1", "how-2", "how-3", "after-type", "after-unsure", "after-check"] as const;
export type ClipId = (typeof CLIP_IDS)[number];

export const isClipId = (value: unknown): value is ClipId => typeof value === "string" && (CLIP_IDS as readonly string[]).includes(value);

/** The path of a clip on the site: not a file's name, so nothing on the site is a clip to anyone who is not invited. */
export const clipPath = (id: ClipId) => `/api/clips/${id}`;

/**
 * Largest a clip may be, in bytes. A Vercel Function's answer is documented as at most 4.5 MB (a streamed answer is said
 * to be free of it, which is not tried on the live site yet), so a file stays under that whichever way it is sent. A
 * bigger file is not one of ours: the site does not give it and the app does not play it.
 */
export const MAX_CLIP_BYTES = 4_000_000;

/** How long a missing clip is not asked for again in one run. */
export const MISSING_FOR_MS = 60_000;

/** Gets a clip as a file, or null when there is none to play. Never throws. */
export type ClipSource = (id: ClipId) => Promise<Blob | null>;

export interface ClipSourceOptions {
  /** The site's address ("" for the page's own site). */
  base: string;
  /**
   * What proves the person's invitation, as headers: the desktop app's own token, the same one it sends for everything
   * else. Null (or none to give) means no invitation: no request is made at all and the words stand alone. Never a
   * person's own Sign-Speak or model key. Without this option the page's own cookie goes with the request (a browser's
   * invitation), and nothing else.
   */
  proof?: () => Record<string, string> | null;
  fetch?: typeof fetch;
  now?: () => number;
}

/**
 * A source that asks the site for the clip with a plain request carrying the invitation's proof and no referrer. A clip
 * that is there is kept for the run; one that is not is asked for again after a minute, so a file put up while the app
 * is open shows the next time.
 */
export function createClipSource({ base, proof, fetch: doFetch = globalThis.fetch?.bind(globalThis), now = Date.now }: ClipSourceOptions): ClipSource {
  const found = new Map<ClipId, Promise<Blob>>();
  const missing = new Map<ClipId, number>();
  const root = base.replace(/\/+$/, "");
  return async (id) => {
    if (!isClipId(id) || !doFetch) return null;
    // No invitation, no request: the site is not asked for anything it would only refuse.
    const headers = proof ? proof() : {};
    if (!headers) return null;
    const known = found.get(id);
    if (known) return known;
    const lost = missing.get(id);
    if (lost !== undefined && now() - lost < MISSING_FOR_MS) return null;
    const asked = (async (): Promise<Blob> => {
      const reply = await doFetch(`${root}${clipPath(id)}`, { method: "GET", credentials: proof ? "omit" : "same-origin", referrerPolicy: "no-referrer", headers });
      if (!reply.ok) throw new Error("no clip");
      const type = reply.headers.get("content-type") ?? "";
      if (!/^video\/mp4\b/i.test(type)) throw new Error("not a clip");
      const declared = Number(reply.headers.get("content-length") ?? 0);
      if (declared > MAX_CLIP_BYTES) throw new Error("too big");
      const blob = await reply.blob();
      if (blob.size === 0 || blob.size > MAX_CLIP_BYTES) throw new Error("not a clip");
      return new Blob([blob], { type: "video/mp4" });
    })();
    found.set(id, asked);
    try {
      return await asked;
    } catch {
      found.delete(id);
      missing.set(id, now());
      return null;
    }
  };
}
