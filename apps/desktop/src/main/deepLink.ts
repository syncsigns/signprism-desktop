// The link the download page offers, signprism://claim?code=ABCD-EFGH, and the code typed instead. Any web page can
// open such a link, so this only reads it: the app never claims a code without the person seeing it and saying yes.
// A Mac gives the link to the running app (open-url); Windows starts a second copy with the link as an argument, and
// that copy hands its arguments to the first (second-instance) and quits.
import { brand } from "@signtype/core";

export type DeepLink = { kind: "claim"; code: string };

/** The server's code alphabet: no 0, O, 1, I or L. */
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE = new RegExp(`^[${ALPHABET}]{8}$`);
/** A link longer than this is not one the download page made. */
const MAX_LINK = 200;

/** A code as typed: lower case, spaces and dashes allowed. Gives it as the server shows it, ABCD-EFGH, or null. */
export function claimCodeFrom(typed: string): string | null {
  const plain = typed.toUpperCase().replace(/[\s-]/g, "");
  if (!CODE.test(plain)) return null;
  return `${plain.slice(0, 4)}-${plain.slice(4)}`;
}

export function parseDeepLink(url: string): DeepLink | null {
  if (typeof url !== "string" || url.length > MAX_LINK) return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== `${brand.scheme}:`) return null;
  if (u.hostname !== "claim" || u.port !== "" || u.username !== "" || u.password !== "") return null;
  if (u.pathname !== "" && u.pathname !== "/") return null;
  const codes = u.searchParams.getAll("code");
  if (codes.length !== 1) return null;
  // Only letters, digits and one dash: no spaces or other characters, which a typed code may have.
  if (!/^[A-Za-z0-9]{4}-?[A-Za-z0-9]{4}$/.test(codes[0]!)) return null;
  const code = claimCodeFrom(codes[0]!);
  return code ? { kind: "claim", code } : null;
}

/** The link among a second copy's arguments (Windows), or null. */
export function deepLinkFromArgv(argv: readonly string[]): DeepLink | null {
  const arg = argv.find((a) => a.toLowerCase().startsWith(`${brand.scheme}://`));
  return arg ? parseDeepLink(arg) : null;
}
