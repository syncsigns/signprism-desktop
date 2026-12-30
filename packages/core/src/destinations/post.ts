// Posting: each network's own compose window, opened with the text filled in. No account is connected, nothing is
// posted by the app: the person posts it themselves, or closes the window.
import { strings } from "../copy/strings";
import { wellFormed } from "./wellFormed";

export type Network = "x" | "bluesky" | "threads" | "linkedin";

/**
 * Each network's compose address; the text goes after it, encoded. Loaded once each, signed out, on 2026-12-16:
 * Threads and LinkedIn send a signed-out visitor to sign in and keep the text in the return address; X refused an
 * automated browser; Bluesky went to its home page. Whether each opens with the text filled in, once signed in, is
 * still to be checked by a person.
 */
const COMPOSE: Record<Network, string> = {
  x: "https://x.com/intent/post?text=",
  bluesky: "https://bsky.app/intent/compose?text=",
  threads: "https://www.threads.com/intent/post?text=",
  linkedin: "https://www.linkedin.com/feed/?shareActive=true&text=",
};

/** The text of a post: the English, then the link on its own line when there is one. */
export const postText = (text: string, link?: string) => (link ? `${text}\n\n${link}` : text);

export function composeLinks(text: string, link?: string): { id: Network; label: string; url: string }[] {
  const encoded = encodeURIComponent(wellFormed(postText(text, link)));
  return (Object.keys(COMPOSE) as Network[]).map((id) => ({ id, label: strings.post.networks[id], url: `${COMPOSE[id]}${encoded}` }));
}
