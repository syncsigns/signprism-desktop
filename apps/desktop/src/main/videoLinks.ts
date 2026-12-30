// The person's video messages, in the main process: the ones made in this run, with their clips still on the way to
// the video host (nodePut, videoPut.ts), and the invitation's others as our server lists them. Settings shows them
// and deletes them; the tray says how far a clip has got; Quit asks first while one is on its way. A link's address is
// handed out only by its id, for a link in the list: no page can make this process copy or open an address of its own.
// Every link kept, typed, copied or opened is from our server's own address: one from anywhere else (a mistaken answer)
// is never kept, and its clips are stopped.
import { firstWords, isVoiceId, mergeLinks, normalizePhone, removeLink, spokenMayRetry } from "@signtype/core";
import type { LeftOut, ListedMessage, SpokenOutcome, SpokenState, UploadStatus, VideoMessage, VoicemailSent, VoicemailStatus } from "@signtype/core";

/** What our server does with the invitation's video messages: list them, delete one, and add a spoken version again. */
export interface VideoAccess {
  /** Null when the list could not be read. */
  list(): Promise<ListedMessage[] | null>;
  remove(id: string): Promise<{ videoRemoved: boolean }>;
  /** Never throws. Absent where there are no spoken versions. */
  addSpoken?(id: string, voiceId: string): Promise<SpokenOutcome>;
  /** The voices this invitation is offered for spoken versions (its allowance's, as the panel offers them). */
  voices?(): Promise<string[]>;
  /** Voicemails of a message's spoken version. */
  voicemail?: {
    /** Whether our server offers them to this invitation now (its allowance); a throw (an ended invitation) is no. */
    offered(): Promise<boolean>;
    /** Never throws. */
    leave(id: string, input: { phone: string; videophone: string | null }): Promise<VoicemailSent>;
    /** Never throws; null when it could not be asked. */
    status(id: string, voicemailId: string): Promise<VoicemailStatus | null>;
  };
}

/** A row as settings shows it: as listed, with its upload's progress when it was made in this run. */
export interface VideoLinkView extends ListedMessage {
  upload: { status: UploadStatus; percent: number } | null;
  /** Add a spoken version can be offered again: it could not be made, and a voice is remembered. */
  canAddSpoken: boolean;
  /** Leave it as a voicemail can be offered: our server offers voicemails, and its spoken version is made. */
  canVoicemail: boolean;
  /** Its whole English, only where `canVoicemail`: what the voicemail carries. */
  english?: string;
  /** Save audio file (and on a Mac, Share audio file) can be offered: its spoken version is made (Message mix). */
  canSave: boolean;
}

/** The tray's line: how far the clips on their way have got, or that one did not finish. */
export type VideoTrayLine = { kind: "sending"; percent: number } | { kind: "failed" } | null;

const STATES = new Set<ListedMessage["state"]>(["waiting", "ready", "some_failed", "failed"]);
const SPOKEN = new Set<SpokenState>(["making", "added", "spent", "too_long", "failed"]);
/** A row's spoken version state, when it is one this app knows; null otherwise (none asked for, or a newer server's). */
const spokenOfRow = (v: unknown): SpokenState | null => (SPOKEN.has(v as SpokenState) ? (v as SpokenState) : null);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The longest English a message holds (our server's limit). */
const MAX_ENGLISH = 4_000;
/** A row's whole English, kept only with its spoken version made (for a voicemail); an older server sends none. */
const englishOfRow = (english: unknown, spoken: SpokenState | null): { english?: string } =>
  spoken === "added" && typeof english === "string" && english.length <= MAX_ENGLISH ? { english } : {};
/** A row's voice, for trying its spoken version again: only a voice's id this app knows. */
const voiceOfRow = (voiceId: unknown): { voiceId?: string } => (isVoiceId(voiceId) ? { voiceId } : {});
/** What a row's link leaves out, as the server named it: only an exact `false` counts. */
const partsOfRow = (video: unknown, text: unknown): LeftOut => ({ ...(video === false ? { video: false as const } : {}), ...(text === false ? { text: false as const } : {}) });
const isRow = (v: unknown): v is ListedMessage => {
  if (typeof v !== "object" || v === null) return false;
  const r = v as Record<string, unknown>;
  return (
    typeof r.id === "string" && UUID.test(r.id) && typeof r.url === "string" && /^https?:\/\/[^\s]+$/.test(r.url) && typeof r.createdAt === "string" &&
    typeof r.start === "string" && STATES.has(r.state as ListedMessage["state"])
  );
};

/** The invitation's video messages from our server (GET /api/messages), by its token; null when they cannot be read. */
export async function listMessages(fetcher: typeof fetch, baseUrl: string, token: string): Promise<ListedMessage[] | null> {
  try {
    const answer = await fetcher(`${baseUrl.replace(/\/$/, "")}/api/messages`, { headers: { Authorization: `Bearer ${token}` }, credentials: "omit", cache: "no-store" });
    if (!answer.ok) return null;
    const body = (await answer.json()) as { messages?: unknown };
    return Array.isArray(body.messages)
      ? body.messages.filter(isRow).map(({ id, url, createdAt, start, state, spoken, english, video, text, voiceId }) => {
          const known = spokenOfRow(spoken);
          // What the link leaves out (Message mix): named by the server only when left out; an older one names none.
          return { id, url, createdAt, start, state, spoken: known, ...englishOfRow(english, known), ...partsOfRow(video, text), ...voiceOfRow(voiceId) };
        })
      : null;
  } catch {
    return null;
  }
}

interface Made extends ListedMessage {
  uploads: NonNullable<VideoMessage["uploads"]> | null;
}

/** After a failed ask for the list, the server is left this long before the next (each video step must not ask it). */
export const LIST_CALM_MS = 10_000;

const originOf = (url: string): string | null => {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
};

const percentOf = (sent: number, total: number) => (total > 0 ? Math.floor((sent / total) * 100) : 0);
const busy = (status: UploadStatus | undefined) => status === "sending" || status === "retrying";

export function createVideoLinks(d: {
  /** Our server's own address (its origin, e.g. https://signtype.app); null with none. */
  origin(): string | null;
  /** Our server for the invitation on this computer; null with none. */
  access(): VideoAccess | null;
  /**
   * Something the list or the tray shows has changed. `fresh`: the server's list has changed too (a message made), so
   * the page asks it again; a video moving along or a delete changes nothing there.
   */
  changed(fresh: boolean): void;
  /** How a spoken version made in this process went, for a link's address (the note says it while it is up). */
  onSpoken?(url: string, outcome: SpokenOutcome): void;
  /** The voice remembered for spoken versions; null with none (then none is asked for again). */
  voice?(): string | null;
  now?: () => Date;
  wait?: (ms: number) => Promise<void>;
}) {
  const now = d.now ?? (() => new Date());
  let generation = 0;
  const finishing = new Set<NonNullable<Made["uploads"]>>();
  /** Made under the current invitation, newest first. */
  let made: Made[] = [];
  /** The rows the server last listed (for their addresses, and for a list not asked for again); null before any. */
  let listed: ListedMessage[] | null = null;
  /** Whether the last ask for the list was answered. */
  let loaded = false;
  /** The ask for the list under way: one at a time. */
  let asking: Promise<void> | null = null;
  /** When the last ask failed: the next waits LIST_CALM_MS after it. */
  let failedAt = -Infinity;
  /** Whether our server offered voicemails at the last ask for the list. */
  let voicemailOn = false;
  /** The voices offered to the invitation at the last ask for the list; null when not known. */
  let voicesOn: string[] | null = null;
  /** A link from our server's own address; any other is never kept, typed, copied or opened. */
  const ours = (url: string) => {
    const origin = d.origin();
    return origin !== null && originOf(url) === origin;
  };

  /** Spoken versions this process asked for, by message: being made, then how it went. Over the server's list. */
  const spokenNow = new Map<string, SpokenState>();
  /** Follows a spoken version being made here; it never holds the send, the panel or Quit. */
  const follow = (id: string, url: string, spoken: Promise<SpokenOutcome>) => {
    const started = generation;
    spokenNow.set(id, "making");
    void spoken
      .catch((): SpokenOutcome => "failed")
      .then((outcome) => {
        if (started !== generation) return;
        spokenNow.set(id, outcome);
        d.changed(false);
        d.onSpoken?.(url, outcome);
      });
  };

  /**
   * A row's English when Leave it as a voicemail can be offered on it: a row in the list from our server's own address,
   * its spoken version made, its English known, and voicemails offered by our server at the last ask. Null otherwise.
   */
  const voicemailEnglish = (id: string, access: VideoAccess | null): string | null => {
    if (!access?.voicemail || !voicemailOn) return null;
    const own = made.find((m) => m.id === id);
    const row = own ?? listed?.find((m) => m.id === id);
    if (!row || !ours(row.url)) return null;
    const spoken = spokenNow.get(id) ?? listed?.find((m) => m.id === id)?.spoken ?? null;
    if (spoken !== "added") return null;
    return own?.english ?? listed?.find((m) => m.id === id)?.english ?? null;
  };

  const uploadOf = (m: Made): VideoLinkView["upload"] => {
    const p = m.uploads?.current();
    return p && p.status !== "canceled" ? { status: p.status, percent: percentOf(p.sentBytes, p.totalBytes) } : null;
  };

  return {
    /** A new invitation must never inherit links, voices or responses from the previous one. */
    reset() {
      generation++;
      for (const { uploads } of made) {
        if (!uploads || !busy(uploads.current().status)) continue;
        finishing.add(uploads);
        const stop = uploads.subscribe((p) => {
          if (busy(p.status)) return;
          finishing.delete(uploads);
          stop();
        });
      }
      made = [];
      listed = null;
      loaded = false;
      asking = null;
      failedAt = -Infinity;
      voicemailOn = false;
      voicesOn = null;
      spokenNow.clear();
      d.changed(false);
    },

    /**
     * A message link just made: kept at the top, and its upload watched. `leftOut` (Message mix): what it leaves out;
     * without video there is no clip, and nothing to get ready.
     */
    add(message: VideoMessage, english: string, leftOut: LeftOut = {}) {
      if (!ours(message.url)) {
        // A mistaken answer: its clips do not go, and its link is not handed on.
        message.uploads?.cancel();
        throw new Error("a link from another address than our server's");
      }
      const video = leftOut.video !== false;
      const m: Made = { id: message.id, url: message.url, createdAt: now().toISOString(), start: firstWords(english), english, state: video ? "waiting" : "ready", uploads: message.uploads ?? null, ...partsOfRow(leftOut.video, leftOut.text) };
      made = [m, ...made.filter((x) => x.id !== m.id)];
      if (message.spoken) follow(m.id, m.url, message.spoken);
      let last = m.uploads ? `${m.uploads.current().status}:${percentOf(m.uploads.current().sentBytes, m.uploads.current().totalBytes)}` : "";
      m.uploads?.subscribe((p) => {
        const next = `${p.status}:${percentOf(p.sentBytes, p.totalBytes)}`;
        if (next === last) return;
        last = next;
        d.changed(false);
      });
      d.changed(true);
    },

    /**
     * The list: this run's first, then the server's. `fresh`: ask the server again (at each open, after a message was
     * made, and every so often while one is prepared); otherwise its last answer, so a video moving along never asks
     * it. One ask at a time, and none within LIST_CALM_MS of a failed one. A failed ask keeps the rows already shown.
     * `loaded`: the last ask was answered.
     */
    async view(fresh = true): Promise<{ items: VideoLinkView[]; loaded: boolean }> {
      const started = generation;
      const access = d.access();
      if (!access) {
        listed = null;
        loaded = false;
        voicemailOn = false;
        voicesOn = null;
      } else if (asking) await asking;
      else if (fresh && now().getTime() - failedAt >= LIST_CALM_MS) {
        const offered = access.voicemail ? access.voicemail.offered().catch(() => false) : Promise.resolve(false);
        const voices = access.voices ? access.voices().catch(() => null) : Promise.resolve(null);
        asking = Promise.all([access.list().catch(() => null), offered, voices])
          .then(([rows, on, ids]) => {
            if (generation !== started) return;
            loaded = rows !== null;
            voicemailOn = on === true;
            voicesOn = ids;
            if (rows) listed = rows.filter((r) => ours(r.url));
            else failedAt = now().getTime();
          })
          .finally(() => { if (generation === started) asking = null; });
        await asking;
      }
      if (started !== generation) return { loaded: false, items: [] };
      const rows = mergeLinks(made, listed ?? []);
      return {
        loaded,
        items: rows.map((row) => {
          const own = made.find((m) => m.id === row.id);
          const spoken = spokenNow.get(row.id) ?? row.spoken ?? null;
          const canAddSpoken = spokenMayRetry(spoken) && (d.voice?.() ?? null) !== null && access?.addSpoken !== undefined;
          const english = voicemailEnglish(row.id, access);
          return {
            id: row.id,
            url: row.url,
            createdAt: row.createdAt,
            start: row.start,
            state: row.state,
            spoken,
            upload: own ? uploadOf(own) : null,
            canAddSpoken,
            canVoicemail: english !== null,
            ...(english !== null ? { english } : {}),
            ...partsOfRow(row.video, row.text),
            canSave: spoken === "added",
          };
        }),
      };
    },

    /** Deletes a link at our server; once it has the delete, any upload stops and the link leaves the list. */
    async remove(id: string): Promise<"deleted" | "pending" | "failed"> {
      const access = d.access();
      if (!access) return "failed";
      const own = made.find((m) => m.id === id);
      const result = await removeLink((x) => access.remove(x), { id, uploads: own?.uploads ?? undefined }, d.wait);
      if (result !== "failed") {
        made = made.filter((m) => m.id !== id);
        listed = listed?.filter((m) => m.id !== id) ?? null;
        d.changed(false);
      }
      return result;
    },

    /** Sends again the clips of a link made in this run that did not finish; false for any other. */
    retry(id: string): boolean {
      const own = made.find((m) => m.id === id);
      if (!own?.uploads || own.uploads.current().status !== "failed") return false;
      own.uploads.retry();
      return true;
    },

    /** How the spoken version of the link made in this run with this address is going; null with none asked for. */
    spokenOf(url: string): SpokenState | null {
      const id = made.find((m) => m.url === url)?.id;
      return id ? (spokenNow.get(id) ?? null) : null;
    },

    /**
     * Asks our server again for a spoken version of a link in the list that could not be made, in the voice it was asked
     * in (the one remembered only for a row that has none); false when it cannot be tried again (none left, too long,
     * being made, or no voice remembered). Made apart, as with a send.
     */
    async addSpoken(id: string): Promise<boolean> {
      const access = d.access();
      const remembered = d.voice?.() ?? null;
      // The message's own voice while the invitation is still offered it; otherwise the one remembered.
      const own = listed?.find((m) => m.id === id)?.voiceId;
      const voice = remembered && (own && voicesOn?.includes(own) ? own : remembered);
      const url = made.find((m) => m.id === id)?.url ?? listed?.find((m) => m.id === id)?.url ?? null;
      const state = spokenNow.get(id) ?? listed?.find((m) => m.id === id)?.spoken ?? null;
      if (!access?.addSpoken || !voice || url === null || !ours(url) || !spokenMayRetry(state)) return false;
      follow(id, url, access.addSpoken(id, voice));
      d.changed(false);
      return true;
    },

    /**
     * Leaves a row's spoken version as a voicemail, by our server: only where the list offers it (voicemailEnglish).
     * Anywhere else nothing is asked, and the answer is that it was not sent.
     */
    async leaveVoicemail(id: string, input: { phone: string; videophone: string | null }): Promise<VoicemailSent> {
      const access = d.access();
      if (!access?.voicemail) return { ok: false, why: "failed" };
      // Direct voicemail may be the first action after signing. Settings need never have fetched the list.
      if (!voicemailOn && made.some((m) => m.id === id && m.video === false && m.text === false)) {
        const started = generation;
        const offered = await access.voicemail.offered().catch(() => false);
        if (started !== generation) return { ok: false, why: "failed" };
        voicemailOn = offered;
      }
      if (voicemailEnglish(id, access) === null) return { ok: false, why: "failed" };
      // Checked again here, before the request: whole numbers only, as our server would have them.
      const phone = normalizePhone(input.phone);
      if (!phone) return { ok: false, why: "bad_phone" };
      const videophone = input.videophone === null ? null : normalizePhone(input.videophone);
      if (input.videophone !== null && !videophone) return { ok: false, why: "bad_videophone" };
      return access.voicemail.leave(id, { phone, videophone });
    },

    /** How a voicemail on a link in the list went; null for any other, or when it could not be asked. */
    async voicemailStatus(id: string, voicemailId: string): Promise<VoicemailStatus | null> {
      const access = d.access();
      const known = made.some((m) => m.id === id) || (listed?.some((m) => m.id === id) ?? false);
      if (!access?.voicemail || !known) return null;
      return access.voicemail.status(id, voicemailId);
    },

    /** A link's address, for a link in the list only. */
    urlOf(id: string): string | null {
      const url = made.find((m) => m.id === id)?.url ?? listed?.find((m) => m.id === id)?.url ?? null;
      return url !== null && ours(url) ? url : null;
    },

    /** The id of the link made in this run with this address; null for any other text. */
    made(url: string): string | null {
      return ours(url) ? (made.find((m) => m.url === url)?.id ?? null) : null;
    },

    /** A clip of this run is still on its way. */
    sending: () => finishing.size > 0 || made.some((m) => busy(m.uploads?.current().status)),

    trayLine(): VideoTrayLine {
      const going = made.flatMap((m) => (m.uploads && busy(m.uploads.current().status) ? [m.uploads.current()] : []));
      if (going.length > 0) {
        return { kind: "sending", percent: percentOf(going.reduce((n, p) => n + p.sentBytes, 0), going.reduce((n, p) => n + p.totalBytes, 0)) };
      }
      return made.some((m) => m.uploads?.current().status === "failed") ? { kind: "failed" } : null;
    },
  };
}

export type VideoLinks = ReturnType<typeof createVideoLinks>;

/**
 * A video message's link, typed at the cursor as English is (the same typing and its rules, nothing after it): only a
 * link made in this run, so no page can have any other text typed as a link. It is typed after any English typed
 * before it, never in its place, and is never offered a change of signs (My signs): it is not English.
 */
export function typeVideoLink<M extends object, T extends object, R>(
  d: { made(url: string): string | null; type(url: string, meta: M & { language: string; link: true; offer: null }, take: T & { replaces: null }): R },
  url: string,
  meta: M,
  take: T,
): R {
  if (d.made(url) === null) throw new Error("not a link made in this run");
  return d.type(url, { ...meta, language: "en", link: true, offer: null }, { ...take, replaces: null });
}
