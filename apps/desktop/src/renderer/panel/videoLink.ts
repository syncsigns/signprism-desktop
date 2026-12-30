// A video message from the panel: made once for its clips and its English (the main process sends the clips to the
// video host and keeps the link), then its link is typed as English is. Send again after a link was made but could not
// be typed (the clipboard busy) types the same link: a second message would use up one of the invitation's ten. A voice
// chosen for a spoken version goes with the message; the main process makes it after the link, apart from the send.
// What the link leaves out (Message mix) goes with it too: without video, no clip leaves the page.
import { createVideoLinker as linker } from "@signtype/core";
import type { Backend, LeftOut, SessionState, SpokenOutcome, VoiceId } from "@signtype/core";

/** A video message's link, and, with a voice chosen, how its spoken version went (made after the link, by the server). */
export interface MadeLink {
  url: string;
  spoken?: Promise<SpokenOutcome>;
}

export function createVideoLinker() {
  const linkFor = linker();
  return (backend: Backend, s: SessionState, english: string, voiceId: VoiceId | null = null, leftOut: LeftOut = {}): Promise<MadeLink> =>
    linkFor(backend, s, english, voiceId, leftOut).then((m): MadeLink => (m.spoken ? { url: m.url, spoken: m.spoken } : { url: m.url }));
}
