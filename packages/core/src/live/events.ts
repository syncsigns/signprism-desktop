// What a live session's events mean: Sign-Speak's events on the data channel, and the engine's own (take.begin,
// sent slr.start, take.rise, take.pastRise), in; the text to show, the final and the session's standing, out. Pure,
// so a saved event log can be played through it (replayLive.ts). Every update rewrites the whole text: a draft is
// never typed.
import type { Phrase } from "../types";

/** What the panel shows: words that stopped changing, then the words still forming. */
export interface LiveText { settled: string; forming: string }

/** A phrase of a final, in seconds from the start of its utterance, as Sign-Speak gives it. */
export interface LiveSegment { id: string; text: string; start: number; end: number }

/** One utterance (one slr.start to its final), by Sign-Speak's item id. */
export interface LiveItem {
  id: string;
  /** The last two drafts shown, oldest first. */
  drafts: string[];
  final: { text: string; segments: LiveSegment[]; confidence: number | null } | null;
}

export interface LiveState {
  server: "connecting" | "waiting" | "admitted" | "ended";
  queuePosition: number | null;
  /** session.ended's reason. */
  ended: string | null;
  /** The code of a fatal error event. */
  fatal: string | null;
  /** Items of earlier takes: whatever comes for them now is ignored. */
  old: string[];
  take: {
    /**
     * Seconds into the take's first utterance where the hands rose; text for time before it is never shown. Null
     * until the engine knows (take.rise), and until then nothing is shown.
     */
    rise: number | null;
    /**
     * Seconds into the take's first utterance of the frame that shows the camera SHOW_DRAFT.pastRiseMs past the rise:
     * a draft of that utterance is shown only once it reaches it. Null until the engine has sent that frame
     * (take.pastRise); until then no such draft can reach it.
     */
    pastRise: number | null;
    items: LiveItem[];
  };
  text: LiveText;
}

const EMPTY: LiveText = { settled: "", forming: "" };

/**
 * A draft of the take's first utterance is shown only once it reaches this far past the rise, on the camera's time:
 * the engine names the frame (take.pastRise). Sign-Speak makes up words for the time before the signing (the
 * beforeRiseMs played ahead of the rise); none is cut, since a true first word could be one of them, but a draft that
 * covers little past the rise is not shown. The final is not held to it.
 */
export const SHOW_DRAFT = { pastRiseMs: 500 };

/** A saved log from the measuring tool has no take.begin: it is one take, from its start, sent at the camera's speed. */
export const initialLiveState: LiveState = {
  server: "connecting", queuePosition: null, ended: null, fatal: null, old: [],
  take: { rise: 0, pastRise: SHOW_DRAFT.pastRiseMs / 1000, items: [] }, text: EMPTY,
};

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const finite = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const words = (text: string) => text.split(/\s+/).filter((w) => w !== "");
const join = (...parts: string[]) => parts.filter((p) => p !== "").join(" ");

function segmentsOf(v: unknown): LiveSegment[] {
  const out: LiveSegment[] = [];
  for (const s of Array.isArray(v) ? v : []) {
    if (!isObject(s) || typeof s.id !== "string" || typeof s.text !== "string") continue;
    const start = finite(s.start);
    const end = finite(s.end);
    if (start !== null && end !== null) out.push({ id: s.id, text: s.text.trim(), start, end });
  }
  return out;
}

/** Finished items' finals, then what the newest drafts agree on, settled; the rest of the newest draft, forming. */
function textOf(items: LiveItem[]): LiveText {
  let settled = "";
  let forming = "";
  for (const item of items) {
    if (item.final) {
      settled = join(settled, forming, item.final.text);
      forming = "";
      continue;
    }
    const newer = words(item.drafts.at(-1) ?? "");
    const older = item.drafts.length > 1 ? words(item.drafts.at(-2)!) : [];
    let same = 0;
    while (same < newer.length && same < older.length && newer[same] === older[same]) same++;
    settled = join(settled, forming, newer.slice(0, same).join(" "));
    forming = newer.slice(same).join(" ");
  }
  return { settled, forming };
}

function withItem(s: LiveState, id: string, change: (item: LiveItem) => LiveItem): LiveState {
  const items = s.take.items.some((i) => i.id === id) ? s.take.items : [...s.take.items, { id, drafts: [], final: null }];
  const next = items.map((i) => (i.id === id ? change(i) : i));
  return { ...s, take: { ...s.take, items: next }, text: textOf(next) };
}

/** Sign-Speak's events and the engine's own in, the new state out. Anything not understood is ignored. */
export function reduceLive(s: LiveState, e: unknown): LiveState {
  if (!isObject(e) || typeof e.type !== "string") return s;
  switch (e.type) {
    case "session.waiting":
      return { ...s, server: "waiting", queuePosition: finite(e.queue_position) };
    case "session.admitted":
      return { ...s, server: "admitted", queuePosition: null };
    case "session.ended":
      return { ...s, server: "ended", ended: typeof e.reason === "string" ? e.reason : "unknown" };
    case "error": {
      const error = isObject(e.error) ? e.error : {};
      if (e.fatal !== true && error.fatal !== true) return s;
      return { ...s, fatal: typeof error.code === "string" ? error.code : "unknown" };
    }
    case "take.begin":
      return { ...s, old: [...s.old, ...s.take.items.map((i) => i.id)], take: { rise: null, pastRise: null, items: [] }, text: EMPTY };
    case "take.rise":
    case "take.pastRise": {
      const at = finite(e.atSeconds);
      return at === null ? s : { ...s, take: { ...s.take, [e.type === "take.rise" ? "rise" : "pastRise"]: at } };
    }
    case "slr.transcript.delta": {
      if (typeof e.item_id !== "string" || typeof e.text !== "string" || s.old.includes(e.item_id)) return s;
      const item = s.take.items.find((i) => i.id === e.item_id);
      if (item?.final) return s;
      // Only for the take's first utterance can a draft be all before the rise.
      const first = (s.take.items[0]?.id ?? e.item_id) === e.item_id;
      const ends = segmentsOf(e.segments).map((seg) => seg.end);
      // A draft with no times cannot be placed: it is shown once the rise is known.
      const reaches = ends.length === 0 ? Infinity : Math.max(...ends);
      if (first && (s.take.rise === null || reaches < (s.take.pastRise ?? Infinity))) return s;
      const text = e.text.trim();
      return withItem(s, e.item_id, (i) => ({ ...i, drafts: [...i.drafts, text].slice(-2) }));
    }
    case "slr.transcript.done": {
      if (typeof e.item_id !== "string" || s.old.includes(e.item_id)) return s;
      if (s.take.items.find((i) => i.id === e.item_id)?.final) return s;
      const first = (s.take.items[0]?.id ?? e.item_id) === e.item_id;
      const rise = s.take.rise ?? Infinity;
      const all = segmentsOf(e.segments);
      const segments = first ? all.filter((seg) => seg.end > rise && seg.text !== "") : all.filter((seg) => seg.text !== "");
      const whole = typeof e.text === "string" ? e.text.trim() : "";
      const text = all.length > 0 ? segments.map((seg) => seg.text).join(" ") : whole;
      const c = finite(e.confidence);
      const confidence = c !== null && c >= 0 && c <= 1 ? c : null;
      return withItem(s, e.item_id, (i) => ({ ...i, final: { text, segments, confidence } }));
    }
    default:
      return s;
  }
}

/**
 * The take's result once every utterance of it has its final, else null. `toMs` turns seconds into an item's
 * utterance into milliseconds from the start of what was signed.
 */
export function takeFinal(
  s: LiveState,
  toMs: (seconds: number, itemId: string) => number,
): { phrases: Phrase[]; raw: string; confidence: number | null; drafts: string[] } | null {
  const items = s.take.items;
  if (items.length === 0 || items.some((i) => !i.final)) return null;
  const phrases: Phrase[] = [];
  for (const item of items) {
    for (const seg of item.final!.segments) {
      phrases.push({ id: seg.id, text: seg.text, startMs: Math.round(toMs(seg.start, item.id)), endMs: Math.round(toMs(seg.end, item.id)) });
    }
  }
  const scores = items.map((i) => i.final!.confidence).filter((c): c is number => c !== null);
  return {
    phrases,
    raw: join(...items.map((i) => i.final!.text)),
    confidence: scores.length > 0 ? scores.reduce((a, b) => a + b, 0) / scores.length : null,
    drafts: items.at(-1)!.drafts,
  };
}
