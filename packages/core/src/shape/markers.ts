import type { Span } from "../types";

export const OPEN = "⟦";
export const CLOSE = "⟧";

/** `raw` with each span wrapped in ⟦ ⟧. Spans are put in order, and overlapping or touching ones joined. */
export function withMarkers(raw: string, doubtful: Span[]): string {
  const spans = [...doubtful].sort((a, b) => a.start - b.start);
  const joined: Span[] = [];
  for (const span of spans) {
    const last = joined.at(-1);
    if (last && span.start <= last.end) last.end = Math.max(last.end, span.end);
    else joined.push({ ...span });
  }
  let out = "";
  let at = 0;
  for (const { start, end } of joined) {
    out += raw.slice(at, start) + OPEN + raw.slice(start, end) + CLOSE;
    at = end;
  }
  return out + raw.slice(at);
}

/**
 * The text without its markers, and the spans they wrapped as offsets into it. Markers that do not pair up (one
 * left open, a close with no open, or one pair inside another) are all stripped, no span is kept, and `lost` is
 * true. An empty pair is dropped.
 */
export function extractMarkers(text: string): { english: string; doubtful: Span[]; lost: boolean } {
  let english = "";
  const doubtful: Span[] = [];
  let open: number | null = null;
  let lost = false;
  for (const char of text) {
    if (char === OPEN) {
      if (open !== null) lost = true;
      open = english.length;
    } else if (char === CLOSE) {
      if (open === null) lost = true;
      else if (english.length > open) doubtful.push({ start: open, end: english.length });
      open = null;
    } else {
      english += char;
    }
  }
  if (open !== null) lost = true;
  return lost ? { english, doubtful: [], lost } : { english, doubtful, lost };
}
