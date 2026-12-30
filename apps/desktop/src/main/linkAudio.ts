// A message link's spoken version as a file, for the signer (Message mix): saved where they choose, and on a Mac
// shared through the system's share menu (Messages, Mail, AirDrop). The file comes from our server's own link page
// route (`<link>/audio`, which gives it to whoever has the link) for a link this process hands out by id or made in
// this run, never from an address a page names. Its name is the same for every message, with nothing of its English.
// A shared file is written to a folder of its own in the system's temporary folder, and removed once the share menu
// has had time to hand it on (SHARED_FILE_MS), or when the app quits.

/** Most a spoken version's file may hold: a few minutes of speech is well under this. */
export const MAX_AUDIO_BYTES = 20_000_000;
/** How long a shared file stays: the app it went to has read it by then. */
export const SHARED_FILE_MS = 10 * 60_000;
/** How long the file has to arrive from our server. */
const FETCH_MS = 30_000;

export interface LinkAudioDeps {
  /** The link's address for a link in the list (by id); null for any other. */
  urlOf(id: string): string | null;
  fetch: typeof fetch;
  /** Whether the system has a share menu: a Mac. */
  canShare: boolean;
  /** The file's name as saved and shared. */
  fileName: string;
  /**
   * The save dialog, at the panel or settings (or, `at` "note", for the note after typing: not at a hidden panel),
   * starting with this name; the path chosen, or null when closed.
   */
  chooseFile(name: string, at?: AskedFrom): Promise<string | null>;
  writeFile(path: string, bytes: Uint8Array): Promise<void>;
  /** A new folder of this app's own in the system's temporary folder. */
  makeFolder(): Promise<string>;
  removeFolder(path: string): Promise<void>;
  join(folder: string, name: string): string;
  /** The share menu with this file, where `at` says; resolves once it has closed, whatever was picked; throws when it cannot show. */
  share(path: string, at?: AskedFrom): Promise<void>;
  later(fn: () => void, ms: number): void;
}

/** Where Save or Share was pressed, when not at a window of its own: the note after typing a link. */
export type AskedFrom = "note";

/** Whether the bytes start as an MP3 does: an ID3 tag, or an MPEG audio frame. */
const looksLikeMp3 = (b: Uint8Array) => b.length >= 4 && ((b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) || (b[0] === 0xff && (b[1]! & 0xe0) === 0xe0));

export function createLinkAudio(d: LinkAudioDeps) {
  /** Folders of shared files not yet removed: removed at the latest when the app quits. */
  const folders = new Set<string>();
  const remove = async (folder: string) => {
    if (!folders.delete(folder)) return;
    await d.removeFolder(folder).catch(() => {});
  };

  /** The spoken version's bytes from our server, for a link in the list; null when there is none or it fails. */
  async function fetchAudio(id: string): Promise<Uint8Array | null> {
    const url = d.urlOf(id);
    if (!url) return null;
    try {
      const answer = await d.fetch(`${url.replace(/\/$/, "")}/audio`, { credentials: "omit", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(FETCH_MS) });
      if (!answer.ok || answer.headers.get("content-type") !== "audio/mpeg") return null;
      if (Number(answer.headers.get("content-length") ?? 0) > MAX_AUDIO_BYTES) return null;
      const bytes = new Uint8Array(await answer.arrayBuffer());
      return bytes.length <= MAX_AUDIO_BYTES && looksLikeMp3(bytes) ? bytes : null;
    } catch {
      return null;
    }
  }

  return {
    canShare: d.canShare,

    /** Saves the file where the person chooses: "canceled" when they close the dialog, "failed" on any trouble. */
    async save(id: string, at?: AskedFrom): Promise<"saved" | "canceled" | "failed"> {
      const bytes = await fetchAudio(id);
      if (!bytes) return "failed";
      const path = await d.chooseFile(d.fileName, at).catch(() => null);
      if (!path) return "canceled";
      try {
        await d.writeFile(path, bytes);
        return "saved";
      } catch {
        return "failed";
      }
    },

    /** The share menu with the file, on a Mac only; the file is removed afterwards. */
    async share(id: string, at?: AskedFrom): Promise<"shared" | "failed"> {
      if (!d.canShare) return "failed";
      const bytes = await fetchAudio(id);
      if (!bytes) return "failed";
      let folder: string;
      try {
        folder = await d.makeFolder();
      } catch {
        return "failed";
      }
      folders.add(folder);
      const path = d.join(folder, d.fileName);
      try {
        await d.writeFile(path, bytes);
        await d.share(path, at);
      } catch {
        await remove(folder);
        return "failed";
      }
      d.later(() => void remove(folder), SHARED_FILE_MS);
      return "shared";
    },

    /**
     * The folders of shared files still there, handed over to be removed at once as the app quits (the app removes
     * them without waiting on anything); none is removed twice.
     */
    leftOver(): string[] {
      const left = [...folders];
      folders.clear();
      return left;
    },
  };
}

export type LinkAudio = ReturnType<typeof createLinkAudio>;
