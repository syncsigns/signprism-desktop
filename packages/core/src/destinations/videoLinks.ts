// A person's video messages, as a list: the ones made here (with their uploads) and the ones the server lists, and
// deleting one. Shared by the browser version and the desktop app, so both say the same and delete the same way.
import type { VideoUploads } from "../backend/uploads";
import type { SessionState } from "../session/machine";
import type { Backend, LeftOut, VideoMessage } from "../types";
import type { SpokenState } from "../spoken/voices";

/** A video message as the server lists it (GET /api/messages): `start` is its English's first words. */
export interface ListedMessage {
  id: string;
  url: string;
  createdAt: string;
  start: string;
  state: "waiting" | "ready" | "some_failed" | "failed";
  /** How its spoken version went; absent or null when none was asked for (and from a server older than them). */
  spoken?: SpokenState | null;
  /**
   * Its whole English, only once its spoken version is made: what a voicemail of it carries. Absent otherwise, and
   * from a server older than voicemails (then none is offered).
   */
  english?: string;
  /** A part the link leaves out (Message mix); neither, as from a server older than them, is a video message with text. */
  video?: false;
  text?: false;
  /** The voice its spoken version was asked in, for trying it again; absent when none was asked for, and from an older server. */
  voiceId?: string;
}

/** The parts a listed link has, in order, by their names in strings.mix.names (Message mix). */
export function partsOfLink(m: { video?: false; text?: false; spoken?: SpokenState | null }): ("video" | "text" | "spoken")[] {
  return [...(m.video === false ? [] : ["video" as const]), ...(m.text === false ? [] : ["text" as const]), ...(m.spoken ? ["spoken" as const] : [])];
}

/** The first words of a message's English, for a list or a check: at most `max` characters, cut between words. */
export function firstWords(english: string, max = 80): string {
  const text = english.replace(/\s+/g, " ").trim();
  const characters = [...text];
  if (characters.length <= max) return text;
  const room = characters.slice(0, max - 1).join("");
  const space = room.lastIndexOf(" ");
  // A mark the cut leaves at the end goes, so "then." does not become "then.…".
  return `${(space > max / 2 ? room.slice(0, space) : room).trimEnd().replace(/[.,;:!?]+$/, "")}…`;
}

/** The messages made here first, newest first, then the saved ones; each once, in the server's latest state. */
export function mergeLinks<M extends ListedMessage>(made: readonly M[], saved: readonly ListedMessage[]): (M | ListedMessage)[] {
  const latest = new Map(saved.map((m) => [m.id, m]));
  const here = new Set(made.map((m) => m.id));
  // A spoken version known here (just made, or being made) stands until the server's list says how it went.
  const spokenOf = (m: M) => {
    const server = latest.get(m.id)?.spoken;
    return server && server !== "making" ? server : (m.spoken ?? server);
  };
  // The voice its spoken version was asked in comes from the server's row when the one made here does not have it.
  const voiceOf = (m: M) => {
    const voiceId = m.voiceId ?? latest.get(m.id)?.voiceId;
    return voiceId ? { voiceId } : {};
  };
  return [...made.map((m) => ({ ...m, state: latest.get(m.id)?.state ?? m.state, spoken: spokenOf(m), ...voiceOf(m) })), ...saved.filter((m) => !here.has(m.id))];
}

/** How many messages a linker remembers: Send again, or a second press, comes right after. */
const REMEMBERED = 8;

/**
 * Makes a video message once for its clips and its English: a second press (Send again after the link could not be
 * typed or copied, or a press while the first is still being made) gives the same message, for a second would use up
 * one of the invitation's. A message the server did not make is asked for again the next time.
 */
export function createVideoLinker() {
  const cache = new WeakMap<Backend, Map<string, Promise<VideoMessage>>>();
  return (backend: Backend, s: Pick<SessionState, "takes">, english: string, voiceId: string | null = null, leftOut: LeftOut = {}): Promise<VideoMessage> => {
    // Another mix of the same clips and English is another message.
    let made = cache.get(backend);
    if (!made) {
      made = new Map();
      cache.set(backend, made);
    }
    const key = JSON.stringify([s.takes.map(({ take }) => take.id), english, voiceId, leftOut.video !== false, leftOut.text !== false]);
    const known = made.get(key);
    if (known) return known;
    const takes = leftOut.video === false ? [] : s.takes.map(({ take, translation }) => ({ take, phrases: translation.phrases }));
    const message = backend.createVideoMessage({ takes, english, voiceId, ...(leftOut.video === false || leftOut.text === false ? { leftOut } : {}) });
    made.set(key, message);
    message.catch(() => made.get(key) === message && made.delete(key));
    for (const old of made.keys()) if (made.size > REMEMBERED) made.delete(old);
    return message;
  };
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Deletes a link. The link stops at once; the video host's copy may take longer, so the server is asked twice more
 * before the list says it is still being removed. An upload still going stops only once the server has the delete.
 */
export async function removeLink(
  remove: (id: string) => Promise<{ videoRemoved: boolean }>,
  link: { id: string; uploads?: Pick<VideoUploads, "cancel"> },
  wait: (ms: number) => Promise<void> = sleep,
): Promise<"deleted" | "pending" | "failed"> {
  let result: { videoRemoved: boolean };
  try {
    result = await remove(link.id);
  } catch {
    return "failed";
  }
  link.uploads?.cancel();
  for (const ms of [2_000, 5_000]) {
    if (result.videoRemoved) break;
    await wait(ms);
    result = await remove(link.id).catch(() => result);
  }
  return result.videoRemoved ? "deleted" : "pending";
}
