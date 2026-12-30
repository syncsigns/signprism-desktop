// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { brand } from "../brand";
import { strings } from "../copy/strings";
import { AfterNote } from "./AfterNote";
import type { AfterNoteProps } from "./AfterNote";

afterEach(cleanup);

function setup(over: Partial<AfterNoteProps> = {}) {
  const props: AfterNoteProps = {
    appName: "TextEdit",
    style: "message",
    unsure: 0,
    mayBeWrong: false,
    canUndo: true,
    undone: false,
    onUndo: vi.fn(),
    onCheck: vi.fn(),
    onHover: vi.fn(),
    ...over,
  };
  return { ...render(<AfterNote {...props} />), props };
}

describe("the note after typing", () => {
  test("says where the English went and the style used, and offers Undo and Check, each with an icon beside its words", () => {
    const { container } = setup();
    expect(screen.getByRole("heading", { name: strings.note.typedInto("TextEdit") })).toBeTruthy();
    expect(screen.getByText(strings.styles.message, { exact: false })).toBeTruthy();
    for (const name of [strings.note.undo, strings.note.check]) {
      const b = screen.getByRole("button", { name });
      expect(b.querySelector("svg")).not.toBeNull();
    }
    expect(container.textContent).not.toContain(strings.note.unsure(1));
  });

  test("a link typed with a spoken version asked for: the note says how it is going, in words, and only for a link", () => {
    for (const state of ["making", "added", "spent", "too_long", "failed"] as const) {
      const { container } = setup({ link: true, spoken: state });
      expect(screen.getByText(strings.spoken.state[state])).toBeTruthy();
      expect(container.querySelector(`[data-spoken-state="${state}"]`)).not.toBeNull();
      cleanup();
    }
    const { container } = setup({ spoken: "added" });
    expect(container.querySelector("[data-spoken-state]")).toBeNull();
  });

  test("a link typed whose spoken version is made: Save audio file, and Share where given, each named and 44 px tall (Message mix)", async () => {
    const save = vi.fn(async () => "saved" as const);
    const share = vi.fn(async () => "shared" as const);
    const { container } = setup({ link: true, spoken: "added", audio: { save, share } });
    const saveButton = screen.getByRole("button", { name: strings.mix.save });
    const shareButton = screen.getByRole("button", { name: strings.mix.share });
    for (const b of [saveButton, shareButton]) expect(b.className).toContain("min-h-11");
    fireEvent.click(saveButton);
    expect(save).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(strings.mix.saved)).toBeTruthy();
    fireEvent.click(shareButton);
    expect(share).toHaveBeenCalledTimes(1);
    // Nothing on the note asks for the keyboard: no control takes the focus, or is given a tab stop of its own.
    expect(container.querySelector("[autofocus], [tabindex]:not([tabindex='-1'])")).toBeNull();
    cleanup();
    // Only once it is made, only for a link, and not once the typing is undone.
    for (const over of [{ link: true, spoken: "making" as const }, { link: true, spoken: "failed" as const }, { spoken: "added" as const }, { link: true, spoken: "added" as const, undone: true }]) {
      setup({ ...over, audio: { save, share } });
      expect(screen.queryByRole("button", { name: strings.mix.save })).toBeNull();
      cleanup();
    }
    // No Share where none is given (Windows).
    setup({ link: true, spoken: "added", audio: { save } });
    expect(screen.getByRole("button", { name: strings.mix.save })).toBeTruthy();
    expect(screen.queryByRole("button", { name: strings.mix.share })).toBeNull();
  });

  test("a video message's link typed: says a link went there and what it is, never a style", () => {
    setup({ link: true });
    expect(screen.getByRole("heading", { name: strings.note.linkTypedInto("TextEdit") })).toBeTruthy();
    expect(screen.getByText(strings.note.linkDetail)).toBeTruthy();
    expect(screen.queryByText(`${strings.styles.message}.`)).toBeNull();
    expect(screen.getByRole("button", { name: strings.note.undo })).toBeTruthy();
    cleanup();
    setup({ link: true, appName: null });
    expect(screen.getByRole("heading", { name: strings.note.linkTyped })).toBeTruthy();
    // Never offered a change of signs, whatever came with it.
    cleanup();
    setup({ link: true, offer: { meaning: "Jahn", was: "John" }, onOffer: vi.fn() });
    expect(screen.queryByRole("button", { name: strings.note.offerLabel("John", "Jahn") })).toBeNull();
  });

  test("says how many parts are unsure, and when some may be wrong", () => {
    setup({ unsure: 1 });
    expect(screen.getByText(strings.note.unsure(1), { exact: false })).toBeTruthy();
    cleanup();
    setup({ unsure: 2 });
    expect(screen.getByText(strings.note.unsure(2), { exact: false })).toBeTruthy();
    cleanup();
    setup({ mayBeWrong: true });
    expect(screen.getByText(strings.note.mayBeWrong, { exact: false })).toBeTruthy();
  });

  test("with no app name it says Typed; Undo shows only while it can be done", () => {
    setup({ appName: null, canUndo: false });
    expect(screen.getByRole("heading", { name: strings.note.typed })).toBeTruthy();
    expect(screen.queryByRole("button", { name: strings.note.undo })).toBeNull();
    expect(screen.getByRole("button", { name: strings.note.check })).toBeTruthy();
  });

  // Windows run 50181654553: keys sent to an app that is not answering are not handled. The Undo then sends nothing.
  test("not undone, because the app is not answering: the note says so and that nothing was changed, with Check and no Undo", () => {
    setup({ canUndo: false, notUndone: true });
    expect(screen.getByRole("heading", { name: strings.note.notUndone })).toBeTruthy();
    expect(screen.getByText(strings.note.notAnswering("TextEdit"))).toBeTruthy();
    expect(screen.queryByRole("button", { name: strings.note.undo })).toBeNull();
    expect(screen.getByRole("button", { name: strings.note.check })).toBeTruthy();
    // Nothing changed: the neutral mark, not the done color.
    expect(document.querySelector(".st-clipboard-mark")).not.toBeNull();
    expect(document.querySelector(".st-done-mark")).toBeNull();
    cleanup();
    setup({ appName: null, canUndo: false, notUndone: true });
    expect(screen.getByText(strings.note.notAnswering(null))).toBeTruthy();
  });

  test("Undo and Check do what they say; once undone the note says so and offers no Undo", () => {
    const { props } = setup();
    fireEvent.click(screen.getByRole("button", { name: strings.note.undo }));
    fireEvent.click(screen.getByRole("button", { name: strings.note.check }));
    expect(props.onUndo).toHaveBeenCalledTimes(1);
    expect(props.onCheck).toHaveBeenCalledTimes(1);
    cleanup();
    setup({ undone: true });
    expect(screen.getByRole("heading", { name: strings.note.undone })).toBeTruthy();
    expect(screen.queryByRole("button", { name: strings.note.undo })).toBeNull();
  });

  test("the pointer over it is told, so it stays open; nothing in it takes the focus", () => {
    const { container, props } = setup();
    const note = container.querySelector("section")!;
    fireEvent.mouseEnter(note);
    fireEvent.mouseLeave(note);
    expect(props.onHover).toHaveBeenNthCalledWith(1, true);
    expect(props.onHover).toHaveBeenNthCalledWith(2, false);
    expect(container.querySelector("[data-autofocus], [autofocus]")).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });

  test("its words reach a screen reader as a status, never by color or motion alone", () => {
    const { container } = setup({ unsure: 1 });
    const status = container.querySelector("[role='status']");
    expect(status?.textContent).toContain(strings.note.typedInto("TextEdit"));
    expect(status?.textContent).toContain(strings.note.unsure(1));
  });

  test("Undo answers one click only: a double-click sends one undo", () => {
    const { props } = setup();
    const undo = screen.getByRole("button", { name: new RegExp(strings.note.undo) });
    fireEvent.click(undo);
    fireEvent.click(undo);
    expect(props.onUndo).toHaveBeenCalledTimes(1);
    expect((undo as HTMLButtonElement).disabled).toBe(true);
  });
});

// The key listener (the app's way of seeing keys pressed in other apps) not working since the paste: the note offers no
// Undo, says why in a line, and what to do instead (the app's own undo key). The listener is called nothing.
describe("the note when the app cannot see your keys", () => {
  test("no Undo, the style still said, and two lines: why, and the undo key to press", () => {
    setup({ canUndo: false, keysUnseen: { undoKey: "Control+Z" } });
    expect(screen.queryByRole("button", { name: strings.note.undo })).toBeNull();
    expect(screen.getByRole("button", { name: strings.note.check })).toBeTruthy();
    expect(screen.getByText(strings.styles.message, { exact: false })).toBeTruthy();
    expect(screen.getByText(strings.note.keysUnseen.why)).toBeTruthy();
    expect(screen.getByText(strings.note.keysUnseen.how("Control+Z"))).toBeTruthy();
  });

  test("an Undo asked for and refused for it: Not undone, with that line, never that the app is not responding", () => {
    setup({ canUndo: false, notUndone: true, keysUnseen: { undoKey: "Command+Z" } });
    expect(screen.getByRole("heading", { name: strings.note.notUndone })).toBeTruthy();
    expect(screen.getByText(strings.note.keysUnseen.why)).toBeTruthy();
    expect(screen.getByText(strings.note.keysUnseen.how("Command+Z"))).toBeTruthy();
    expect(screen.queryByText(strings.note.notAnswering("TextEdit"))).toBeNull();
  });

  test("the lines name the app and the key, in plain words, and never say the app cannot see keys \"right now\"", () => {
    expect(strings.note.keysUnseen.how("Command+Z")).toBe("To remove the English, press Command+Z.");
    expect(strings.note.keysUnseen.why).toContain(brand.name);
    // A quiet restart may have mended it by the time the note shows: the line is about this take only.
    expect(`${strings.note.keysUnseen.why} ${strings.note.keysUnseen.how("Control+Z")}`).not.toMatch(/right now|your keys|take it out/i);
  });
});

describe("my signs on the note", () => {
  const offer = { meaning: "Grandma Rose", was: "water" };

  test("the first offer is one button, named for the change; taking it is told once", () => {
    const { props } = setup({ offer, onOffer: vi.fn() });
    const b = screen.getByRole("button", { name: strings.note.offerLabel("water", "Grandma Rose") });
    // What it replaces is on the button itself, not only for screen readers.
    expect(b.textContent).toBe(strings.note.offerLabel("water", "Grandma Rose"));
    fireEvent.click(b);
    fireEvent.click(b);
    expect(props.onOffer).toHaveBeenCalledOnce();
  });

  test("no offer once Undo is no longer possible, after Undo, or when what was typed is in another language", () => {
    for (const over of [{ canUndo: false }, { undone: true }, { notUndone: true }, { language: "es" as const }]) {
      setup({ offer, onOffer: vi.fn(), ...over });
      expect(screen.queryByRole("button", { name: strings.note.offerLabel("water", "Grandma Rose") }), JSON.stringify(over)).toBeNull();
      cleanup();
    }
  });

  test("the offer changed nothing: the note says so, offers it no more, and keeps Undo while it can be done", () => {
    setup({ offer, onOffer: vi.fn(), notChanged: "kept" });
    expect(screen.getByRole("heading").textContent).toBe(strings.note.notChanged);
    expect(screen.getByText(strings.note.notChangedDetail("water"))).toBeTruthy();
    expect(screen.queryByRole("button", { name: strings.note.offerLabel("water", "Grandma Rose") })).toBeNull();
    expect(screen.getByRole("button", { name: strings.note.undo })).toBeTruthy();
    cleanup();
    setup({ offer, onOffer: vi.fn(), notChanged: "removed", canUndo: false });
    expect(screen.getByRole("heading").textContent).toBe(strings.note.notTypedAgain);
    expect(screen.getByText(strings.done.firstRemoved)).toBeTruthy();
  });

  test("R1: the offer's Undo took the text out, and the new English could not be put on the clipboard: the note never says it is there", () => {
    setup({ offer, onOffer: vi.fn(), notChanged: "removedNotKept", canUndo: false });
    expect(screen.getByRole("heading").textContent).toBe(strings.note.notTypedAgain);
    expect(screen.getByText("The first English was removed. The new English was not typed, and it could not be put on your clipboard.")).toBeTruthy();
    expect(screen.queryByText(strings.done.firstRemoved)).toBeNull();
    expect(screen.queryByRole("button", { name: strings.note.undo })).toBeNull();
  });
});
