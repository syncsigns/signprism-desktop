// Where the English goes from the desktop, once the check (if any) is done: typed at the cursor, an email draft in the
// person's mail app, a new post in a network's own compose window or the system's share menu, or a video message's
// link typed at the cursor. The app never sends an email and never publishes a post: it opens a draft, and the person
// sends or posts it, or closes it. The session reaches this only at its sending stage, after any question before the
// draft has been answered (core's machine).
import { buildMailto, composeLinks } from "@signtype/core";
import type { Destination } from "@signtype/core";
import type { Frontmost } from "./frontmost";

export type SendResult = { ok: true } | { ok: false; onClipboard: true; reason: string };

export type PostChoice = { kind: "link"; url: string } | { kind: "shared" } | null;

export interface SendDeps {
  /** Typing at the cursor (typingFlow), into the app that was in front. */
  type(english: string, target: Frontmost | null): Promise<SendResult>;
  /** Opens an address with the system: a mailto: address in the mail app, a compose address in the browser. */
  openExternal(url: string): Promise<void>;
  /** Leaves the English on the clipboard (after any restore under way: the typer's leave). */
  leave(english: string): Promise<void>;
  /**
   * A menu of ways to post, at the panel: each network's compose window and, on a Mac, the system's share menu. Resolves
   * with the person's pick, or null when they closed it.
   */
  choosePost(english: string, links: { id: string; label: string; url: string }[]): Promise<PostChoice>;
}

const onClipboard = async (deps: SendDeps, english: string, reason: string): Promise<SendResult> => {
  await deps.leave(english);
  return { ok: false, onClipboard: true, reason };
};

export async function sendTo(deps: SendDeps, d: Destination, english: string, target: Frontmost | null, subject: string | null): Promise<SendResult> {
  switch (d) {
    // A video message's link (made by then, videoLinks.ts) is typed as English is: the same typing, never followed by Enter.
    case "type":
    case "video":
      return deps.type(english, target);
    case "copy":
      await deps.leave(english);
      return { ok: true };
    case "email": {
      const draft = buildMailto(english, subject);
      if (draft.kind === "too_long") {
        // The English first, so it is there when the empty draft opens.
        await deps.leave(english);
        const empty = buildMailto("", subject);
        await deps.openExternal(empty.kind === "ok" ? empty.url : "mailto:").catch(() => {});
        return { ok: false, onClipboard: true, reason: "too_long" };
      }
      try {
        await deps.openExternal(draft.url);
        return { ok: true };
      } catch {
        return onClipboard(deps, english, "not_opened");
      }
    }
    // The phone's share sheet: the browser version's, on a phone only. The desktop app never offers it.
    case "share":
      throw new Error("Share is not offered in the desktop app");
    case "post": {
      const links = composeLinks(english);
      const choice = await deps.choosePost(english, links).catch(() => null);
      if (choice?.kind === "shared") return { ok: true };
      // Only one of the compose windows offered, whatever came back.
      const url = choice?.kind === "link" ? links.find((l) => l.url === choice.url)?.url : undefined;
      if (!url) return onClipboard(deps, english, "closed");
      try {
        await deps.openExternal(url);
        return { ok: true };
      } catch {
        return onClipboard(deps, english, "not_opened");
      }
    }
  }
}
