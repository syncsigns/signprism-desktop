// The spoken version's file, saved and shared from the main process (Message mix): only for a link in the list, from
// its own link page's route, as an MP3 with a name that carries no English; the shared copy removed afterwards. No
// real dialog, share menu, file or network is touched here.
import { describe, expect, test, vi } from "vitest";
import { createLinkAudio, type LinkAudioDeps, MAX_AUDIO_BYTES, SHARED_FILE_MS } from "./linkAudio";

const MP3 = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0, 0, 0, 0, 0, 0, 0xff, 0xfb, 0x90, 0x00]);
const ID = "0b9d7e2c-3f1a-4c5b-8d6e-7f8a9b0c1d2e";
const LINK = "https://signprism.app/m/AbCdEfGhIjKlMnOpQrStUv";

function deps(over: Partial<LinkAudioDeps> = {}) {
  const written = new Map<string, Uint8Array>();
  const folders: string[] = [];
  const removed: string[] = [];
  const shared: string[] = [];
  const timers: (() => void)[] = [];
  const asked: string[] = [];
  const d: LinkAudioDeps = {
    urlOf: (id) => (id === ID ? LINK : null),
    fetch: vi.fn(async (url: RequestInfo | URL) => {
      asked.push(String(url));
      return new Response(MP3, { headers: { "content-type": "audio/mpeg", "content-length": String(MP3.length) } });
    }) as unknown as typeof fetch,
    canShare: true,
    fileName: "spoken-version.mp3",
    chooseFile: async (name) => `/Users/someone/Downloads/${name}`,
    writeFile: async (path, bytes) => void written.set(path, bytes),
    makeFolder: async () => {
      const f = `/tmp/app-share-${folders.length + 1}`;
      folders.push(f);
      return f;
    },
    removeFolder: async (f) => void removed.push(f),
    join: (folder, name) => `${folder}/${name}`,
    share: async (path) => void shared.push(path),
    later: (fn) => void timers.push(fn),
    ...over,
  };
  return { d, written, folders, removed, shared, timers, asked };
}

describe("Save audio file", () => {
  test("saves the MP3 from the link's own route where the person chooses, under a name with nothing of its English", async () => {
    const t = deps();
    expect(await createLinkAudio(t.d).save(ID)).toBe("saved");
    expect(t.asked).toEqual([`${LINK}/audio`]);
    expect([...t.written]).toEqual([["/Users/someone/Downloads/spoken-version.mp3", MP3]]);
  });

  test("a dialog closed is canceled; a link not in the list, an answer that is not an MP3, or one too large, saves nothing", async () => {
    const closed = deps({ chooseFile: async () => null });
    expect(await createLinkAudio(closed.d).save(ID)).toBe("canceled");
    expect(closed.written.size).toBe(0);

    const other = deps();
    expect(await createLinkAudio(other.d).save("not-in-the-list")).toBe("failed");
    expect(other.asked).toEqual([]);

    for (const answer of [
      new Response("<html>", { headers: { "content-type": "text/html" } }),
      new Response(new Uint8Array([1, 2, 3, 4]), { headers: { "content-type": "audio/mpeg" } }),
      new Response(MP3, { headers: { "content-type": "audio/mpeg", "content-length": String(MAX_AUDIO_BYTES + 1) } }),
      new Response("gone", { status: 404 }),
    ]) {
      const t = deps({ fetch: (async () => answer) as unknown as typeof fetch });
      expect(await createLinkAudio(t.d).save(ID)).toBe("failed");
      expect(t.written.size).toBe(0);
    }
    const offline = deps({ fetch: (async () => Promise.reject(new TypeError("offline"))) as unknown as typeof fetch });
    expect(await createLinkAudio(offline.d).save(ID)).toBe("failed");
  });
});

describe("Share audio file", () => {
  test("on a Mac: the file in a folder of its own, the share menu with it, and the folder removed afterwards and at quit", async () => {
    const t = deps();
    const audio = createLinkAudio(t.d);
    expect(await audio.share(ID)).toBe("shared");
    expect(t.shared).toEqual(["/tmp/app-share-1/spoken-version.mp3"]);
    expect(t.written.get("/tmp/app-share-1/spoken-version.mp3")).toEqual(MP3);
    expect(t.removed).toEqual([]);
    // Later, once the app it went to has had time to read it.
    t.timers[0]!();
    await Promise.resolve();
    expect(t.removed).toEqual(["/tmp/app-share-1"]);
    // One still there when the app quits goes then, and each once.
    await audio.share(ID);
    expect(audio.leftOver()).toEqual(["/tmp/app-share-2"]);
    expect(audio.leftOver()).toEqual([]);
    t.timers[1]!();
    await Promise.resolve();
    expect(t.removed).toEqual(["/tmp/app-share-1"]);
    expect(SHARED_FILE_MS).toBeGreaterThanOrEqual(60_000);
  });

  test("not on Windows: nothing is fetched, written or shown; a share menu that fails removes its file at once", async () => {
    const windows = deps({ canShare: false });
    const audio = createLinkAudio(windows.d);
    expect(audio.canShare).toBe(false);
    expect(await audio.share(ID)).toBe("failed");
    expect(windows.asked).toEqual([]);
    expect(windows.folders).toEqual([]);

    const broken = deps({ share: async () => Promise.reject(new Error("no menu")) });
    expect(await createLinkAudio(broken.d).share(ID)).toBe("failed");
    expect(broken.removed).toEqual(["/tmp/app-share-1"]);
  });

  test("asked from the note: the dialog and the share menu are told so, to open where the note is, not at a hidden panel", async () => {
    const from: unknown[] = [];
    const t = deps({ chooseFile: async (name, at) => (from.push(["dialog", at]), `/Users/someone/Downloads/${name}`), share: async (_path, at) => void from.push(["share", at]) });
    const audio = createLinkAudio(t.d);
    expect(await audio.save(ID, "note")).toBe("saved");
    expect(await audio.share(ID, "note")).toBe("shared");
    expect(await audio.save(ID)).toBe("saved");
    expect(from).toEqual([["dialog", "note"], ["share", "note"], ["dialog", undefined]]);
  });
});
