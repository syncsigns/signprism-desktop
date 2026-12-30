// @vitest-environment jsdom
// Another language in place of English, in the panels.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createReplayBackend } from "../backend/replay";
import { strings } from "../copy/strings";
import { initialSession, reduceSession } from "../session/machine";
import type { SessionEvent, SessionState } from "../session/machine";
import { SHIPPED_CONTEXTS } from "../shape/presets";
import type { AfterSigning, Backend, Destination, InLanguage, Language } from "../types";
import { AfterNote } from "./AfterNote";
import { CheckPanel } from "./CheckPanel";
import { Composer } from "./Composer";
import type { ComposerHandle, ComposerSettings } from "./Composer";
import { contextChoices } from "./contexts";
import { LanguagePicker } from "./LanguagePicker";
import { fakeDevices, fakeTake, shapedOf, stubMedia, translationOf } from "./testkit";

beforeEach(stubMedia);
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const ENGLISH = "Meet Anna at 3.";
const SPANISH = "Reúnete con Anna a las 3.";

/** A backend whose other languages answer as the test says; every call is kept. */
function languageBackend(answer: (input: { english: string; language: string; withBack: boolean }) => InLanguage | null | Promise<InLanguage | null>) {
  const base = createReplayBackend([{ translation: translationOf("meet anna 3"), shaped: shapedOf(ENGLISH) }]);
  const translateTo = vi.fn(async (input: Parameters<Backend["translateTo"]>[0]) => answer(input));
  const translateBack = vi.fn(async () => "Meet Anna at 3.");
  const backend: Backend = { ...base, translateTo, translateBack };
  return { backend, translateTo, translateBack };
}

function setup(o: { language: Language; after: AfterSigning; backend: Backend; destinations?: Destination[]; onLanguageUsed?: (l: Language) => void; recent?: Language[]; cameraTakesKeyboard?: boolean }) {
  const fake = fakeDevices();
  const contexts = SHIPPED_CONTEXTS.map((c) => (c.id === "email" ? { ...c, settings: { style: "email" as const, after: o.after, language: o.language } } : c));
  const settings: ComposerSettings = {
    names: ["Anna"],
    noticeSeen: true,
    contexts,
    fallback: { style: "message", after: "check", language: "en" },
    onNoticeSeen: vi.fn(),
    onContextChosen: vi.fn(),
    recentLanguages: o.recent ?? ["fr"],
    onLanguageUsed: o.onLanguageUsed,
  };
  const onSend = vi.fn<(d: Destination, text: string, s: SessionState) => Promise<void>>(async () => {});
  const handle = createRef<ComposerHandle>();
  const view = render(
    <Composer ref={handle} backend={o.backend} destinations={o.destinations ?? ["type", "copy"]} onSend={onSend} context={{ appName: "Mail" }} settings={settings} devices={fake.devices} cameraTakesKeyboard={o.cameraTakesKeyboard} />,
  );
  return { ...view, ...fake, onSend, handle };
}

const settle = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });
const tap = async (h: { handle: { current: ComposerHandle | null } }) => {
  await act(async () => h.handle.current!.tap());
  await settle();
};
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const stage = (h: { container: HTMLElement }) => h.container.querySelector("[data-stage]")!.getAttribute("data-stage");

/** Opens the panel and taps Done. */
async function sign(h: ReturnType<typeof setup>) {
  await tap(h);
  await waitFor(() => expect((button(strings.camera.done) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(button(strings.camera.done));
  await settle();
}

describe("in the panels", () => {
  test("English makes no call", async () => {
    const { backend, translateTo, translateBack } = languageBackend(() => null);
    const h = setup({ language: "en", after: "type", backend });
    await sign(h);
    await waitFor(() => expect(h.onSend).toHaveBeenCalledWith("type", ENGLISH, expect.anything(), { voiceId: null }));
    expect(translateTo).not.toHaveBeenCalled();
    expect(translateBack).not.toHaveBeenCalled();
  });

  test("with Type right away, the result is typed without the check, and without waiting for the translation back", async () => {
    const { backend, translateTo, translateBack } = languageBackend(() => ({ text: SPANISH, back: null, missing: [] }));
    const h = setup({ language: "es", after: "type", backend });
    await sign(h);
    await waitFor(() => expect(h.onSend).toHaveBeenCalledWith("type", SPANISH, expect.anything(), { voiceId: null }));
    expect(translateTo).toHaveBeenCalledWith({ english: ENGLISH, language: "es", names: ["Anna"], withBack: false });
    expect(translateBack).not.toHaveBeenCalled();
    expect(screen.queryByRole("heading", { name: strings.check.title })).toBeNull();
  });

  test("a missing number makes the result unsure: Check when unsure opens the check panel, with the translation back", async () => {
    const { backend, translateBack } = languageBackend(() => ({ text: "Reúnete con Anna a las tres.", back: null, missing: ["3"] }));
    const h = setup({ language: "es", after: "checkWhenUnsure", backend });
    await sign(h);
    await waitFor(() => expect(stage(h)).toBe("check"));
    expect(h.onSend).not.toHaveBeenCalled();
    expect(screen.getByText(strings.check.other.missing("Spanish", "3"))).toBeTruthy();
    await waitFor(() => expect(translateBack).toHaveBeenCalledWith({ text: "Reúnete con Anna a las tres.", language: "es" }));
    await waitFor(() => expect(h.container.querySelector("[data-back]")?.textContent).toBe("Meet Anna at 3."));
  });

  test("a failure never types the English: the panel says so, Try again makes it again, Use the English sends the English", async () => {
    let answer: InLanguage | null = null;
    const { backend, translateTo } = languageBackend(() => answer);
    const h = setup({ language: "es", after: "type", backend });
    await sign(h);
    await waitFor(() => expect(screen.getByText(strings.check.other.failed("Spanish"))).toBeTruthy());
    expect(h.onSend).not.toHaveBeenCalled();
    const main = h.container.querySelector<HTMLButtonElement>("[data-autofocus]")!;
    expect(main.disabled).toBe(true);
    // Enter does nothing either.
    fireEvent.keyDown(h.container.querySelector("[data-stage]")!, { key: "Enter" });
    await settle();
    expect(h.onSend).not.toHaveBeenCalled();

    answer = { text: SPANISH, back: "Meet Anna at 3.", missing: [] };
    fireEvent.click(button(strings.check.other.tryAgain));
    await waitFor(() => expect(h.container.querySelector("[data-result]")?.textContent).toBe(SPANISH));
    expect(translateTo).toHaveBeenLastCalledWith(expect.objectContaining({ withBack: true }));

    cleanup();
    answer = null;
    const again = setup({ language: "es", after: "type", backend });
    await sign(again);
    await waitFor(() => expect(button(strings.check.other.useEnglish)).toBeTruthy());
    fireEvent.click(button(strings.check.other.useEnglish));
    await settle();
    fireEvent.click(again.container.querySelector<HTMLButtonElement>("[data-autofocus]")!);
    await waitFor(() => expect(again.onSend).toHaveBeenCalledWith("type", ENGLISH, expect.anything(), { voiceId: null }));
  });

  test("editing the English makes the result again, and only the new one goes", async () => {
    const { backend, translateTo } = languageBackend(({ english }) => ({ text: english === ENGLISH ? SPANISH : "Reúnete con Anna a las 4.", back: english, missing: [] }));
    const h = setup({ language: "es", after: "check", backend });
    await sign(h);
    await waitFor(() => expect(h.container.querySelector("[data-result]")?.textContent).toBe(SPANISH));
    fireEvent.click(button(strings.check.edit));
    fireEvent.change(screen.getByLabelText(strings.check.editLabel), { target: { value: "Meet Anna at 4." } });
    fireEvent.click(button(strings.check.editDone));
    await waitFor(() => expect(h.container.querySelector("[data-result]")?.textContent).toBe("Reúnete con Anna a las 4."));
    expect(translateTo).toHaveBeenLastCalledWith({ english: "Meet Anna at 4.", language: "es", names: ["Anna"], withBack: true });
    fireEvent.click(h.container.querySelector<HTMLButtonElement>("[data-autofocus]")!);
    await waitFor(() => expect(h.onSend).toHaveBeenCalledWith("type", "Reúnete con Anna a las 4.", expect.anything(), { voiceId: null }));
  });

  test("a result that comes after the English was edited is dropped, never shown or typed", async () => {
    const answers: ((v: InLanguage) => void)[] = [];
    const { backend } = languageBackend(() => new Promise<InLanguage>((resolve) => answers.push(resolve)));
    const h = setup({ language: "es", after: "check", backend });
    await sign(h);
    await waitFor(() => expect(answers).toHaveLength(1));
    fireEvent.click(button(strings.check.edit));
    fireEvent.change(screen.getByLabelText(strings.check.editLabel), { target: { value: "Meet Anna at 4." } });
    fireEvent.click(button(strings.check.editDone));
    await waitFor(() => expect(answers).toHaveLength(2));
    await act(async () => answers[0]!({ text: "VIEJO", back: "OLD", missing: [] }));
    await settle();
    expect(h.container.textContent).not.toContain("VIEJO");
    await act(async () => answers[1]!({ text: "NUEVO", back: "NEW", missing: [] }));
    await waitFor(() => expect(h.container.querySelector("[data-result]")?.textContent).toBe("NUEVO"));
  });

  test("a change on the camera panel is for one clip only", async () => {
    const used = vi.fn();
    const { backend, translateTo } = languageBackend(({ language }) => ({ text: `in ${language}`, back: null, missing: [] }));
    const h = setup({ language: "es", after: "type", backend, onLanguageUsed: used });
    await tap(h);
    const panel = h.container.querySelector<HTMLElement>("[data-language-picker]")!;
    fireEvent.click(within(panel).getByRole("button", { name: strings.camera.languageLabel("Spanish") }));
    await userEvent.type(screen.getByRole("combobox"), "german{Enter}");
    expect(used).toHaveBeenCalledWith("de");
    await waitFor(() => expect((button(strings.camera.done) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button(strings.camera.done));
    await waitFor(() => expect(h.onSend).toHaveBeenCalledWith("type", "in de", expect.anything(), { voiceId: null }));
    expect(translateTo).toHaveBeenLastCalledWith(expect.objectContaining({ language: "de" }));
    await waitFor(() => expect(stage(h)).toBe("done"));
    await act(async () => h.handle.current!.cancel());
    await sign(h);
    await waitFor(() => expect(h.onSend).toHaveBeenLastCalledWith("type", "in es", expect.anything(), { voiceId: null }));
  });

  test("the camera panel shows the language when it is not English, and English too once another was used lately; nothing for someone who never used one", async () => {
    const { backend } = languageBackend(() => null);
    const never = setup({ language: "en", after: "type", backend, recent: [] });
    await tap(never);
    expect(never.container.querySelector("[data-language-picker]")).toBeNull();
    cleanup();
    const used = setup({ language: "en", after: "type", backend, recent: ["fr"] });
    await tap(used);
    expect(used.container.querySelector("[data-language-picker]")?.textContent).toContain(strings.camera.language("English"));
    cleanup();
    const es = setup({ language: "es", after: "type", backend, recent: [] });
    await tap(es);
    expect(es.container.querySelector("[data-language-picker]")?.textContent).toContain(strings.camera.language("Spanish"));
  });

  test("on a camera panel that cannot take the keyboard, the list is worked by the pointer alone: no text field, no focus moved", async () => {
    const used = vi.fn();
    const { backend } = languageBackend(({ language }) => ({ text: `in ${language}`, back: null, missing: [] }));
    const h = setup({ language: "es", after: "type", backend, onLanguageUsed: used, recent: ["fr"], cameraTakesKeyboard: false });
    await tap(h);
    const focused = document.activeElement;
    const picker = h.container.querySelector<HTMLElement>("[data-language-picker]")!;
    const chip = within(picker).getByRole("button", { name: strings.camera.languageLabel("Spanish") });
    fireEvent.click(chip);
    expect(h.container.querySelector("input, textarea, [role=combobox], [contenteditable]")).toBeNull();
    expect(screen.queryByText(strings.languages.searchHint)).toBeNull();
    const options = within(picker).getAllByRole("option");
    expect(options[0]!.getAttribute("data-code")).toBe("fr");
    expect(options).toHaveLength(28);
    expect(document.activeElement).toBe(focused);
    // A second click on the chip closes it.
    fireEvent.click(chip);
    expect(within(picker).queryAllByRole("option")).toHaveLength(0);
    fireEvent.click(chip);
    fireEvent.click(within(picker).getByText("German"));
    expect(used).toHaveBeenCalledWith("de");
    expect(within(picker).queryAllByRole("option")).toHaveLength(0);
    expect(document.activeElement).toBe(focused);
    await waitFor(() => expect((button(strings.camera.done) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button(strings.camera.done));
    await waitFor(() => expect(h.onSend).toHaveBeenCalledWith("type", "in de", expect.anything(), { voiceId: null }));
  });

  test("a video message uses the English, never the result", async () => {
    const { backend } = languageBackend(() => ({ text: SPANISH, back: "Meet Anna at 3.", missing: [] }));
    const h = setup({ language: "es", after: "check", backend, destinations: ["copy", "video"] });
    await sign(h);
    await waitFor(() => expect(h.container.querySelector("[data-result]")).not.toBeNull());
    // Message link opens the link's choices; the button under them makes it.
    fireEvent.click(button(strings.destinations.video.full));
    fireEvent.click(button(strings.mix.make));
    await waitFor(() => expect(h.onSend).toHaveBeenCalledWith("video", ENGLISH, expect.anything(), { voiceId: null }));
    expect(h.onSend).not.toHaveBeenCalledWith(expect.anything(), SPANISH, expect.anything());
  });

  test("with the intent set to Video message no result is made, and the camera panel says video messages stay in English; Copy then makes it", async () => {
    const { backend, translateTo } = languageBackend(() => ({ text: SPANISH, back: "Meet Anna at 3.", missing: [] }));
    const h = setup({ language: "es", after: "check", backend, destinations: ["video", "copy"] });
    await tap(h);
    expect(h.container.textContent).toContain(strings.camera.videoEnglish);
    await waitFor(() => expect((button(strings.camera.done) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button(strings.camera.done));
    await waitFor(() => expect(stage(h)).toBe("check"));
    await settle();
    expect(translateTo).not.toHaveBeenCalled();
    fireEvent.click(button(strings.destinations.copy.full));
    await waitFor(() => expect(h.container.querySelector("[data-result]")?.textContent).toBe(SPANISH));
    expect(h.onSend).not.toHaveBeenCalled();
    fireEvent.click(button(strings.destinations.copy.full));
    await waitFor(() => expect(h.onSend).toHaveBeenCalledWith("copy", SPANISH, expect.anything(), { voiceId: null }));
  });
});

describe("the check panel", () => {
  const CHOICES = contextChoices(SHIPPED_CONTEXTS, { style: "message", after: "check", language: "en" });
  function panelWith(language: "ar" | "he" | "es", made: InLanguage) {
    const take = fakeTake();
    const events: SessionEvent[] = [
      { type: "open", after: "check", intent: "type", preset: "message", language },
      { type: "handsRose" },
      { type: "takeEnded", take, cut: null },
      { type: "translated", translation: { ...translationOf("meet anna 3"), takeId: take.id } },
      { type: "shaped", shaped: shapedOf(ENGLISH), seq: 1 },
    ];
    let state = events.reduce(reduceSession, initialSession({ preset: "message", noticeSeen: true }));
    state = reduceSession(state, { type: "inLanguage", seq: state.other!.seq, result: made, withBack: true });
    return render(
      <div className="st-root">
        <CheckPanel state={state} look={CHOICES[0]!} choices={CHOICES} chosenId="ai" guessedId="ai" appName="Mail" destinations={["type"]} send={vi.fn()} onChoose={vi.fn()} onKeep={vi.fn()} kept={false} />
      </div>,
    );
  }

  test("Arabic and Hebrew are shown right to left; the English and its translation back are not", () => {
    const ar = panelWith("ar", { text: "قابل آنا الساعة 3.", back: "Meet Anna at 3.", missing: [] });
    const result = ar.container.querySelector("[data-result]")!;
    expect(result.getAttribute("dir")).toBe("rtl");
    expect(result.getAttribute("lang")).toBe("ar");
    expect(ar.container.querySelector("[data-back]")!.getAttribute("dir")).not.toBe("rtl");
    // The editing box follows what is typed in it.
    fireEvent.click(screen.getByRole("button", { name: strings.check.edit }));
    expect(screen.getByLabelText(strings.check.editLabel).getAttribute("dir")).toBe("auto");
    cleanup();
    expect(panelWith("he", { text: "פגשו את אנה ב-3.", back: "Meet Anna at 3.", missing: [] }).container.querySelector("[data-result]")!.getAttribute("dir")).toBe("rtl");
    cleanup();
    expect(panelWith("es", { text: SPANISH, back: "Meet Anna at 3.", missing: [] }).container.querySelector("[data-result]")!.getAttribute("dir")).toBe("ltr");
  });

  test("it shows the English, the result and the translation back, each under its own heading, saying which one goes", () => {
    const h = panelWith("es", { text: SPANISH, back: "Meet Anna at 3 o'clock.", missing: [] });
    expect(h.container.textContent).toContain(ENGLISH);
    expect(screen.getByRole("heading", { name: strings.check.other.yourEnglish })).toBeTruthy();
    expect(screen.getByRole("heading", { name: strings.check.other.message("Spanish") })).toBeTruthy();
    expect(screen.getByRole("heading", { name: strings.check.other.back })).toBeTruthy();
    expect(h.container.querySelector("[data-back]")!.textContent).toBe("Meet Anna at 3 o'clock.");
  });
});

describe("the check panel's states", () => {
  const CHOICES = contextChoices(SHIPPED_CONTEXTS, { style: "message", after: "check", language: "en" });
  function panelIn(english: string, answer?: InLanguage | null) {
    const take = fakeTake();
    const events: SessionEvent[] = [
      { type: "open", after: "check", intent: "type", preset: "message", language: "es" },
      { type: "handsRose" },
      { type: "takeEnded", take, cut: null },
      { type: "translated", translation: { ...translationOf("x"), takeId: take.id } },
      { type: "shaped", shaped: shapedOf(english), seq: 1 },
    ];
    let state = events.reduce(reduceSession, initialSession({ preset: "message", noticeSeen: true }));
    if (answer !== undefined) state = reduceSession(state, { type: "inLanguage", seq: state.other!.seq, result: answer, withBack: true });
    const send = vi.fn();
    const view = render(
      <div className="st-root">
        <CheckPanel state={state} look={CHOICES[0]!} choices={CHOICES} chosenId="ai" guessedId="ai" appName="Mail" destinations={["type"]} send={send} onChoose={vi.fn()} onKeep={vi.fn()} kept={false} />
      </div>,
    );
    return { ...view, send };
  }

  test("English too long for this says so, and offers the English, not Try again", () => {
    const h = panelIn(`${"word ".repeat(400)}end.`);
    expect(h.container.textContent).toContain(strings.check.other.tooLong("Spanish"));
    expect(screen.queryByRole("button", { name: strings.check.other.tryAgain })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: strings.check.other.useEnglish }));
    expect(h.send).toHaveBeenCalledWith({ type: "languageChanged", language: "en" });
  });

  test("the main button is described by something on the page while the result is made, after it failed, and once made", () => {
    for (const answer of [undefined, null, { text: SPANISH, back: "x", missing: [] }]) {
      const h = panelIn(ENGLISH, answer);
      const main = h.container.querySelector("[data-autofocus]")!;
      const ids = (main.getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean);
      expect(ids.length, String(answer)).toBeGreaterThan(0);
      for (const id of ids) expect(document.getElementById(id), `${String(answer)} ${id}`).not.toBeNull();
      cleanup();
    }
  });
});

describe("the picker", () => {
  test("the search finds German by 'german' and by 'deutsch', by keyboard alone", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<div className="st-root"><LanguagePicker value="en" recent={[]} onChange={onChange} /></div>);
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: strings.languages.choose("English") }));
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(screen.getByRole("combobox"));
    await user.keyboard("german");
    expect(screen.getAllByRole("option").map((o) => o.getAttribute("data-code"))).toEqual(["de"]);
    await user.keyboard("{Enter}");
    expect(onChange).toHaveBeenLastCalledWith("de");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: strings.languages.choose("English") }));

    await user.keyboard("{Enter}");
    await user.keyboard("deutsch{Enter}");
    expect(onChange).toHaveBeenLastCalledWith("de");
  });

  test("the arrows move through the list, the languages used lately come first, and Escape closes it", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<div className="st-root"><LanguagePicker value="es" recent={["ar", "fr"]} onChange={onChange} /></div>);
    await user.click(screen.getByRole("button", { name: strings.languages.choose("Spanish") }));
    const codes = screen.getAllByRole("option").map((o) => o.getAttribute("data-code"));
    expect(codes.slice(0, 2)).toEqual(["ar", "fr"]);
    expect(codes).toHaveLength(28);
    expect(screen.getByText(strings.languages.lately)).toBeTruthy();
    // It opens on the language chosen now; Down moves one on.
    expect(screen.getByRole("combobox").getAttribute("aria-activedescendant")).toMatch(/-es$/);
    await user.keyboard("{ArrowDown}{Enter}");
    expect(onChange).toHaveBeenLastCalledWith(codes[codes.indexOf("es") + 1]);
    await user.click(screen.getByRole("button", { name: strings.languages.choose("Spanish") }));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  test("a search that finds nothing says so", async () => {
    const user = userEvent.setup();
    render(<div className="st-root"><LanguagePicker value="en" recent={[]} onChange={vi.fn()} /></div>);
    await user.click(screen.getByRole("button", { name: strings.languages.choose("English") }));
    await user.keyboard("klingon");
    expect(screen.getByText(strings.languages.none)).toBeTruthy();
  });
});

describe("the note", () => {
  test("names the language the take was typed in", () => {
    render(<AfterNote appName="Mail" style="message" language="es" unsure={0} mayBeWrong={false} canUndo undone={false} onUndo={vi.fn()} onCheck={vi.fn()} />);
    expect(screen.getByText(strings.note.detailIn("Message", "Spanish", null))).toBeTruthy();
    cleanup();
    render(<AfterNote appName="Mail" style="message" unsure={0} mayBeWrong={false} canUndo undone={false} onUndo={vi.fn()} onCheck={vi.fn()} />);
    expect(screen.getByText("Message.")).toBeTruthy();
  });
});
