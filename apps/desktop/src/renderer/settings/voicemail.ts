// A voicemail from a row in the list of video messages: the two numbers checked here before they go to the
// main process, which checks them again before our server is asked. Neither is kept: the recipient's number lives in
// the card and in this one request only.
import { normalizePhone, type VoicemailSent } from "@signtype/core";

/** What goes to the main process: exactly these three, the numbers whole (10 digits). */
export interface VoicemailRequest {
  messageId: string;
  phone: string;
  videophone: string | null;
}

/**
 * Leaves `messageId`'s spoken version as a voicemail by `send` (the bridge), with the numbers as the card has them.
 * One that is not a whole number is refused here, and nothing is sent. A send that throws is told as not known.
 */
export function leaveVoicemail(
  send: (request: VoicemailRequest) => Promise<VoicemailSent>,
  messageId: string,
  input: { phone: string; videophone: string | null },
): Promise<VoicemailSent> {
  const phone = normalizePhone(input.phone);
  if (!phone) return Promise.resolve({ ok: false, why: "bad_phone" });
  const videophone = input.videophone === null ? null : normalizePhone(input.videophone);
  if (input.videophone !== null && !videophone) return Promise.resolve({ ok: false, why: "bad_videophone" });
  return send({ messageId, phone, videophone }).catch((): VoicemailSent => ({ ok: false, why: "unknown" }));
}
