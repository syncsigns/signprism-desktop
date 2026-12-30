// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import fs from "node:fs";
import path from "node:path";
import { createRef, StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createReplayBackend } from "../backend/replay";
import { applyAnswer } from "../shape/prepare";
import type { ReplayFixture } from "../backend/replay";
import { strings } from "../copy/strings";
import { BackendError } from "../errors";
import { CameraError } from "../recorder/camera";
import { SHIPPED_CONTEXTS } from "../shape/presets";
import type { SessionState, Stage } from "../session/machine";
import { HOLD_REFUSED_MS, oneTracker } from "../session/useSession";
import type { Backend, Destination, Shaped, Take } from "../types";

type ShapeInput = Parameters<Backend["shape"]>[0];
import { Composer } from "./Composer";
import type { ComposerHandle, ComposerSettings, SendExtra } from "./Composer";
import type { SendOutcome } from "../session/useSession";
import { fakeDevices, fakeLive, fakeTake, shapedOf, stubMedia, translationOf } from "./testkit";

beforeEach(stubMedia);
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** The shipped contexts, with Email always checked, so a take in Mail shows the check panel. */
const CONTEXTS = SHIPPED_CONTEXTS.map((c) => (c.id === "email" ? { ...c, settings: { ...c.settings, after: "check" as const } } : c));
/** The take's last two live drafts: the first reads "dinner" where the final reads "lunch". */
const LUNCH_DRAFTS = ["can we meet for dinner", "can we meet for lunch"];
const HANGING: Backend = { ...createReplayBackend([{ translation: translationOf("hi") }]), translate: () => new Promise<never>(() => {}) };

const settings = (over: Partial<ComposerSettings> = {}): ComposerSettings => ({
  names: [],
  noticeSeen: true,
  contexts: CONTEXTS,
  fallback: { style: "message", after: "check", language: "en" },
  onNoticeSeen: vi.fn(),
  onContextChosen: vi.fn(),
  ...over,
});

const DESTINATIONS: Destination[] = ["type", "email", "post", "video"];
const FIXTURE: ReplayFixture = { translation: translationOf("I can meet Friday"), shaped: shapedOf("I can meet on Friday.") };

function setup(over: {
  fixtures?: ReplayFixture[];
  backend?: Backend;
  tracker?: boolean | "fails";
  camera?: () => Promise<MediaStream>;
  settings?: Partial<ComposerSettings>;
  appName?: string | null;
  strict?: boolean;
  destinations?: Destination[];
  maxTakeMs?: number;
  beforeSend?: (d: Destination, english: string, start: { subject: string | null; ready: boolean }) => void;
  prepareAhead?: "lead" | "offered";
  cameraBeside?: boolean;
  mayCheck?: boolean;
  holdRefused?: boolean;
  onStageChange?: (stage: Stage) => void;
  onRefusalHeld?: (held: boolean) => void;
  live?: ReturnType<typeof fakeLive>;
} = {}) {
  const fake = fakeDevices({ tracker: over.tracker, camera: over.camera });
  let backend = over.backend ?? createReplayBackend(over.fixtures ?? [FIXTURE]);
  const onSend = vi.fn<(d: Destination, english: string, s: SessionState, extra: SendExtra) => Promise<SendOutcome>>(async () => {});
  const handle = createRef<ComposerHandle>();
  const s = settings(over.settings);
  const make = (maxTakeMs = over.maxTakeMs) => {
    const ui = (
      <Composer
        ref={handle}
        backend={backend}
        destinations={over.destinations ?? DESTINATIONS}
        onSend={onSend}
        context={{ appName: over.appName === undefined ? "Mail" : over.appName }}
        settings={s}
        devices={over.live ? { ...fake.devices, createLive: over.live.createLive } : fake.devices}
        maxTakeMs={maxTakeMs}
        beforeSend={over.beforeSend}
        prepareAhead={over.prepareAhead}
        cameraBeside={over.cameraBeside}
        mayCheck={over.mayCheck}
        holdRefused={over.holdRefused}
        onStageChange={over.onStageChange}
        onRefusalHeld={over.onRefusalHeld}
      />
    );
    return over.strict ? <StrictMode>{ui}</StrictMode> : ui;
  };
  const view = render(make());
  /** Renders again with this much time left. */
  const timeLeft = async (maxTakeMs: number) => {
    view.rerender(make(maxTakeMs));
    await settle();
  };
  /** Renders again on another backend (the desktop app moving to a person's own key). */
  const useBackend = async (next: Backend) => {
    backend = next;
    view.rerender(make());
    await settle();
  };
  return { ...view, ...fake, backend, onSend, handle, settings: s, timeLeft, useBackend };
}

/** Lets promises and React settle. */
const settle = () => act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });
/** Past the moment after the question card comes up in which a key is not taken for an answer (QUIET_MS). */
const cardQuiet = () => act(async () => { await new Promise((r) => setTimeout(r, 450)); });
const tap = async (h: { handle: { current: ComposerHandle | null } }) => {
  await act(async () => h.handle.current!.tap());
  await settle();
};
const button = (name: string | RegExp) => screen.getByRole("button", { name });

/**
 * Waits until the focus is on `target` (by default the panel's enabled [data-autofocus] button). The focus moves in an
 * effect after a stage's render, so a button can be enabled a moment before it has the focus.
 */
async function focusArrives(target?: () => Element | null) {
  const check = () => {
    const el = target ? target() : document.querySelector("[data-autofocus]:not(:disabled)");
    expect(el).not.toBeNull();
    expect(document.activeElement).toBe(el);
  };
  // Under fake timers waitFor's own timers would never fire; there every render and its effects run inside act.
  if (vi.isFakeTimers()) {
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    return check();
  }
  await waitFor(check);
}

/** Opens the panel, taps Done, and waits for the check panel, its main button enabled and holding the focus. */
async function toCheck(h: ReturnType<typeof setup>) {
  await tap(h);
  await settle();
  await focusArrives(() => button(strings.camera.done));
  fireEvent.click(button(strings.camera.done));
  await waitFor(() => expect(screen.getByRole("heading", { name: strings.check.title })).toBeTruthy());
  await focusArrives(() => h.container.querySelector("[data-stage='check'] [data-autofocus]:not(:disabled)"));
}

/** Message link among the destinations: it opens the link's choices, and sends nothing. */
const opener = () => button(strings.destinations.video.full) as HTMLButtonElement;
/** The way on, under the choices: it makes the link. */
const link = () => button(strings.mix.make) as HTMLButtonElement;
/** To the check panel, with the link's choices opened. */
const toLink = async (h: Parameters<typeof toCheck>[0]) => {
  await toCheck(h);
  fireEvent.click(opener());
};
/** A press on a destination that sends: Message link opens its choices first, and the button under them makes it. */
const go = (d: Destination) => {
  fireEvent.click(button(new RegExp(strings.destinations[d].full)));
  if (d === "video") fireEvent.click(link());
};

describe("the handle", () => {
  test("cancel does what Escape does, from outside the panel: the camera stops and the panel closes, and an idle panel stays idle", async () => {
    const h = setup();
    await act(async () => h.handle.current!.cancel());
    await settle();
    expect(h.container.querySelector("[data-stage]")!.getAttribute("data-stage")).toBe("idle");
    await tap(h);
    await focusArrives(() => button(strings.camera.done));
    expect(["camera", "signing"]).toContain(h.container.querySelector("[data-stage]")!.getAttribute("data-stage"));
    await act(async () => h.handle.current!.cancel());
    await settle();
    expect(h.container.querySelector("[data-stage]")!.getAttribute("data-stage")).toBe("idle");
    expect(h.recorders.every((r) => r.cancelled)).toBe(true);
    expect(h.streams[0]!.track.readyState).toBe("ended");
  });
});

describe("the camera", () => {
  test("in a short, wide window the image sits beside the timer and Done; otherwise above them", async () => {
    const h = setup({ cameraBeside: true });
    await tap(h);
    const panel = screen.getByRole("region", { name: strings.camera.signing });
    expect(panel.dataset.layout).toBe("beside");
    // The image and the controls are the two columns, in that order.
    const [image, controls] = Array.from(panel.querySelector("[data-columns]")!.children);
    expect(image!.querySelector(".st-camera")).not.toBeNull();
    expect(within(controls as HTMLElement).getByRole("button", { name: strings.camera.done })).toBeTruthy();
    cleanup();
    const plain = setup();
    await tap(plain);
    expect(screen.getByRole("region", { name: strings.camera.signing }).dataset.layout).toBe("stacked");
    expect(document.querySelector("[data-columns]")).toBeNull();
  });

  test("a refused camera shows how to allow it, and no video element", async () => {
    const h = setup({ camera: () => Promise.reject(new CameraError("refused")) });
    await tap(h);
    expect(screen.getByRole("heading", { name: strings.errors.codes.camera_refused.title })).toBeTruthy();
    expect(screen.getByText(/Privacy & Security, then Camera/)).toBeTruthy();
    expect(h.container.querySelector("video")).toBeNull();
  });

  test("a busy camera names the likely cause: another app is using it", async () => {
    const h = setup({ camera: () => Promise.reject(new CameraError("busy")) });
    await tap(h);
    expect(screen.getByText(/Another app is using the camera/)).toBeTruthy();
  });

  test("a camera another app holds from the start says so, not that the take was short", async () => {
    const h = setup();
    await tap(h);
    h.control.result = { status: "cancelled", reason: "tooShort" };
    await act(async () => h.recorders[0]!.opts.onInterrupted?.("cameraMuted"));
    await settle();
    expect(screen.getByRole("heading", { name: strings.errors.codes.camera_busy.title })).toBeTruthy();
    expect(screen.queryByText(strings.errors.codes.take_empty.title)).toBeNull();
  });

  test("the person's image is mirrored on the panel, and the clip on the check panel is not", async () => {
    const h = setup();
    await tap(h);
    expect(h.container.querySelector("video")!.classList.contains("st-mirror")).toBe(true);
    await settle();
    fireEvent.click(button(strings.camera.done));
    await waitFor(() => expect(screen.getByRole("heading", { name: strings.check.title })).toBeTruthy());
    expect(h.container.querySelector("video")!.classList.contains("st-mirror")).toBe(false);
  });

  test("the camera is never asked for with sound, and the camera panel opens on the first open after the notice", async () => {
    const h = setup({ settings: { noticeSeen: false } });
    await tap(h);
    expect(screen.getByText(strings.notice.body)).toBeTruthy();
    expect(h.streams).toHaveLength(0);
    fireEvent.click(button(strings.notice.accept));
    await settle();
    expect(h.settings.onNoticeSeen).toHaveBeenCalledOnce();
    expect(h.streams).toHaveLength(1);
    expect(h.streams[0]!.getAudioTracks()).toEqual([]);
  });
});

describe("a take", () => {
  test("with no tracker, the timer runs from the recording's start, over 0:30", async () => {
    vi.useFakeTimers();
    const h = setup({ backend: HANGING });
    await tap(h);
    await act(async () => { await vi.advanceTimersByTimeAsync(7000); });
    expect(screen.getByText("0:07")).toBeTruthy();
    expect(screen.getByText(/\/ 0:30/)).toBeTruthy();
    expect(screen.getByRole("img", { name: strings.panel.timeUsed(7, 30) })).toBeTruthy();
  });

  test("the timer's total is what this take can hold: 3 seconds of waiting leave 0:27", async () => {
    vi.useFakeTimers();
    const h = setup({ tracker: true, backend: HANGING });
    await tap(h);
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(screen.getByText("0:00")).toBeTruthy();
    h.control.hands = [{ wristY: 0.5 }];
    await act(async () => { await vi.advanceTimersByTimeAsync(7400); });
    expect(screen.getByText(/\/ 0:27/)).toBeTruthy();
    expect(screen.getByRole("img", { name: strings.panel.timeUsed(7, 27) })).toBeTruthy();
  });

  test("the hint after 5 seconds without hands says to check the light, and never mentions Start", async () => {
    vi.useFakeTimers();
    const h = setup({ tracker: true });
    await tap(h);
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(screen.queryByText(strings.camera.noHands)).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
    expect(screen.getByText(strings.camera.noHands)).toBeTruthy();
    expect(strings.camera.noHands).toMatch(/light/);
    expect(h.container.textContent).not.toMatch(/Start/);
  });

  test("the main button says Done from the beginning, and is off only until the recording has started", async () => {
    let open!: (s: MediaStream) => void;
    const h = setup({ camera: () => new Promise((r) => { open = r; }) });
    await tap(h);
    expect((button(strings.camera.done) as HTMLButtonElement).disabled).toBe(true);
    const { fakeStream } = await import("./testkit");
    await act(async () => open(fakeStream()));
    await settle();
    expect((button(strings.camera.done) as HTMLButtonElement).disabled).toBe(false);
    await focusArrives(() => button(strings.camera.done));
  });

  test("when the English may go to the check whatever the setting, the camera panel's line promises neither", async () => {
    const typed = setup({ appName: null, settings: { fallback: { style: "message", after: "type", language: "en" } } });
    await tap(typed);
    expect(typed.container.textContent).toContain(strings.camera.then.type.message);
    cleanup();
    const either = setup({ appName: null, settings: { fallback: { style: "message", after: "type", language: "en" } }, mayCheck: true });
    await tap(either);
    expect(either.container.textContent).toContain(strings.camera.then.either);
    expect(either.container.textContent).not.toContain(strings.camera.then.type.message);
  });

  test("focus moved into the panel by the window, not the signer, still gives way to Done once recording starts", async () => {
    let open!: (s: MediaStream) => void;
    const h = setup({ camera: () => new Promise((r) => { open = r; }) });
    await tap(h);
    // A Mac window that gains its material while it has the keyboard focuses its first control by itself.
    (screen.getByRole("radio", { name: strings.destinations.type.full }) as HTMLElement).focus();
    const { fakeStream } = await import("./testkit");
    await act(async () => open(fakeStream()));
    await settle();
    await focusArrives(() => button(strings.camera.done));
  });

  test("a control the signer moved to before recording starts keeps the focus", async () => {
    let open!: (s: MediaStream) => void;
    const h = setup({ camera: () => new Promise((r) => { open = r; }) });
    await tap(h);
    const email = screen.getByRole("radio", { name: strings.destinations.email.full });
    fireEvent.keyDown(screen.getByRole("radio", { name: strings.destinations.type.full }), { key: "ArrowRight" });
    expect(document.activeElement).toBe(email);
    const { fakeStream } = await import("./testkit");
    await act(async () => open(fakeStream()));
    await settle();
    expect(document.activeElement).toBe(email);
  });

  test("only a tap, Enter, a click or the cap ends a take; hands at rest do not", async () => {
    vi.useFakeTimers();
    const h = setup({ tracker: true, backend: HANGING });
    await tap(h);
    h.control.hands = [{ wristY: 0.5 }];
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    expect(screen.getByRole("heading", { name: strings.camera.signing })).toBeTruthy();
    // Hands at rest for 4 seconds: still signing.
    h.control.hands = [];
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(screen.getByRole("heading", { name: strings.camera.signing })).toBeTruthy();
    expect(h.recorders[0]!.stopped).toBe(false);
    // The key.
    await tap(h);
    expect(h.recorders[0]!.stopped).toBe(true);
    expect(screen.getByRole("heading", { name: strings.translating.title })).toBeTruthy();
  });

  test("Enter on the camera panel's main button ends the take, and so does the cap", async () => {
    const h = setup({ backend: HANGING });
    await tap(h);
    await settle();
    const done = button(strings.camera.done);
    await focusArrives(() => done);
    fireEvent.keyDown(done, { key: "Enter" });
    await settle();
    expect(screen.getByRole("heading", { name: strings.translating.title })).toBeTruthy();

    cleanup();
    const again = setup({ backend: HANGING });
    await tap(again);
    await act(async () => again.recorders[0]!.opts.onMaxReached?.());
    await settle();
    expect(screen.getByRole("heading", { name: strings.translating.title })).toBeTruthy();
  });
});

describe("nothing signed is lost when the tracker misses the hands", () => {
  const translating = () => {
    const translate = vi.fn<(take: Take) => Promise<never>>(() => new Promise<never>(() => {}));
    return { translate, backend: { ...createReplayBackend([FIXTURE]), translate } as Backend };
  };

  test("signing the tracker never sees, then a tap: nothing is sent, and Send it anyway sends the whole first recording", async () => {
    vi.useFakeTimers();
    const { translate, backend } = translating();
    const h = setup({ tracker: true, backend });
    await tap(h);
    await act(async () => { await vi.advanceTimersByTimeAsync(12_000); });
    expect(h.recorders.length).toBeGreaterThan(1);
    await tap(h);
    expect(screen.getByRole("heading", { name: strings.noHands.title })).toBeTruthy();
    expect(screen.getByText(strings.noHands.help)).toBeTruthy();
    expect(translate).not.toHaveBeenCalled();
    expect(h.recorders[0]!.stopped).toBe(true);
    expect(h.recorders.slice(1).every((r) => r.cancelled)).toBe(true);
    expect(h.streams.every((s) => s.track.readyState === "ended")).toBe(true);
    await focusArrives(() => button(strings.check.signAgain));
    fireEvent.click(button(strings.noHands.sendAnyway));
    await settle();
    expect(translate).toHaveBeenCalledOnce();
    expect(translate.mock.calls[0]![0].blob).toBe(h.recorders[0]!.take.blob);
    expect(screen.getByRole("heading", { name: strings.translating.title })).toBeTruthy();
  });

  test("Sign again on the card opens the camera again, and nothing is sent", async () => {
    vi.useFakeTimers();
    const { translate, backend } = translating();
    const h = setup({ tracker: true, backend });
    await tap(h);
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    await tap(h);
    fireEvent.click(button(strings.check.signAgain));
    await settle();
    expect(button(strings.camera.done)).toBeTruthy();
    expect(h.streams).toHaveLength(2);
    expect(translate).not.toHaveBeenCalled();
  });

  test("the first recording's cap with no hands seen shows the card, not a take", async () => {
    vi.useFakeTimers();
    const { translate, backend } = translating();
    const h = setup({ tracker: true, backend });
    await tap(h);
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    await act(async () => h.recorders[0]!.opts.onMaxReached?.());
    await settle();
    expect(screen.getByRole("heading", { name: strings.noHands.title })).toBeTruthy();
    expect(translate).not.toHaveBeenCalled();
  });

  test("a rise at 12 s sends the recorder that began before the rise; the first is canceled, and nothing is left running", async () => {
    vi.useFakeTimers();
    const h = setup({ tracker: true });
    const detect = vi.spyOn(h.tracker, "detect");
    await tap(h);
    await act(async () => { await vi.advanceTimersByTimeAsync(12_000); });
    // The first, a second at about 5 s, and that one started over at about 10 s.
    expect(h.recorders).toHaveLength(3);
    expect(h.recorders[1]!.cancelled).toBe(true);
    expect(h.recorders[0]!.cancelled).toBe(false);
    h.control.hands = [{ wristY: 0.5 }];
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    expect(screen.getByRole("heading", { name: strings.camera.signing })).toBeTruthy();
    expect(h.recorders[0]!.cancelled).toBe(true);
    expect(h.recorders[2]!.cancelled).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(h.recorders).toHaveLength(3);
    await tap(h);
    expect(h.recorders[2]!.stopped).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(screen.getByRole("heading", { name: strings.check.title })).toBeTruthy();
    expect(h.recorders.every((r) => r.stopped || r.cancelled)).toBe(true);
    // Nothing is left looking or recording.
    const looks = detect.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(detect.mock.calls.length).toBe(looks);
    expect(h.recorders).toHaveLength(3);
  });

  test("a restart due while a hand is coming up waits until it is down", async () => {
    vi.useFakeTimers();
    const h = setup({ tracker: true });
    await tap(h);
    await act(async () => { await vi.advanceTimersByTimeAsync(10_020); });
    expect(h.recorders).toHaveLength(2);
    // A hand comes up for less than a rise, across the moment the second recording was due to start over.
    h.control.hands = [{ wristY: 0.5 }];
    await act(async () => { await vi.advanceTimersByTimeAsync(130); });
    expect(h.recorders).toHaveLength(2);
    h.control.hands = [];
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(h.recorders).toHaveLength(3);
  });

  test("a tracker that loads while the person is already signing loses nothing", async () => {
    vi.useFakeTimers();
    const { translate, backend } = translating();
    const h = setup({ tracker: true, backend });
    let load!: (t: typeof h.tracker) => void;
    h.control.makeTracker.mockImplementation(() => new Promise((r) => { load = r; }));
    await tap(h);
    h.control.hands = [{ wristY: 0.5 }];
    await act(async () => { await vi.advanceTimersByTimeAsync(8000); });
    await act(async () => load(h.tracker));
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    expect(screen.getByRole("heading", { name: strings.camera.signing })).toBeTruthy();
    expect(h.recorders).toHaveLength(1);
    await tap(h);
    expect(translate.mock.calls[0]![0].blob).toBe(h.recorders[0]!.take.blob);
  });

  test("a tap with no tracker sends the whole recording, with no card; so does a tap while the tracker is still loading", async () => {
    vi.useFakeTimers();
    for (const tracker of [false, "fails", "loading"] as const) {
      const { translate, backend } = translating();
      const h = setup({ tracker: tracker === "loading" ? true : tracker, backend });
      if (tracker === "loading") h.control.makeTracker.mockImplementation(() => new Promise(() => {}));
      await tap(h);
      await act(async () => { await vi.advanceTimersByTimeAsync(9000); });
      await tap(h);
      const why = String(tracker);
      expect(screen.queryByRole("heading", { name: strings.noHands.title }), why).toBeNull();
      expect(h.recorders, why).toHaveLength(1);
      expect(translate.mock.calls[0]![0].blob, why).toBe(h.recorders[0]!.take.blob);
      cleanup();
    }
  });

  test("cancel and unmount with two recordings running stop both, and the camera", async () => {
    vi.useFakeTimers();
    for (const how of ["Escape", "unmount"] as const) {
      const h = setup({ tracker: true });
      const detect = vi.spyOn(h.tracker, "detect");
      await tap(h);
      await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
      expect(h.recorders).toHaveLength(2);
      if (how === "Escape") fireEvent.keyDown(button(strings.camera.done), { key: "Escape" });
      else h.unmount();
      await settle();
      expect(h.recorders.every((r) => r.cancelled), how).toBe(true);
      expect(h.streams[0]!.track.readyState, how).toBe("ended");
      // Nothing is left looking or recording.
      const looks = detect.mock.calls.length;
      await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
      expect(detect.mock.calls.length, how).toBe(looks);
      expect(h.recorders, how).toHaveLength(2);
      cleanup();
    }
  });

  test("a second recording that cannot start leaves the first to carry on alone", async () => {
    vi.useFakeTimers();
    for (const how of ["throws", "fails"] as const) {
      const { translate, backend } = translating();
      const h = setup({ tracker: true, backend });
      if (how === "throws") h.control.cannotMake = [1];
      await tap(h);
      await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
      if (how === "fails") await act(async () => h.recorders[1]!.opts.onInterrupted?.("failed"));
      await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
      expect(h.recorders.filter((r) => !r.cancelled), how).toEqual([h.recorders[0]]);
      expect(screen.getByRole("heading", { name: strings.camera.ready }), how).toBeTruthy();
      h.control.hands = [{ wristY: 0.5 }];
      await act(async () => { await vi.advanceTimersByTimeAsync(400); });
      await tap(h);
      expect(translate.mock.calls[0]![0].blob, how).toBe(h.recorders[0]!.take.blob);
      cleanup();
    }
  });
});

describe("a take, ended", () => {
  test("a take cut short by a lost camera is sent, and the panel says it was cut short", async () => {
    const translate = vi.fn(() => new Promise<never>(() => {}));
    const h = setup({ backend: { ...createReplayBackend([FIXTURE]), translate } });
    await tap(h);
    await settle();
    const take = fakeTake();
    h.control.result = { status: "take", take, endedBy: "cameraLost" };
    await act(async () => h.recorders[0]!.opts.onInterrupted?.("cameraLost"));
    await settle();
    expect(translate).toHaveBeenCalledWith({ ...take, id: expect.any(String) }, expect.anything());
    expect(screen.getByText(strings.cutShort.cameraLost)).toBeTruthy();
  });

  test("stalled and tooLarge each say what happened and offer Sign again", async () => {
    for (const [result, code] of [
      [{ status: "failed", code: "stalled" }, "take_stalled"],
      [{ status: "failed", code: "tooLarge", take: fakeTake(), endedBy: "stopped" }, "take_too_large"],
    ] as const) {
      const h = setup();
      await tap(h);
      await settle();
      h.control.result = result;
      fireEvent.click(button(strings.camera.done));
      await settle();
      expect(screen.getByRole("heading", { name: strings.errors.codes[code].title })).toBeTruthy();
      expect(screen.getByText(strings.errors.codes[code].body)).toBeTruthy();
      fireEvent.click(button(strings.check.signAgain));
      await settle();
      expect(button(strings.camera.done)).toBeTruthy();
      cleanup();
    }
  });

  test("translating says it takes about half a minute, and can be canceled", async () => {
    vi.useFakeTimers();
    const h = setup({ backend: HANGING });
    await tap(h);
    await settle();
    fireEvent.click(button(strings.camera.done));
    await settle();
    expect(screen.getByText(strings.translating.line)).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(12_000); });
    expect(screen.getByText("0:12")).toBeTruthy();
    expect(h.container.querySelector("progress, [role=progressbar]")).toBeNull();
    fireEvent.click(button(strings.panel.cancel));
    await settle();
    expect(screen.queryByRole("heading", { name: strings.translating.title })).toBeNull();
    expect(button(strings.panel.sign)).toBeTruthy();
  });
});

describe("the camera is off whenever no camera panel shows", () => {
  const live = (h: ReturnType<typeof setup>) => h.streams.filter((s) => s.track.readyState === "live");

  test("after the take ends", async () => {
    const h = setup();
    await tap(h);
    await settle();
    expect(live(h)).toHaveLength(1);
    fireEvent.click(button(strings.camera.done));
    await settle();
    expect(live(h)).toHaveLength(0);
  });

  test("after cancel with Escape", async () => {
    const h = setup();
    await tap(h);
    fireEvent.keyDown(button(strings.camera.done), { key: "Escape" });
    await settle();
    expect(live(h)).toHaveLength(0);
    expect(h.recorders[0]!.cancelled).toBe(true);
  });

  test("after an error", async () => {
    const h = setup();
    await tap(h);
    h.control.result = { status: "failed", code: "recorder_failed" };
    await act(async () => h.recorders[0]!.opts.onInterrupted?.("failed"));
    await settle();
    expect(screen.getByRole("heading", { name: strings.errors.codes.recorder_failed.title })).toBeTruthy();
    expect(live(h)).toHaveLength(0);
  });

  test("after unmount", async () => {
    const h = setup();
    await tap(h);
    h.unmount();
    expect(live(h)).toHaveLength(0);
  });

  test("in React's development double mount, and a camera that opens after the panel closed is stopped at once", async () => {
    const h = setup({ strict: true });
    await tap(h);
    expect(live(h)).toHaveLength(1);
    let resolve!: (s: MediaStream) => void;
    const late = setup({ camera: () => new Promise((r) => { resolve = r; }) });
    await tap(late);
    fireEvent.keyDown(screen.getAllByRole("button", { name: strings.camera.done }).at(-1)!, { key: "Escape" });
    await settle();
    const { fakeStream } = await import("./testkit");
    const s = fakeStream();
    await act(async () => resolve(s));
    expect(s.track.stop).toHaveBeenCalled();
  });

  test("one tracker per page, kept: it is made once and never closed", async () => {
    const make = vi.fn(async () => ({ delegate: "CPU" as const, detect: (_v: HTMLVideoElement, tMs: number) => ({ tMs, hands: [] }), close: vi.fn() }));
    const shared = oneTracker(make);
    const fake = fakeDevices();
    const handle = createRef<ComposerHandle>();
    render(
      <Composer ref={handle} backend={createReplayBackend([FIXTURE])} destinations={DESTINATIONS} onSend={async () => {}} settings={settings()} devices={{ ...fake.devices, handTracker: shared }} />,
    );
    for (let i = 0; i < 2; i++) {
      await act(async () => handle.current!.tap());
      await settle();
      fireEvent.keyDown(button(strings.camera.done), { key: "Escape" });
      await settle();
    }
    expect(make).toHaveBeenCalledOnce();
    expect((await shared()).close).not.toHaveBeenCalled();
  });
});

describe("the check panel", () => {
  test("doubtful spans render marked and carry a text label, not color alone", async () => {
    const h = setup({ fixtures: [{ translation: translationOf("meet friday send form"), shaped: shapedOf("I can meet on Friday. Please send the forms.", { doubtful: [{ start: 29, end: 43 }] }) }] });
    await toCheck(h);
    const mark = h.container.querySelector("mark")!;
    expect(mark.className).toContain("st-doubt");
    expect(mark.textContent).toContain("send the forms");
    expect(within(mark).getByText(new RegExp(strings.check.doubtLabel))).toBeTruthy();
    expect(screen.getByText(strings.check.doubtNote)).toBeTruthy();
  });

  test("destination buttons are disabled until shaping is done", async () => {
    let finishShape!: () => void;
    const replay = createReplayBackend([FIXTURE]);
    const backend: Backend = { ...replay, shape: (input) => new Promise((r) => { finishShape = () => void replay.shape(input).then(r); }) };
    const h = setup({ backend });
    await tap(h);
    await settle();
    fireEvent.click(button(strings.camera.done));
    await waitFor(() => expect(screen.getAllByText(strings.check.shaping).length).toBeGreaterThan(0));
    // The raw English shows at once, marked as still being shaped.
    expect(screen.getByText("I can meet Friday")).toBeTruthy();
    for (const d of DESTINATIONS) expect((button(strings.destinations[d].full) as HTMLButtonElement).disabled, d).toBe(true);
    await waitFor(() => expect(finishShape).toBeDefined());
    await act(async () => finishShape());
    await waitFor(() => expect((button(strings.destinations.type.full) as HTMLButtonElement).disabled).toBe(false));
    for (const d of DESTINATIONS) expect((button(strings.destinations[d].full) as HTMLButtonElement).disabled, d).toBe(false);
    expect(screen.getByText("I can meet on Friday.")).toBeTruthy();
  });

  test("Enter triggers the first destination; Escape cancels", async () => {
    const h = setup();
    await toCheck(h);
    expect(document.activeElement).toBe(button(strings.destinations.type.full));
    fireEvent.keyDown(screen.getByRole("heading", { name: strings.check.title }), { key: "Enter" });
    await settle();
    expect(h.onSend).toHaveBeenCalledWith("type", "I can meet on Friday.", expect.anything(), { voiceId: null });

    cleanup();
    const again = setup();
    await toCheck(again);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await settle();
    expect(screen.queryByRole("heading", { name: strings.check.title })).toBeNull();
    expect(again.onSend).not.toHaveBeenCalled();
  });

  // Keeping Cancel in the header saves a row between actions and destinations.
  test("Cancel is in the panel's header, beside the camera's state, and in no row of the panel's actions", async () => {
    const h = setup();
    await toCheck(h);
    const cancel = button(new RegExp(`^${strings.panel.cancel}`));
    const header = h.container.querySelector("[data-stage='check'] [data-panel-header]")!;
    expect(header.contains(cancel)).toBe(true);
    expect(header.textContent).toContain(strings.panel.cameraOff);
    expect(button(strings.check.signAgain).parentElement!.contains(cancel)).toBe(false);
    expect(button(new RegExp(`^${strings.destinations.type.full}`)).parentElement!.contains(cancel)).toBe(false);
    // It still closes the panel, and so does Escape.
    fireEvent.click(cancel);
    await waitFor(() => expect(h.container.querySelector("[data-stage='check']")).toBeNull());
  });

  test("every control is reachable by Tab, in visual order", async () => {
    const h = setup();
    await toCheck(h);
    const user = userEvent.setup();
    (document.activeElement as HTMLElement).blur();
    const names: string[] = [];
    for (let i = 0; i < 11; i++) {
      await user.tab();
      const el = document.activeElement as HTMLElement;
      const words = [...el.childNodes].filter((c) => !(c instanceof HTMLElement && c.tagName === "KBD")).map((c) => c.textContent).join("");
      names.push(el.getAttribute("aria-label") ?? words.trim());
    }
    // Cancel is first: it is in the panel's header, at the top right.
    expect(names).toEqual([
      strings.panel.cancel,
      strings.check.play,
      strings.check.chip(strings.contexts.email),
      strings.check.whatChanged,
      strings.check.signAgain,
      strings.check.signMore,
      strings.check.edit,
      strings.destinations.type.full,
      strings.destinations.email.full,
      strings.destinations.post.full,
      strings.destinations.video.full,
    ]);
  });

  test("keptAsTranslated shows its line; an exact take that was not kept back does not", async () => {
    const h = setup({ fixtures: [{ translation: translationOf("hi"), shaped: shapedOf("hi", { keptAsTranslated: true }) }] });
    await toCheck(h);
    expect(screen.getByText(strings.check.keptAsTranslated)).toBeTruthy();
    cleanup();
    const exact = setup({ fixtures: [{ translation: translationOf("hi") }], settings: { contexts: [{ ...CONTEXTS[2]!, settings: { style: "exact", after: "check", language: "en" } }] } });
    await toCheck(exact);
    expect(screen.queryByText(strings.check.keptAsTranslated)).toBeNull();
  });

  test("English with no clean-up to make it with shows one plain line saying so, and not as a failure", async () => {
    const h = setup({ fixtures: [{ translation: translationOf("hi"), shaped: shapedOf("hi", { untidied: true }) }] });
    await toCheck(h);
    expect(screen.getByText(strings.check.untidied)).toBeTruthy();
    expect(screen.queryByText(strings.check.keptAsTranslated)).toBeNull();
  });

  test("markersLost shows one line saying so", async () => {
    const h = setup({ fixtures: [{ translation: translationOf("hi"), shaped: shapedOf("Hi.", { markersLost: true }) }] });
    await toCheck(h);
    expect(screen.getByText(strings.check.markersLost)).toBeTruthy();
  });

  test("once the person has edited the English, the notes about how it was tidied no longer show", async () => {
    const h = setup({ fixtures: [{ translation: translationOf("hi"), shaped: shapedOf("hi", { keptAsTranslated: true, markersLost: true }) }] });
    await toCheck(h);
    expect(screen.getByText(strings.check.keptAsTranslated)).toBeTruthy();
    fireEvent.click(button(strings.check.edit));
    fireEvent.change(screen.getByRole("textbox", { name: strings.check.editLabel }), { target: { value: "Hi there." } });
    fireEvent.click(button(strings.check.editDone));
    expect(screen.queryByText(strings.check.keptAsTranslated)).toBeNull();
    expect(screen.queryByText(strings.check.markersLost)).toBeNull();
  });

  test("What changed is offered only when the English differs from the translation", async () => {
    const h = setup({ fixtures: [{ translation: translationOf("See you Friday."), shaped: shapedOf("See you Friday.") }] });
    await toCheck(h);
    expect(screen.queryByRole("button", { name: strings.check.whatChanged })).toBeNull();
    fireEvent.click(button(strings.check.edit));
    fireEvent.change(screen.getByRole("textbox", { name: strings.check.editLabel }), { target: { value: "See you on Friday." } });
    fireEvent.click(button(strings.check.editDone));
    expect(button(strings.check.whatChanged)).toBeTruthy();
  });

  test("a plain change of context is told to the page, which remembers it; the offer to keep the app then does not show", async () => {
    const onContextChanged = vi.fn();
    const h = setup({ settings: { onContextChanged } });
    await toCheck(h);
    fireEvent.click(button(strings.check.chip(strings.contexts.email)));
    fireEvent.click(screen.getByRole("radio", { name: strings.contexts.chat }));
    await settle();
    expect(onContextChanged).toHaveBeenCalledWith("chat");
    expect(screen.queryByRole("button", { name: strings.check.keepYes })).toBeNull();
  });

  test("beforeSend runs inside the click or the Enter that picks a destination, with the English, before anything waits", async () => {
    const calls: string[] = [];
    const h = setup({ beforeSend: (d, english) => calls.push(`${d}: ${english}`) });
    h.onSend.mockImplementation(async () => { calls.push("onSend"); });
    await toCheck(h);
    fireEvent.click(button(strings.destinations.email.full));
    // Nothing has settled yet: it ran in the click itself.
    expect(calls).toEqual(["email: I can meet on Friday."]);
    await settle();
    expect(calls).toEqual(["email: I can meet on Friday.", "onSend"]);
    cleanup();

    const k = setup({ beforeSend: (d) => calls.push(`key ${d}`) });
    await toCheck(k);
    fireEvent.keyDown(k.container.querySelector("[data-stage]")!, { key: "Enter" });
    expect(calls.at(-1)).toBe("key type");
  });

  test("What changed shows the English as translated", async () => {
    const h = setup();
    await toCheck(h);
    fireEvent.click(button(strings.check.whatChanged));
    expect(screen.getByText(strings.check.asTranslated)).toBeTruthy();
    expect(screen.getByText(/I can meet Friday/)).toBeTruthy();
    expect(button(strings.check.hideChanged).getAttribute("aria-expanded")).toBe("true");
  });

  test("Edit changes the English that is sent", async () => {
    const h = setup();
    await toCheck(h);
    fireEvent.click(button(strings.check.edit));
    const box = screen.getByRole("textbox", { name: strings.check.editLabel });
    await focusArrives(() => box);
    fireEvent.change(box, { target: { value: "Friday works." } });
    fireEvent.click(button(strings.check.editDone));
    fireEvent.click(button(strings.destinations.type.full));
    await settle();
    expect(h.onSend).toHaveBeenCalledWith("type", "Friday works.", expect.anything(), { voiceId: null });
  });

  test("choosing another context re-shapes the take and offers to keep the app there", async () => {
    const shape = vi.fn(createReplayBackend([FIXTURE]).shape);
    const h = setup({ backend: { ...createReplayBackend([FIXTURE]), shape } });
    await toCheck(h);
    fireEvent.click(button(strings.check.chip(strings.contexts.email)));
    const list = screen.getByRole("radiogroup", { name: strings.check.contexts });
    fireEvent.click(within(list).getByRole("radio", { name: new RegExp(strings.contexts.ai) }));
    await settle();
    expect(shape).toHaveBeenLastCalledWith(expect.objectContaining({ preset: "prompt" }));
    // Another style: the offer is about the style, and Always moves the app into the context that has it.
    expect(screen.getByText(strings.check.always(strings.styles.prompt, "Mail"))).toBeTruthy();
    expect(screen.queryByRole("button", { name: strings.check.keepYes })).toBeNull();
    fireEvent.click(button(strings.check.alwaysYes));
    expect(h.settings.onContextChosen).toHaveBeenCalledWith("Mail", "ai");
    expect(screen.getByText(strings.check.alwaysDone(strings.styles.prompt, "Mail"))).toBeTruthy();
  });

  test("a context with the same style as the app's own offers to keep the app there, by the context's name", async () => {
    const h = setup({ appName: "Slack", settings: { contexts: CONTEXTS.map((c) => ({ ...c, settings: { ...c.settings, after: "check" as const } })) } });
    await toCheck(h);
    fireEvent.click(button(strings.check.chip(strings.contexts.chat)));
    const list = screen.getByRole("radiogroup", { name: strings.check.contexts });
    fireEvent.click(within(list).getByRole("radio", { name: new RegExp(strings.contexts.fallback) }));
    await settle();
    expect(screen.queryByRole("button", { name: strings.check.alwaysYes })).toBeNull();
    fireEvent.click(button(strings.check.keepYes));
    expect(h.settings.onContextChosen).toHaveBeenCalledWith("Slack", "fallback");
    expect(screen.getByText(strings.check.kept("Slack", strings.contexts.fallback))).toBeTruthy();
  });

  test("focus moves to the first destination when the check panel opens, and to the first action on an error", async () => {
    const h = setup();
    await toCheck(h);
    expect(document.activeElement).toBe(button(strings.destinations.type.full));
    cleanup();
    const e = setup({ camera: () => Promise.reject(new CameraError("missing")) });
    await tap(e);
    await focusArrives();
    expect(document.activeElement?.textContent).toContain(strings.errors.tryAgain);
  });

  test("the live region announces the stage once, and not each tick of the timer", async () => {
    vi.useFakeTimers();
    const h = setup();
    await tap(h);
    await settle();
    const status = h.container.querySelector("[role=status]")!;
    const before = status.textContent;
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(status.textContent).toBe(before);
    expect(h.container.querySelectorAll("[aria-live]")).toHaveLength(1);
  });
});

describe("Remember {word}?", () => {
  const edit = (text: string) => {
    fireEvent.click(button(strings.check.edit));
    fireEvent.change(screen.getByRole("textbox", { name: strings.check.editLabel }), { target: { value: text } });
    fireEvent.click(button(strings.check.editDone));
  };

  test("a name typed in while correcting is offered for the names list, once pressed it is told to the page and said", async () => {
    const onRemember = vi.fn();
    const h = setup({ fixtures: [{ translation: translationOf("I met John today"), shaped: shapedOf("I met John today.") }], settings: { onRemember } });
    await toCheck(h);
    expect(screen.queryByText(strings.check.remember("Jahn"))).toBeNull();
    edit("I met Jahn today.");
    expect(screen.getByText(strings.check.remember("Jahn"))).toBeTruthy();
    fireEvent.click(button(strings.check.rememberYes));
    expect(onRemember).toHaveBeenCalledExactlyOnceWith("Jahn");
    await settle();
    expect(screen.getByText(strings.check.remembered("Jahn"))).toBeTruthy();
    expect(screen.queryByRole("button", { name: strings.check.rememberYes })).toBeNull();
  });

  test("a name already on the list, a lowercase word, or a page that keeps no names: no offer", async () => {
    const h = setup({ fixtures: [{ translation: translationOf("I met John"), shaped: shapedOf("I met John.") }], settings: { names: ["jahn"], onRemember: vi.fn() } });
    await toCheck(h);
    edit("I met Jahn and bob.");
    expect(screen.queryByRole("button", { name: strings.check.rememberYes })).toBeNull();
    cleanup();
    const g = setup({ fixtures: [{ translation: translationOf("I met John"), shaped: shapedOf("I met John.") }] });
    await toCheck(g);
    edit("I met Jahn.");
    expect(screen.queryByRole("button", { name: strings.check.rememberYes })).toBeNull();
  });

  test("a name the page could not add is not said to be on the list", async () => {
    const h = setup({ fixtures: [{ translation: translationOf("I met John"), shaped: shapedOf("I met John.") }], settings: { onRemember: async () => false } });
    await toCheck(h);
    edit("I met Jahn.");
    fireEvent.click(button(strings.check.rememberYes));
    await settle();
    expect(screen.getByText(strings.check.rememberFailed("Jahn"))).toBeTruthy();
    expect(screen.queryByText(strings.check.remembered("Jahn"))).toBeNull();
  });

  test("two new names are offered one after the other", async () => {
    const onRemember = vi.fn();
    const h = setup({ fixtures: [{ translation: translationOf("I met John and Mary"), shaped: shapedOf("I met John and Mary.") }], settings: { onRemember } });
    await toCheck(h);
    edit("I met Jahn and Mariel.");
    fireEvent.click(button(strings.check.rememberYes));
    expect(screen.getByText(strings.check.remember("Mariel"))).toBeTruthy();
    fireEvent.click(button(strings.check.rememberYes));
    // "Mary" is not a misspelling of "Mariel": it is kept as what the sign for Mariel came back as (My signs).
    expect(onRemember.mock.calls).toEqual([["Jahn"], ["Mariel", "Mary"]]);
  });
});

describe("my signs", () => {
  const edit = (text: string) => {
    fireEvent.click(button(strings.check.edit));
    fireEvent.change(screen.getByRole("textbox", { name: strings.check.editLabel }), { target: { value: text } });
    fireEvent.click(button(strings.check.editDone));
  };
  /** The English as shown, without the words for screen readers after a marked part. */
  const english = (h: ReturnType<typeof setup>) => h.container.querySelector("[data-stage='check'] p.m-0")!.textContent!.replaceAll(` (${strings.check.doubtLabel})`, "");
  /** "the act me tools" changed to Acme Tools (marked), and "water" offered as Grandma Rose. */
  const SIGNED: ReplayFixture = {
    translation: translationOf("the act me tools sent water today"),
    shaped: {
      english: "Acme Tools sent water today.",
      doubtful: [{ start: 0, end: 10 }],
      markersLost: false,
      keptAsTranslated: false,
      swaps: [{ span: { start: 0, end: 10 }, was: "the act me tools", meaning: "Acme Tools" }],
      offers: [{ span: { start: 16, end: 21 }, was: "water", meaning: "Grandma Rose" }],
    },
  };

  test("a change shows what it was, and Put it back undoes it and is told to the page", async () => {
    const onPutBack = vi.fn();
    const h = setup({ fixtures: [SIGNED], settings: { onPutBack } });
    await toCheck(h);
    expect(screen.getByText(strings.check.swapped("the act me tools", "Acme Tools"))).toBeTruthy();
    expect(h.container.querySelector("mark.st-doubt")!.textContent).toContain("Acme Tools");
    fireEvent.click(button(strings.check.putBack));
    expect(onPutBack).toHaveBeenCalledExactlyOnceWith("Acme Tools", "the act me tools");
    expect(english(h)).toBe("the act me tools sent water today.");
    expect(screen.queryByText(strings.check.swapped("the act me tools", "Acme Tools"))).toBeNull();
    expect(h.container.querySelector("mark.st-doubt")).toBeNull();
  });

  test("an offer is one button: taken, the English changes and nothing is counted", async () => {
    const onPutBack = vi.fn();
    const h = setup({ fixtures: [SIGNED], settings: { onPutBack } });
    await toCheck(h);
    expect(screen.getByText(strings.check.offer("water", "Grandma Rose"))).toBeTruthy();
    fireEvent.click(button(strings.check.offerYes));
    expect(english(h)).toContain("Acme Tools sent Grandma Rose today.");
    expect(screen.queryByText(strings.check.offer("water", "Grandma Rose"))).toBeNull();
    expect(onPutBack).not.toHaveBeenCalled();
    fireEvent.click(button(strings.destinations.type.full));
    await waitFor(() => expect(h.onSend).toHaveBeenCalled());
    expect(h.onSend.mock.calls[0]![1]).toBe("Acme Tools sent Grandma Rose today.");
  });

  test("after an edit, the changes and offers are no longer shown", async () => {
    const h = setup({ fixtures: [SIGNED], settings: { onPutBack: vi.fn() } });
    await toCheck(h);
    edit("Acme Tools sent water today!");
    expect(screen.queryByRole("button", { name: strings.check.putBack })).toBeNull();
    expect(screen.queryByRole("button", { name: strings.check.offerYes })).toBeNull();
  });

  test("a name typed in place of other words is remembered with those words; one already on the list is learned without asking", async () => {
    const onRemember = vi.fn();
    const onLearn = vi.fn();
    const h = setup({
      fixtures: [{ translation: translationOf("the XT sent water today"), shaped: shapedOf("The XT sent water today.") }],
      settings: { names: ["Acme Tools"], onRemember, onLearn },
    });
    await toCheck(h);
    edit("Acme Tools sent Grandma Rose today.");
    expect(onLearn).toHaveBeenCalledExactlyOnceWith("Acme Tools", "The XT");
    expect(screen.getByText(strings.check.remember("Grandma Rose"))).toBeTruthy();
    fireEvent.click(button(strings.check.rememberYes));
    expect(onRemember).toHaveBeenCalledExactlyOnceWith("Grandma Rose", "water");
  });
});

describe("my signs, fix round 1", () => {
  const edit = (text: string) => {
    fireEvent.click(button(strings.check.edit));
    fireEvent.change(screen.getByRole("textbox", { name: strings.check.editLabel }), { target: { value: text } });
    fireEvent.click(button(strings.check.editDone));
  };
  const OFFERED: ReplayFixture = {
    translation: translationOf("water coming today"),
    shaped: { english: "Water is coming today.", doubtful: [], markersLost: false, keptAsTranslated: false, offers: [{ span: { start: 0, end: 5 }, was: "Water", meaning: "Grandma Rose" }] },
  };

  test("M4: an offer taken and then put back counts no put-back", async () => {
    const onPutBack = vi.fn();
    const h = setup({ fixtures: [OFFERED], settings: { onPutBack } });
    await toCheck(h);
    fireEvent.click(button(strings.check.offerYes));
    expect(screen.getByText(strings.check.swapped("Water", "Grandma Rose"))).toBeTruthy();
    fireEvent.click(button(strings.check.putBack));
    expect(onPutBack).not.toHaveBeenCalled();
    expect(h.container.querySelector("[data-stage='check'] p.m-0")!.textContent).toBe("Water is coming today.");
  });

  test("M5: a reading learned for a name already listed shows one line saying so, with a button to forget it", async () => {
    // True: the reading is new to that sign (round 2, N3).
    const onLearn = vi.fn(() => true);
    const onForget = vi.fn();
    const h = setup({
      fixtures: [{ translation: translationOf("the XT sent water today"), shaped: shapedOf("The XT sent water today.") }],
      settings: { names: ["Acme Tools", "Grandma Rose"], onRemember: vi.fn(), onLearn, onForget },
    });
    await toCheck(h);
    edit("Acme Tools sent Grandma Rose today.");
    expect(onLearn.mock.calls).toEqual([["Acme Tools", "The XT"], ["Grandma Rose", "water"]]);
    expect(screen.getByText(strings.check.learnedOffer("The XT", "Acme Tools"))).toBeTruthy();
    expect(screen.getByText(strings.check.learnedOffer("water", "Grandma Rose"))).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: strings.check.forgetLabel("water", "Grandma Rose") })[0]!);
    expect(onForget).toHaveBeenCalledExactlyOnceWith("Grandma Rose", "water");
    expect(screen.queryByText(strings.check.learnedOffer("water", "Grandma Rose"))).toBeNull();
    expect(screen.getByText(strings.check.learnedOffer("The XT", "Acme Tools"))).toBeTruthy();
  });

  test("N3: words the sign already had (onLearn gives false) are learned again with no line, so nothing kept before can be forgotten from here", async () => {
    const onLearn = vi.fn((meaning: string) => meaning === "Acme Tools");
    const h = setup({
      fixtures: [{ translation: translationOf("the XT sent water today"), shaped: shapedOf("The XT sent water today.") }],
      settings: { names: ["Acme Tools", "Grandma Rose"], onRemember: vi.fn(), onLearn, onForget: vi.fn() },
    });
    await toCheck(h);
    edit("Acme Tools sent Grandma Rose today.");
    expect(onLearn).toHaveBeenCalledTimes(2);
    expect(h.container.querySelectorAll("[data-learned]")).toHaveLength(1);
    // R4: one word (with an article or not) is only ever offered, and the line says so.
    expect(screen.getByText("Next time, the app may ask to change “The XT” to Acme Tools.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: strings.check.forgetLabel("water", "Grandma Rose") })).toBeNull();
  });

  test("R4: the line for one word says the app may ask; for several words, that they may be changed", async () => {
    const h = setup({
      fixtures: [{ translation: translationOf("water sent the act me tools a box"), shaped: shapedOf("Water sent the act me tools a box.") }],
      settings: { names: ["Acme Tools", "Grandma Rose"], onRemember: vi.fn(), onLearn: vi.fn(() => true), onForget: vi.fn() },
    });
    await toCheck(h);
    edit("Grandma Rose sent Acme Tools a box.");
    expect(screen.getByText("Next time, the app may ask to change “Water” to Grandma Rose.")).toBeTruthy();
    expect(screen.getByText("Next time, “the act me tools” may be changed to Acme Tools.")).toBeTruthy();
  });

  test("I2: a page with no onRemember (the browser version) never says a name is on a list, or that settings has it", async () => {
    const h = setup({ fixtures: [{ translation: translationOf("water sent it"), shaped: shapedOf("Water sent it.") }], settings: { names: [] } });
    await toCheck(h);
    edit("Grandma Rose sent it.");
    expect(screen.queryByText(strings.check.remember("Grandma Rose"))).toBeNull();
    expect(screen.queryByText(strings.check.remembered("Grandma Rose"))).toBeNull();
    expect(screen.queryByText(strings.check.rememberFailed("Grandma Rose"))).toBeNull();
    expect(h.container.querySelector("[data-learned]")).toBeNull();
  });

  test("one word of a name already on the list is not offered to remember", async () => {
    const onLearn = vi.fn();
    const h = setup({
      fixtures: [{ translation: translationOf("start at the act me tools monday"), shaped: shapedOf("I start at the act me tools on Monday.") }],
      settings: { names: ["Acme Tools"], onRemember: vi.fn(), onLearn, onForget: vi.fn() },
    });
    await toCheck(h);
    edit("I start at Acme Tools on Monday.");
    expect(onLearn).toHaveBeenCalledExactlyOnceWith("Acme Tools", "the act me tools");
    expect(screen.queryByText(strings.check.remember("Acme"))).toBeNull();
  });

  test("M5: a listed name typed over another listed name learns nothing", async () => {
    const onLearn = vi.fn();
    const h = setup({
      fixtures: [{ translation: translationOf("i met acme tools today"), shaped: shapedOf("I met Acme Tools today.") }],
      settings: { names: ["Acme Tools", "Grandma Rose"], onRemember: vi.fn(), onLearn, onForget: vi.fn() },
    });
    await toCheck(h);
    edit("I met Grandma Rose today.");
    expect(onLearn).not.toHaveBeenCalled();
  });
});

describe("settings from the panel", () => {
  test("the check panel's gear opens settings, and the check stays as it was", async () => {
    const onSettings = vi.fn();
    const h = setup({ settings: { onSettings } });
    await toCheck(h);
    fireEvent.click(button(strings.check.edit));
    fireEvent.click(button(strings.check.settings));
    expect(onSettings).toHaveBeenCalledExactlyOnceWith();
    expect(h.container.querySelector("[data-stage]")!.getAttribute("data-stage")).toBe("check");
    expect(screen.getByRole("textbox", { name: strings.check.editLabel })).toBeTruthy();
  });

  test("no gear where the page has no settings", async () => {
    const h = setup();
    await toCheck(h);
    expect(screen.queryByRole("button", { name: strings.check.settings })).toBeNull();
  });

  test("a key not accepted offers Open settings, at the keys", async () => {
    const onSettings = vi.fn();
    const backend: Backend = { ...createReplayBackend([FIXTURE]), translate: async () => { throw new BackendError("bad_key"); } };
    const h = setup({ backend, settings: { onSettings } });
    await tap(h);
    await focusArrives(() => button(strings.camera.done));
    fireEvent.click(button(strings.camera.done));
    await waitFor(() => expect(screen.getByRole("heading", { name: strings.errors.codes.bad_key.title })).toBeTruthy());
    fireEvent.click(button(strings.errors.openSettings));
    expect(onSettings).toHaveBeenCalledExactlyOnceWith("ownKeys");
  });
});

describe("answers that come late", () => {
  test("a translation that arrives after cancel changes nothing", async () => {
    let answer!: () => void;
    const replay = createReplayBackend([FIXTURE]);
    const backend: Backend = { ...replay, translate: (take, o) => new Promise((r) => { answer = () => void replay.translate(take, o).then(r); }) };
    const h = setup({ backend, settings: { fallback: { style: "message", after: "type", language: "en" } }, appName: "Slack" });
    await tap(h);
    await settle();
    fireEvent.click(button(strings.camera.done));
    await settle();
    fireEvent.click(button(strings.panel.cancel));
    await settle();
    await act(async () => answer());
    await settle();
    expect(h.onSend).not.toHaveBeenCalled();
    expect(screen.queryByRole("heading", { name: strings.check.title })).toBeNull();
  });

  test("a failed translate is sent again with the same take id; after a timeout, with a new one", async () => {
    for (const code of ["network", "timeout"] as const) {
      const replay = createReplayBackend([FIXTURE]);
      const ids: string[] = [];
      let fail = true;
      const backend: Backend = {
        ...replay,
        translate: async (take, o) => {
          ids.push(take.id);
          if (fail) {
            fail = false;
            throw new BackendError(code);
          }
          return replay.translate(take, o);
        },
      };
      const h = setup({ backend });
      await tap(h);
      await settle();
      fireEvent.click(button(strings.camera.done));
      await settle();
      expect(screen.getByRole("heading", { name: strings.errors.codes[code].title })).toBeTruthy();
      fireEvent.click(button(code === "timeout" ? strings.errors.sendAgain : strings.errors.tryAgain));
      await waitFor(() => expect(screen.getByRole("heading", { name: strings.check.title })).toBeTruthy());
      expect(ids).toHaveLength(2);
      if (code === "network") expect(ids[1]).toBe(ids[0]);
      else expect(ids[1]).not.toBe(ids[0]);
      cleanup();
    }
  });

  test("with after 'type', the English is sent as soon as shaping is done, with no check panel", async () => {
    const h = setup({ appName: "Slack" });
    await tap(h);
    await settle();
    fireEvent.click(button(strings.camera.done));
    await waitFor(() => expect(h.onSend).toHaveBeenCalledWith("type", "I can meet on Friday.", expect.anything(), { voiceId: null }));
    expect(screen.queryByRole("heading", { name: strings.check.title })).toBeNull();
    await waitFor(() => expect(screen.getByRole("heading", { name: strings.done.type })).toBeTruthy());
  });

  test("English that could not be typed: the done panel says it is on the clipboard", async () => {
    const h = setup({ appName: "Slack" });
    h.onSend.mockImplementation(async () => ({ onClipboard: true }));
    await tap(h);
    await settle();
    fireEvent.click(button(strings.camera.done));
    await waitFor(() => expect(screen.getByRole("heading", { name: strings.done.clipboard })).toBeTruthy());
    expect(screen.queryByRole("heading", { name: strings.done.type })).toBeNull();
    // Nothing was typed: no tick, but a clipboard mark in a neutral color.
    expect(document.querySelector(".st-done-mark")).toBeNull();
    expect(document.querySelector(".st-clipboard-mark")).not.toBeNull();
  });

  test("English typed: the done panel shows the tick, and no clipboard mark", async () => {
    const h = setup({ appName: "Slack" });
    await tap(h);
    await settle();
    fireEvent.click(button(strings.camera.done));
    await waitFor(() => expect(screen.getByRole("heading", { name: strings.done.type })).toBeTruthy());
    expect(document.querySelector(".st-done-mark")).not.toBeNull();
    expect(document.querySelector(".st-clipboard-mark")).toBeNull();
  });

  test("a replacement whose Undo went out but whose paste did not: the done panel says the first was removed and the new is on the clipboard", async () => {
    const h = setup({ appName: "Slack" });
    h.onSend.mockImplementation(async () => ({ onClipboard: true, firstRemoved: true }));
    await tap(h);
    await settle();
    fireEvent.click(button(strings.camera.done));
    await waitFor(() => expect(screen.getByRole("heading", { name: strings.done.firstRemoved })).toBeTruthy());
    expect(document.querySelector(".st-done-mark")).toBeNull();
    expect(document.querySelector(".st-clipboard-mark")).not.toBeNull();
  });

  test("a replacement that could not undo the first text: the done panel says the first is still there and the new is on the clipboard", async () => {
    const h = setup({ appName: "Slack" });
    h.onSend.mockImplementation(async () => ({ onClipboard: true, firstKept: true }));
    await tap(h);
    await settle();
    fireEvent.click(button(strings.camera.done));
    await waitFor(() => expect(screen.getByRole("heading", { name: strings.done.firstKept })).toBeTruthy());
    expect(strings.done.firstKept).toBeTruthy();
    expect(document.querySelector(".st-done-mark")).toBeNull();
    expect(document.querySelector(".st-clipboard-mark")).not.toBeNull();
  });

  test("review opens the check panel on the message last sent, with its English, and typing it from there sends it again", async () => {
    const h = setup({ appName: "Slack" });
    await tap(h);
    await settle();
    fireEvent.click(button(strings.camera.done));
    await waitFor(() => expect(h.onSend).toHaveBeenCalledTimes(1));
    const sent = h.onSend.mock.calls[0]![2];
    await act(async () => h.handle.current!.cancel());
    await waitFor(() => expect(stageOf(h)).toBe("idle"));
    await act(async () => h.handle.current!.review(sent));
    await waitFor(() => expect(screen.getByRole("heading", { name: strings.check.title })).toBeTruthy());
    expect(screen.getByText("I can meet on Friday.")).toBeTruthy();
    fireEvent.click(button(new RegExp(strings.destinations.type.full)));
    await waitFor(() => expect(h.onSend).toHaveBeenCalledTimes(2));
    expect(h.onSend.mock.calls[1]![1]).toBe("I can meet on Friday.");
  });

  test("while English that may be typed straight away is shaped, the small panel stays: the check panel never flashes", async () => {
    const replay = createReplayBackend([FIXTURE]);
    const h = setup({ appName: "Slack", backend: { ...replay, shape: () => new Promise<never>(() => {}) } });
    await tap(h);
    await settle();
    fireEvent.click(button(strings.camera.done));
    await waitFor(() => expect(document.querySelector("[data-stage]")?.getAttribute("data-stage")).toBe("shaping"));
    expect(screen.getByRole("heading", { name: strings.translating.title })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: strings.check.title })).toBeNull();
  });
});

/** A backend whose answers the test gives, one call at a time. */
function controlled() {
  const replay = createReplayBackend([FIXTURE]);
  const shapes: { input: ShapeInput; answer(s: Shaped): void }[] = [];
  const translations: { take: Take; answer(text: string): void; fail(e: unknown): void }[] = [];
  const backend: Backend = {
    ...replay,
    translate: (take) =>
      new Promise((ok, fail) => translations.push({ take, answer: (text) => ok({ ...translationOf(text), takeId: take.id }), fail })),
    shape: (input) => new Promise((ok) => shapes.push({ input, answer: ok })),
  };
  return { backend, shapes, translations };
}

const stageOf = (h: { container: HTMLElement }) => h.container.querySelector("[data-stage]")?.getAttribute("data-stage");

/** Opens the panel and ends a take with the main button. */
async function signOnce(h: ReturnType<typeof setup>) {
  await tap(h);
  await settle();
  fireEvent.click(button(strings.camera.done));
  await settle();
}

describe("every message after the first", () => {
  test("two messages one after the other in one mounted panel both reach the end", async () => {
    const c = controlled();
    const h = setup({ backend: c.backend });
    for (const [i, words] of [["Hi Maya.", "hi maya"], ["See you Friday.", "see you friday"]].entries()) {
      await signOnce(h);
      await act(async () => c.translations[i]!.answer(words![1]!));
      await settle();
      expect(c.shapes, `message ${i + 1}`).toHaveLength(i + 1);
      await act(async () => c.shapes[i]!.answer(shapedOf(words![0]!)));
      await waitFor(() => expect((button(/^Type it/) as HTMLButtonElement).disabled).toBe(false));
      fireEvent.click(button(/^Type it/));
      await waitFor(() => expect(stageOf(h)).toBe("done"));
      expect(h.onSend).toHaveBeenLastCalledWith("type", words![0], expect.anything(), { voiceId: null });
    }
    expect(h.onSend).toHaveBeenCalledTimes(2);
  });

  test("a late shaping answer from a canceled message is never taken, or typed, as the next one's", async () => {
    const c = controlled();
    const h = setup({ backend: c.backend, appName: "Slack" });
    await signOnce(h);
    await act(async () => c.translations[0]!.answer("old words"));
    await settle();
    fireEvent.keyDown(h.container.querySelector("[data-stage]")!, { key: "Escape" });
    await settle();
    await signOnce(h);
    await act(async () => c.translations[1]!.answer("new words"));
    await settle();
    await act(async () => c.shapes[0]!.answer(shapedOf("Old words.")));
    await settle();
    expect(h.onSend).not.toHaveBeenCalled();
    await act(async () => c.shapes[1]!.answer(shapedOf("New words.")));
    await waitFor(() => expect(h.onSend).toHaveBeenCalledWith("type", "New words.", expect.anything(), { voiceId: null }));
    expect(h.onSend).toHaveBeenCalledOnce();
  });
});

describe("no English lost or sent by mistake", () => {
  test("the check panel's first button, its focus and Enter follow the destination picked on the camera panel", async () => {
    const h = setup();
    await tap(h);
    await settle();
    fireEvent.click(screen.getByRole("radio", { name: new RegExp(strings.destinations.email.short) }));
    fireEvent.click(button(strings.camera.done));
    await waitFor(() => expect((button(/^Email draft/) as HTMLButtonElement).disabled).toBe(false));
    const row = button(/^Email draft/).parentElement!;
    expect(within(row).getAllByRole("button")[0]!.textContent).toMatch(/^Email draft/);
    await focusArrives(() => button(/^Email draft/));
    fireEvent.keyDown(screen.getByRole("heading", { name: strings.check.title }), { key: "Enter" });
    await waitFor(() => expect(h.onSend).toHaveBeenCalledWith("email", "I can meet on Friday.", expect.anything(), { voiceId: null }));
  });

  test("Enter does nothing while shaping, or while the edit box is open; changing the context leaves the focus on the chip", async () => {
    const c = controlled();
    const h = setup({ backend: c.backend });
    await signOnce(h);
    await act(async () => c.translations[0]!.answer("I can meet Friday"));
    await settle();
    fireEvent.keyDown(screen.getByRole("heading", { name: strings.check.title }), { key: "Enter" });
    await settle();
    expect(stageOf(h)).toBe("shaping");
    await act(async () => c.shapes[0]!.answer(shapedOf("I can meet on Friday.")));
    await settle();
    fireEvent.click(button(strings.check.edit));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Edited words" } });
    const chip = button(strings.check.chip(strings.contexts.email));
    fireEvent.click(chip);
    fireEvent.click(screen.getByRole("radio", { name: new RegExp(strings.contexts.ai) }));
    await settle();
    expect(document.activeElement?.hasAttribute("data-chip")).toBe(true);
    await act(async () => c.shapes[1]!.answer(shapedOf("I can meet on Friday.")));
    await settle();
    expect(document.activeElement?.hasAttribute("data-chip")).toBe(true);
    fireEvent.keyDown(screen.getByRole("heading", { name: strings.check.title }), { key: "Enter" });
    await settle();
    expect(h.onSend).not.toHaveBeenCalled();
    expect(stageOf(h)).toBe("check");
  });

  test("Edit pressed while still shaping starts from the English on the screen", async () => {
    const c = controlled();
    const h = setup({ backend: c.backend });
    await signOnce(h);
    await act(async () => c.translations[0]!.answer("I can meet Friday"));
    await settle();
    expect(stageOf(h)).toBe("shaping");
    fireEvent.click(button(strings.check.edit));
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("I can meet Friday");
  });

  test("after Sign again, cancel on the camera panel or while translating goes back to the check panel as it was, edit included", async () => {
    const c = controlled();
    const h = setup({ backend: c.backend });
    await signOnce(h);
    await act(async () => c.translations[0]!.answer("I can meet Friday"));
    await settle();
    await act(async () => c.shapes[0]!.answer(shapedOf("I can meet on Friday.")));
    await settle();
    fireEvent.click(button(strings.check.edit));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "I can meet on Friday at noon." } });
    fireEvent.click(button(strings.check.editDone));
    await settle();
    for (const where of ["camera", "translating"] as const) {
      fireEvent.click(button(where === "camera" ? strings.check.signAgain : strings.check.signMore));
      await settle();
      if (where === "translating") {
        fireEvent.click(button(strings.camera.done));
        await settle();
        expect(stageOf(h)).toBe("translating");
      }
      fireEvent.keyDown(h.container.querySelector("[data-stage]")!, { key: "Escape" });
      await settle();
      expect(stageOf(h), where).toBe("check");
      expect(screen.getByText("I can meet on Friday at noon."), where).toBeTruthy();
    }
  });

  test("every error after Sign more offers the way back, those with no other action too", async () => {
    const c = controlled();
    const h = setup({ backend: c.backend });
    await signOnce(h);
    await act(async () => c.translations[0]!.answer("I can meet Friday"));
    await settle();
    await act(async () => c.shapes[0]!.answer(shapedOf("I can meet on Friday.")));
    await settle();
    fireEvent.click(button(strings.check.signMore));
    await settle();
    fireEvent.click(button(strings.camera.done));
    await settle();
    await act(async () => c.translations[1]!.fail(new BackendError("invitation_needed")));
    await settle();
    expect(screen.getByRole("heading", { name: strings.errors.codes.invitation_needed.title })).toBeTruthy();
    // The way back is the way out: no separate Close.
    expect(screen.queryByRole("button", { name: new RegExp(strings.panel.close) })).toBeNull();
    fireEvent.click(button(strings.errors.back));
    await settle();
    expect(stageOf(h)).toBe("check");
    expect(screen.getByText("I can meet on Friday.")).toBeTruthy();
  });

  test("Sign more after an edit adds the new English after the edited text", async () => {
    const c = controlled();
    const h = setup({ backend: c.backend });
    await signOnce(h);
    await act(async () => c.translations[0]!.answer("hi maya"));
    await settle();
    await act(async () => c.shapes[0]!.answer(shapedOf("Hi Maya.")));
    await settle();
    fireEvent.click(button(strings.check.edit));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Hello, Maya." } });
    fireEvent.click(button(strings.check.editDone));
    fireEvent.click(button(strings.check.signMore));
    await settle();
    fireEvent.click(button(strings.camera.done));
    await settle();
    await act(async () => c.translations[1]!.answer("see you friday"));
    await settle();
    expect(c.shapes[1]!.input.phrases.map((p) => p.text)).toEqual(["see you friday"]);
    await act(async () => c.shapes[1]!.answer(shapedOf("See you on Friday.")));
    await settle();
    expect(screen.getByText(/Hello, Maya\. See you on Friday\./)).toBeTruthy();
  });

  test("a send still going after 10 seconds says so and offers the way back, which Escape takes too; a late answer changes nothing", async () => {
    let finish!: () => void;
    const h = setup();
    h.onSend.mockImplementation(() => new Promise<void>((r) => { finish = r; }));
    await toCheck(h);
    vi.useFakeTimers();
    fireEvent.click(button(/^Type it/));
    await settle();
    await act(async () => { await vi.advanceTimersByTimeAsync(9000); });
    expect(stageOf(h)).toBe("sending");
    expect(screen.queryByText(strings.working.slow)).toBeNull();
    expect(screen.queryByRole("button", { name: strings.errors.back })).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(1100); });
    expect(screen.getByText(strings.working.slow)).toBeTruthy();
    expect(button(strings.errors.back)).toBeTruthy();
    // The way back takes the focus as soon as it shows.
    expect(document.activeElement).toBe(button(strings.errors.back));
    fireEvent.keyDown(h.container.querySelector("[data-stage]")!, { key: "Escape" });
    await settle();
    expect(stageOf(h)).toBe("check");
    expect(screen.getByText("I can meet on Friday.")).toBeTruthy();
    await act(async () => finish());
    await settle();
    expect(stageOf(h)).toBe("check");
    // Nothing is sent again by itself.
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(h.onSend).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  test("Escape while getting an email ready goes back to the check panel, with the English as it was", async () => {
    const h = setup({ backend: { ...createReplayBackend([FIXTURE]), prepare: () => new Promise<never>(() => {}) } });
    await toCheck(h);
    fireEvent.click(button(new RegExp(strings.destinations.email.full)));
    await settle();
    expect(stageOf(h)).toBe("preparing");
    fireEvent.keyDown(h.container.querySelector("[data-stage]")!, { key: "Escape" });
    await settle();
    expect(stageOf(h)).toBe("check");
    expect(screen.getByText("I can meet on Friday.")).toBeTruthy();
  });

  test("while sending there is no cancel: what has gone out cannot be called back", async () => {
    let finish!: () => void;
    const h = setup();
    h.onSend.mockImplementation(() => new Promise<void>((r) => { finish = r; }));
    await toCheck(h);
    fireEvent.click(button(/^Type it/));
    await settle();
    expect(stageOf(h)).toBe("sending");
    expect(screen.queryByRole("button", { name: new RegExp(strings.panel.cancel) })).toBeNull();
    fireEvent.keyDown(h.container.querySelector("[data-stage]")!, { key: "Escape" });
    await settle();
    expect(stageOf(h)).toBe("sending");
    await act(async () => finish());
    await settle();
    expect(stageOf(h)).toBe("done");
  });
});

describe("a visible way on or out", () => {
  /** The buttons a person with only touch can press on the panel now. */
  const pressable = (h: { container: HTMLElement }) =>
    [...h.container.querySelectorAll<HTMLButtonElement>("[data-stage] button")].filter((b) => !b.disabled && !b.closest("[aria-hidden='true'],[hidden]"));
  const seen = new Set<string>();
  const hasWay = (h: { container: HTMLElement }) => {
    const stage = stageOf(h)!;
    seen.add(stage);
    expect(pressable(h).length, stage).toBeGreaterThan(0);
  };

  test("every stage and card has a button on or out, except sending in its first 10 seconds", async () => {
    vi.useFakeTimers();
    const c = controlled();
    let finish: (() => void) | null = null;
    const backend: Backend = { ...c.backend, prepare: () => new Promise<never>(() => {}) };
    const h = setup({ tracker: true, backend, settings: { noticeSeen: false } });
    h.onSend.mockImplementation(() => new Promise<void>((r) => { finish = r; }));
    const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

    hasWay(h); // idle
    await tap(h);
    expect(stageOf(h)).toBe("notice");
    hasWay(h);
    fireEvent.click(button(strings.notice.accept));
    await advance(100);
    expect(stageOf(h)).toBe("camera");
    hasWay(h);
    await advance(6000);
    await tap(h);
    await advance(100);
    expect(stageOf(h)).toBe("noHands");
    hasWay(h);
    fireEvent.click(button(strings.noHands.sendAnyway));
    await settle();
    expect(stageOf(h)).toBe("translating");
    hasWay(h);
    await act(async () => c.translations[0]!.answer("I can meet Friday"));
    await settle();
    expect(stageOf(h)).toBe("shaping");
    hasWay(h);
    await act(async () => c.shapes[0]!.answer(shapedOf("I can meet on Friday.")));
    await settle();
    expect(stageOf(h)).toBe("check");
    hasWay(h);
    fireEvent.click(button(new RegExp(strings.destinations.email.full)));
    await settle();
    expect(stageOf(h)).toBe("preparing");
    hasWay(h);
    fireEvent.click(button(strings.errors.back));
    await settle();
    expect(stageOf(h)).toBe("check");
    fireEvent.click(button(/^Type it/));
    await settle();
    expect(stageOf(h)).toBe("sending");
    // The one exception: what has gone out cannot be called back, until it is slow.
    expect(pressable(h)).toHaveLength(0);
    await advance(10_100);
    hasWay(h);
    fireEvent.click(button(strings.errors.back));
    await settle();
    fireEvent.click(button(/^Type it/));
    await settle();
    await act(async () => finish!());
    await settle();
    expect(stageOf(h)).toBe("done");
    hasWay(h);
    fireEvent.click(button(strings.panel.close));
    await settle();
    expect(stageOf(h)).toBe("idle");
    // Signing, and an error.
    await tap(h);
    await advance(100);
    h.control.hands = [{ wristY: 0.5 }];
    await advance(400);
    expect(stageOf(h)).toBe("signing");
    hasWay(h);
    await tap(h);
    await advance(100);
    await act(async () => c.translations[1]!.fail(new BackendError("unreadable")));
    await settle();
    expect(stageOf(h)).toBe("error");
    hasWay(h);
    // Every stage was seen.
    const stages: Stage[] = ["notice", "idle", "camera", "signing", "noHands", "translating", "shaping", "check", "preparing", "sending", "done", "error"];
    expect([...seen].sort()).toEqual([...stages].sort());
  });

  test("while English that may be typed straight away is shaped, the small panel has Cancel", async () => {
    const replay = createReplayBackend([FIXTURE]);
    const h = setup({ appName: "Slack", backend: { ...replay, shape: () => new Promise<never>(() => {}) } });
    await signOnce(h);
    await waitFor(() => expect(stageOf(h)).toBe("shaping"));
    expect(screen.getByRole("heading", { name: strings.translating.title })).toBeTruthy();
    expect(button(new RegExp(strings.panel.cancel))).toBeTruthy();
  });
});

describe("words a screen reader is given", () => {
  test("the notice's text describes I understand; an error's text describes its first action; the English describes the main button", async () => {
    const h = setup({ settings: { noticeSeen: false } });
    await tap(h);
    const accept = button(strings.notice.accept);
    await focusArrives(() => accept);
    expect(document.getElementById(accept.getAttribute("aria-describedby")!)?.textContent).toBe(strings.notice.body);
    cleanup();

    const e = setup({ camera: () => Promise.reject(new CameraError("busy")) });
    await tap(e);
    await focusArrives();
    const first = document.activeElement as HTMLElement;
    expect(document.getElementById(first.getAttribute("aria-describedby")!)?.textContent).toBe(strings.errors.codes.camera_busy.body);
    cleanup();

    const c = setup();
    await toCheck(c);
    const main = document.activeElement as HTMLElement;
    expect(main.textContent).toMatch(/^Type it/);
    expect(document.getElementById(main.getAttribute("aria-describedby")!.split(" ")[0]!)?.textContent).toBe("I can meet on Friday.");
  });
});

describe("keys and focus", () => {
  test("Escape or Enter while an input method is composing does nothing, and a held key's repeats are ignored", async () => {
    const h = setup();
    await toCheck(h);
    const heading = screen.getByRole("heading", { name: strings.check.title });
    fireEvent.keyDown(heading, { key: "Escape", isComposing: true });
    fireEvent.keyDown(heading, { key: "Enter", isComposing: true });
    fireEvent.keyDown(heading, { key: "Escape", keyCode: 229 });
    fireEvent.keyDown(heading, { key: "Escape", repeat: true });
    fireEvent.keyDown(heading, { key: "Enter", repeat: true });
    await settle();
    expect(stageOf(h)).toBe("check");
    expect(h.onSend).not.toHaveBeenCalled();
  });

  test("Escape while an input method is composing in the edit box keeps the draft", async () => {
    const h = setup();
    await toCheck(h);
    fireEvent.click(button(strings.check.edit));
    const box = screen.getByRole("textbox");
    fireEvent.change(box, { target: { value: "I can meet on Saturday." } });
    fireEvent.keyDown(box, { key: "Escape", isComposing: true });
    fireEvent.keyDown(box, { key: "Escape", keyCode: 229 });
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("I can meet on Saturday.");
  });

  test("focus stays where it is when the hands rise, if it is already in the panel", async () => {
    vi.useFakeTimers();
    const h = setup({ tracker: true, backend: HANGING });
    await tap(h);
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    const email = screen.getByRole("radio", { name: new RegExp(strings.destinations.email.short) });
    fireEvent.click(email);
    email.focus();
    h.control.hands = [{ wristY: 0.5 }];
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    expect(screen.getByRole("heading", { name: strings.camera.signing })).toBeTruthy();
    expect(document.activeElement).toBe(email);
  });

  test("a double Enter on the check panel types once and never opens the camera again; on the done panel the focus is on its title", async () => {
    const h = setup();
    await toCheck(h);
    fireEvent.keyDown(document.activeElement!, { key: "Enter" });
    await settle();
    fireEvent.keyDown(document.activeElement!, { key: "Enter" });
    await settle();
    expect(stageOf(h)).toBe("done");
    await focusArrives(() => screen.getByRole("heading", { name: strings.done.type }));
    fireEvent.keyDown(document.activeElement!, { key: "Enter" });
    await settle();
    expect(stageOf(h)).toBe("done");
    expect(h.streams).toHaveLength(1);
    expect(h.onSend).toHaveBeenCalledOnce();
  });

  test("focus never falls to the body between stages", async () => {
    const c = controlled();
    const h = setup({ backend: c.backend });
    const seen: string[] = [];
    const look = () => { if (document.activeElement === document.body) seen.push(stageOf(h) ?? "?"); };
    await tap(h);
    await settle();
    look();
    fireEvent.click(button(strings.camera.done));
    await settle();
    look();
    await act(async () => c.translations[0]!.answer("hi"));
    await settle();
    look();
    await act(async () => c.shapes[0]!.answer(shapedOf("Hi.")));
    await settle();
    look();
    expect(seen).toEqual([]);
  });
});

describe("the camera and the tracker, when things go wrong", () => {
  test("a camera lost before any rise: the no-hands card says what happened to the camera, without the advice about light", async () => {
    vi.useFakeTimers();
    const h = setup({ tracker: true, backend: HANGING });
    await tap(h);
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    h.control.result = { status: "take", take: h.recorders[0]!.take, endedBy: "cameraLost" };
    await act(async () => h.recorders[0]!.opts.onInterrupted?.("cameraLost"));
    await settle();
    expect(screen.getByRole("heading", { name: strings.noHands.title })).toBeTruthy();
    expect(screen.getByText(strings.cutShort.cameraLost)).toBeTruthy();
    expect(screen.queryByText(strings.noHands.help)).toBeNull();
  });

  test("a rise right after the second recording started over keeps the first, so the first sign is whole", async () => {
    vi.useFakeTimers();
    const { translate, backend } = (() => {
      const translate = vi.fn<(take: Take) => Promise<never>>(() => new Promise<never>(() => {}));
      return { translate, backend: { ...createReplayBackend([FIXTURE]), translate } as Backend };
    })();
    const h = setup({ tracker: true, backend });
    await tap(h);
    await act(async () => { await vi.advanceTimersByTimeAsync(10_200); });
    expect(h.recorders).toHaveLength(3);
    // Recording 2 started over at about 10.1 s; the hands rise less than a second after.
    h.control.hands = [{ wristY: 0.5 }];
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    expect(h.recorders[0]!.cancelled).toBe(false);
    expect(h.recorders[2]!.cancelled).toBe(true);
    await tap(h);
    expect(translate.mock.calls[0]![0].blob).toBe(h.recorders[0]!.take.blob);
  });

  test("a tracker that never gives a usable look counts as no tracker, not as no hands", async () => {
    vi.useFakeTimers();
    const translate = vi.fn<(take: Take) => Promise<never>>(() => new Promise<never>(() => {}));
    const h = setup({ tracker: true, backend: { ...createReplayBackend([FIXTURE]), translate } });
    h.tracker.detect = (_video, tMs) => ({ tMs, hands: [], unusable: true });
    await tap(h);
    await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
    expect(screen.getByRole("heading", { name: strings.camera.signing })).toBeTruthy();
    expect(h.recorders).toHaveLength(1);
    await tap(h);
    expect(screen.queryByRole("heading", { name: strings.noHands.title })).toBeNull();
    expect(translate.mock.calls[0]![0].blob).toBe(h.recorders[0]!.take.blob);
  });

  test("the tracker works only from its first usable look: a take ended before then is sent, with no card", async () => {
    vi.useFakeTimers();
    const translate = vi.fn<(take: Take) => Promise<never>>(() => new Promise<never>(() => {}));
    const h = setup({ tracker: true, backend: { ...createReplayBackend([FIXTURE]), translate } });
    h.tracker.detect = (_video, tMs) => ({ tMs, hands: [], unusable: true });
    await tap(h);
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    await tap(h);
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(screen.queryByRole("heading", { name: strings.noHands.title })).toBeNull();
    expect(translate).toHaveBeenCalledOnce();
  });

  test("a tracker lost while a hand is coming up keeps the recording from before the hand began to rise", async () => {
    vi.useFakeTimers();
    const translate = vi.fn<(take: Take) => Promise<never>>(() => new Promise<never>(() => {}));
    const h = setup({ tracker: true, backend: { ...createReplayBackend([FIXTURE]), translate } });
    // Looks fall every 66 ms from the second recording's start S. A hand is up at S+990 and S+1056 (less than a
    // rise), then the tracker gives nothing usable. The second recording began 990 ms before the hand: too little
    // for the first sign. It would be enough before the last usable look, which is not when the hand came up.
    h.tracker.detect = (_video, tMs) => {
      const spareAt = h.recorders[1]?.madeAt;
      const d = spareAt === undefined ? -1 : tMs - spareAt;
      if (d >= 1080) return { tMs, hands: [], unusable: true };
      return { tMs, hands: d >= 960 ? [{ wristY: 0.5 }] : [] };
    };
    await tap(h);
    await act(async () => { await vi.advanceTimersByTimeAsync(9000); });
    expect(h.recorders).toHaveLength(2);
    expect(screen.getByRole("heading", { name: strings.camera.signing })).toBeTruthy();
    await tap(h);
    expect(translate.mock.calls[0]![0].blob).toBe(h.recorders[0]!.take.blob);
    expect(h.recorders[1]!.cancelled).toBe(true);
  });

  test("a tracker that stops giving usable looks for 2 seconds before any rise counts as no tracker", async () => {
    vi.useFakeTimers();
    const translate = vi.fn<(take: Take) => Promise<never>>(() => new Promise<never>(() => {}));
    const h = setup({ tracker: true, backend: { ...createReplayBackend([FIXTURE]), translate } });
    await tap(h);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(screen.queryByRole("heading", { name: strings.camera.signing })).toBeNull();
    h.tracker.detect = (_video, tMs) => ({ tMs, hands: [], unusable: true });
    await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
    expect(screen.queryByRole("heading", { name: strings.camera.signing })).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(700); });
    expect(screen.getByRole("heading", { name: strings.camera.signing })).toBeTruthy();
    await tap(h);
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(screen.queryByRole("heading", { name: strings.noHands.title })).toBeNull();
    expect(translate).toHaveBeenCalledOnce();
  });

  test("with no crypto.randomUUID, a timed-out take can still be sent again, and a recorder that throws on stop shows an error", async () => {
    vi.stubGlobal("crypto", { ...crypto, randomUUID: undefined });
    const c = controlled();
    const h = setup({ backend: c.backend });
    await signOnce(h);
    await act(async () => c.translations[0]!.fail(new BackendError("timeout")));
    await settle();
    fireEvent.click(button(strings.errors.sendAgain));
    await settle();
    expect(c.translations).toHaveLength(2);
    expect(c.translations[1]!.take.id).not.toBe(c.translations[0]!.take.id);
    vi.unstubAllGlobals();
    cleanup();

    const r = setup();
    await tap(r);
    await settle();
    r.recorders[0]!.stop = () => Promise.reject(new Error("no id"));
    fireEvent.click(button(strings.camera.done));
    await settle();
    expect(screen.getByRole("heading", { name: strings.errors.codes.recorder_failed.title })).toBeTruthy();
  });
});

describe("the time left", () => {
  test("a take's cap is the time left, never over 30 seconds, and the timer's total shows it", async () => {
    const h = setup({ maxTakeMs: 12_000 });
    await tap(h);
    expect(h.recorders[0]!.opts.maxMs).toBe(12_000);
    expect(screen.getByText(/\/ 0:12/)).toBeTruthy();
    cleanup();
    const long = setup({ maxTakeMs: 90_000 });
    await tap(long);
    expect(long.recorders[0]!.opts.maxMs).toBe(30_000);
  });

  test("with under 3 seconds left there is no Sign anywhere, the reason shows in its place, and the English stays usable", async () => {
    const h = setup({ maxTakeMs: 2900 });
    expect(screen.queryByRole("button", { name: strings.panel.sign })).toBeNull();
    expect(screen.getByText(strings.panel.noTimeLeft)).toBeTruthy();
    await tap(h);
    expect(stageOf(h)).toBe("idle");
    expect(h.streams).toHaveLength(0);
    cleanup();

    const c = setup({ maxTakeMs: 20_000 });
    await toCheck(c);
    await c.timeLeft(2000);
    expect(screen.queryByRole("button", { name: strings.check.signAgain })).toBeNull();
    expect(screen.queryByRole("button", { name: strings.check.signMore })).toBeNull();
    expect(screen.getByText(strings.panel.noTimeLeft)).toBeTruthy();
    fireEvent.click(button(strings.destinations.type.full));
    await settle();
    expect(c.onSend).toHaveBeenCalledOnce();
    expect(stageOf(c)).toBe("done");
    expect(screen.queryByRole("button", { name: strings.panel.sign })).toBeNull();
    expect(screen.getByText(strings.panel.noTimeLeft)).toBeTruthy();
    await tap(c);
    expect(stageOf(c)).toBe("done");
  });

  test("a take already running keeps the cap it started with: a later answer of less time left, 0 or 3 seconds, never shortens it", async () => {
    vi.useFakeTimers();
    const h = setup({ maxTakeMs: 20_000, backend: HANGING });
    await tap(h);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(stageOf(h)).toBe("signing");
    expect(h.recorders[0]!.opts.maxMs).toBe(20_000);
    // A read made while the clip's live grant holds its seconds says 0 (or the panel's floor, 3 seconds).
    await h.timeLeft(0);
    await h.timeLeft(3000);
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(stageOf(h)).toBe("signing");
    expect(screen.getByText(/\/ 0:20/)).toBeTruthy();
    expect(h.recorders[0]!.cancelled).toBe(false);
    expect(h.recorders[0]!.stopped).toBe(false);
    // The next clip starts with the time left known then.
    await act(async () => h.handle.current!.cancel());
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    await h.timeLeft(12_000);
    await tap(h);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(h.recorders.at(-1)!.opts.maxMs).toBe(12_000);
  });

  test("liftCap: a take that goes on to a person's own key may run to 30 seconds, whatever cap it started with", async () => {
    vi.useFakeTimers();
    const h = setup({ maxTakeMs: 3000, backend: HANGING });
    await tap(h);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByText(/\/ 0:03/)).toBeTruthy();
    await act(async () => h.handle.current!.liftCap());
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(h.recorders[0]!.lifted).toBe(1);
    expect(screen.getByText(/\/ 0:30/)).toBeTruthy();
    // Once is enough; after the take has ended nothing changes.
    await act(async () => h.handle.current!.liftCap());
    expect(h.recorders[0]!.lifted).toBe(1);
  });

  test("our server reserves 15 seconds for a live clip that started with a cap of 30: the clip ends at 15 from its start", async () => {
    vi.useFakeTimers();
    const live = fakeLive();
    const h = setup({ maxTakeMs: 30_000, backend: HANGING, live });
    await tap(h);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(stageOf(h)).toBe("signing");
    expect(h.recorders[0]!.opts.maxMs).toBe(30_000);
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    // The "started" answer, as the live session tells it: an exact figure, not a read.
    await act(async () => live.sessions[0]!.reserve(15));
    expect(h.recorders[0]!.capped).toEqual([15_000]);
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(screen.getByText(/\/ 0:15/)).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(12_700 - 1); });
    expect(h.recorders[0]!.stopped).toBe(false);
    expect(stageOf(h)).toBe("signing");
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    await settle();
    // The usual end at the limit: stopped, as at any cap, and on to translating; no error.
    expect(h.recorders[0]!.stopped).toBe(true);
    expect(live.sessions[0]!.stops).toBe(1);
    expect(stageOf(h)).toBe("translating");
  });

  test("a live clip whose \"started\" answer carries no number (an older server) keeps the cap it started with", async () => {
    vi.useFakeTimers();
    const live = fakeLive();
    const h = setup({ maxTakeMs: 30_000, backend: HANGING, live });
    await tap(h);
    await act(async () => { await vi.advanceTimersByTimeAsync(25_000); });
    expect(h.recorders[0]!.capped).toEqual([]);
    expect(h.recorders[0]!.stopped).toBe(false);
    expect(stageOf(h)).toBe("signing");
    expect(screen.getByText(/\/ 0:30/)).toBeTruthy();
  });

  test("a live reservation held over a whole clip: reads of 0, 3 and 12 seconds left never cut it, a read of more never lengthens it, and it ends at the 20 reserved", async () => {
    vi.useFakeTimers();
    const live = fakeLive();
    // 40 seconds read quietly: the clip starts with the 30-second limit.
    const h = setup({ maxTakeMs: 30_000, backend: HANGING, live });
    await tap(h);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    await act(async () => live.sessions[0]!.reserve(20));
    // Reads made while our server holds the clip's seconds.
    await h.timeLeft(0);
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    await h.timeLeft(3000);
    await act(async () => { await vi.advanceTimersByTimeAsync(9000); });
    await h.timeLeft(12_000);
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    await h.timeLeft(60_000);
    expect(stageOf(h)).toBe("signing");
    expect(h.recorders[0]!.stopped).toBe(false);
    expect(h.recorders[0]!.cancelled).toBe(false);
    expect(screen.getByText(/\/ 0:20/)).toBeTruthy();
    // 17 seconds in: three more to the reservation, and not a moment past it.
    await act(async () => { await vi.advanceTimersByTimeAsync(3000 - 1); });
    expect(h.recorders[0]!.stopped).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    await settle();
    expect(h.recorders[0]!.stopped).toBe(true);
    expect(stageOf(h)).toBe("translating");
  });

  test("time found spent while the camera panel waits for the hands: the panel closes and nothing is sent", async () => {
    vi.useFakeTimers();
    const translate = vi.fn<(take: Take) => Promise<never>>(() => new Promise<never>(() => {}));
    const h = setup({ tracker: true, maxTakeMs: 20_000, backend: { ...createReplayBackend([FIXTURE]), translate } });
    await tap(h);
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(stageOf(h)).toBe("camera");
    await h.timeLeft(1000);
    expect(stageOf(h)).toBe("idle");
    expect(h.recorders[0]!.cancelled).toBe(true);
    expect(translate).not.toHaveBeenCalled();
  });

  test("a refusal for time while some is left says the take was longer than the time left, and offers Sign again", async () => {
    const backend: Backend = { ...createReplayBackend([FIXTURE]), translate: () => Promise.reject(new BackendError("allowance_spent")) };
    const h = setup({ backend, maxTakeMs: 20_000 });
    await signOnce(h);
    expect(screen.getByRole("heading", { name: strings.errors.overTime.title })).toBeTruthy();
    expect(button(strings.check.signAgain)).toBeTruthy();
    await h.timeLeft(0);
    expect(screen.getByRole("heading", { name: strings.errors.codes.allowance_spent.title })).toBeTruthy();
    expect(screen.queryByRole("button", { name: strings.check.signAgain })).toBeNull();
  });
});

describe("a refused copy", () => {
  test("when Copy is refused, the English shows in a box to copy by hand, with Try again", async () => {
    const h = setup({ destinations: ["copy", "email"] });
    h.onSend.mockImplementation(async (d: Destination) => { if (d === "copy") throw new Error("NotAllowedError"); });
    await toCheck(h);
    await waitFor(() => expect((button(strings.destinations.copy.full) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button(strings.destinations.copy.full));
    await settle();
    await waitFor(() => expect(screen.getByRole("heading", { name: strings.errors.copyRefused.title })).toBeTruthy());
    const box = screen.getByRole("textbox", { name: strings.errors.copyRefused.label }) as HTMLTextAreaElement;
    expect(box.value).toBe("I can meet on Friday.");
    expect(box.readOnly).toBe(true);
    expect(button(strings.errors.tryAgain)).toBeTruthy();
    // The English is kept: Back returns to it, and there is no Close that would clear it.
    expect(button(strings.errors.back)).toBeTruthy();
    expect(screen.queryByRole("button", { name: new RegExp(`^${strings.panel.close}`) })).toBeNull();
  });

  test.each([
    ["Back", () => fireEvent.click(button(strings.errors.back))],
    ["Escape", () => fireEvent.keyDown(screen.getByRole("heading", { name: strings.errors.copyRefused.title }), { key: "Escape" })],
  ])("%s on a failed send returns to the check panel with the English, and Email is still there", async (_name, leave) => {
    const h = setup({ destinations: ["copy", "email"] });
    h.onSend.mockImplementation(async (d: Destination) => { if (d === "copy") throw new Error("NotAllowedError"); });
    await toCheck(h);
    await waitFor(() => expect((button(strings.destinations.copy.full) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button(strings.destinations.copy.full));
    await waitFor(() => expect(screen.getByRole("heading", { name: strings.errors.copyRefused.title })).toBeTruthy());
    leave();
    await settle();
    expect(screen.getByRole("heading", { name: strings.check.title })).toBeTruthy();
    expect(screen.getByText("I can meet on Friday.")).toBeTruthy();
    expect(button(strings.destinations.email.full)).toBeTruthy();
  });

  test("Try again runs beforeSend inside its own click, as the first try did", async () => {
    const beforeSend = vi.fn();
    const h = setup({ destinations: ["copy", "email"], beforeSend });
    h.onSend.mockImplementation(async (d: Destination) => { if (d === "copy") throw new Error("NotAllowedError"); });
    await toCheck(h);
    await waitFor(() => expect((button(strings.destinations.copy.full) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button(strings.destinations.copy.full));
    expect(beforeSend).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByRole("heading", { name: strings.errors.copyRefused.title })).toBeTruthy());
    fireEvent.click(button(strings.errors.tryAgain));
    expect(beforeSend).toHaveBeenCalledTimes(2);
    expect(beforeSend).toHaveBeenLastCalledWith("copy", "I can meet on Friday.", { subject: null, ready: true });
  });

  test("another failed send keeps its own words and shows no box", async () => {
    const h = setup({ destinations: ["copy", "email"] });
    h.onSend.mockImplementation(async (d: Destination) => { if (d === "email") throw new Error("no"); });
    await toCheck(h);
    await waitFor(() => expect((button(strings.destinations.email.full) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button(strings.destinations.email.full));
    await settle();
    await waitFor(() => expect(screen.getByRole("heading", { name: strings.errors.codes.send_failed.title })).toBeTruthy());
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  test("a video message's link that could not be typed: the done panel says the link is on the clipboard", async () => {
    const h = setup({ destinations: ["type", "video"] });
    h.onSend.mockImplementation(async () => ({ onClipboard: true }));
    await toCheck(h);
    fireEvent.click(opener());
    await waitFor(() => expect(link().disabled).toBe(false));
    fireEvent.click(link());
    await waitFor(() => expect(screen.getByRole("heading", { name: strings.done.linkClipboard })).toBeTruthy());
    expect(screen.queryByRole("heading", { name: strings.done.clipboard })).toBeNull();
    expect(document.querySelector(".st-done-mark")).toBeNull();
  });

  test("a video message the invitation has no room for says so, offers no Try again, and goes back to the English", async () => {
    const h = setup({ destinations: ["copy", "video"] });
    h.onSend.mockImplementation(async (d: Destination) => { if (d === "video") throw new BackendError("messages_spent"); });
    await toCheck(h);
    fireEvent.click(opener());
    await waitFor(() => expect(link().disabled).toBe(false));
    fireEvent.click(link());
    await settle();
    await waitFor(() => expect(screen.getByRole("heading", { name: strings.errors.codes.messages_spent.title })).toBeTruthy());
    expect(screen.queryByRole("button", { name: strings.errors.tryAgain })).toBeNull();
    fireEvent.click(button(strings.errors.back));
    await waitFor(() => expect(screen.getByRole("heading", { name: strings.check.title })).toBeTruthy());
    expect(screen.getByText("I can meet on Friday.")).toBeTruthy();
  });

  test.each(["browser_closed", "invitation_needed", "invitations_gone"] as const)(
    "a send refused with %s, which sending again would meet again, shows that card and offers no Try again",
    async (code) => {
      const h = setup({ destinations: ["copy", "video"] });
      h.onSend.mockImplementation(async (d: Destination) => { if (d === "video") throw new BackendError(code); });
      await toCheck(h);
      fireEvent.click(opener());
      await waitFor(() => expect(link().disabled).toBe(false));
      fireEvent.click(link());
      await settle();
      await waitFor(() => expect(screen.getByRole("heading", { name: strings.errors.codes[code].title })).toBeTruthy());
      expect(screen.queryByRole("heading", { name: strings.errors.codes.send_failed.title })).toBeNull();
      expect(screen.queryByRole("button", { name: strings.errors.tryAgain })).toBeNull();
      fireEvent.click(button(strings.errors.back));
      await waitFor(() => expect(screen.getByRole("heading", { name: strings.check.title })).toBeTruthy());
      expect(screen.getByText("I can meet on Friday.")).toBeTruthy();
    },
  );
});

describe("the package", () => {
  test("the replay backend is on its own subpath, not the root export", async () => {
    const root = await import("../index");
    expect("createReplayBackend" in root).toBe(false);
    const pkg = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "../../package.json"), "utf8")) as { exports: Record<string, string> };
    expect(pkg.exports["./replay"]).toBe("./src/backend/replay.ts");
  });
});

describe("a spoken version", () => {
  const VOICES = ["man-4", "woman-1", "neutral-1", "woman-3", "someone-new"];
  const spokenSettings = (over: Partial<NonNullable<ComposerSettings["spoken"]>> = {}) => ({ voices: VOICES, voiceId: null, onVoice: vi.fn(), ...over });
  const toggle = () => screen.queryByRole("switch", { name: strings.spoken.add });

  test("with no confirmed voices, the control is not rendered", async () => {
    const h = setup({ settings: { spoken: spokenSettings({ voices: [] }) } });
    await toLink(h);
    expect(toggle()).toBeNull();
    expect(screen.queryByText(strings.spoken.question)).toBeNull();
    cleanup();
    // Nor without Video message on the panel, nor from a server that offers none (an older one says nothing).
    const noVideo = setup({ destinations: ["type", "email"], settings: { spoken: spokenSettings() } });
    await toCheck(noVideo);
    expect(toggle()).toBeNull();
    cleanup();
    const older = setup();
    await toLink(older);
    expect(toggle()).toBeNull();
  });

  test("is off at first; on, it asks which voice is most like you, Woman, Man, Either, each voice by its label and line, and plays nothing", async () => {
    const h = setup({ settings: { spoken: spokenSettings() } });
    await toLink(h);
    expect(toggle()!.getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByRole("radiogroup")).toBeNull();
    fireEvent.click(toggle()!);
    expect(toggle()!.getAttribute("aria-checked")).toBe("true");
    const group = screen.getByRole("radiogroup", { name: strings.spoken.question });
    // Only the voices this app knows, in the step's order: grouped, and by age within a group.
    expect(within(group).getAllByRole("radio").map((r) => r.getAttribute("data-voice"))).toEqual(["woman-1", "woman-3", "man-4", "neutral-1"]);
    expect(within(group).getAllByRole("heading").map((x) => x.textContent)).toEqual([strings.spoken.groups.woman, strings.spoken.groups.man, strings.spoken.groups.either]);
    const woman = within(group).getByRole("radio", { name: strings.spoken.voices["woman-3"].label });
    expect(woman.getAttribute("aria-checked")).toBe("false");
    expect(woman.textContent).toContain(strings.spoken.voices["woman-3"].description);
    // Every signal is visual: no sound in the step, and nothing to play.
    const step = h.container.querySelector("[data-spoken-step]")!;
    expect(step.querySelector("audio, video")).toBeNull();
    expect(within(step as HTMLElement).queryByRole("button", { name: new RegExp(strings.check.play, "i") })).toBeNull();
    expect(screen.getByText(strings.spoken.where)).toBeTruthy();
  });

  test("on with no voice chosen, Video message waits; choosing one is remembered and goes with the video message", async () => {
    const onVoice = vi.fn();
    const h = setup({ destinations: ["type", "video"], settings: { spoken: spokenSettings({ onVoice }) } });
    h.onSend.mockImplementation(async () => ({ spoken: Promise.resolve("added" as const) }));
    await toLink(h);
    fireEvent.click(toggle()!);
    expect(screen.getByText(strings.spoken.choose)).toBeTruthy();
    const video = link();
    expect(video.disabled).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: strings.spoken.voices["man-4"].label }));
    expect(onVoice).toHaveBeenCalledWith("man-4");
    // The page remembers it, and gives it back.
    h.rerender(
      <Composer ref={h.handle} backend={h.backend} destinations={["type", "video"]} onSend={h.onSend} context={{ appName: "Mail" }} settings={{ ...h.settings, spoken: spokenSettings({ onVoice, voiceId: "man-4" }) }} devices={h.devices} />,
    );
    expect(screen.getByRole("radio", { name: strings.spoken.voices["man-4"].label }).getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByText(strings.spoken.choose)).toBeNull();
    await waitFor(() => expect(link().disabled).toBe(false));
    fireEvent.click(link());
    await waitFor(() => expect(h.onSend).toHaveBeenCalled());
    expect(h.onSend.mock.calls[0]![0]).toBe("video");
    expect(h.onSend.mock.calls[0]![3]).toEqual({ voiceId: "man-4" });
    await waitFor(() => expect(screen.getByText(strings.spoken.done.added)).toBeTruthy());
  });

  test("off, or with a remembered voice no longer offered, the video message goes with no voice; the done panel says why one is missing", async () => {
    const h = setup({ destinations: ["type", "video"], settings: { spoken: spokenSettings({ voiceId: "woman-2" }) } });
    h.onSend.mockImplementation(async () => {});
    await toLink(h);
    fireEvent.click(toggle()!);
    // woman-2 is not offered here: no voice is chosen, and Video message waits.
    expect(screen.getAllByRole("radio").every((r) => r.getAttribute("aria-checked") === "false")).toBe(true);
    expect(link().disabled).toBe(true);
    fireEvent.click(toggle()!);
    await waitFor(() => expect(link().disabled).toBe(false));
    fireEvent.click(link());
    await waitFor(() => expect(h.onSend).toHaveBeenCalled());
    expect(h.onSend.mock.calls[0]![3]).toEqual({ voiceId: null });
    await waitFor(() => expect(screen.getByRole("heading", { name: strings.done.video })).toBeTruthy());
    expect(h.container.querySelector("[data-spoken]")).toBeNull();
    cleanup();
    for (const outcome of ["spent", "too_long", "failed"] as const) {
      const p = setup({ destinations: ["type", "video"], settings: { spoken: spokenSettings({ voiceId: "woman-1" }) } });
      p.onSend.mockImplementation(async () => ({ spoken: Promise.resolve(outcome) }));
      await toLink(p);
      fireEvent.click(toggle()!);
      fireEvent.click(link());
      // The video message is made all the same; the line says the spoken version is not there, in plain words.
      await waitFor(() => expect(screen.getByRole("heading", { name: strings.done.video })).toBeTruthy());
      expect(screen.getByText(strings.spoken.done[outcome])).toBeTruthy();
      cleanup();
    }
  });

  test("the send is done the moment the link exists: the done panel shows at once, the spoken version's outcome comes after, and a tap is never held", async () => {
    const h = setup({ destinations: ["type", "video"], settings: { spoken: spokenSettings({ voiceId: "man-4" }) } });
    let finish: (o: "added" | "spent") => void = () => {};
    h.onSend.mockImplementationOnce(async () => ({ spoken: new Promise<"added" | "spent">((resolve) => (finish = resolve)) }));
    await toLink(h);
    fireEvent.click(toggle()!);
    fireEvent.click(link());
    // Done at once, saying it is being made: never "sending" while the audio is made.
    await waitFor(() => expect(screen.getByRole("heading", { name: strings.done.video })).toBeTruthy());
    expect(screen.getByText(strings.spoken.done.making)).toBeTruthy();
    expect(h.container.querySelector("[data-stage]")!.getAttribute("data-stage")).toBe("done");
    finish("spent");
    await waitFor(() => expect(screen.getByText(strings.spoken.done.spent)).toBeTruthy());
    expect(screen.queryByText(strings.spoken.done.making)).toBeNull();
    cleanup();

    // A tap for the next message while the first's spoken version is still being made: the camera, at once. The first's
    // outcome, arriving later, never shows on the next message.
    const n = setup({ destinations: ["type", "video"], settings: { spoken: spokenSettings({ voiceId: "man-4" }) } });
    let late: (o: "added") => void = () => {};
    n.onSend.mockImplementationOnce(async () => ({ spoken: new Promise<"added">((resolve) => (late = resolve)) }));
    await toLink(n);
    fireEvent.click(toggle()!);
    fireEvent.click(link());
    await waitFor(() => expect(screen.getByText(strings.spoken.done.making)).toBeTruthy());
    await toCheck(n);
    fireEvent.click(button(strings.destinations.type.full));
    await waitFor(() => expect(screen.getByRole("heading", { name: strings.done.type })).toBeTruthy());
    late("added");
    await settle();
    expect(n.container.querySelector("[data-spoken]")).toBeNull();
  });

  test("each new message starts with the spoken version off, and Enter never sends a video message that waits for a voice", async () => {
    const h = setup({ destinations: ["video", "type"], settings: { spoken: spokenSettings() } });
    await toLink(h);
    fireEvent.click(toggle()!);
    // Enter in the panel is the main button: Video message, which waits.
    fireEvent.keyDown(h.container.querySelector("[data-stage]")!, { key: "Enter" });
    await settle();
    expect(h.onSend).not.toHaveBeenCalled();
    fireEvent.click(button(strings.destinations.type.full));
    await waitFor(() => expect(h.onSend).toHaveBeenCalled());
    expect(h.onSend.mock.calls[0]![3]).toEqual({ voiceId: null });
    await waitFor(() => expect(screen.getByRole("heading", { name: strings.done.type })).toBeTruthy());
    await toLink(h);
    expect(toggle()!.getAttribute("aria-checked")).toBe("false");
  });
});

describe("a message link's mix (Message mix)", () => {
  const VOICES = ["man-4", "woman-1", "neutral-1", "woman-3"];
  const spokenSettings = (over: Partial<NonNullable<ComposerSettings["spoken"]>> = {}) => ({ voices: VOICES, voiceId: "man-4", onVoice: vi.fn(), ...over });
  const sw = (name: string) => screen.queryByRole("switch", { name });
  const flip = (name: string) => fireEvent.click(sw(name)!);
  /** What a screen reader is given as the button's description: the text of each element its aria-describedby names. */
  const described = (el: HTMLElement) =>
    (el.getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean).map((id) => document.getElementById(id)?.textContent ?? "");

  test("the link's choices are not shown until Message link is pressed: the press sends nothing and opens them, and a second press puts them away", async () => {
    for (const destinations of [["type", "video"], ["video", "type"]] as Destination[][]) {
      const h = setup({ destinations, settings: { spoken: spokenSettings() } });
      await toCheck(h);
      expect(screen.queryByRole("group", { name: strings.mix.heading })).toBeNull();
      expect(sw(strings.mix.text)).toBeNull();
      expect(screen.queryByRole("button", { name: strings.mix.make })).toBeNull();
      expect(opener().getAttribute("aria-expanded")).toBe("false");
      fireEvent.click(opener());
      await settle();
      expect(h.onSend).not.toHaveBeenCalled();
      expect(opener().getAttribute("aria-expanded")).toBe("true");
      const group = screen.getByRole("group", { name: strings.mix.heading });
      expect(opener().getAttribute("aria-controls")).toBe(group.id);
      // The first choice has the focus, and the way on is the last thing in the group.
      expect(document.activeElement).toBe(within(group).getAllByRole("switch")[0]);
      expect(within(group).getAllByRole("button").at(-1)).toBe(link());
      fireEvent.click(opener());
      expect(screen.queryByRole("group", { name: strings.mix.heading })).toBeNull();
      expect(h.onSend).not.toHaveBeenCalled();
      cleanup();
    }
  });

  test("Make the link sends it as chosen; the next message starts with the choices put away", async () => {
    const h = setup({ destinations: ["type", "video"], settings: { spoken: spokenSettings() } });
    h.onSend.mockImplementation(async () => {});
    await toLink(h);
    flip(strings.mix.text);
    fireEvent.click(link());
    await waitFor(() => expect(h.onSend).toHaveBeenCalledTimes(1));
    expect(h.onSend.mock.calls[0]![0]).toBe("video");
    expect(h.onSend.mock.calls[0]![3]).toEqual({ voiceId: null, text: false });
    await toCheck(h);
    expect(screen.queryByRole("group", { name: strings.mix.heading })).toBeNull();
    expect(opener().getAttribute("aria-expanded")).toBe("false");
  });

  function voicemailSetup(voiceId: string | null = "man-4", longest = 1500) {
    let finish!: (result: "added" | "failed") => void;
    const spoken = new Promise<"added" | "failed">((resolve) => { finish = resolve; });
    const createVideoMessage = vi.fn(async () => ({ id: "m1", url: "https://example.test/m/m1", audioUrl: null, spoken }));
    const leave = vi.fn(async () => ({ ok: true, id: "vm1", status: "delivered", reason: null, callerId: "account" } as const));
    const voicemail = { leave, status: async () => null, videophone: { on: false, number: "" }, onVideophone: vi.fn() };
    const h = setup({ backend: { ...createReplayBackend([FIXTURE]), createVideoMessage }, destinations: ["type", "video"], settings: { spoken: spokenSettings({ voiceId, longest }), voicemail } });
    return { ...h, finish, leave, createVideoMessage };
  }

  test("direct voicemail saves only audio after Send, waits for it and never types a link", async () => {
    const h = voicemailSetup();
    await toCheck(h);
    fireEvent.click(button(strings.voicemail.destination));
    fireEvent.change(screen.getByLabelText(strings.voicemail.phone), { target: { value: "4165550142" } });
    fireEvent.keyDown(h.container.querySelector("[data-stage]")!, { key: "Enter" });
    expect(h.createVideoMessage).not.toHaveBeenCalled();
    const send = button(strings.voicemail.send);
    fireEvent.click(send);
    fireEvent.click(send);
    await waitFor(() => expect(h.createVideoMessage).toHaveBeenCalledTimes(1));
    expect(h.createVideoMessage).toHaveBeenCalledWith({ takes: [], english: expect.any(String), voiceId: "man-4", leftOut: { video: false, text: false } });
    expect(h.leave).not.toHaveBeenCalled();
    h.finish("added");
    await waitFor(() => expect(h.leave).toHaveBeenCalledExactlyOnceWith("m1", { phone: "4165550142", videophone: null }));
    expect(await screen.findByText(strings.voicemail.state.delivered)).toBeTruthy();
    expect(h.onSend).not.toHaveBeenCalled();
  });

  test("voicemail waits for a voice and a short enough message, and Escape returns to review", async () => {
    {
      const h = voicemailSetup(null);
      await toCheck(h);
      fireEvent.click(button(strings.voicemail.destination));
      fireEvent.change(screen.getByLabelText(strings.voicemail.phone), { target: { value: "4165550142" } });
      expect(button(strings.voicemail.send).hasAttribute("disabled")).toBe(true);
      fireEvent.keyDown(screen.getByLabelText(strings.voicemail.phone), { key: "Escape" });
      await waitFor(() => expect(button(strings.voicemail.destination)).toBeTruthy());
      expect(h.createVideoMessage).not.toHaveBeenCalled();
      cleanup();
    }
    const h = voicemailSetup("man-4", 1);
    await toCheck(h);
    fireEvent.click(button(strings.voicemail.destination));
    expect(screen.getByText(strings.mix.tooLong(1))).toBeTruthy();
    expect(button(strings.voicemail.send).hasAttribute("disabled")).toBe(true);
  });

  test("a failed spoken version cannot send a voicemail", async () => {
    const h = voicemailSetup();
    await toCheck(h);
    fireEvent.click(button(strings.voicemail.destination));
    fireEvent.change(screen.getByLabelText(strings.voicemail.phone), { target: { value: "4165550142" } });
    fireEvent.click(button(strings.voicemail.send));
    h.finish("failed");
    expect(await screen.findByText(strings.voicemail.readyLater)).toBeTruthy();
    expect(h.leave).not.toHaveBeenCalled();
  });

  test("voicemail is absent without explicit permission", async () => {
    const h = setup({ destinations: ["type", "video"], settings: { spoken: spokenSettings() } });
    await toCheck(h);
    expect(screen.queryByRole("button", { name: strings.voicemail.destination })).toBeNull();
  });

  test("with Message link as the main button, Enter in the panel opens the choices and sends nothing; Enter again, with nothing to wait for, makes the link", async () => {
    const h = setup({ destinations: ["video", "type"], settings: { spoken: spokenSettings() } });
    h.onSend.mockImplementation(async () => {});
    await toCheck(h);
    const stage = () => h.container.querySelector("[data-stage]")!;
    fireEvent.keyDown(stage(), { key: "Enter" });
    await settle();
    expect(h.onSend).not.toHaveBeenCalled();
    expect(screen.getByRole("group", { name: strings.mix.heading })).toBeTruthy();
    fireEvent.keyDown(stage(), { key: "Enter" });
    await waitFor(() => expect(h.onSend).toHaveBeenCalledTimes(1));
    expect(h.onSend.mock.calls[0]![0]).toBe("video");
  });

  test("a Message link that waits is described by the line that says why, whichever place it has", async () => {
    for (const destinations of [["video", "type"], ["type", "video"]] as Destination[][]) {
      const h = setup({ destinations, settings: { spoken: spokenSettings({ voiceId: null, longest: 5 }) } });
      await toLink(h);
      expect(described(link())).not.toContain(strings.mix.waiting);
      flip(strings.mix.video);
      expect(link().disabled).toBe(true);
      expect(described(link())).toContain(strings.mix.waiting);
      // Spoken version on, with no voice chosen and English too long: both lines.
      flip(strings.spoken.add);
      expect(described(link())).toEqual(expect.arrayContaining([strings.spoken.choose, strings.mix.tooLong(5)]));
      expect(described(link())).not.toContain(strings.mix.waiting);
      // Video on again: only the voice still waits.
      flip(strings.mix.video);
      expect(described(link())).toContain(strings.spoken.choose);
      expect(described(link())).not.toContain(strings.mix.tooLong(5));
      cleanup();
    }
    // With a voice remembered and nothing to wait for, no waiting line describes it.
    const h = setup({ destinations: ["type", "video"], settings: { spoken: spokenSettings() } });
    await toLink(h);
    flip(strings.spoken.add);
    await waitFor(() => expect(link().disabled).toBe(false));
    expect(link().hasAttribute("aria-describedby")).toBe(false);
  });

  test("a new message starts with Video on, Text on and Spoken version off; the voices show only with Spoken version on", async () => {
    const h = setup({ destinations: ["type", "video"], settings: { spoken: spokenSettings() } });
    await toLink(h);
    expect(screen.getByRole("group", { name: strings.mix.heading })).toBeTruthy();
    expect(sw(strings.mix.video)!.getAttribute("aria-checked")).toBe("true");
    expect(sw(strings.mix.text)!.getAttribute("aria-checked")).toBe("true");
    expect(sw(strings.spoken.add)!.getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByRole("radiogroup")).toBeNull();
    flip(strings.spoken.add);
    expect(screen.getByRole("radiogroup", { name: strings.spoken.question })).toBeTruthy();
    flip(strings.spoken.add);
    expect(screen.queryByRole("radiogroup")).toBeNull();
    // Turned off and sent; the next message starts as the first did.
    flip(strings.mix.text);
    flip(strings.mix.video);
    flip(strings.spoken.add);
    fireEvent.click(link());
    await waitFor(() => expect(h.onSend).toHaveBeenCalled());
    await toLink(h);
    expect(sw(strings.mix.video)!.getAttribute("aria-checked")).toBe("true");
    expect(sw(strings.mix.text)!.getAttribute("aria-checked")).toBe("true");
    expect(sw(strings.spoken.add)!.getAttribute("aria-checked")).toBe("false");
  });

  test("each mix allowed sends, with only what it leaves out named; untouched, it is exactly today's video message", async () => {
    const mixes: { flips: string[]; extra: Record<string, unknown> }[] = [
      { flips: [], extra: { voiceId: null } },
      { flips: [strings.mix.text], extra: { voiceId: null, text: false } },
      { flips: [strings.spoken.add], extra: { voiceId: "man-4" } },
      { flips: [strings.spoken.add, strings.mix.video], extra: { voiceId: "man-4", video: false } },
      { flips: [strings.spoken.add, strings.mix.video, strings.mix.text], extra: { voiceId: "man-4", video: false, text: false } },
      { flips: [strings.spoken.add, strings.mix.text], extra: { voiceId: "man-4", text: false } },
    ];
    for (const { flips, extra } of mixes) {
      const h = setup({ destinations: ["type", "video"], settings: { spoken: spokenSettings() } });
      h.onSend.mockImplementation(async () => {});
      await toLink(h);
      for (const name of flips) flip(name);
      await waitFor(() => expect(link().disabled).toBe(false));
      fireEvent.click(link());
      await waitFor(() => expect(h.onSend).toHaveBeenCalledTimes(1));
      expect(h.onSend.mock.calls[0]![0], flips.join(" + ")).toBe("video");
      expect(h.onSend.mock.calls[0]![3], flips.join(" + ")).toEqual(extra);
      // A video message only with its video.
      await waitFor(() => expect(screen.getByRole("heading", { name: "video" in extra ? strings.done.link : strings.done.video })).toBeTruthy());
      cleanup();
    }
  });

  test("Video and Spoken version both off: Message link waits, its line says why, and neither a click nor Enter sends", async () => {
    const h = setup({ destinations: ["video", "type"], settings: { spoken: spokenSettings() } });
    await toLink(h);
    expect(screen.queryByText(strings.mix.waiting)).toBeNull();
    flip(strings.mix.video);
    expect(screen.getByText(strings.mix.waiting)).toBeTruthy();
    expect(link().disabled).toBe(true);
    fireEvent.click(link());
    fireEvent.keyDown(h.container.querySelector("[data-stage]")!, { key: "Enter" });
    await settle();
    expect(h.onSend).not.toHaveBeenCalled();
    // Text alone is not a link: still waiting with Text on or off.
    flip(strings.mix.text);
    expect(link().disabled).toBe(true);
    // Spoken version on, with its voice remembered: it can go.
    flip(strings.spoken.add);
    expect(screen.queryByText(strings.mix.waiting)).toBeNull();
    await waitFor(() => expect(link().disabled).toBe(false));
    // Without a voice chosen it waits again.
    cleanup();
    const n = setup({ destinations: ["video", "type"], settings: { spoken: spokenSettings({ voiceId: null }) } });
    await toLink(n);
    flip(strings.mix.video);
    flip(strings.spoken.add);
    expect(screen.getByText(strings.spoken.choose)).toBeTruthy();
    expect(link().disabled).toBe(true);
  });

  test("Video off and English longer than a spoken version may be: Message link waits, and its line says why", async () => {
    const h = setup({ destinations: ["video", "type"], settings: { spoken: spokenSettings({ longest: 5 }) } });
    await toLink(h);
    flip(strings.spoken.add);
    // With the video it goes: the spoken version is refused apart, and the video message is not.
    await waitFor(() => expect(link().disabled).toBe(false));
    expect(screen.queryByText(strings.mix.tooLong(5))).toBeNull();
    flip(strings.mix.video);
    expect(screen.getByText(strings.mix.tooLong(5))).toBeTruthy();
    expect(link().disabled).toBe(true);
    fireEvent.click(link());
    fireEvent.keyDown(h.container.querySelector("[data-stage]")!, { key: "Enter" });
    await settle();
    expect(h.onSend).not.toHaveBeenCalled();
    // Video on again: it goes.
    flip(strings.mix.video);
    expect(screen.queryByText(strings.mix.tooLong(5))).toBeNull();
    await waitFor(() => expect(link().disabled).toBe(false));
    cleanup();
    // A limit the English fits under, or none told (an older server): nothing waits for it.
    for (const longest of [4_000, undefined]) {
      const n = setup({ destinations: ["video", "type"], settings: { spoken: spokenSettings(longest === undefined ? {} : { longest }) } });
      await toLink(n);
      flip(strings.spoken.add);
      flip(strings.mix.video);
      expect(n.container.querySelector("[data-mix-waiting]")).toBeNull();
      await waitFor(() => expect(link().disabled).toBe(false));
      cleanup();
    }
  });

  test("a link without video the server refuses for its spoken version says why, offers no Try again, and goes back to the English", async () => {
    for (const code of ["spoken_too_long", "spoken_spent"] as const) {
      const h = setup({ destinations: ["copy", "video"], settings: { spoken: spokenSettings() } });
      h.onSend.mockImplementation(async (d: Destination) => { if (d === "video") throw new BackendError(code); });
      await toLink(h);
      flip(strings.spoken.add);
      flip(strings.mix.video);
      await waitFor(() => expect(link().disabled).toBe(false));
      fireEvent.click(link());
      await settle();
      await waitFor(() => expect(screen.getByRole("heading", { name: strings.errors.codes[code].title })).toBeTruthy());
      expect(screen.getByText(strings.errors.codes[code].body)).toBeTruthy();
      expect(screen.queryByRole("button", { name: strings.errors.tryAgain })).toBeNull();
      fireEvent.click(button(strings.errors.back));
      await waitFor(() => expect(screen.getByRole("heading", { name: strings.check.title })).toBeTruthy());
      cleanup();
    }
  });

  test("with no voice offered there is no Video switch: the video is the message, and Text is the one switch", async () => {
    const h = setup({ destinations: ["type", "video"] });
    h.onSend.mockImplementation(async () => {});
    await toLink(h);
    expect(sw(strings.mix.video)).toBeNull();
    expect(sw(strings.spoken.add)).toBeNull();
    flip(strings.mix.text);
    fireEvent.click(link());
    await waitFor(() => expect(h.onSend).toHaveBeenCalled());
    expect(h.onSend.mock.calls[0]![3]).toEqual({ voiceId: null, text: false });
    cleanup();
    // Without Message link on the panel, no switches at all.
    const typeOnly = setup({ destinations: ["type", "email"], settings: { spoken: spokenSettings() } });
    await toCheck(typeOnly);
    expect(screen.queryByRole("group", { name: strings.mix.heading })).toBeNull();
  });

  test("the done panel: a link without video is not called a video message, and Save audio file (and Share where given) shows once its spoken version is made", async () => {
    const h = setup({ destinations: ["type", "video"], settings: { spoken: spokenSettings() } });
    let finish: (o: "added") => void = () => {};
    const save = vi.fn(async () => "saved" as const);
    const share = vi.fn(async () => "shared" as const);
    h.onSend.mockImplementationOnce(async () => ({ spoken: new Promise<"added">((resolve) => (finish = resolve)), audioFile: { save, share } }));
    await toLink(h);
    flip(strings.spoken.add);
    flip(strings.mix.video);
    fireEvent.click(link());
    await waitFor(() => expect(screen.getByRole("heading", { name: strings.done.link })).toBeTruthy());
    expect(screen.getByText(strings.spoken.doneAlone.making)).toBeTruthy();
    // Not before it is made.
    expect(screen.queryByRole("button", { name: strings.mix.save })).toBeNull();
    finish("added");
    await waitFor(() => expect(screen.getByRole("button", { name: strings.mix.save })).toBeTruthy());
    fireEvent.click(button(strings.mix.save));
    await waitFor(() => expect(screen.getByText(strings.mix.saved)).toBeTruthy());
    expect(save).toHaveBeenCalledTimes(1);
    fireEvent.click(button(strings.mix.share));
    expect(share).toHaveBeenCalledTimes(1);
    cleanup();

    // In the browser: a link that downloads it, and no Share.
    const b = setup({ destinations: ["copy", "video"], settings: { spoken: spokenSettings() } });
    b.onSend.mockImplementationOnce(async () => ({ spoken: Promise.resolve("added" as const), audioFile: { href: "https://signprism.app/m/AbCdEfGhIjKlMnOpQrStUv/audio" } }));
    await toLink(b);
    flip(strings.spoken.add);
    fireEvent.click(link());
    await waitFor(() => expect(screen.getByRole("link", { name: strings.mix.save })).toBeTruthy());
    expect(screen.getByRole("link", { name: strings.mix.save }).getAttribute("href")).toBe("https://signprism.app/m/AbCdEfGhIjKlMnOpQrStUv/audio");
    expect(screen.queryByRole("button", { name: strings.mix.share })).toBeNull();
    // With the video, it is still a video message.
    expect(screen.getByRole("heading", { name: strings.done.video })).toBeTruthy();
    cleanup();

    // A spoken version that could not be made, on a link without video: no words about a video message.
    const f = setup({ destinations: ["type", "video"], settings: { spoken: spokenSettings() } });
    f.onSend.mockImplementationOnce(async () => ({ spoken: Promise.resolve("failed" as const) }));
    await toLink(f);
    flip(strings.spoken.add);
    flip(strings.mix.video);
    fireEvent.click(link());
    await waitFor(() => expect(screen.getByText(strings.spoken.doneAlone.failed)).toBeTruthy());
    expect(f.container.textContent).not.toMatch(/video message/i);
  });
});

describe("a refused recording held for a person's own key (holdRefused)", () => {
  const refusedOnce = (code: "allowance_spent" | "invitation_needed") => {
    const asked: Take[] = [];
    const backend: Backend = { ...createReplayBackend([FIXTURE]), translate: async (take) => { asked.push(take); throw new BackendError(code); } };
    return { backend, asked };
  };

  test("held: no error stage is ever reported and no card drawn; resent on the new backend, the same recording, it reaches the English", async () => {
    for (const code of ["allowance_spent", "invitation_needed"] as const) {
      const reported: Stage[] = [];
      const held: boolean[] = [];
      const refused = refusedOnce(code);
      const h = setup({ backend: refused.backend, holdRefused: true, onStageChange: (st) => reported.push(st), onRefusalHeld: (b) => held.push(b) });
      await signOnce(h);
      await settle();
      expect(refused.asked).toHaveLength(1);
      expect(stageOf(h), code).toBe("translating");
      expect(held.at(-1), code).toBe(true);
      expect(screen.getByRole("heading", { name: strings.translating.title })).toBeTruthy();
      expect(h.container.querySelector("[data-stage='error']")).toBeNull();
      // The key takes over: the page puts its backend in, and sends the held recording once more.
      const key = controlled();
      await h.useBackend(key.backend);
      await act(async () => h.handle.current!.resend());
      await settle();
      expect(key.translations.map((t) => t.take), code).toEqual(refused.asked);
      expect(held.at(-1), code).toBe(false);
      await act(async () => key.translations[0]!.answer("I can meet Friday"));
      await settle();
      expect(reported, code).not.toContain("error");
      // Straight from translating on: translating was reported once, for the one take.
      expect(reported.filter((st) => st === "translating"), code).toHaveLength(1);
      expect(reported.filter((st) => st === "camera"), code).toHaveLength(1);
      // Once: the refused backend was asked once, the key once.
      expect(refused.asked, code).toHaveLength(1);
      expect(key.translations, code).toHaveLength(1);
      cleanup();
    }
  });

  test("held and never taken: after HOLD_REFUSED_MS the plain could-not-translate card shows, never the refusal's words; Try again sends the same recording through the backend in place then", async () => {
    vi.useFakeTimers();
    const refused = refusedOnce("allowance_spent");
    const reported: Stage[] = [];
    const h = setup({ backend: refused.backend, holdRefused: true, onStageChange: (st) => reported.push(st) });
    await tap(h);
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    fireEvent.click(button(strings.camera.done));
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    expect(refused.asked).toHaveLength(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(HOLD_REFUSED_MS - 200); });
    expect(stageOf(h)).toBe("translating");
    expect(reported).not.toContain("error");
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(stageOf(h)).toBe("error");
    expect(screen.getByRole("heading", { name: strings.errors.codes.not_translated.title })).toBeTruthy();
    expect(screen.queryByText(strings.errors.overTime.title)).toBeNull();
    expect(screen.queryByText(strings.errors.codes.allowance_spent.title)).toBeNull();
    // Nothing is held for a resend: only the person's Try again sends it.
    const key = controlled();
    await h.useBackend(key.backend);
    await act(async () => h.handle.current!.resend());
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(key.translations).toHaveLength(0);
    expect(stageOf(h)).toBe("error");
    fireEvent.click(button(strings.errors.tryAgain));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(key.translations.map((t) => t.take)).toEqual(refused.asked);
    expect(stageOf(h)).toBe("translating");
  });

  test("the translating clock: it runs on through a hold and its resend, one wait; after Try again on an error, or on the plain card after a hold, it starts from 0", async () => {
    vi.useFakeTimers();
    /** Time passes in steps, each drawn, as a page's would. */
    const pass = async (ms: number) => {
      for (let t = 0; t < ms; t += 100) await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    };
    /** The translating panel's clock, in whole seconds. */
    const clock = () => {
      const labels = screen.queryAllByRole("img").map((e) => e.getAttribute("aria-label"));
      return Array.from({ length: 61 }, (_, i) => i).find((i) => labels.includes(strings.panel.timeSoFar(i))) ?? null;
    };
    // Held, then resent on the key: one wait.
    const refused = refusedOnce("allowance_spent");
    const h = setup({ backend: refused.backend, holdRefused: true });
    await tap(h);
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    fireEvent.click(button(strings.camera.done));
    await pass(3000);
    expect(refused.asked).toHaveLength(1);
    expect(stageOf(h)).toBe("translating");
    const before = clock()!;
    expect(before).toBeGreaterThanOrEqual(1);
    const key = controlled();
    await h.useBackend(key.backend);
    await act(async () => h.handle.current!.resend());
    await pass(1000);
    expect(key.translations).toHaveLength(1);
    expect(clock()).toBe(before + 1);
    cleanup();
    // A network error, then Try again: a new wait, from 0.
    const c = controlled();
    const n = setup({ backend: c.backend });
    await tap(n);
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    fireEvent.click(button(strings.camera.done));
    await pass(5000);
    expect(clock()).toBeGreaterThanOrEqual(4);
    await act(async () => c.translations[0]!.fail(new BackendError("network")));
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(stageOf(n)).toBe("error");
    fireEvent.click(button(strings.errors.tryAgain));
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(stageOf(n)).toBe("translating");
    expect(c.translations).toHaveLength(2);
    expect(c.translations[1]!.take).toBe(c.translations[0]!.take);
    expect(clock()).toBe(0);
    cleanup();
    // Held, never taken, the plain card, then its Try again: a new wait, from 0, not run on from the first send.
    const held = refusedOnce("allowance_spent");
    const p = setup({ backend: held.backend, holdRefused: true });
    await tap(p);
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    fireEvent.click(button(strings.camera.done));
    await pass(HOLD_REFUSED_MS + 1000);
    expect(stageOf(p)).toBe("error");
    expect(screen.getByRole("heading", { name: strings.errors.codes.not_translated.title })).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    fireEvent.click(button(strings.errors.tryAgain));
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(stageOf(p)).toBe("translating");
    expect(held.asked).toHaveLength(2);
    expect(clock()).toBe(0);
  });

  test("without holdRefused nothing changes: the refusal shows its card at once", async () => {
    const refused = refusedOnce("allowance_spent");
    const reported: Stage[] = [];
    const h = setup({ backend: refused.backend, onStageChange: (st) => reported.push(st) });
    await signOnce(h);
    await settle();
    expect(stageOf(h)).toBe("error");
    expect(reported).toContain("error");
  });
});

describe("letGoIfWaiting (the desktop app's move to a person's own key while the camera is open)", () => {
  test("waiting for the hands, nothing signed: the take is let go", async () => {
    vi.useFakeTimers();
    const h = setup({ tracker: true, backend: HANGING });
    await tap(h);
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(stageOf(h)).toBe("camera");
    let let_go = false;
    await act(async () => { let_go = h.handle.current!.letGoIfWaiting(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(let_go).toBe(true);
    expect(stageOf(h)).toBe("idle");
    expect(h.recorders[0]!.cancelled).toBe(true);
  });

  test("the race: the hands rose and the panel has not yet drawn or reported it; the take goes on", async () => {
    vi.useFakeTimers();
    const reported: Stage[] = [];
    const h = setup({ tracker: true, backend: HANGING, onStageChange: (st) => reported.push(st) });
    await tap(h);
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(stageOf(h)).toBe("camera");
    let let_go: boolean | null = null;
    let seen: { drawn: string | null | undefined; reported: Stage | undefined; own: Stage } | null = null;
    // Inside one act: the tracker sees the rise and the session marks it, but React has not yet drawn the new stage, so
    // what the page last heard is still the camera.
    h.control.hands = [{ wristY: 0.5 }];
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
      seen = { drawn: stageOf(h), reported: reported.at(-1), own: h.handle.current!.stage() };
      let_go = h.handle.current!.letGoIfWaiting();
    });
    expect(seen).toEqual({ drawn: "camera", reported: "camera", own: "camera" });
    expect(let_go).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(stageOf(h)).toBe("signing");
    expect(h.recorders.some((r) => r.cancelled)).toBe(false);
  });

  test("at any other stage nothing happens", async () => {
    const h = setup({ backend: HANGING });
    expect(h.handle.current!.letGoIfWaiting()).toBe(false);
    await signOnce(h);
    expect(stageOf(h)).toBe("translating");
    let let_go = true;
    await act(async () => { let_go = h.handle.current!.letGoIfWaiting(); });
    await settle();
    expect(let_go).toBe(false);
    expect(stageOf(h)).toBe("translating");
  });
});

describe("one question before email, post or video", () => {
  const ENGLISH = "Can we meet for lunch? Thanks.";
  const TWO = {
    text: "Which day?",
    span: { start: 16, end: 21 },
    choices: [
      { label: "lunch today", replacement: "lunch today" },
      { label: "lunch tomorrow", replacement: "lunch tomorrow" },
    ],
  };
  const THREE = { ...TWO, choices: [...TWO.choices, { label: "lunch this week", replacement: "lunch this week" }] };
  const LUNCH: ReplayFixture[] = [
    { translation: { ...translationOf("can we meet for lunch"), drafts: LUNCH_DRAFTS }, shaped: shapedOf(ENGLISH, { doubtful: [{ start: 16, end: 21 }] }) },
    { translation: translationOf("lunch on Friday."), shaped: shapedOf("Lunch on Friday.") },
  ];

  /** A backend that asks `question` the first time, then (as the real one does with `asked`) never again. */
  function asking(question: typeof TWO | null, subject: string | null = "Lunch") {
    const prepare = vi.fn(async (input: Parameters<Backend["prepare"]>[0]) => ({
      question: input.asked ? null : question,
      subject: input.destination === "email" ? subject : null,
    }));
    return { prepare, backend: { ...createReplayBackend(LUNCH), prepare } as Backend };
  }
  const group = () => screen.getByRole("group", { name: TWO.text });
  const choose = (label: string) => fireEvent.click(within(group()).getByRole("button", { name: new RegExp(`^${label}`) }));

  async function toQuestion(question: typeof TWO | null, destination: Destination = "email", over: Parameters<typeof setup>[0] = {}) {
    const a = asking(question);
    const h = setup({ backend: a.backend, ...over });
    await toCheck(h);
    go(destination);
    await settle();
    return { ...h, ...a };
  }

  test("a recording has no drafts to give: prepare gets none, and the live take's two are given as they were", async () => {
    const prepare = vi.fn(async () => ({ question: null, subject: "Lunch" }));
    const recorded: ReplayFixture[] = [{ translation: translationOf("can we meet for lunch"), shaped: shapedOf(ENGLISH, { doubtful: [{ start: 16, end: 21 }] }) }];
    const h = setup({ backend: { ...createReplayBackend(recorded), prepare } as Backend });
    await toCheck(h);
    fireEvent.click(button(new RegExp(strings.destinations.email.full)));
    await settle();
    expect(prepare).toHaveBeenCalledWith({ english: ENGLISH, doubtful: [{ start: 16, end: 21 }], drafts: [], destination: "email" });
  });

  test("an email asks once, with the English and its doubtful parts; the question stops the send, and no draft is made", async () => {
    const h = await toQuestion(TWO);
    expect(h.prepare).toHaveBeenCalledTimes(1);
    expect(h.prepare).toHaveBeenCalledWith({ english: ENGLISH, doubtful: [{ start: 16, end: 21 }], drafts: LUNCH_DRAFTS, destination: "email" });
    expect(stageOf(h)).toBe("check");
    expect(group()).toBeTruthy();
    expect(screen.getByText(strings.check.question.about("lunch"))).toBeTruthy();
    // Where the message goes was chosen: the question's answers are the way on, and nothing is sent.
    expect(screen.queryByRole("button", { name: new RegExp(strings.destinations.email.full) })).toBeNull();
    expect(h.onSend).not.toHaveBeenCalled();
    // The part asked about is marked in the English, with words for a screen reader.
    const mark = h.container.querySelector("mark")!;
    expect(mark.textContent).toContain("lunch");
    expect(mark.textContent).toContain(strings.check.question.partLabel);
  });

  test("with 2 choices and with 3, each is a button with its number, and the two answers that are always there", async () => {
    for (const q of [TWO, THREE]) {
      const h = await toQuestion(q);
      const card = within(group());
      for (const [i, c] of q.choices.entries()) expect(card.getByRole("button", { name: new RegExp(`^${c.label}`) }).textContent).toContain(String(i + 1));
      expect(card.getAllByRole("button")).toHaveLength(q.choices.length + 2);
      expect(card.getByRole("button", { name: strings.check.question.signPart })).toBeTruthy();
      expect(card.getByRole("button", { name: strings.check.question.fine })).toBeTruthy();
      h.unmount();
      cleanup();
    }
  });

  test("the first choice takes the focus, and the question is announced", async () => {
    const h = await toQuestion(TWO);
    await focusArrives(() => within(group()).getByRole("button", { name: /^lunch today/ }));
    expect(h.container.querySelector("[role='status']")!.textContent).toBe(`${strings.check.title}. ${TWO.text}`);
  });

  test("a tap on a choice puts it in place of the part, and the draft goes at once: no second prepare, and a subject that used the part is dropped", async () => {
    // The subject "Lunch" uses the part's old words ("lunch"): it would disagree with "lunch tomorrow", so none goes.
    const h = await toQuestion(TWO);
    choose("lunch tomorrow");
    await settle();
    await waitFor(() => expect(h.onSend).toHaveBeenCalledTimes(1));
    expect(h.prepare).toHaveBeenCalledTimes(1);
    expect(h.onSend).toHaveBeenCalledWith("email", "Can we meet for lunch tomorrow? Thanks.", expect.objectContaining({ subject: null }), expect.anything());
  });

  test("a number key picks that choice, with the focus in the card", async () => {
    const h = await toQuestion(TWO);
    await focusArrives(() => within(group()).getByRole("button", { name: /^lunch today/ }));
    await cardQuiet();
    fireEvent.keyDown(document.activeElement!, { key: "2" });
    await waitFor(() => expect(h.onSend).toHaveBeenCalledTimes(1));
    expect(h.onSend.mock.calls[0]![1]).toBe("Can we meet for lunch tomorrow? Thanks.");
  });

  test("a number past the choices, or a key held down or with a modifier, picks nothing", async () => {
    const h = await toQuestion(TWO);
    await focusArrives(() => within(group()).getByRole("button", { name: /^lunch today/ }));
    fireEvent.keyDown(document.activeElement!, { key: "3" });
    fireEvent.keyDown(document.activeElement!, { key: "1", repeat: true });
    fireEvent.keyDown(document.activeElement!, { key: "1", metaKey: true });
    await settle();
    expect(h.onSend).not.toHaveBeenCalled();
    expect(group()).toBeTruthy();
  });

  test("Enter on a focused choice is that choice, and Enter elsewhere in the panel sends nothing", async () => {
    const h = await toQuestion(TWO);
    fireEvent.keyDown(h.container.querySelector("[data-stage]")!, { key: "Enter" });
    await settle();
    expect(h.onSend).not.toHaveBeenCalled();
    expect(group()).toBeTruthy();
    const second = within(group()).getByRole("button", { name: /^lunch tomorrow/ });
    second.focus();
    await cardQuiet();
    fireEvent.keyDown(second, { key: "Enter" });
    await waitFor(() => expect(h.onSend).toHaveBeenCalledTimes(1));
    expect(h.onSend.mock.calls[0]![1]).toBe("Can we meet for lunch tomorrow? Thanks.");
  });

  test("It is fine as it is sends the English as it was, with the subject made with the question, and asks nothing more", async () => {
    const h = await toQuestion(TWO);
    fireEvent.click(within(group()).getByRole("button", { name: strings.check.question.fine }));
    await waitFor(() => expect(h.onSend).toHaveBeenCalledTimes(1));
    expect(h.onSend).toHaveBeenCalledWith("email", ENGLISH, expect.objectContaining({ subject: "Lunch" }), expect.anything());
    expect(h.prepare).toHaveBeenCalledTimes(1);
  });

  test("a post or a video message is sent right after the answer: it has no subject to make again", async () => {
    for (const destination of ["post", "video"] as const) {
      const h = await toQuestion(TWO, destination);
      choose("lunch today");
      await waitFor(() => expect(h.onSend).toHaveBeenCalledTimes(1));
      expect(h.onSend.mock.calls[0]![0]).toBe(destination);
      expect(h.onSend.mock.calls[0]![1]).toBe("Can we meet for lunch today? Thanks.");
      expect(h.prepare).toHaveBeenCalledTimes(1);
      h.unmount();
      cleanup();
    }
  });

  test("Sign that part again opens the camera; its English takes the place of the part, and the check panel shows it before anything goes", async () => {
    const h = await toQuestion(TWO);
    fireEvent.click(within(group()).getByRole("button", { name: strings.check.question.signPart }));
    await settle();
    expect(["camera", "signing"]).toContain(stageOf(h));
    expect(h.onSend).not.toHaveBeenCalled();
    await focusArrives(() => button(strings.camera.done));
    fireEvent.click(button(strings.camera.done));
    await waitFor(() => expect(stageOf(h)).toBe("check"));
    await settle();
    expect(screen.getByText("Can we meet for lunch on Friday? Thanks.")).toBeTruthy();
    expect(screen.queryByRole("group", { name: TWO.text })).toBeNull();
    // Nothing went; Email is still the main button, and the one question is not asked again.
    expect(h.onSend).not.toHaveBeenCalled();
    const email = button(new RegExp(strings.destinations.email.full));
    expect(email.hasAttribute("data-autofocus")).toBe(true);
    fireEvent.click(email);
    await waitFor(() => expect(h.onSend).toHaveBeenCalledTimes(1));
    expect(h.prepare).toHaveBeenLastCalledWith({ english: "Can we meet for lunch on Friday? Thanks.", doubtful: [], drafts: [], destination: "email", asked: true });
    expect(h.onSend.mock.calls[0]![1]).toBe("Can we meet for lunch on Friday? Thanks.");
  });

  test("Escape on the camera after Sign that part again returns to the question", async () => {
    const h = await toQuestion(TWO);
    fireEvent.click(within(group()).getByRole("button", { name: strings.check.question.signPart }));
    await settle();
    fireEvent.keyDown(h.container.querySelector("[data-stage]")!, { key: "Escape" });
    await settle();
    expect(stageOf(h)).toBe("check");
    expect(group()).toBeTruthy();
    expect(h.onSend).not.toHaveBeenCalled();
  });

  test("with no time left for another clip, Sign that part again is not offered, and the other answers are", async () => {
    const h = await toQuestion(TWO);
    expect(within(group()).getByRole("button", { name: strings.check.question.signPart })).toBeTruthy();
    // The invitation's time runs out while the question is open: the check panel keeps its question.
    await h.timeLeft(0);
    expect(stageOf(h)).toBe("check");
    expect(within(group()).queryByRole("button", { name: strings.check.question.signPart })).toBeNull();
    expect(within(group()).getByRole("button", { name: strings.check.question.fine })).toBeTruthy();
  });

  test("an edit takes the question away, and the message is not asked about again", async () => {
    const h = await toQuestion(TWO);
    fireEvent.click(button(strings.check.edit));
    const box = screen.getByRole("textbox") as HTMLTextAreaElement;
    // A digit in the edit box is a digit.
    fireEvent.keyDown(box, { key: "2" });
    fireEvent.change(box, { target: { value: "Can we meet for lunch on Friday? Thanks." } });
    fireEvent.click(button(strings.check.editDone));
    await settle();
    expect(screen.queryByRole("group", { name: TWO.text })).toBeNull();
    fireEvent.click(button(new RegExp(strings.destinations.email.full)));
    await waitFor(() => expect(h.onSend).toHaveBeenCalledTimes(1));
    expect(h.prepare).toHaveBeenLastCalledWith({ english: "Can we meet for lunch on Friday? Thanks.", doubtful: [], drafts: [], destination: "email", asked: true });
    expect(h.onSend.mock.calls[0]![1]).toBe("Can we meet for lunch on Friday? Thanks.");
  });

  test("Type and Copy never ask, and a prepare that fails sends anyway", async () => {
    const a = asking(TWO);
    const h = setup({ backend: a.backend, destinations: ["type", "copy", "email"] });
    await toCheck(h);
    fireEvent.click(button(/^Copy/));
    await waitFor(() => expect(h.onSend).toHaveBeenCalledTimes(1));
    expect(a.prepare).not.toHaveBeenCalled();
    cleanup();
    const failing = setup({ backend: { ...createReplayBackend(LUNCH), prepare: async () => { throw new BackendError("upstream", "x"); } }, destinations: ["email"] });
    await toCheck(failing);
    fireEvent.click(button(new RegExp(strings.destinations.email.full)));
    await waitFor(() => expect(failing.onSend).toHaveBeenCalledTimes(1));
    expect(failing.onSend.mock.calls[0]![1]).toBe(ENGLISH);
  });

  test("Cancel on the check panel with a question open puts the question away: the English stays, nothing is sent, and the destinations are back; a second Cancel discards", async () => {
    const h = await toQuestion(TWO);
    fireEvent.click(button(new RegExp(`^${strings.check.question.back}`)));
    await settle();
    expect(stageOf(h)).toBe("check");
    expect(screen.queryByRole("group", { name: TWO.text })).toBeNull();
    expect(h.container.textContent).toContain("Can we meet for lunch");
    expect(button(new RegExp(`^${strings.destinations.email.full}`))).toBeTruthy();
    expect(h.onSend).not.toHaveBeenCalled();
    // Cancel is Cancel again.
    fireEvent.click(button(new RegExp(`^${strings.panel.cancel}`)));
    await settle();
    expect(stageOf(h)).toBe("idle");
    await toCheck(h);
    fireEvent.click(button(new RegExp(strings.destinations.email.full)));
    await settle();
    expect(h.prepare).toHaveBeenLastCalledWith(expect.not.objectContaining({ asked: true }));
    expect(group()).toBeTruthy();
  });
});

describe("the question, asked ahead and answered inside the click", () => {
  const ENGLISH = "Can we meet for lunch? Thanks.";
  const TWO = {
    text: "Which day?",
    span: { start: 16, end: 21 },
    choices: [
      { label: "lunch today", replacement: "lunch today" },
      { label: "lunch tomorrow", replacement: "lunch tomorrow" },
    ],
  };
  const FRIDAY: ReplayFixture[] = [
    { translation: { ...translationOf("can we meet for lunch"), drafts: LUNCH_DRAFTS }, shaped: shapedOf(ENGLISH, { doubtful: [{ start: 16, end: 21 }] }) },
    { translation: translationOf("lunch on Friday."), shaped: shapedOf("Lunch on Friday.") },
  ];
  type Input = Parameters<Backend["prepare"]>[0];
  /** A backend whose prepare answers at once: `question` the first time (never with `asked`), a subject for an email. */
  function answering(question: typeof TWO | null, subject = "Plans") {
    const prepare = vi.fn(async (input: Input) => ({ question: input.asked ? null : question, subject: input.destination === "email" ? subject : null }));
    return { prepare, backend: { ...createReplayBackend(FRIDAY), prepare } as Backend };
  }
  /** A backend whose prepare waits until the test lets each call go. */
  function slow() {
    const calls: { input: Input; go: (r: { question: typeof TWO | null; subject: string | null }) => void }[] = [];
    const prepare = vi.fn((input: Input) => new Promise<{ question: typeof TWO | null; subject: string | null }>((go) => calls.push({ input, go })));
    return { prepare, calls, backend: { ...createReplayBackend(FRIDAY), prepare } as Backend };
  }
  const BROWSER = ["copy", "email", "post"] as Destination[];
  const group = () => screen.getByRole("group", { name: TWO.text });
  const email = () => button(new RegExp(`^${strings.destinations.email.full}`));
  /** The check panel, with the model's answer already in. */
  async function ready(a: { backend: Backend; prepare: ReturnType<typeof vi.fn> }, over: Parameters<typeof setup>[0] = {}) {
    const beforeSend = vi.fn();
    const h = setup({ backend: a.backend, destinations: BROWSER, prepareAhead: "offered", beforeSend, ...over });
    await toCheck(h);
    await waitFor(() => expect(a.prepare).toHaveBeenCalled());
    await settle();
    return { ...h, beforeSend };
  }

  test("the model is asked as the check panel shows, once, for an email whatever the panel leads with; Copy never asks", async () => {
    const a = answering(null);
    const h = await ready(a);
    expect(a.prepare).toHaveBeenCalledTimes(1);
    expect(a.prepare).toHaveBeenCalledWith({ english: ENGLISH, doubtful: [{ start: 16, end: 21 }], drafts: LUNCH_DRAFTS, destination: "email" });
    // Copy leads here; copying asks nothing more and waits for nothing.
    fireEvent.click(button(/^Copy/));
    await waitFor(() => expect(h.onSend).toHaveBeenCalledTimes(1));
    expect(a.prepare).toHaveBeenCalledTimes(1);
  });

  test("a panel that offers only Type and Copy never asks, and one that leads with Type asks nothing by default", async () => {
    const a = answering(null);
    const only = setup({ backend: a.backend, destinations: ["type", "copy"], prepareAhead: "offered" });
    await toCheck(only);
    await settle();
    expect(a.prepare).not.toHaveBeenCalled();
    cleanup();
    const lead = setup({ backend: a.backend, destinations: ["type", "email", "post"] });
    await toCheck(lead);
    await settle();
    expect(a.prepare).not.toHaveBeenCalled();
    // Email taken as the main destination: now it asks ahead.
    cleanup();
    const email = setup({ backend: a.backend, destinations: ["email", "type"] });
    await toCheck(email);
    await waitFor(() => expect(a.prepare).toHaveBeenCalledTimes(1));
  });

  test("with the answer in and no question, the click starts the email inside itself, with the subject, and nothing waits", async () => {
    const a = answering(null, "Plans");
    const h = await ready(a);
    fireEvent.click(email());
    // In the click itself: before anything has settled.
    expect(h.beforeSend).toHaveBeenCalledTimes(1);
    expect(h.beforeSend).toHaveBeenCalledWith("email", ENGLISH, { subject: "Plans", ready: true });
    await waitFor(() => expect(h.onSend).toHaveBeenCalledTimes(1));
    expect(h.onSend).toHaveBeenCalledWith("email", ENGLISH, expect.objectContaining({ subject: "Plans" }), expect.anything());
    expect(a.prepare).toHaveBeenCalledTimes(1);
  });

  test("with a question in, the click shows the card at once and starts no draft; the choice then starts it inside its own click", async () => {
    const a = answering(TWO, "Plans");
    const h = await ready(a);
    fireEvent.click(email());
    // The card is there in the same click, no waiting.
    expect(group()).toBeTruthy();
    expect(stageOf(h)).toBe("check");
    expect(h.beforeSend).toHaveBeenCalledTimes(1);
    expect(h.beforeSend).toHaveBeenLastCalledWith("email", ENGLISH, { subject: null, ready: false });
    expect(h.onSend).not.toHaveBeenCalled();
    fireEvent.click(within(group()).getByRole("button", { name: /^lunch tomorrow/ }));
    // The draft starts in this click, with the answered English and the subject made before the answer.
    expect(h.beforeSend).toHaveBeenCalledTimes(2);
    expect(h.beforeSend).toHaveBeenLastCalledWith("email", "Can we meet for lunch tomorrow? Thanks.", { subject: "Plans", ready: true });
    await waitFor(() => expect(h.onSend).toHaveBeenCalledTimes(1));
    expect(h.onSend).toHaveBeenCalledWith("email", "Can we meet for lunch tomorrow? Thanks.", expect.objectContaining({ subject: "Plans" }), expect.anything());
    // One call for the message, however it went.
    expect(a.prepare).toHaveBeenCalledTimes(1);
  });

  test("a subject that uses the words of the part is not shown with the answered message: the draft starts with none", async () => {
    const a = answering(TWO, "Lunch plans");
    const h = await ready(a);
    fireEvent.click(email());
    fireEvent.click(within(group()).getByRole("button", { name: /^lunch today/ }));
    expect(h.beforeSend).toHaveBeenLastCalledWith("email", "Can we meet for lunch today? Thanks.", { subject: null, ready: true });
    await waitFor(() => expect(h.onSend).toHaveBeenCalledTimes(1));
    expect(h.onSend.mock.calls[0]![2].subject).toBeNull();
  });

  test("It is fine as it is starts the draft inside its click, the English as it was and the first subject", async () => {
    const a = answering(TWO, "Plans");
    const h = await ready(a);
    fireEvent.click(email());
    fireEvent.click(within(group()).getByRole("button", { name: strings.check.question.fine }));
    expect(h.beforeSend).toHaveBeenLastCalledWith("email", ENGLISH, { subject: "Plans", ready: true });
    await waitFor(() => expect(h.onSend).toHaveBeenCalledTimes(1));
    expect(a.prepare).toHaveBeenCalledTimes(1);
  });

  test("a post or a video message after a question: the answer click starts what it starts, and there is still one call", async () => {
    const a = answering(TWO);
    const h = await ready(a, { destinations: ["copy", "email", "post", "video"] });
    fireEvent.click(button(new RegExp(`^${strings.destinations.post.full}`)));
    expect(h.beforeSend).toHaveBeenLastCalledWith("post", ENGLISH, { subject: null, ready: false });
    fireEvent.click(within(group()).getByRole("button", { name: /^lunch today/ }));
    expect(h.beforeSend).toHaveBeenLastCalledWith("post", "Can we meet for lunch today? Thanks.", { subject: null, ready: true });
    await waitFor(() => expect(h.onSend).toHaveBeenCalledTimes(1));
    expect(a.prepare).toHaveBeenCalledTimes(1);
  });

  test("when the answer is not in yet, the click waits for that same call (not a second), and the draft then goes outside any click", async () => {
    const a = slow();
    const beforeSend = vi.fn();
    const h = setup({ backend: a.backend, destinations: BROWSER, prepareAhead: "offered", beforeSend });
    await toCheck(h);
    await waitFor(() => expect(a.calls).toHaveLength(1));
    fireEvent.click(email());
    // Not ready: the click started nothing that depends on the answer, and the panel is getting ready.
    expect(beforeSend).toHaveBeenCalledWith("email", ENGLISH, { subject: null, ready: false });
    expect(stageOf(h)).toBe("preparing");
    expect(a.calls).toHaveLength(1);
    await act(async () => a.calls[0]!.go({ question: null, subject: "Plans" }));
    await waitFor(() => expect(h.onSend).toHaveBeenCalledTimes(1));
    expect(h.onSend).toHaveBeenCalledWith("email", ENGLISH, expect.objectContaining({ subject: "Plans" }), expect.anything());
    expect(a.prepare).toHaveBeenCalledTimes(1);
  });

  test("a question that comes while the click waits is shown, once, and its answer starts the draft in its own click", async () => {
    const a = slow();
    const h = setup({ backend: a.backend, destinations: BROWSER, prepareAhead: "offered", beforeSend: vi.fn() });
    await toCheck(h);
    await waitFor(() => expect(a.calls).toHaveLength(1));
    fireEvent.click(email());
    await act(async () => a.calls[0]!.go({ question: TWO, subject: "Plans" }));
    await waitFor(() => expect(group()).toBeTruthy());
    expect(h.onSend).not.toHaveBeenCalled();
    expect(a.prepare).toHaveBeenCalledTimes(1);
  });

  test("an edit makes the held answer stale: the model is asked again, with asked, and a click before it is back waits for that", async () => {
    const a = slow();
    const h = setup({ backend: a.backend, destinations: BROWSER, prepareAhead: "offered", beforeSend: vi.fn() });
    await toCheck(h);
    await waitFor(() => expect(a.calls).toHaveLength(1));
    await act(async () => a.calls[0]!.go({ question: TWO, subject: "Plans" }));
    fireEvent.click(button(strings.check.edit));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Can we meet for lunch on Friday? Thanks." } });
    fireEvent.click(button(strings.check.editDone));
    await waitFor(() => expect(a.calls).toHaveLength(2));
    expect(a.calls[1]!.input).toEqual({ english: "Can we meet for lunch on Friday? Thanks.", doubtful: [], drafts: [], destination: "email", asked: true });
    // The old answer (with its question) is not used for the edited English: the click waits.
    fireEvent.click(email());
    expect(stageOf(h)).toBe("preparing");
    expect(screen.queryByRole("group", { name: TWO.text })).toBeNull();
    await act(async () => a.calls[1]!.go({ question: null, subject: "Friday lunch" }));
    await waitFor(() => expect(h.onSend).toHaveBeenCalledTimes(1));
    expect(h.onSend).toHaveBeenCalledWith("email", "Can we meet for lunch on Friday? Thanks.", expect.objectContaining({ subject: "Friday lunch" }), expect.anything());
    expect(a.prepare).toHaveBeenCalledTimes(2);
  });

  test("with the edited English's answer in, the click is ready again; the model has been asked twice for the message, no more", async () => {
    const a = answering(TWO, "Plans");
    const h = await ready(a);
    fireEvent.click(button(strings.check.edit));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Can we meet for lunch on Friday? Thanks." } });
    fireEvent.click(button(strings.check.editDone));
    await waitFor(() => expect(a.prepare).toHaveBeenCalledTimes(2));
    await settle();
    fireEvent.click(email());
    expect(h.beforeSend).toHaveBeenLastCalledWith("email", "Can we meet for lunch on Friday? Thanks.", { subject: "Plans", ready: true });
    await waitFor(() => expect(h.onSend).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("group", { name: TWO.text })).toBeNull();
    expect(a.prepare).toHaveBeenCalledTimes(2);
  });

  test("Sign that part again: the new English is asked about once more, with asked, and the next click on Email is ready, with no second question", async () => {
    const a = answering(TWO, "Plans");
    const h = await ready(a);
    fireEvent.click(email());
    fireEvent.click(within(group()).getByRole("button", { name: strings.check.question.signPart }));
    await settle();
    await focusArrives(() => button(strings.camera.done));
    fireEvent.click(button(strings.camera.done));
    await waitFor(() => expect(stageOf(h)).toBe("check"));
    await waitFor(() => expect(a.prepare).toHaveBeenCalledTimes(2));
    expect(a.prepare).toHaveBeenLastCalledWith({ english: "Can we meet for lunch on Friday? Thanks.", doubtful: [], drafts: [], destination: "email", asked: true });
    await settle();
    expect(screen.queryByRole("group", { name: TWO.text })).toBeNull();
    fireEvent.click(email());
    expect(h.beforeSend).toHaveBeenLastCalledWith("email", "Can we meet for lunch on Friday? Thanks.", { subject: "Plans", ready: true });
    await waitFor(() => expect(h.onSend).toHaveBeenCalledTimes(1));
    expect(a.prepare).toHaveBeenCalledTimes(2);
  });

  test("a prepare that fails or never comes back sends anyway: the held answer is none", async () => {
    const failing = setup({ backend: { ...createReplayBackend(FRIDAY), prepare: async () => { throw new BackendError("upstream", "x"); } }, destinations: BROWSER, prepareAhead: "offered", beforeSend: vi.fn() });
    await toCheck(failing);
    await settle();
    fireEvent.click(email());
    await waitFor(() => expect(failing.onSend).toHaveBeenCalledTimes(1));
    expect(failing.onSend).toHaveBeenCalledWith("email", ENGLISH, expect.objectContaining({ subject: null }), expect.anything());
  });

  test("a new message asks again; Cancel with an answer held does not carry it over", async () => {
    const a = answering(null, "Plans");
    const h = await ready(a);
    fireEvent.click(button(new RegExp(strings.panel.cancel)));
    await settle();
    expect(stageOf(h)).toBe("idle");
    await toCheck(h);
    await waitFor(() => expect(a.prepare).toHaveBeenCalledTimes(2));
    expect(a.prepare).toHaveBeenLastCalledWith(expect.not.objectContaining({ asked: true }));
  });
});

describe("the question card: what is shown, focus, Edit and Escape", () => {
  const ENGLISH = "Can we meet for lunch? Thanks.";
  const TWO = { text: "Which day?", span: { start: 16, end: 21 }, choices: [{ label: "lunch today", replacement: "lunch today" }, { label: "lunch tomorrow", replacement: "lunch tomorrow" }] };
  const THREE = { ...TWO, choices: [...TWO.choices, { label: "lunch this week", replacement: "lunch this week" }] };
  const FRIDAY: ReplayFixture[] = [
    { translation: { ...translationOf("can we meet for lunch"), drafts: LUNCH_DRAFTS }, shaped: shapedOf(ENGLISH, { doubtful: [{ start: 16, end: 21 }] }) },
    { translation: translationOf("lunch on Friday."), shaped: shapedOf("Lunch on Friday.") },
  ];
  type Input = Parameters<Backend["prepare"]>[0];
  function answering(question: typeof TWO | null, subject = "Plans") {
    const prepare = vi.fn(async (input: Input) => ({ question: input.asked ? null : question, subject: input.destination === "email" ? subject : null }));
    return { prepare, backend: { ...createReplayBackend(FRIDAY), prepare } as Backend };
  }
  const BROWSER = ["copy", "email", "post"] as Destination[];
  const group = () => screen.getByRole("group", { name: TWO.text });
  const email = () => button(new RegExp(`^${strings.destinations.email.full}`));
  async function ready(a: { backend: Backend; prepare: ReturnType<typeof vi.fn> }, over: Parameters<typeof setup>[0] = {}) {
    const beforeSend = vi.fn();
    const h = setup({ backend: a.backend, destinations: BROWSER, prepareAhead: "offered", beforeSend, ...over });
    await toCheck(h);
    await waitFor(() => expect(a.prepare).toHaveBeenCalled());
    await settle();
    return { ...h, beforeSend };
  }

  test("each button shows the words that will stand in the message, exactly: the text on it is the text the answer puts in", async () => {
    for (const q of [TWO, THREE]) {
      const a = answering(q);
      const h = await ready(a);
      fireEvent.click(email());
      const buttons = within(group()).getAllByRole("button").slice(0, q.choices.length);
      for (const [i, b] of buttons.entries()) {
        // The visible text, with the key hint taken off, is the replacement, and the answered English holds it in place.
        const visible = b.textContent!.replace(new RegExp(`${i + 1}$`), "");
        expect(visible).toBe(q.choices[i]!.replacement);
        expect(applyAnswer(ENGLISH, q, i)).toBe(ENGLISH.slice(0, q.span.start) + visible + ENGLISH.slice(q.span.end));
      }
      // And the part it takes the place of is on the card as it is now.
      expect(screen.getByText(strings.check.question.about("lunch"))).toBeTruthy();
      fireEvent.click(buttons[1]!);
      await waitFor(() => expect(h.onSend).toHaveBeenCalledTimes(1));
      expect(h.onSend.mock.calls[0]![1]).toBe(applyAnswer(ENGLISH, q, 1));
      h.unmount();
      cleanup();
    }
  });

  test("with the answer held ahead, a keyboard user's Enter on Email draft puts the focus on the first choice, announces the question, and a digit then answers", async () => {
    const a = answering(TWO);
    const h = await ready(a);
    email().focus();
    fireEvent.keyDown(email(), { key: "Enter" });
    expect(stageOf(h)).toBe("check");
    await focusArrives(() => within(group()).getByRole("button", { name: /^lunch today/ }));
    expect(h.container.querySelector("[role='status']")!.textContent).toBe(`${strings.check.title}. ${TWO.text}`);
    await cardQuiet();
    fireEvent.keyDown(document.activeElement!, { key: "2" });
    await waitFor(() => expect(h.onSend).toHaveBeenCalledTimes(1));
    expect(h.onSend.mock.calls[0]![1]).toBe("Can we meet for lunch tomorrow? Thanks.");
  });

  test("Escape closes the card and the focus goes back to the button that opened it; a second Escape discards", async () => {
    const a = answering(TWO);
    const h = await ready(a);
    email().focus();
    fireEvent.keyDown(email(), { key: "Enter" });
    await focusArrives(() => within(group()).getByRole("button", { name: /^lunch today/ }));
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await settle();
    expect(stageOf(h)).toBe("check");
    expect(screen.queryByRole("group", { name: TWO.text })).toBeNull();
    await focusArrives(() => email());
    expect(h.onSend).not.toHaveBeenCalled();
    // Copy is there, and works: the message was kept.
    fireEvent.click(button(/^Copy/));
    await waitFor(() => expect(h.onSend).toHaveBeenCalledTimes(1));
    expect(h.onSend.mock.calls[0]![0]).toBe("copy");
    expect(h.onSend.mock.calls[0]![1]).toBe(ENGLISH);
  });

  test("a closed question is shown again at the next send to email, post or video, from the held answer: no new call", async () => {
    const a = answering(TWO);
    const h = await ready(a, { destinations: ["copy", "email", "post", "video"] });
    fireEvent.click(email());
    fireEvent.click(button(new RegExp(`^${strings.check.question.back}`)));
    await settle();
    fireEvent.click(button(new RegExp(`^${strings.destinations.post.full}`)));
    expect(group()).toBeTruthy();
    expect(h.beforeSend).toHaveBeenLastCalledWith("post", ENGLISH, { subject: null, ready: false });
    expect(a.prepare).toHaveBeenCalledTimes(1);
    fireEvent.click(within(group()).getByRole("button", { name: strings.check.question.fine }));
    await waitFor(() => expect(h.onSend).toHaveBeenCalledTimes(1));
    expect(h.onSend.mock.calls[0]![0]).toBe("post");
  });

  test("opening Edit closes the card: no card and no digit keys while the box is open, and nothing is sent", async () => {
    const a = answering(TWO);
    const h = await ready(a);
    fireEvent.click(email());
    fireEvent.click(button(strings.check.edit));
    expect(screen.queryByRole("group", { name: TWO.text })).toBeNull();
    const box = screen.getByRole("textbox") as HTMLTextAreaElement;
    fireEvent.keyDown(box, { key: "1" });
    await settle();
    expect(h.onSend).not.toHaveBeenCalled();
    expect(a.prepare).toHaveBeenCalledTimes(1);
    // Saved with a change: the held answer is stale and is asked for again, with asked; the card does not come back.
    fireEvent.change(box, { target: { value: "Can we meet for lunch on Friday? Thanks." } });
    fireEvent.click(button(strings.check.editDone));
    await waitFor(() => expect(a.prepare).toHaveBeenCalledTimes(2));
    expect(a.prepare).toHaveBeenLastCalledWith(expect.objectContaining({ asked: true, english: "Can we meet for lunch on Friday? Thanks." }));
    expect(screen.queryByRole("group", { name: TWO.text })).toBeNull();
    expect(h.onSend).not.toHaveBeenCalled();
  });

  test("Edit closed with no change: the question is shown again at the next send, from the held answer", async () => {
    const a = answering(TWO);
    const h = await ready(a);
    fireEvent.click(email());
    fireEvent.click(button(strings.check.edit));
    fireEvent.click(button(strings.check.editDone));
    await settle();
    expect(screen.queryByRole("group", { name: TWO.text })).toBeNull();
    fireEvent.click(email());
    expect(group()).toBeTruthy();
    expect(a.prepare).toHaveBeenCalledTimes(1);
    expect(h.onSend).not.toHaveBeenCalled();
  });

  test("while the card is open, Cancel says Back and Escape does the same; with it closed, Cancel is Cancel", async () => {
    const a = answering(TWO);
    await ready(a);
    expect(screen.queryByRole("button", { name: new RegExp(`^${strings.check.question.back}`) })).toBeNull();
    fireEvent.click(email());
    expect(screen.queryByRole("button", { name: new RegExp(`^${strings.panel.cancel}`) })).toBeNull();
    const back = button(new RegExp(`^${strings.check.question.back}`));
    expect(back.textContent).toContain(strings.panel.esc);
  });

  test("reopening a message already sent (the note's Check) asks the model nothing for English that has not changed", async () => {
    const a = answering(null);
    const h = await ready(a);
    fireEvent.click(button(/^Copy/));
    await waitFor(() => expect(h.onSend).toHaveBeenCalledTimes(1));
    const sent = h.onSend.mock.calls[0]![2];
    await act(async () => h.handle.current!.cancel());
    await waitFor(() => expect(stageOf(h)).toBe("idle"));
    await act(async () => h.handle.current!.review(sent));
    await waitFor(() => expect(screen.getByRole("heading", { name: strings.check.title })).toBeTruthy());
    await settle();
    expect(a.prepare).toHaveBeenCalledTimes(1);
    // And the click on Email is ready at once, in the click, with the answer from before.
    fireEvent.click(email());
    expect(h.beforeSend).toHaveBeenLastCalledWith("email", ENGLISH, { subject: "Plans", ready: true });
    expect(a.prepare).toHaveBeenCalledTimes(1);
  });

  test("an answer that came before a review (Copy sent before the model was back) is taken when the panel is back on the check panel, with no second call", async () => {
    let go: (r: { question: null; subject: string | null }) => void = () => {};
    const prepare = vi.fn(() => new Promise<{ question: null; subject: string | null }>((resolve) => (go = resolve)));
    const beforeSend = vi.fn();
    const h = setup({ backend: { ...createReplayBackend(FRIDAY), prepare } as Backend, destinations: BROWSER, prepareAhead: "offered", beforeSend });
    await toCheck(h);
    await waitFor(() => expect(prepare).toHaveBeenCalledTimes(1));
    fireEvent.click(button(/^Copy/));
    await waitFor(() => expect(h.onSend).toHaveBeenCalledTimes(1));
    const sent = h.onSend.mock.calls[0]![2];
    // The answer comes while the panel is elsewhere (done).
    await act(async () => go({ question: null, subject: "Plans" }));
    await act(async () => h.handle.current!.cancel());
    await act(async () => h.handle.current!.review(sent));
    await waitFor(() => expect(screen.getByRole("heading", { name: strings.check.title })).toBeTruthy());
    await settle();
    fireEvent.click(email());
    expect(beforeSend).toHaveBeenLastCalledWith("email", ENGLISH, { subject: "Plans", ready: true });
    expect(prepare).toHaveBeenCalledTimes(1);
  });
});

describe("a key that opened the question cannot also answer it", () => {
  const ENGLISH = "Can we meet for lunch? Thanks.";
  const TWO = { text: "Which day?", span: { start: 16, end: 21 }, choices: [{ label: "lunch today", replacement: "lunch today" }, { label: "lunch tomorrow", replacement: "lunch tomorrow" }] };
  const FRIDAY: ReplayFixture[] = [
    { translation: { ...translationOf("can we meet for lunch"), drafts: LUNCH_DRAFTS }, shaped: shapedOf(ENGLISH, { doubtful: [{ start: 16, end: 21 }] }) },
    { translation: translationOf("lunch on Friday."), shaped: shapedOf("Lunch on Friday.") },
  ];
  const BROWSER = ["copy", "email", "post"] as Destination[];
  const group = () => screen.getByRole("group", { name: TWO.text });
  const email = () => button(new RegExp(`^${strings.destinations.email.full}`));
  const quiet = cardQuiet;
  async function ready() {
    const prepare = vi.fn(async (input: Parameters<Backend["prepare"]>[0]) => ({ question: input.asked ? null : TWO, subject: input.destination === "email" ? "Plans" : null }));
    const h = setup({ backend: { ...createReplayBackend(FRIDAY), prepare } as Backend, destinations: BROWSER, prepareAhead: "offered", beforeSend: vi.fn() });
    await toCheck(h);
    await waitFor(() => expect(prepare).toHaveBeenCalled());
    await settle();
    return { ...h, prepare };
  }

  test("Enter held down on Email draft (its repeats go to the choice the focus has moved to) answers nothing", async () => {
    const h = await ready();
    const user = userEvent.setup({ delay: null });
    email().focus();
    await user.keyboard("{Enter>4}");
    await settle();
    expect(group()).toBeTruthy();
    expect(h.onSend).not.toHaveBeenCalled();
    await user.keyboard("{/Enter}");
    await settle();
    expect(h.onSend).not.toHaveBeenCalled();
  });

  test("a second Enter that comes quickly, or a digit, is not an answer; once the card has been up a moment, both are", async () => {
    const h = await ready();
    const user = userEvent.setup({ delay: null });
    email().focus();
    await user.keyboard("{Enter}");
    expect(group()).toBeTruthy();
    await user.keyboard("{Enter}");
    await user.keyboard("1");
    await user.keyboard(" ");
    await settle();
    expect(h.onSend).not.toHaveBeenCalled();
    expect(group()).toBeTruthy();
    await quiet();
    await user.keyboard("2");
    await waitFor(() => expect(h.onSend).toHaveBeenCalledTimes(1));
    expect(h.onSend.mock.calls[0]![1]).toBe("Can we meet for lunch tomorrow? Thanks.");
  });

  test("a held key, in the card, never answers, however long the card has been up", async () => {
    const h = await ready();
    const user = userEvent.setup({ delay: null });
    email().focus();
    await user.keyboard("{Enter}");
    await quiet();
    fireEvent.keyDown(document.activeElement!, { key: "Enter", repeat: true });
    fireEvent.keyDown(document.activeElement!, { key: "2", repeat: true });
    await settle();
    expect(h.onSend).not.toHaveBeenCalled();
  });

  test("Space pressed before the card came up and let go in it does not tap the choice; a press begun in the card does, after the moment", async () => {
    const h = await ready();
    email().focus();
    // Space goes down on the page's button, the card comes up another way, and the key comes up on the new focus.
    fireEvent.click(email());
    await focusArrives(() => within(group()).getByRole("button", { name: /^lunch today/ }));
    // The release of a press that did not begin in the card has its default stopped (the click Space would make).
    expect(fireEvent.keyUp(document.activeElement!, { key: " " })).toBe(false);
    await settle();
    expect(h.onSend).not.toHaveBeenCalled();
    await quiet();
    const user = userEvent.setup({ delay: null });
    await user.keyboard(" ");
    await waitFor(() => expect(h.onSend).toHaveBeenCalledTimes(1));
    expect(h.onSend.mock.calls[0]![1]).toBe("Can we meet for lunch today? Thanks.");
  });

  test("a long unbroken word on a button wraps inside the card, anywhere", async () => {
    const h = await ready();
    fireEvent.click(email());
    const span = within(group()).getAllByRole("button")[0]!.querySelector("span.break-words");
    expect(span).not.toBeNull();
    expect(span!.className).toContain("[overflow-wrap:anywhere]");
    h.unmount();
  });

  test("a click with the pointer is an answer at once: it cannot be an echo of a key", async () => {
    const h = await ready();
    fireEvent.click(email());
    fireEvent.click(within(group()).getByRole("button", { name: /^lunch tomorrow/ }));
    await waitFor(() => expect(h.onSend).toHaveBeenCalledTimes(1));
  });
});
