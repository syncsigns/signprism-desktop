// @vitest-environment jsdom
// The spoken version's step on the check panel: what it draws in each of its states, and that every control in it is
// declared at least 44 px tall (the drawn size is measured in Chromium: scripts/a11y/targets.browser.test.ts).
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { strings } from "../copy/strings";
import { VOICE_IDS } from "../spoken/voices";
import { SpokenStep, type SpokenChoice } from "./SpokenStep";

afterEach(cleanup);

const choice = (over: Partial<SpokenChoice> = {}): SpokenChoice => ({ voices: VOICE_IDS, voiceId: null, on: false, onToggle: () => {}, onVoice: () => {}, ...over });

/** The height a Tailwind min-h class declares, in px (min-h-11, min-h-[52px]); 0 with none. */
function heightOf(el: Element): number {
  for (const c of el.className.split(/\s+/)) {
    const m = /^min-h-(?:(\d+)|\[(\d+)px\])$/.exec(c);
    if (m) return m[1] ? Number(m[1]) * 4 : Number(m[2]);
  }
  return 0;
}

describe("the spoken version's step", () => {
  test("off: the switch alone, no voices", () => {
    render(<SpokenStep choice={choice()} />);
    expect(screen.getByRole("switch", { name: strings.spoken.add }).getAttribute("aria-checked")).toBe("false");
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
  });

  test("on: every voice offered, none chosen, then one chosen", () => {
    const { rerender } = render(<SpokenStep choice={choice({ on: true })} />);
    expect(screen.getAllByRole("radio")).toHaveLength(VOICE_IDS.length);
    expect(screen.getAllByRole("radio").filter((r) => r.getAttribute("aria-checked") === "true")).toHaveLength(0);
    rerender(<SpokenStep choice={choice({ on: true, voiceId: "woman-3" })} />);
    expect(screen.getAllByRole("radio").filter((r) => r.getAttribute("aria-checked") === "true")).toHaveLength(1);
  });

  test("the switch and each voice are asked for by a press", () => {
    const onToggle = vi.fn();
    const onVoice = vi.fn();
    render(<SpokenStep choice={choice({ on: true, onToggle, onVoice })} />);
    fireEvent.click(screen.getByRole("switch"));
    expect(onToggle).toHaveBeenCalledWith(false);
    fireEvent.click(screen.getAllByRole("radio")[2]!);
    expect(onVoice).toHaveBeenCalledWith(VOICE_IDS[2]);
  });

  test("the switch and every voice declare a height of 44 or more", () => {
    render(<SpokenStep choice={choice({ on: true })} />);
    for (const el of [screen.getByRole("switch"), ...screen.getAllByRole("radio")]) expect(heightOf(el), el.className).toBeGreaterThanOrEqual(44);
  });
});
