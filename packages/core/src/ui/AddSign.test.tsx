// @vitest-environment jsdom
// Adding a sign by signing it: the panel before the first video clip, the words chosen after each,
// and the end. Made-up meanings and made-up English only; the video is the test's fake recorder.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createReplayBackend } from "../backend/replay";
import { strings } from "../copy/strings";
import type { Stage } from "../session/machine";
import type { Backend, Take } from "../types";
import { AddSign } from "./AddSign";
import type { ComposerHandle } from "./Composer";
import { QUIET_MS } from "./QuestionCard";
import { fakeDevices, fakeLive, liveResult, stubMedia, translationOf } from "./testkit";

const t = strings.addSign;
const MEANING = "Acme Tools";
const NAMES = ["Grandma Rose", MEANING, "Jahn"];
const SENTENCES = ["We drove to the act me tools store.", "I start at act me tools today.", "My friend works at act me tools."];

beforeEach(stubMedia);
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function setup(over: { sentences?: string[]; maxTakeMs?: number; noticeSeen?: boolean; live?: ReturnType<typeof fakeLive>; practice?: boolean; learned?: string[] } = {}) {
  const fake = fakeDevices();
  const backend: Backend = createReplayBackend((over.sentences ?? SENTENCES).map((s) => ({ translation: { ...translationOf(s), ...(over.practice ? { practice: true } : {}) } })));
  const calls: string[] = [];
  // Every backend call is seen: teaching may only translate.
  for (const key of Object.keys(backend) as (keyof Backend)[]) {
    const fn = backend[key] as unknown as (...a: unknown[]) => unknown;
    (backend as unknown as Record<string, unknown>)[key] = vi.fn((...a: unknown[]) => {
      calls.push(key);
      return fn(...a);
    });
  }
  const onLearn = vi.fn<(reading: string) => void>();
  const onClip = vi.fn<(take: Take) => void>();
  const onClose = vi.fn();
  const onNoticeSeen = vi.fn();
  const stages: Stage[] = [];
  const handle = createRef<ComposerHandle>();
  const make = (maxTakeMs = over.maxTakeMs) => (
    <AddSign
      ref={handle}
      meaning={MEANING}
      names={NAMES}
      backend={backend}
      devices={over.live ? { ...fake.devices, createLive: over.live.createLive } : fake.devices}
      maxTakeMs={maxTakeMs}
      noticeSeen={over.noticeSeen ?? true}
      onNoticeSeen={onNoticeSeen}
      timeLine="12:00 left on your invitation"
      learned={over.learned}
      onLearn={onLearn}
      onClip={onClip}
      onClose={onClose}
      onStageChange={(s) => stages.push(s)}
    />
  );
  const view = render(make());
  const timeLeft = async (ms: number) => {
    view.rerender(make(ms));
    await settle();
  };
  return { ...view, ...fake, backend, calls, onLearn, onClip, onClose, onNoticeSeen, stages, handle, timeLeft };
}

const settle = () => act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const word = (text: string, n = 0) => screen.getAllByRole("button", { name: text }).filter((b) => b.hasAttribute("data-word"))[n]!;
/** Past the moment after the chooser comes up in which a key does nothing. */
const quiet = () => act(async () => { await new Promise((r) => setTimeout(r, QUIET_MS + 50)); });

/** One video clip: the camera opens (from the panel before the first, or after the last chooser), Done, and the chooser. */
async function signClip(h: ReturnType<typeof setup>, n: number) {
  if (n === 1) {
    fireEvent.click(button(t.start));
    await settle();
  }
  await waitFor(() => expect(button(strings.camera.done)).toHaveProperty("disabled", false));
  fireEvent.click(button(strings.camera.done));
  await waitFor(() => expect(screen.getByText(t.clipOf(n, 3))).toBeTruthy());
}

describe("before the first video clip", () => {
  test("says what happens, the signing time as the app shows it, and that the clips are kept on this computer", () => {
    setup();
    expect(screen.getByRole("heading", { name: t.title(MEANING) })).toBeTruthy();
    expect(screen.getByText(t.steps)).toBeTruthy();
    expect(screen.getByText("12:00 left on your invitation")).toBeTruthy();
    expect(screen.getByText(t.kept)).toBeTruthy();
    expect(document.activeElement).toBe(button(t.start));
  });

  test("the notice comes first, as for any clip, when it has not been seen", async () => {
    const h = setup({ noticeSeen: false });
    fireEvent.click(button(t.start));
    await settle();
    expect(screen.getByRole("heading", { name: strings.notice.title })).toBeTruthy();
    fireEvent.click(button(strings.notice.accept));
    await settle();
    expect(h.onNoticeSeen).toHaveBeenCalledOnce();
    await waitFor(() => expect(button(strings.camera.done)).toBeTruthy());
  });
});

describe("adding a sign", () => {
  test("teaching never types, copies or touches the clipboard", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText, write: writeText }, configurable: true });
    const execCommand = vi.fn(() => true);
    document.execCommand = execCommand;
    const h = setup();
    for (let n = 1; n <= 3; n++) {
      await signClip(h, n);
      await quiet();
      if (n === 1) {
        fireEvent.click(word("act"));
        fireEvent.click(word("me"));
        fireEvent.click(word("tools"));
      }
      fireEvent.click(button(n === 3 ? t.finish : t.next));
      await settle();
    }
    expect(screen.getByRole("heading", { name: t.learnedTitle(MEANING) })).toBeTruthy();
    // Only translating: no shaping, no question, no other language, no video message, no feedback.
    expect(new Set(h.calls)).toEqual(new Set(["translate"]));
    expect(writeText).not.toHaveBeenCalled();
    expect(execCommand).not.toHaveBeenCalled();
    // The panel never reached a stage that sends.
    expect(h.stages.some((s) => s === "sending" || s === "preparing" || s === "done")).toBe(false);
  });

  test("each clip is sent once, with an empty hint", async () => {
    const h = setup();
    for (let n = 1; n <= 3; n++) {
      await signClip(h, n);
      await quiet();
      fireEvent.click(button(t.missing));
      fireEvent.click(button(n === 3 ? t.finish : t.next));
      await settle();
    }
    const translate = h.backend.translate as unknown as ReturnType<typeof vi.fn>;
    expect(translate).toHaveBeenCalledTimes(3);
    // The names list is not the hint here: the sign's own English must come back as it is.
    for (const [, opts] of translate.mock.calls) expect(opts).toEqual({ hint: "" });
    const ids = translate.mock.calls.map(([take]) => (take as Take).id);
    expect(new Set(ids).size).toBe(3);
    // Each clip is given to be kept once.
    expect(h.onClip.mock.calls.map(([take]) => take.id)).toEqual(ids);
  });

  test("each clip goes by the live engine when there is one, once, and its recording is not sent too", async () => {
    const live = fakeLive();
    const h = setup({ live });
    for (let n = 1; n <= 3; n++) {
      if (n === 1) fireEvent.click(button(t.start));
      await settle();
      await waitFor(() => expect(button(strings.camera.done)).toHaveProperty("disabled", false));
      fireEvent.click(button(strings.camera.done));
      await settle();
      await act(async () => live.sessions[0]!.finish(liveResult(SENTENCES[n - 1]!)));
      await waitFor(() => expect(screen.getByText(t.clipOf(n, 3))).toBeTruthy());
      await quiet();
      fireEvent.click(button(t.missing));
      fireEvent.click(button(n === 3 ? t.finish : t.next));
    }
    await settle();
    // One live session, kept between the clips, one take on it for each clip; no recording sent.
    expect(live.sessions).toHaveLength(1);
    expect(live.sessions[0]!.started).toHaveLength(3);
    expect(h.backend.translate).not.toHaveBeenCalled();
  });

  test("the tapped words become a reading; 'It is missing' adds none", async () => {
    const h = setup();
    await signClip(h, 1);
    await quiet();
    // The first clip has nothing to compare with: no guess, and the main button waits for a choice.
    expect(screen.getByText(t.noGuess)).toBeTruthy();
    expect(button(t.next)).toHaveProperty("disabled", true);
    fireEvent.click(word("act"));
    fireEvent.click(word("me"));
    fireEvent.click(word("tools"));
    expect(word("act").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(button(t.next));
    await settle();
    expect(h.onLearn.mock.calls).toEqual([["act me tools"]]);
    await signClip(h, 2);
    await quiet();
    // The words chosen before are found again, and chosen to begin with.
    expect(screen.getByText(t.guessed)).toBeTruthy();
    expect(["act", "me", "tools"].map((w) => word(w).getAttribute("aria-pressed"))).toEqual(["true", "true", "true"]);
    fireEvent.click(button(t.missing));
    expect(screen.getByText(t.missingChosen)).toBeTruthy();
    expect(word("act").getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(button(t.next));
    await settle();
    expect(h.onLearn).toHaveBeenCalledTimes(1);
  });

  test("words that hold a number or another name on the list cannot be chosen as a reading, and the panel says why", async () => {
    const h = setup({ sentences: ["Jahn saw 3 act me tools trucks."] });
    await signClip(h, 1);
    await quiet();
    fireEvent.click(word("Jahn"));
    expect(screen.getByText(t.refused)).toBeTruthy();
    expect(button(t.next)).toHaveProperty("disabled", true);
    fireEvent.click(word("Jahn"));
    fireEvent.click(word("3"));
    expect(button(t.next)).toHaveProperty("disabled", true);
    fireEvent.click(word("3"));
    fireEvent.click(word("tools"));
    expect(screen.queryByText(t.refused)).toBeNull();
    fireEvent.click(button(t.next));
    await settle();
    expect(h.onLearn.mock.calls).toEqual([["tools"]]);
  });

  test("the app guesses from the other sentences: the words they share", async () => {
    const h = setup({ sentences: ["We drove to the act me tools store.", "I start at act me tools today."] });
    await signClip(h, 1);
    await quiet();
    fireEvent.click(button(t.missing));
    fireEvent.click(button(t.next));
    await signClip(h, 2);
    expect(screen.getByText(t.guessed)).toBeTruthy();
    expect(["act", "me", "tools"].map((w) => word(w).getAttribute("aria-pressed"))).toEqual(["true", "true", "true"]);
    expect(word("start").getAttribute("aria-pressed")).toBe("false");
  });

  test("no guess on the first video clip, unless the sign already came back as some words: those are guessed wherever they stand", async () => {
    const h = setup();
    await signClip(h, 1);
    expect(screen.getByText(t.noGuess)).toBeTruthy();
    expect(screen.getAllByRole("button").filter((b) => b.getAttribute("aria-pressed") === "true")).toHaveLength(0);
    cleanup();
    setup({ sentences: ["Then The Act Me Tools van came."], learned: ["the act me tools"] });
    await signClip(h, 1);
    expect(screen.getByText(t.guessed)).toBeTruthy();
    expect(["The", "Act", "Me", "Tools"].map((w) => word(w).getAttribute("aria-pressed"))).toEqual(["true", "true", "true", "true"]);
    expect(word("van").getAttribute("aria-pressed")).toBe("false");
  });

  test("a guess is only a guess: nothing is learned until the person goes on with it, and closing with it chosen learns nothing", async () => {
    const h = setup({ sentences: ["We drove to the act me tools store."], learned: ["act me tools"] });
    await signClip(h, 1);
    expect(word("act").getAttribute("aria-pressed")).toBe("true");
    await quiet();
    expect(h.onLearn).not.toHaveBeenCalled();
    fireEvent.click(button(strings.panel.close));
    await settle();
    expect(h.onLearn).not.toHaveBeenCalled();
  });

  test("missing three times keeps the name and says so", async () => {
    const h = setup();
    for (let n = 1; n <= 3; n++) {
      await signClip(h, n);
      await quiet();
      fireEvent.click(button(t.missing));
      fireEvent.click(button(n === 3 ? t.finish : t.next));
      await settle();
    }
    expect(screen.getByRole("heading", { name: t.cannotTitle })).toBeTruthy();
    expect(screen.getByText(t.nameOnly(MEANING))).toBeTruthy();
    expect(h.onLearn).not.toHaveBeenCalled();
    expect(h.onClose).not.toHaveBeenCalled();
    fireEvent.click(button(strings.panel.close));
    expect(h.onClose).toHaveBeenCalledOnce();
  });

  test("a sign that came back as its meaning: the end says so, never that the app cannot learn it", async () => {
    const h = setup({ sentences: ["I start at Acme Tools today.", "We drove to Acme Tools.", "Acme Tools is open."] });
    for (let n = 1; n <= 3; n++) {
      await signClip(h, n);
      await quiet();
      for (const w of ["Acme", "Tools"]) if (word(w).getAttribute("aria-pressed") !== "true") fireEvent.click(word(w));
      fireEvent.click(button(n === 3 ? t.finish : t.next));
      await settle();
    }
    expect(screen.queryByRole("heading", { name: t.cannotTitle })).toBeNull();
    expect(screen.getByRole("heading", { name: t.rightTitle(MEANING) })).toBeTruthy();
    expect(screen.getByText(t.rightIn(3, MEANING))).toBeTruthy();
    expect(screen.getByText(t.nameOnly(MEANING))).toBeTruthy();
  });

  test("some clips came back as the meaning and some as other words: the end says both", async () => {
    const h = setup({ sentences: ["We drove to the act me store.", "I start at Acme Tools today.", "My friend is out."] });
    await signClip(h, 1);
    await quiet();
    for (const w of ["act", "me"]) fireEvent.click(word(w));
    fireEvent.click(button(t.next));
    await signClip(h, 2);
    await quiet();
    for (const w of ["Acme", "Tools"]) fireEvent.click(word(w));
    fireEvent.click(button(t.next));
    await signClip(h, 3);
    await quiet();
    fireEvent.click(button(t.missing));
    fireEvent.click(button(t.finish));
    await settle();
    expect(screen.getByRole("heading", { name: t.learnedTitle(MEANING) })).toBeTruthy();
    expect(screen.getByText("act me")).toBeTruthy();
    expect(screen.getByText(t.rightIn(1, MEANING))).toBeTruthy();
    expect(screen.queryByText(t.nameOnly(MEANING))).toBeNull();
  });

  test("after three clips the end shows what each came back as", async () => {
    const h = setup();
    for (let n = 1; n <= 3; n++) {
      await signClip(h, n);
      await quiet();
      if (n === 1) for (const w of ["act", "me", "tools"]) fireEvent.click(word(w));
      fireEvent.click(button(n === 3 ? t.finish : t.next));
      await settle();
    }
    expect(screen.getByRole("heading", { name: t.learnedTitle(MEANING) })).toBeTruthy();
    expect(screen.getByText(t.learnedLine(MEANING))).toBeTruthy();
    expect(screen.getByText("act me tools")).toBeTruthy();
    // The same words each time: learned once for each clip, kept once.
    expect(h.onLearn.mock.calls).toEqual([["act me tools"], ["act me tools"], ["act me tools"]]);
  });

  test("closing the panel after one clip keeps what was learned so far", async () => {
    const h = setup();
    await signClip(h, 1);
    await quiet();
    for (const w of ["act", "me", "tools"]) fireEvent.click(word(w));
    fireEvent.click(button(t.next));
    await settle();
    await waitFor(() => expect(button(strings.camera.done)).toBeTruthy());
    // Escape on the second clip's camera panel, from outside the panel (the desktop app's held key).
    await act(async () => h.handle.current!.cancel());
    await settle();
    expect(h.onClose).toHaveBeenCalledOnce();
    expect(h.onLearn.mock.calls).toEqual([["act me tools"]]);
    expect(h.backend.translate).toHaveBeenCalledTimes(1);
    expect(h.streams.every((s) => s.track.readyState === "ended")).toBe(true);
  });

  test("Escape on the chooser closes too, with nothing learned from that clip", async () => {
    const h = setup();
    await signClip(h, 1);
    await quiet();
    fireEvent.click(word("tools"));
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await settle();
    expect(h.onClose).toHaveBeenCalledOnce();
    expect(h.onLearn).not.toHaveBeenCalled();
  });

  test("with too little signing time left for a clip, teaching stops and says so", async () => {
    const none = setup({ maxTakeMs: 2000 });
    expect(within(none.container.querySelector<HTMLElement>("[data-add-sign=intro]")!).getByText(strings.panel.noTimeLeft)).toBeTruthy();
    expect(screen.queryByRole("button", { name: t.start })).toBeNull();
    await act(async () => none.handle.current!.tap());
    await settle();
    expect(none.streams).toHaveLength(0);
    cleanup();

    const h = setup({ maxTakeMs: 20_000 });
    await signClip(h, 1);
    await quiet();
    for (const w of ["act", "me", "tools"]) fireEvent.click(word(w));
    // The time ran out meanwhile: no second clip.
    await h.timeLeft(1000);
    fireEvent.click(button(t.next));
    await settle();
    expect(screen.getByRole("heading", { name: t.stoppedTitle })).toBeTruthy();
    expect(screen.getByText(t.soFar)).toBeTruthy();
    expect(screen.getByText("act me tools")).toBeTruthy();
    expect(h.streams).toHaveLength(1);
    expect(h.onLearn.mock.calls).toEqual([["act me tools"]]);
  });

  test("the words can be chosen by keyboard alone", async () => {
    const user = userEvent.setup();
    const h = setup();
    await signClip(h, 1);
    // No guess on the first clip: the keyboard starts on the first word.
    await waitFor(() => expect(document.activeElement).toBe(word("We")));
    // The key that ended the clip may still be down: in the first moment Enter does nothing.
    await user.keyboard("{Enter}");
    expect(word("We").getAttribute("aria-pressed")).toBe("false");
    await quiet();
    for (let i = 0; i < 4; i++) await user.tab();
    expect(document.activeElement).toBe(word("act"));
    await user.keyboard(" ");
    await user.tab();
    await user.keyboard("{Enter}");
    await user.tab();
    await user.keyboard(" ");
    expect(["act", "me", "tools"].map((w) => word(w).getAttribute("aria-pressed"))).toEqual(["true", "true", "true"]);
    // On past the last word, Close and "It is missing", to the main button.
    for (let i = 0; i < 4; i++) await user.tab();
    expect(document.activeElement).toBe(button(t.next));
    await user.keyboard("{Enter}");
    await settle();
    expect(h.onLearn.mock.calls).toEqual([["act me tools"]]);
  });

  test("a practice sample is not the person's signing: nothing can be chosen from it", async () => {
    const h = setup({ practice: true });
    await signClip(h, 1);
    expect(screen.getByText(t.practice)).toBeTruthy();
    expect(screen.queryByRole("button", { name: t.missing })).toBeNull();
    expect(screen.queryAllByRole("button").filter((b) => b.hasAttribute("data-word"))).toHaveLength(0);
    expect(h.onLearn).not.toHaveBeenCalled();
  });

  test("the panel's stages, for the window: solid before and after the clips, the check's while choosing", async () => {
    const h = setup();
    expect(h.stages).toEqual(["notice"]);
    await signClip(h, 1);
    await settle();
    expect(h.stages).toContain("camera");
    expect(h.stages.at(-1)).toBe("check");
    expect(h.stages).not.toContain("idle");
  });
});
