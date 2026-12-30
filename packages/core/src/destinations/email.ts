// An email draft, as a mailto: address. The person's mail app opens it; the app never sends anything.
import { wellFormed } from "./wellFormed";

/**
 * The longest mailto: address made. Some mail apps and browsers cut or refuse longer ones (Outlook on Windows stops
 * near 2,000), so past this the draft opens empty and the English goes to the clipboard instead.
 */
export const MAX_MAILTO_LENGTH = 1900;

/** RFC 6068: each field percent-encoded, every line break as CRLF. */
const field = (value: string) => encodeURIComponent(wellFormed(value).replace(/\r\n|\r|\n/g, "\r\n"));

/** The draft with `english` as its body. `too_long` when the address would pass MAX_MAILTO_LENGTH. */
export function buildMailto(english: string, subject: string | null): { kind: "ok"; url: string } | { kind: "too_long" } {
  const parts = [subject ? `subject=${field(subject)}` : "", english ? `body=${field(english)}` : ""].filter(Boolean);
  const url = parts.length ? `mailto:?${parts.join("&")}` : "mailto:";
  return url.length > MAX_MAILTO_LENGTH ? { kind: "too_long" } : { kind: "ok", url };
}
