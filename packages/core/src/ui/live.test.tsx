// @vitest-environment jsdom
// English while you sign: the panels with a live session beside the recording. The session is made up (testkit's
// fakeLive); the English in these tests is made up too.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createRef, StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createReplayBackend } from "../backend/replay";
import type { ReplayFixture } from "../backend/replay";
import { strings } from "../copy/strings";
import { SHIPPED_CONTEXTS } from "../shape/presets";
import type { SessionState } from "../session/machine";
import type { Backend, Destination, Take } from "../types";
import { Composer } from "./Composer";
import type { ComposerHandle, ComposerSettings } from "./Composer";
import { LiveEnglish } from "./LiveEnglish";
import { CameraError } from "../recorder/camera";
import { fakeDevices, fakeLive, fakeStream, liveResult, shapedOf, stubMedia, translationOf } from "./testkit";

type ShapeInput = Parameters<Backend["shape"]>[0];

beforeEach(stubMedia);
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const CONTEXTS = SHIPPED_CONTEXTS.map((c) => (c.id === "email" ? { ...c, settings: { ...c.settings, after: "check" as const } } : c));
const settings = (names: string[] = []): ComposerSettings => ({
  names, noticeSeen: true, contexts: CONTEXTS, fallback: { style: "message", after: "check", language: "en" }, onNoticeSeen: vi.fn(), onContextChosen: vi.fn(),
});
const DESTINATIONS: Destination[] = ["type", "email", "post", "video"];
const FIXTURE: ReplayFixture = { translation: translationOf("from the recording"), shaped: shapedOf("From the recording.") };

/**
 * A backend that records what is translated and shaped, and answers as replay does. Translations wait for release()
 * while `held` is true, so the panel that waits for one can be seen.
 */
function watched(over: Partial<Backend> = {}) {
  const replay = createReplayBackend([FIXTURE]);
  const translated: Take[] = [];
  const hints: (string | undefined)[] = [];
  const shaped: ShapeInput[] = [];
  const waiting: (() => void)[] = [];
  const control = {
    held: true,
    release: () => { for (const go of waiting.splice(0)) go(); },
  };
  const backend: Backend = {
    ...replay,
    translate: (take, o) => {
      translated.push(take);
      hints.push(o?.hint);
      if (!control.held) return replay.translate(take, o);
      return new Promise((ok, no) => waiting.push(() => void replay.translate(take, o).then(ok, no)));
    },
    shape: async (input) => {
      shaped.push(input);
      return shapedOf(input.phrases.map((p) => p.text).join(" ").replace(/^./, (c) => c.toUpperCase()));
    },
    ...over,
  };
  return { backend, translated, hints, shaped, control };
}

function setup(over: { backend?: Backend; appName?: string; strict?: boolean; live?: ReturnType<typeof fakeLive> | null; tracker?: boolean; camera?: () => Promise<MediaStream>; names?: string[] } = {}) {
  const onFinishing = vi.fn<(finishing: boolean) => void>();
  const fake = fakeDevices({ tracker: over.tracker, camera: over.camera });
  const live = over.live === undefined ? fakeLive() : over.live;
  const w = watched();
  const backend = over.backend ?? w.backend;
  const onSend = vi.fn<(d: Destination, english: string, s: SessionState) => Promise<void>>(async () => {});
  const handle = createRef<ComposerHandle>();
  const ui = (
    <Composer
      ref={handle}
      backend={backend}
      destinations={DESTINATIONS}
      onSend={onSend}
      context={{ appName: over.appName ?? "Mail" }}
      settings={settings(over.names)}
      devices={{ ...fake.devices, createLive: live?.createLive ?? null }}
      onFinishing={onFinishing}
    />
  );
  const view = render(over.strict ? <StrictMode>{ui}</StrictMode> : ui);
  return { ...view, ...fake, live, onSend, handle, w, onFinishing };
}

const settle = () => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); });
const tap = async (h: ReturnType<typeof setup>) => {
  await act(async () => h.handle.current!.tap());
  await settle();
};
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const stageOf = (h: { container: HTMLElement }) => h.container.querySelector("[data-stage]")?.getAttribute("data-stage");
// The heading also appears during shaping. The session accepts Sign again and Sign more only once it reaches check.
const waitForReview = async (h: ReturnType<typeof setup>) => {
  await waitFor(() => expect(stageOf(h)).toBe("check"));
  expect(screen.getByRole("heading", { name: strings.check.title })).toBeTruthy();
};
const done = async () => {
  fireEvent.click(button(strings.camera.done));
  await settle();
};
/** The words in the panel's well, as a person sees them. */
const wellText = (h: { container: HTMLElement }) => h.container.querySelector("[data-live-words]")?.textContent ?? null;

describe("one take, one id, one session", () => {
  test("the session opens as the camera panel opens, before the camera, and the take, the session and the recording share one id", async () => {
    let cameraAsked = -1;
    const live = fakeLive();
    const { fakeStream } = await import("./testkit");
    const stream = fakeStream();
    const h = setup({
      live,
      camera: async () => {
        cameraAsked = live.createLive.mock.calls.length;
        return stream;
      },
    });
    h.w.control.held = false;
    await tap(h);
    expect(h.live!.createLive).toHaveBeenCalledTimes(1);
    expect(cameraAsked).toBe(1);
    const s = h.live!.sessions[0]!;
    expect(s.started).toEqual([s.madeWith]);
    expect(s.cameras).toEqual([stream]);
    await done();
    await act(async () => s.finish(null, "no_final"));
    await settle();
    expect(h.w.translated.map((t) => t.id)).toEqual([s.madeWith]);
  });

  test("never two sessions for one panel, in React's development double mount too; unmount closes it", async () => {
    vi.useFakeTimers();
    const h = setup({ strict: true });
    await tap(h);
    expect(h.live!.createLive).toHaveBeenCalledTimes(1);
    expect(h.live!.sessions[0]!.started).toHaveLength(1);
    expect(h.live!.sessions[0]!.closed).toBe(false);
    h.unmount();
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(h.live!.sessions[0]!.closed).toBe(true);
  });

  test("cancel closes the session at once; the next panel opens a new one", async () => {
    const h = setup();
    await tap(h);
    fireEvent.keyDown(button(strings.camera.done), { key: "Escape" });
    await settle();
    expect(h.live!.sessions[0]!.closed).toBe(true);
    await tap(h);
    expect(h.live!.createLive).toHaveBeenCalledTimes(2);
    expect(h.live!.sessions[1]!.started).toEqual([h.live!.sessions[1]!.madeWith]);
  });

  test("Sign again keeps the session and starts the next take on it, with a new id; one that cannot take it is closed and replaced", async () => {
    const h = setup();
    await tap(h);
    const s = h.live!.sessions[0]!;
    await done();
    await act(async () => s.finish(liveResult("first take")));
    await waitForReview(h);
    fireEvent.click(button(strings.check.signAgain));
    await settle();
    expect(h.live!.createLive).toHaveBeenCalledTimes(1);
    expect(s.started).toHaveLength(2);
    expect(s.started[1]).not.toBe(s.started[0]);
    await done();
    await act(async () => s.finish(null, "connection"));
    await settle();
    // The take turned to its recording, with its own id.
    expect(h.w.translated.map((t) => t.id)).toEqual([s.started[1]]);
    await act(async () => h.w.control.release());
    await waitForReview(h);
    fireEvent.click(button(strings.check.signMore));
    await settle();
    expect(s.closed).toBe(true);
    expect(h.live!.createLive).toHaveBeenCalledTimes(2);
    expect(h.live!.sessions[1]!.started).toEqual([h.live!.sessions[1]!.madeWith]);
  });

  test("a camera that fails after Sign again, then Back: the take it opened is let go, and the session takes the next", async () => {
    let cameras = 0;
    const h = setup({
      camera: async () => {
        cameras++;
        if (cameras === 2) throw new CameraError("busy");
        return fakeStream();
      },
    });
    await tap(h);
    const s = h.live!.sessions[0]!;
    await done();
    await act(async () => s.finish(liveResult("first take")));
    await waitForReview(h);
    fireEvent.click(button(strings.check.signAgain));
    await settle();
    expect(screen.getByRole("heading", { name: strings.errors.codes.camera_busy.title })).toBeTruthy();
    expect(s.started).toHaveLength(2);
    fireEvent.click(button(new RegExp(strings.errors.back)));
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    expect(screen.getByRole("heading", { name: strings.check.title })).toBeTruthy();
    // The take the failed panel opened is stopped, so the session is free for the next.
    expect(s.stops).toBe(2);
    expect(s.canTake()).toBe(true);
    fireEvent.click(button(strings.check.signMore));
    await settle();
    expect(h.live!.createLive).toHaveBeenCalledTimes(1);
    expect(s.started).toHaveLength(3);
  });

  test("a new camera panel never shows the last take's English, not even on its first drawing", async () => {
    const h = setup();
    await tap(h);
    const s = h.live!.sessions[0]!;
    await act(async () => s.text("Made-up first words", "here"));
    await done();
    await act(async () => s.finish(liveResult("Made-up first words here.")));
    await waitForReview(h);
    const shown = new Set<string>();
    const look = () => h.container.querySelectorAll("[data-live] p").forEach((e) => shown.add(e.textContent ?? ""));
    const seen = new MutationObserver(look);
    seen.observe(h.container, { subtree: true, childList: true, characterData: true });
    fireEvent.click(button(strings.check.signAgain));
    look();
    await settle();
    seen.disconnect();
    expect(["camera", "signing"]).toContain(stageOf(h));
    expect(shown.size).toBeGreaterThan(0);
    expect([...shown].join(" | ")).not.toContain("Made-up first words");
  });

  test("hands already up at the tracker's first look, 3 s after the camera opened: the take starts from the camera's start, not the look", async () => {
    vi.useFakeTimers();
    const h = setup({ tracker: true });
    let load!: (t: typeof h.tracker) => void;
    h.control.makeTracker.mockImplementation(() => new Promise((r) => { load = r; }));
    await tap(h);
    h.control.hands = [{ wristY: 0.5 }];
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    await act(async () => load(h.tracker));
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    expect(stageOf(h)).toBe("signing");
    const s = h.live!.sessions[0]!;
    // Not a rise at the look: when the hands rose is not known, so nothing before the look may be cut.
    expect(s.rose).toEqual([]);
    expect(s.startedFrom).toEqual([h.recorders[0]!.madeAt]);
    // The line was never told the tracker is watching with the hands down: it still holds from the camera's start.
    expect(s.trackingTold).toBe(0);
    // The recording is the first, from the camera's start, and the timer counts from there.
    expect(h.recorders).toHaveLength(1);
    expect(h.recorders[0]!.cancelled).toBe(false);
    expect(screen.getByText("0:03")).toBeTruthy();
    expect(screen.getByText(/\/ 0:30/)).toBeTruthy();
  });

  for (const [what, lateMs, downMs] of [["one missed look at the tracker's first look, 3 s late", 3000, 66], ["the hands down for 1.2 s at the tracker's first look, 5 s late", 5000, 1200]] as const) {
    test(`${what}, then the hands up: the rise is still not known, and the take starts from the camera's start`, async () => {
      vi.useFakeTimers();
      const h = setup({ tracker: true });
      let load!: (t: typeof h.tracker) => void;
      h.control.makeTracker.mockImplementation(() => new Promise((r) => { load = r; }));
      await tap(h);
      await act(async () => { await vi.advanceTimersByTimeAsync(lateMs); });
      h.control.hands = [];
      await act(async () => load(h.tracker));
      await act(async () => { await vi.advanceTimersByTimeAsync(downMs); });
      h.control.hands = [{ wristY: 0.5 }];
      await act(async () => { await vi.advanceTimersByTimeAsync(400); });
      expect(stageOf(h)).toBe("signing");
      const s = h.live!.sessions[0]!;
      expect(s.rose).toEqual([]);
      expect(s.startedFrom).toEqual([h.recorders[0]!.madeAt]);
      expect(s.trackingTold).toBe(0);
      expect(h.recorders[0]!.cancelled).toBe(false);
    });
  }

  test("a tracker that first sees the hands down tells the session so; a rise after that is told with its own time", async () => {
    vi.useFakeTimers();
    const h = setup({ tracker: true });
    await tap(h);
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    const s = h.live!.sessions[0]!;
    expect(s.trackingTold).toBe(1);
    h.control.hands = [{ wristY: 0.5 }];
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    expect(s.rose).toHaveLength(1);
    expect(s.startedFrom).toEqual([]);
    expect(s.trackingTold).toBe(1);
  });

  test("the hands' rise is told with its own time, and no tracker tells where the take counts from", async () => {
    vi.useFakeTimers();
    const h = setup({ tracker: true });
    await tap(h);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    h.control.hands = [{ wristY: 0.5 }];
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    expect(stageOf(h)).toBe("signing");
    const s = h.live!.sessions[0]!;
    expect(s.rose).toHaveLength(1);
    expect(s.rose[0]).toBeLessThanOrEqual(Date.now());
    expect(s.startedFrom).toEqual([]);
    cleanup();
    const n = setup();
    await tap(n);
    expect(n.live!.sessions[0]!.startedFrom).toEqual([n.recorders[0]!.madeAt]);
  });
});

describe("only the final goes on", () => {
  test("only the final is ever handed on for typing, never a draft", async () => {
    const h = setup({ appName: "Slack" });
    await tap(h);
    const s = h.live!.sessions[0]!;
    await act(async () => s.text("I can", "meet"));
    expect(wellText(h)).toContain("I can meet");
    await done();
    await act(async () => s.text("I can meet you"));
    expect(h.onSend).not.toHaveBeenCalled();
    await act(async () => s.finish(liveResult("I can meet Friday.", { drafts: ["I can meet", "I can meet you"] })));
    await waitFor(() => expect(h.onSend).toHaveBeenCalledTimes(1));
    expect(h.onSend).toHaveBeenCalledWith("type", "I can meet Friday.", expect.anything(), { voiceId: null });
    expect(h.w.shaped).toHaveLength(1);
    expect(h.w.shaped[0]!.phrases.map((p) => p.text)).toEqual(["I can meet Friday."]);
    expect(h.w.shaped[0]!.drafts).toEqual(["I can meet", "I can meet you"]);
  });

  test("a live result means the recording is never sent", async () => {
    const h = setup();
    await tap(h);
    await done();
    await act(async () => h.live!.sessions[0]!.finish(liveResult("Made-up English.")));
    await waitFor(() => expect(screen.getByRole("heading", { name: strings.check.title })).toBeTruthy());
    expect(h.w.translated).toEqual([]);
    // The clip on the check panel is the recording's.
    expect(screen.getByLabelText(strings.check.clip)).toBeTruthy();
  });

  test("phrase times are moved to count from the recording's start", async () => {
    // One clock that stands still, so the recording's start is the time the fake recorder notes.
    vi.spyOn(Date, "now").mockReturnValue(50_000);
    const h = setup();
    await tap(h);
    const startedAt = h.recorders[0]!.madeAt;
    await done();
    await act(async () => h.live!.sessions[0]!.finish(liveResult("Made-up English.", { fromMs: startedAt + 700 })));
    await waitFor(() => expect(h.w.shaped).toHaveLength(1));
    expect(h.w.shaped[0]!.phrases[0]).toMatchObject({ startMs: 1100, endMs: 3100 });
  });
});

describe("names in use", () => {
  const NAMES = ["Jahn", "Mariel", "jahn", " Okonkwo "];

  test("a take sent as its recording carries the names as recognition's hint, and its English goes to shaping with them", async () => {
    const h = setup({ live: null, names: NAMES });
    h.w.control.held = false;
    await tap(h);
    await done();
    await waitFor(() => expect(h.w.shaped).toHaveLength(1));
    expect(h.w.hints).toEqual(["Jahn, Mariel, Okonkwo"]);
    expect(h.w.shaped[0]!.names).toEqual(["Jahn", "Mariel", "Okonkwo"]);
  });

  test("a live take sends no recording, so no hint; its English goes to shaping with the names", async () => {
    const h = setup({ names: NAMES });
    await tap(h);
    await done();
    await act(async () => h.live!.sessions[0]!.finish(liveResult("I met Jon today.")));
    await waitFor(() => expect(h.w.shaped).toHaveLength(1));
    expect(h.w.translated).toEqual([]);
    expect(h.w.shaped[0]!.names).toEqual(["Jahn", "Mariel", "Okonkwo"]);
  });

  test("shaping gets the names our server takes: the first 100, none longer than 100 characters", async () => {
    const many = [...Array.from({ length: 150 }, (_, i) => `Name${i}`)];
    many.splice(3, 0, "x".repeat(101));
    const h = setup({ names: many });
    await tap(h);
    await done();
    await act(async () => h.live!.sessions[0]!.finish(liveResult("Made-up English.")));
    await waitFor(() => expect(h.w.shaped).toHaveLength(1));
    const sent = h.w.shaped[0]!.names;
    expect(sent).toHaveLength(100);
    expect(sent[0]).toBe("Name0");
    expect(sent.every((n) => n.length <= 100)).toBe(true);
  });
});

describe("the recording, when live gives nothing", () => {
  test("a null live result sends the recording once, with the same take id, and says half a minute at once", async () => {
    const h = setup();
    await tap(h);
    const s = h.live!.sessions[0]!;
    await act(async () => s.text("I can"));
    await done();
    expect(h.w.translated).toEqual([]);
    // While the live English is awaited the panel says it is finishing, and keeps the English where it was.
    expect(screen.getByRole("heading", { name: strings.camera.finishing })).toBeTruthy();
    expect(screen.queryByText(strings.translating.oneLine)).toBeNull();
    expect(wellText(h)).toContain("I can");
    // The page is told the camera panel stays up, so it keeps the panel's width.
    expect(h.onFinishing.mock.calls).toEqual([[true]]);
    await act(async () => s.finish(null, "no_final"));
    await settle();
    expect(screen.getByText(strings.translating.oneLine)).toBeTruthy();
    expect(h.onFinishing.mock.calls).toEqual([[true], [false]]);
    // The draft is gone once the half-minute line shows.
    expect(wellText(h)).toBeNull();
    expect(screen.queryByText("I can")).toBeNull();
    expect(h.w.translated.map((t) => t.id)).toEqual([s.madeWith]);
    await act(async () => h.w.control.release());
    await waitFor(() => expect(screen.getByRole("heading", { name: strings.check.title })).toBeTruthy());
    expect(h.w.translated).toHaveLength(1);
  });

  test("Done while the hand tracker is still loading: no rise was told, so no Finishing; the recording is sent once, with the half-minute line", async () => {
    const h = setup({ tracker: true });
    h.control.makeTracker.mockImplementation(() => new Promise(() => {}));
    await tap(h);
    const s = h.live!.sessions[0]!;
    expect(s.rose).toEqual([]);
    expect(s.startedFrom).toEqual([]);
    // Every heading shown from Done on, however briefly.
    const headings = new Set<string>();
    const seen = new MutationObserver(() => h.container.querySelectorAll("h2").forEach((e) => headings.add(e.textContent ?? "")));
    seen.observe(h.container, { subtree: true, childList: true, characterData: true });
    await done();
    await waitFor(() => expect(screen.getByText(strings.translating.oneLine)).toBeTruthy());
    seen.disconnect();
    expect(s.takeWhy()).toBe("no_rise");
    expect([...headings]).not.toContain(strings.camera.finishing);
    expect(h.w.translated.map((t) => t.id)).toEqual([s.madeWith]);
    await act(async () => h.w.control.release());
    await waitFor(() => expect(screen.getByRole("heading", { name: strings.check.title })).toBeTruthy());
    expect(h.w.translated).toHaveLength(1);
  });

  test("a session that failed during the take: Done sends the recording at once, with the half-minute line", async () => {
    const h = setup();
    await tap(h);
    await act(async () => h.live!.sessions[0]!.fail("connection"));
    await done();
    expect(screen.getByText(strings.translating.oneLine)).toBeTruthy();
    expect(h.w.translated).toHaveLength(1);
  });

  test("with no live session at all the panel is as before: no well, and the usual half-minute line", async () => {
    const h = setup({ live: null });
    await tap(h);
    expect(h.container.querySelector("[data-live]")).toBeNull();
    await done();
    expect(screen.getByText(strings.translating.line)).toBeTruthy();
  });

  test("stopped before the hands rose: the no-hands card at once, and Send it anyway sends the recording", async () => {
    vi.useFakeTimers();
    const h = setup({ tracker: true });
    await tap(h);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    await done();
    expect(h.live!.sessions[0]!.stops).toBe(1);
    expect(screen.getByRole("heading", { name: strings.noHands.title })).toBeTruthy();
    fireEvent.click(button(strings.noHands.sendAnyway));
    await settle();
    expect(h.w.translated).toHaveLength(1);
    expect(screen.getByText(strings.translating.oneLine)).toBeTruthy();
  });
});

describe("live can save a bad recording", () => {
  test("a recording that stalled, with live English: the English goes on, with no clip", async () => {
    const h = setup();
    await tap(h);
    h.control.result = { status: "failed", code: "stalled" };
    await done();
    await act(async () => h.live!.sessions[0]!.finish(liveResult("Saved by live.")));
    await waitFor(() => expect(screen.getByRole("heading", { name: strings.check.title })).toBeTruthy());
    expect(screen.getByText("Saved by live.")).toBeTruthy();
    expect(screen.queryByLabelText(strings.check.clip)).toBeNull();
    expect(h.w.translated).toEqual([]);
  });

  test("with no clip, the notes about doubtful parts do not send the person to a clip", async () => {
    const shaping = watched({ shape: async () => shapedOf("Saved by live.", { doubtful: [{ start: 0, end: 5 }], markersLost: true }) });
    const h = setup({ backend: shaping.backend });
    await tap(h);
    h.control.result = { status: "failed", code: "stalled" };
    await done();
    await act(async () => h.live!.sessions[0]!.finish(liveResult("Saved by live.")));
    await waitFor(() => expect(screen.getByRole("heading", { name: strings.check.title })).toBeTruthy());
    expect(screen.getByText(strings.check.doubtNoteNoClip)).toBeTruthy();
    expect(screen.getByText(strings.check.markersLostNoClip)).toBeTruthy();
    expect(screen.queryByText(strings.check.doubtNote)).toBeNull();
    expect(screen.queryByText(strings.check.markersLost)).toBeNull();
  });

  test("a recording that stalled, and no live English: the recording's error, as before", async () => {
    const h = setup();
    await tap(h);
    h.control.result = { status: "failed", code: "stalled" };
    await done();
    await act(async () => h.live!.sessions[0]!.finish(null, "no_final"));
    await settle();
    expect(screen.getByRole("heading", { name: strings.errors.codes.take_stalled.title })).toBeTruthy();
    expect(h.w.translated).toEqual([]);
  });
});

describe("late answers", () => {
  test("a live result after cancel changes nothing, and the session is closed", async () => {
    const h = setup({ appName: "Slack" });
    await tap(h);
    const s = h.live!.sessions[0]!;
    await done();
    fireEvent.click(button(strings.panel.cancel));
    await settle();
    expect(s.closed).toBe(true);
    expect(stageOf(h)).toBe("idle");
    await act(async () => s.finish(liveResult("Too late.")));
    await settle();
    expect(h.onSend).not.toHaveBeenCalled();
    expect(h.w.translated).toEqual([]);
    expect(stageOf(h)).toBe("idle");
  });
});

describe("the camera's picture", () => {
  test("at Done the last picture stays in its place, dimmed, while the English is finished; the camera stops at once, and the picture goes with the panel", async () => {
    const drawn: unknown[] = [];
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      () => ({ drawImage: (what: unknown) => void drawn.push(what) }) as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(HTMLVideoElement.prototype, "videoWidth", "get").mockReturnValue(1280);
    vi.spyOn(HTMLVideoElement.prototype, "videoHeight", "get").mockReturnValue(720);
    const stream = fakeStream();
    const h = setup({ camera: async () => stream });
    await tap(h);
    const video = h.container.querySelector("video")!;
    expect(h.container.querySelector("[data-still][data-held]")).toBeNull();
    await done();
    await waitFor(() => expect(screen.getByRole("heading", { name: strings.camera.finishing })).toBeTruthy());
    const still = h.container.querySelector<HTMLCanvasElement>(".st-camera [data-still]")!;
    expect(still.hasAttribute("data-held")).toBe(true);
    expect(drawn).toEqual([video]);
    expect(still.width).toBeLessThanOrEqual(640);
    expect(stream.track.stop).toHaveBeenCalled();
    expect(screen.getByText(strings.panel.cameraOff)).toBeTruthy();
    await act(async () => h.live!.sessions[0]!.finish(liveResult("Made-up English.")));
    await waitFor(() => expect(screen.getByRole("heading", { name: strings.check.title })).toBeTruthy());
    expect(h.container.querySelector("[data-still]")).toBeNull();
  });

  // Only the camera state should appear over the signer.
  test("the image carries one label, the camera's state: none that names the signer, before the hands rise or after", async () => {
    vi.useFakeTimers();
    const h = setup({ tracker: true });
    await tap(h);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    const labels = () => [...h.container.querySelectorAll(".st-camera .st-scrim")].map((l) => l.textContent);
    expect(labels()).toEqual([strings.panel.cameraOn]);
    h.control.hands = [{ wristY: 0.5 }];
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    expect(stageOf(h)).toBe("signing");
    expect(labels()).toEqual([strings.panel.cameraOn]);
    expect(strings.camera).not.toHaveProperty("you");
  });
});

describe("the well", () => {
  test("before any English, a quiet hint; the English arrives in the same place", async () => {
    const h = setup();
    await tap(h);
    const well = h.container.querySelector("[data-live]")!;
    expect(well.textContent).toContain(strings.camera.liveHint);
    expect(wellText(h)).toBe("");
    expect(well.querySelector("[data-live-lines]")?.className).toContain("st-live-lines");
    await act(async () => h.live!.sessions[0]!.text("Made up"));
    expect(h.container.querySelector("[data-live]")).toBe(well);
    expect(well.textContent).not.toContain(strings.camera.liveHint);
  });

  test("a session that fails during the take takes its words away and says the English will come when done", async () => {
    const h = setup();
    await tap(h);
    await act(async () => h.live!.sessions[0]!.text("Made up"));
    await act(async () => h.live!.sessions[0]!.fail("connection"));
    expect(wellText(h)).toBe("");
    expect(h.container.querySelector("[data-live]")!.textContent).toContain(strings.camera.liveOff);
  });

  test("the words are hidden from screen readers; one polite region gives them, at most once a second", async () => {
    vi.useFakeTimers();
    const { rerender, container } = render(<LiveEnglish text={{ settled: "", forming: "" }} off={false} />);
    const region = container.querySelector("[aria-live='polite']")!;
    expect(container.querySelector("[data-live-words]")!.closest("[aria-hidden='true']")).not.toBeNull();
    rerender(<LiveEnglish text={{ settled: "I", forming: "can" }} off={false} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(region.textContent).toBe("I can");
    rerender(<LiveEnglish text={{ settled: "I can", forming: "meet" }} off={false} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    rerender(<LiveEnglish text={{ settled: "I can meet", forming: "you" }} off={false} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    expect(region.textContent).toBe("I can");
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(region.textContent).toBe("I can meet you");
  });

  test("forming words are marked as forming, with the label; settled words are not", () => {
    const { container } = render(<LiveEnglish text={{ settled: "I can", forming: "meet" }} off={false} />);
    const words = [...container.querySelectorAll("[data-word]")];
    expect(words.map((w) => [w.textContent, w.hasAttribute("data-forming")])).toEqual([["I", false], ["can", false], ["meet", true]]);
    expect(container.textContent).toContain(strings.camera.forming);
  });

  test("with reduce motion on, LiveEnglish has no transition", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduce"), media: q, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
    const { rerender, container } = render(<LiveEnglish text={{ settled: "", forming: "I can meat" }} off={false} />);
    rerender(<LiveEnglish text={{ settled: "I can", forming: "meet" }} off={false} />);
    expect(container.querySelector(".st-live-motion")).toBeNull();
    expect(container.querySelector("[data-leaving]")).toBeNull();
  });

  test("without reduce motion, a word that changes cross-fades in place: the old one leaves as the new one comes", async () => {
    vi.useFakeTimers();
    const { rerender, container } = render(<LiveEnglish text={{ settled: "", forming: "I can meat" }} off={false} />);
    expect(container.querySelector(".st-live-motion")).not.toBeNull();
    rerender(<LiveEnglish text={{ settled: "I can", forming: "meet" }} off={false} />);
    expect(container.querySelector("[data-leaving]")?.textContent).toBe("meat");
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    expect(container.querySelector("[data-leaving]")).toBeNull();
  });
});
