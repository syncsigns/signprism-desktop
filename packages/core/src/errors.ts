export type ErrorCode =
  | "invitation_needed" | "invitations_gone" | "allowance_spent" | "account_cap" | "avatar_spent"
  | "take_too_long" | "take_too_large" | "unreadable" | "bad_key" | "timeout" | "network" | "upstream"
  /** The invitation has made all the video messages it may. */
  | "messages_spent"
  /**
   * A message link without video (Message mix) is refused when its spoken version could not be made now: the English
   * is longer than one may be, or the characters for them are used up for now. Nothing was made or counted.
   */
  | "spoken_too_long" | "spoken_spent"
  /** The browser version is turned off on our server; the desktop app still signs on the same invitation. */
  | "browser_closed";

/**
 * `code` is what callers branch on, and what interface text is chosen by (from the strings file).
 * `message` is for developers and logs only: it is fixed text, never shown to a signer.
 */
export class BackendError extends Error {
  /**
   * True only when nothing can have been billed: the request was refused before it was sent, or Sign-Speak
   * answered the create with a 4xx refusal that made no job. False whenever that is not known, including when
   * Sign-Speak could not be reached.
   */
  unbilled = false;

  constructor(public code: ErrorCode, message?: string) {
    super(message ?? code);
    this.name = "BackendError";
  }
}
