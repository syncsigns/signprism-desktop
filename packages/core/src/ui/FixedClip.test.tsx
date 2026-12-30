// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { CLIP_IDS, createClipSource, MISSING_FOR_MS } from "../clips";
import type { ClipId, ClipSource } from "../clips";
import { strings } from "../copy/strings";
import { ClipSourceProvider, FixedClip } from "./FixedClip";

/** Not a clip of a person's: a few made-up bytes, which is all jsdom needs of a file. */
const bytes = () => new Blob([new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112])], { type: "video/mp4" });
/** The file arrives and the clip is drawn; then long enough for clips that came into view together to choose which plays by itself (120 ms). */
const settle = async () => {
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  await act(async () => { await new Promise((r) => setTimeout(r, 160)); });
};

let played: ReturnType<typeof vi.fn>;
beforeEach(() => {
  played = vi.fn().mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(played as never);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => "blob:clip");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const text = <p data-text="">Click where your English should go.</p>;
const withSource = (source: ClipSource | null, id: ClipId = "how-1") => (
  <ClipSourceProvider source={source}>
    <FixedClip id={id}>{text}</FixedClip>
  </ClipSourceProvider>
);

describe("FixedClip with no clip", () => {
  test("with no source, the text stands alone: no video, no button, nothing kept for them", () => {
    const { container } = render(withSource(null));
    expect(container.querySelector("video")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(container.querySelector("figure")).toBeNull();
    expect(screen.getByText("Click where your English should go.")).toBeTruthy();
  });

  test("a clip that is not there (no file) leaves exactly the text, and nothing changes when the answer comes", async () => {
    const source = vi.fn<ClipSource>().mockResolvedValue(null);
    const { container } = render(withSource(source));
    const before = container.innerHTML;
    await settle();
    expect(source).toHaveBeenCalledWith("how-1");
    expect(container.innerHTML).toBe(before);
    expect(container.querySelector("video")).toBeNull();
  });

  test("a source that fails leaves the text alone", async () => {
    const { container } = render(withSource(() => Promise.reject(new Error("offline"))));
    await settle();
    expect(container.querySelector("video")).toBeNull();
    expect(screen.getByText("Click where your English should go.")).toBeTruthy();
  });

  test("the text is the same element before and after a clip joins it: it does not move", async () => {
    const { container } = render(withSource(async () => bytes()));
    const before = container.querySelector("[data-text]");
    await settle();
    expect(container.querySelector("video")).not.toBeNull();
    expect(container.querySelector("[data-text]")).toBe(before);
  });

  test("a file that cannot be played takes the clip back out: no broken video stays", async () => {
    const { container } = render(withSource(async () => bytes()));
    await settle();
    fireEvent.error(container.querySelector("video")!);
    await settle();
    expect(container.querySelector("video")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("Click where your English should go.")).toBeTruthy();
  });
});

describe("FixedClip with a clip", () => {
  test("it plays by itself once, muted, with no controls of the browser's, and the clip is hidden from a screen reader", async () => {
    const { container } = render(withSource(async () => bytes()));
    await settle();
    const video = container.querySelector("video")!;
    expect(video.muted).toBe(true);
    expect(video.hasAttribute("controls")).toBe(false);
    expect(video.getAttribute("aria-hidden")).toBe("true");
    expect(video.hasAttribute("loop")).toBe(false);
    expect(played).toHaveBeenCalledTimes(1);
  });

  test("its one button says what it does with the clip's name, and goes Pause, then Play again", async () => {
    const { container } = render(withSource(async () => bytes(), "how-2"));
    await settle();
    const button = screen.getByRole("button", { name: strings.clip.pauseLabel("Step 2") });
    expect(button.textContent).toBe("");
    fireEvent.click(button);
    await settle();
    expect(screen.getByRole("button", { name: strings.clip.playLabel("Step 2") }).textContent).toBe("");
    fireEvent.ended(container.querySelector("video")!);
    await settle();
    expect(screen.getByRole("button", { name: strings.clip.replayLabel("Step 2") }).textContent).toBe("");
  });

  test("with less motion asked for, it does not play by itself: Play is there, and a press plays it", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduce"), addEventListener: () => {}, removeEventListener: () => {} }));
    render(withSource(async () => bytes()));
    await settle();
    expect(played).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: strings.clip.playLabel("Step 1") }));
    await settle();
    expect(played).toHaveBeenCalledTimes(1);
  });

  test("when the browser refuses to play by itself, the clip waits with its Play button", async () => {
    played.mockRejectedValueOnce(new DOMException("blocked", "NotAllowedError"));
    render(withSource(async () => bytes()));
    await settle();
    expect(screen.getByRole("button", { name: strings.clip.playLabel("Step 1") })).toBeTruthy();
  });

  test("the clip's object address is let go when the text goes", async () => {
    const { unmount } = render(withSource(async () => bytes()));
    await settle();
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:clip");
  });
});

describe("one clip at a time", () => {
  const several = (ids: ClipId[]) => (
    <ClipSourceProvider source={async () => bytes()}>
      {ids.map((id) => (
        <FixedClip key={id} id={id}>
          <p>{strings.clip.what[id]}</p>
        </FixedClip>
      ))}
    </ClipSourceProvider>
  );

  test("of three clips in a window only the first plays by itself; the others wait with Play", async () => {
    render(several(["how-1", "how-2", "how-3"]));
    await settle();
    expect(played).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: strings.clip.pauseLabel("Step 1") })).toBeTruthy();
    expect(screen.getByRole("button", { name: strings.clip.playLabel("Step 2") })).toBeTruthy();
    expect(screen.getByRole("button", { name: strings.clip.playLabel("Step 3") })).toBeTruthy();
  });

  test("playing another pauses the one that was playing, and only one is ever playing", async () => {
    const pause = vi.spyOn(HTMLMediaElement.prototype, "pause");
    render(several(["how-1", "how-2", "how-3"]));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: strings.clip.playLabel("Step 3") }));
    await settle();
    expect(pause).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: strings.clip.playLabel("Step 1") })).toBeTruthy();
    expect(screen.getByRole("button", { name: strings.clip.pauseLabel("Step 3") })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: strings.clip.playLabel("Step 2") }));
    await settle();
    expect(screen.getAllByRole("button", { name: /^Pause the signed clip/ })).toHaveLength(1);
    expect(screen.getByRole("button", { name: strings.clip.pauseLabel("Step 2") })).toBeTruthy();
  });

  test("a clip whose play has not begun yet is paused too when another starts, and stays paused when its play comes", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduce"), addEventListener: () => {}, removeEventListener: () => {} }));
    const pause = vi.spyOn(HTMLMediaElement.prototype, "pause");
    let begin!: () => void;
    played.mockImplementationOnce(() => new Promise<void>((resolve) => (begin = resolve)));
    render(several(["how-1", "how-2"]));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: strings.clip.playLabel("Step 1") }));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: strings.clip.playLabel("Step 2") }));
    await settle();
    expect(pause).toHaveBeenCalledTimes(1);
    // The first clip's play begins only now, after it was paused: it stays paused.
    await act(async () => { begin(); await Promise.resolve(); });
    await settle();
    expect(screen.getByRole("button", { name: strings.clip.playLabel("Step 1") })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Pause the signed clip/ })).toHaveLength(1);
    expect(screen.getByRole("button", { name: strings.clip.pauseLabel("Step 2") })).toBeTruthy();
  });

  test("of two in view together, the first on the page plays by itself, whichever file arrived first", async () => {
    let release!: () => void;
    const slow = new Promise<Blob>((resolve) => { release = () => resolve(bytes()); });
    const source: ClipSource = (id) => (id === "how-1" ? slow : Promise.resolve(bytes()));
    const { container } = render(
      <ClipSourceProvider source={source}>
        {(["how-1", "how-2"] as ClipId[]).map((id) => (
          <FixedClip key={id} id={id}>
            <p>{strings.clip.what[id]}</p>
          </FixedClip>
        ))}
      </ClipSourceProvider>,
    );
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    release();
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    await settle();
    const names = [...container.querySelectorAll("button")].map((b) => b.getAttribute("aria-label"));
    expect(played).toHaveBeenCalledTimes(1);
    expect(names).toEqual([strings.clip.pauseLabel("Step 1"), strings.clip.playLabel("Step 2")]);
  });

  test("a clip that has ended stays 'Play again' when another starts", async () => {
    const { container } = render(several(["how-1", "how-2"]));
    await settle();
    fireEvent.ended(container.querySelectorAll("video")[0]!);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: strings.clip.playLabel("Step 2") }));
    await settle();
    expect(screen.getByRole("button", { name: strings.clip.replayLabel("Step 1") })).toBeTruthy();
  });

  test("the turn to play by itself is given back when that clip goes: a notice shown again plays once more", async () => {
    const first = render(several(["notice"]));
    await settle();
    expect(played).toHaveBeenCalledTimes(1);
    first.unmount();
    render(several(["notice"]));
    await settle();
    expect(played).toHaveBeenCalledTimes(2);
  });

  test("with less motion asked for, none plays by itself, and a press on one still pauses another that was pressed", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduce"), addEventListener: () => {}, removeEventListener: () => {} }));
    render(several(["how-1", "how-2"]));
    await settle();
    expect(played).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: strings.clip.playLabel("Step 1") }));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: strings.clip.playLabel("Step 2") }));
    await settle();
    expect(screen.getByRole("button", { name: strings.clip.playLabel("Step 1") })).toBeTruthy();
  });

  test("the button is small and beside the picture, not a bar under it: 44 by 44, never over the video", async () => {
    const { container } = render(withSource(async () => bytes()));
    await settle();
    const button = screen.getByRole("button");
    expect(button.className).toMatch(/\bsize-11\b/);
    expect(button.className).not.toMatch(/\bw-full\b/);
    expect(container.querySelector("video")!.parentElement!.contains(button)).toBe(false);
    expect(button.className).not.toMatch(/\babsolute\b/);
  });
});

describe("the seven clips", () => {
  test("there are seven, each with a name for its button and the file the signer is asked for", () => {
    expect([...CLIP_IDS]).toEqual(["notice", "how-1", "how-2", "how-3", "after-type", "after-unsure", "after-check"]);
    for (const id of CLIP_IDS) expect(strings.clip.what[id]).toBeTruthy();
  });
});

describe("createClipSource", () => {
  const reply = (body: Blob | null, init: { status?: number; type?: string; length?: number } = {}) =>
    ({
      ok: (init.status ?? 200) < 400,
      status: init.status ?? 200,
      headers: new Headers({ "content-type": init.type ?? "video/mp4", ...(init.length ? { "content-length": String(init.length) } : {}) }),
      blob: async () => body ?? new Blob([]),
    }) as Response;

  test("the desktop app asks {site}/api/clips/{id} with its invitation's proof only, and no cookie or referrer", async () => {
    const calls: [string, RequestInit][] = [];
    const get = createClipSource({
      base: "https://signprism.app/",
      proof: () => ({ Authorization: "Bearer made-up-token" }),
      fetch: async (url, init) => (calls.push([String(url), init ?? {}]), reply(bytes())),
    });
    const blob = await get("how-3");
    expect(blob?.type).toBe("video/mp4");
    expect(calls).toHaveLength(1);
    expect(calls[0]![0]).toBe("https://signprism.app/api/clips/how-3");
    expect(calls[0]![1]).toMatchObject({ method: "GET", credentials: "omit", referrerPolicy: "no-referrer", headers: { Authorization: "Bearer made-up-token" } });
  });

  test("with no invitation to show, no request is made at all", async () => {
    const fetch = vi.fn(async () => reply(bytes()));
    const get = createClipSource({ base: "https://signprism.app", proof: () => null, fetch });
    for (const id of CLIP_IDS) expect(await get(id)).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  test("a page's own site is asked by its path, and its own cookie goes with it", async () => {
    const seen: [string, RequestInit][] = [];
    await createClipSource({ base: "", fetch: async (url, init) => (seen.push([String(url), init ?? {}]), reply(bytes())) })("notice");
    expect(seen.map((s) => s[0])).toEqual(["/api/clips/notice"]);
    expect(seen[0]![1]).toMatchObject({ credentials: "same-origin", referrerPolicy: "no-referrer", headers: {} });
  });

  test("no file, a page in its place, an empty or oversized file, or a failed request: null, never a throw", async () => {
    const huge = reply(bytes(), { length: 99 * 1024 * 1024 });
    for (const answer of [reply(null, { status: 404 }), reply(bytes(), { type: "text/html" }), reply(null), huge]) {
      expect(await createClipSource({ base: "", fetch: async () => answer })("how-1")).toBeNull();
    }
    expect(await createClipSource({ base: "", fetch: () => Promise.reject(new Error("offline")) })("how-1")).toBeNull();
  });

  test("a clip found is kept for the run; one missing is asked for again after a minute, not before", async () => {
    let clock = 0;
    let n = 0;
    const get = createClipSource({ base: "", now: () => clock, fetch: async () => (n++ === 0 ? reply(null, { status: 404 }) : reply(bytes())) });
    expect(await get("how-1")).toBeNull();
    clock += MISSING_FOR_MS - 1;
    expect(await get("how-1")).toBeNull();
    expect(n).toBe(1);
    clock += 1;
    expect(await get("how-1")).not.toBeNull();
    await get("how-1");
    expect(n).toBe(2);
  });

  test("an id that is not one of the seven is never asked for", async () => {
    const fetch = vi.fn();
    expect(await createClipSource({ base: "", fetch })("../secret" as ClipId)).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
});
