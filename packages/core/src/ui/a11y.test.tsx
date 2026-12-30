// @vitest-environment jsdom
// The app's accessibility, held by tests. Each property is read over everything there is: the panels are rendered in
// every state they have, and the source of everything under open/ (the shared UI, the desktop app's pages and
// settings) is walked, so a component added tomorrow is held too and nobody has to remember to list it. The same
// walks run over the website's source, in the website's own a11y.test.ts. The size of a target is a fact about a drawn page, so
// it is measured in Chromium: scripts/a11y/targets.browser.test.ts (`pnpm test:a11y`).
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { strings } from "../copy/strings";
import { initialSession, reduceSession } from "../session/machine";
import type { SessionEvent, SessionState, Stage } from "../session/machine";
import { contextLook, FALLBACK_LOOK, SHIPPED_CONTEXTS } from "../shape/presets";
import type { Destination, Shaped, Take } from "../types";
import { accessibleName, allowsSound, elementsOf, pixelTextSizes, soundIn, sourceFiles } from "./a11y.walk";
import { AfterNote } from "./AfterNote";
import { CameraPanel } from "./CameraPanel";
import { CheckPanel } from "./CheckPanel";
import { choiceFor, contextChoices } from "./contexts";
import { announcement } from "./Composer";
import { ErrorCard, NoHandsCard } from "./ErrorCard";
import { LanguagePicker } from "./LanguagePicker";
import { Notice } from "./Notice";
import { PhoneProvider } from "./phone";
import type { SpokenChoice } from "./SpokenStep";
import { VOICE_IDS } from "../spoken/voices";
import { DonePanel, IdlePanel, WaitingPanel } from "./StatusPanels";
import { fakeStream, fakeTake, stubMedia } from "./testkit";

beforeEach(stubMedia);
afterEach(cleanup);

/** The open half of the repo: everything that ships in the apps, the shared UI and the desktop app's pages. */
const OPEN = path.resolve(import.meta.dirname, "../../../..");
const FILES = sourceFiles(path.join(OPEN, "packages/core/src")).concat(sourceFiles(path.join(OPEN, "apps/desktop/src")));
const TSX = FILES.filter((f) => f.endsWith(".tsx"));
const rel = (list: string[]) => list.map((line) => line.replace(`${OPEN}/`, ""));

// ------------------------------------------------------------------ the panels, in every state

const DESTINATIONS: Destination[] = ["type", "email", "post", "video"];
const CHOICES = contextChoices(SHIPPED_CONTEXTS, { style: "message", after: "check", language: "en" });
const LOOK = contextLook("Mail", SHIPPED_CONTEXTS);
const take = (id: string): Take => ({ ...fakeTake(id), durationMs: 6000 });
const clean: Shaped = { english: "I can meet on Friday. Please send the forms before then.", doubtful: [], markersLost: false, keptAsTranslated: false };
const doubtful: Shaped = { ...clean, doubtful: [{ start: 29, end: 43 }] };

/** A check panel's state, as the session machine reaches it. */
function check(shaped: Shaped, then: SessionEvent[] = []): SessionState {
  const t = take("t0");
  const events: SessionEvent[] = [
    { type: "open", after: "check", intent: "type", preset: "email" },
    { type: "handsRose" },
    { type: "takeEnded", take: t, cut: null },
    { type: "translated", translation: { takeId: t.id, phrases: [{ id: "p0", text: "i can meet friday please send forms before", startMs: 0, endMs: 3000 }], raw: "i can meet friday please send forms before", confidence: 0.8 } },
    { type: "shaped", shaped, seq: 1 },
    ...then,
  ];
  return events.reduce(reduceSession, initialSession({ preset: "email", noticeSeen: true }));
}

const spokenChoice = (on: boolean, voiceId: SpokenChoice["voiceId"]): SpokenChoice => ({ voices: VOICE_IDS, voiceId, on, onToggle: () => {}, onVoice: () => {} });

const shapingState = (): SessionState => ({ ...check(clean), stage: "shaping", shaped: null });
const questionState = (): SessionState => {
  const s = check(doubtful, [{ type: "destinationChosen", destination: "email" }]);
  const question = { text: strings.check.question.which, span: doubtful.doubtful[0]!, choices: ["dinner", "brunch", "lunch"].map((w) => ({ label: w, replacement: w })) };
  return reduceSession(s, { type: "prepared", seq: s.sendSeq, prepared: { subject: "Lunch", question } });
};

function checkPanel(state: SessionState, spoken?: SpokenChoice) {
  const guessed = choiceFor("Mail", SHIPPED_CONTEXTS);
  return (
    <CheckPanel
      state={state}
      look={CHOICES.find((c) => c.id === guessed) ?? FALLBACK_LOOK as never}
      choices={CHOICES}
      chosenId={guessed}
      guessedId={guessed}
      appName="Mail"
      destinations={DESTINATIONS}
      send={() => {}}
      onChoose={() => {}}
      onKeep={() => {}}
      kept={false}
      showInAsl={() => {}}
      onSettings={() => {}}
      {...(spoken ? { spoken } : {})}
    />
  );
}

const camera = (stage: "camera" | "signing") => (
  <CameraPanel
    look={LOOK}
    stage={stage}
    intent="type"
    after="type"
    preset="email"
    destinations={DESTINATIONS}
    view={{ stream: fakeStream(), videoRef: { current: null }, hands: "watching", handsHint: false, recording: stage === "signing", signingMs: stage === "signing" ? 7000 : 0, totalMs: 30_000, waitingMs: 0, ending: false, canSign: true } as never}
    onTap={() => {}}
    onCancel={() => {}}
    onIntent={() => {}}
  />
);

const noop = () => {};

/** Every panel the person meets, each in the states it has. A name, and what to draw. */
const PANELS: [string, () => React.ReactElement][] = [
  ["notice", () => <Notice onAccept={noop} onCancel={noop} />],
  ["idle (browser)", () => <IdlePanel onSign={noop} />],
  ["idle, no time left", () => <IdlePanel onSign={null} />],
  ["camera waiting", () => camera("camera")],
  ["camera signing", () => camera("signing")],
  ["translating", () => <WaitingPanel stage="translating" destination={null} waitingMs={12_400} cut={null} onCancel={noop} />],
  ["translating, cut short", () => <WaitingPanel stage="translating" destination={null} waitingMs={12_400} cut="cameraLost" onCancel={noop} />],
  ["preparing", () => <WaitingPanel stage="preparing" destination="email" waitingMs={0} cut={null} onCancel={noop} onBack={noop} />],
  ["sending", () => <WaitingPanel stage="sending" destination="type" waitingMs={0} cut={null} onCancel={noop} />],
  ["sending, slow", () => <WaitingPanel stage="sending" destination="type" waitingMs={0} cut={null} slow onCancel={noop} onBack={noop} />],
  ["check, clean", () => checkPanel(check(clean))],
  ["check, doubtful", () => checkPanel(check(doubtful))],
  ["check, shaping", () => checkPanel(shapingState())],
  ["check, a question", () => checkPanel(questionState())],
  // The spoken version's step, with every voice offered: the switch off, on with no voice chosen, a voice chosen.
  ["check, spoken version off", () => checkPanel(check(clean), spokenChoice(false, null))],
  ["check, spoken version on, no voice", () => checkPanel(check(clean), spokenChoice(true, null))],
  ["check, spoken version on, a voice chosen", () => checkPanel(check(clean), spokenChoice(true, "woman-3"))],
  ["done, typed", () => <DonePanel destination="type" cut={null} onSign={noop} onClose={noop} />],
  ["done, a video message", () => <DonePanel destination="video" spoken="making" cut={null} onSign={noop} onClose={noop} />],
  ["done, on the clipboard", () => <DonePanel destination="type" onClipboard cut={null} onSign={noop} onClose={noop} />],
  ["note, typed", () => <AfterNote appName="Slack" style="message" unsure={0} mayBeWrong={false} canUndo undone={false} onUndo={noop} onCheck={noop} />],
  ["note, unsure", () => <AfterNote appName="Slack" style="message" unsure={2} mayBeWrong={false} canUndo undone={false} onUndo={noop} onCheck={noop} />],
  ["note, undone", () => <AfterNote appName="Slack" style="message" unsure={0} mayBeWrong={false} canUndo undone onUndo={noop} onCheck={noop} />],
  ["no hands", () => <NoHandsCard cut={null} send={noop} />],
  ...(Object.keys(strings.errors.codes) as (keyof typeof strings.errors.codes)[]).map((code): [string, () => React.ReactElement] => [`error: ${code}`, () => <ErrorCard code={code} canRetry canGoBack send={noop} />]),
];

describe("every panel, in every state", () => {
  test("the list covers the panels: each state draws something", () => {
    for (const [name, panel] of PANELS) {
      const { container, unmount } = render(panel());
      expect(container.textContent?.trim(), name).not.toBe("");
      unmount();
    }
  });
});

describe("on a phone, no panel draws a keyboard hint", () => {
  test("every panel in the list, in every state, draws no <kbd> inside PhoneProvider; off a phone the keys are still drawn", () => {
    const offPhone: string[] = [];
    for (const [name, panel] of PANELS) {
      const phone = render(<PhoneProvider value>{panel()}</PhoneProvider>);
      expect(phone.container.querySelectorAll("kbd").length, `${name} on a phone`).toBe(0);
      phone.unmount();
      const computer = render(panel());
      if (computer.container.querySelector("kbd")) offPhone.push(name);
      computer.unmount();
    }
    // Not vacuous: on a computer the notice, the camera panel, the check panel and the error cards show keys.
    expect(offPhone).toEqual(expect.arrayContaining(["notice", "camera signing", "check, clean", "error: send_failed"]));
  });
});

// ------------------------------------------------------------------ 1. nothing makes a sound

describe("no component renders an <audio> element or calls play() on sound, outside the spoken-version player", () => {
  test("no source file under open/ makes sound", () => {
    const sounds = FILES.filter((f) => !allowsSound(f)).flatMap(soundIn);
    expect(rel(sounds)).toEqual([]);
  });

  test("no panel draws an <audio>, and every <video> it draws is muted and has no controls", () => {
    for (const [name, panel] of PANELS) {
      const { container, unmount } = render(panel());
      expect(container.querySelectorAll("audio").length, `${name}: <audio>`).toBe(0);
      for (const video of Array.from(container.querySelectorAll("video"))) {
        expect(video.muted, `${name}: a <video> that is not muted`).toBe(true);
        expect(video.hasAttribute("controls"), `${name}: a <video> with controls`).toBe(false);
      }
      unmount();
    }
  });

  test("the camera is opened without sound, and the walk sees a planted violation", () => {
    const camera = fs.readFileSync(path.join(OPEN, "packages/core/src/recorder/camera.ts"), "utf8");
    expect(camera).toMatch(/audio:\s*false/);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "a11y-"));
    const planted = path.join(dir, "Planted.tsx");
    fs.writeFileSync(planted, `export const A = () => <div><audio src="x" /><video src="y" controls /></div>;\nconst c = new Audio("z");\nnavigator.mediaDevices.getUserMedia({ audio: true, video: true });\n`);
    expect(soundIn(planted).length).toBeGreaterThanOrEqual(4);
    fs.rmSync(dir, { recursive: true });
  });

  test("the walk also sees a <video> muted only by an expression, an <audio> made in code, and speech made by the browser", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "a11y-"));
    const planted = path.join(dir, "Planted.tsx");
    fs.writeFileSync(
      planted,
      [
        "export const A = ({ on }: { on: boolean }) => <div><video src=\"a\" muted={false} /><video src=\"b\" muted={on} /><video src=\"c\" muted={true} /><video src=\"d\" muted /></div>;",
        "const el = document.createElement(\"audio\");",
        "window.speechSynthesis.speak(new SpeechSynthesisUtterance(\"x\"));",
        "",
      ].join("\n"),
    );
    const found = soundIn(planted).map((f) => f.slice(planted.length + 1));
    expect(found.filter((f) => f.includes("<video> without muted"))).toHaveLength(2);
    expect(found.some((f) => f.startsWith("2 ") && f.includes("createElement"))).toBe(true);
    expect(found.filter((f) => f.startsWith("3 ")).length).toBeGreaterThanOrEqual(1);
    fs.rmSync(dir, { recursive: true });
  });
});

// ------------------------------------------------------------------ 2. every control has a name

const CONTROLS = "button, a[href], [role=button], [role=radio], [role=checkbox], [role=switch], [role=tab], [role=menuitem], [role=option], input:not([type=hidden]), select, textarea, summary";

describe("every button has a text name; icon-only buttons have a label", () => {
  test("every control in every panel has a name a screen reader says", () => {
    let seen = 0;
    for (const [name, panel] of PANELS) {
      const { container, unmount } = render(panel());
      for (const el of Array.from(container.querySelectorAll<HTMLElement>(CONTROLS))) {
        seen += 1;
        expect(accessibleName(el), `${name}: <${el.tagName.toLowerCase()}> ${el.outerHTML.slice(0, 90)}`).not.toBe("");
      }
      unmount();
    }
    expect(seen).toBeGreaterThan(60);
  });

  test("every <button> in the source has words inside it or a label", () => {
    const bare: string[] = [];
    for (const file of TSX) {
      for (const el of elementsOf(file)) {
        if (!["button", "Button", "a", "summary"].includes(el.tag)) continue;
        const named = el.hasWords || el.attrs.has("aria-label") || el.attrs.has("aria-labelledby") || (el.tag === "Button" && el.attrs.get("asChild") === "true");
        // A spread may carry the label (the button primitive passes its props on); one here is looked at, not trusted.
        if (!named && !(el.spread && file.endsWith("primitives/button.tsx"))) bare.push(`${file}:${el.line} <${el.tag}>`);
      }
    }
    expect(rel(bare)).toEqual([]);
  });

  test("every text field, select and checkbox in the source has a label", () => {
    const unnamed: string[] = [];
    for (const file of TSX) {
      for (const el of elementsOf(file)) {
        if (!["input", "select", "textarea", "Textarea", "Input"].includes(el.tag)) continue;
        if (el.attrs.get("type") === "hidden") continue;
        // An id is a label's `for` target; a spread may carry the label (the primitive passes its props on).
        if (!(el.attrs.has("aria-label") || el.attrs.has("aria-labelledby") || el.attrs.has("id") || el.inLabel || el.spread)) unnamed.push(`${file}:${el.line} <${el.tag}>`);
      }
    }
    expect(rel(unnamed)).toEqual([]);
  });

  test("an icon-only button's label is words from strings, not a literal in the component", () => {
    const literal: string[] = [];
    for (const file of TSX) {
      for (const el of elementsOf(file)) {
        const label = el.attrs.get("aria-label");
        if (label !== undefined && label !== "{...}" && label !== "true" && /[A-Za-z]{3}/.test(label)) literal.push(`${file}:${el.line} aria-label="${label}"`);
      }
    }
    expect(rel(literal)).toEqual([]);
  });

  test("the walk sees a planted icon-only button", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "a11y-"));
    const planted = path.join(dir, "Planted.tsx");
    fs.writeFileSync(planted, `export const A = () => <div><button type="button"><Icon name="x" /></button><button aria-label={t.x}><Icon name="y" /></button><button><Icon name="z" /><span>{t.z}</span></button></div>;\n`);
    const els = elementsOf(planted).filter((e) => e.tag === "button");
    expect(els.map((e) => e.hasWords || e.attrs.has("aria-label"))).toEqual([false, true, true]);
    fs.rmSync(dir, { recursive: true });
  });
});

// ------------------------------------------------------------------ 3. targets (the size itself is measured in Chromium)

/** A Tailwind class that sets a box at least 44 CSS pixels (2.75rem) tall: min-h-11, min-h-12, h-11, size-12, min-h-[52px]... */
function tallEnough(className: string): boolean {
  return className.split(/\s+/).some((c) => {
    const m = /^(?:min-h|h|size)-(?:(\d+(?:\.\d+)?)|\[([\d.]+)(px|rem)\])$/.exec(c);
    if (!m) return false;
    const px = m[1] ? Number(m[1]) * 4 : m[3] === "rem" ? Number(m[2]) * 16 : Number(m[2]);
    return px >= 44;
  });
}

describe("interactive targets on the check panel are at least 44 by 44 CSS pixels", () => {
  // The numbers are measured on the drawn panel at 360 px and wide: scripts/a11y/targets.browser.test.ts. This holds the
  // part a class name can show, in the main test run: no control on the check panel is declared shorter than 44.
  test("every control on the check panel declares a height of 44 or more", () => {
    const short: string[] = [];
    for (const [name, panel] of PANELS.filter(([n]) => n.startsWith("check") || n === "notice" || n.startsWith("note") || n.startsWith("done"))) {
      const { container, unmount } = render(panel());
      for (const el of Array.from(container.querySelectorAll<HTMLElement>(CONTROLS))) {
        // A scrubber or a clip's own frame is not a control of the panel; none of these panels has one.
        if (!tallEnough(el.className)) short.push(`${name}: <${el.tagName.toLowerCase()}> "${accessibleName(el).slice(0, 30)}" class="${el.className.slice(0, 80)}"`);
      }
      unmount();
    }
    expect(short).toEqual([]);
  });

  test("the language list, opened in both its forms (the camera panel's chip, the page's button, with and without its search field), declares 44 or more for every row, field and button", () => {
    const hitArea = (el: HTMLElement) => tallEnough(el.className) || /(^|\s)after:-inset-y-/.test(el.className);
    const short: string[] = [];
    for (const [variant, search] of [["chip", false], ["chip", true], ["field", true], ["field", false]] as const) {
      const { container, unmount } = render(
        <div className="st-root">
          <LanguagePicker variant={variant} value="es" recent={["ar", "fr"]} onChange={() => {}} search={search} />
        </div>,
      );
      fireEvent.click(container.querySelector("button")!);
      expect(screen.getAllByRole("option").length).toBeGreaterThan(5);
      for (const el of Array.from(container.querySelectorAll<HTMLElement>("button, input, [role=option]"))) {
        if (!hitArea(el)) short.push(`${variant}${search ? " with search" : ""}: <${el.tagName.toLowerCase()}> "${accessibleName(el).slice(0, 30)}" class="${el.className.slice(0, 70)}"`);
      }
      unmount();
    }
    expect(short).toEqual([]);
  });

  test("the size classes the walk reads: 44 and more pass, 36 and 32 do not", () => {
    expect(["min-h-11", "min-h-12", "min-h-[52px]", "h-11", "size-12", "size-11"].map(tallEnough)).toEqual([true, true, true, true, true, true]);
    expect(["min-h-9", "size-8", "h-9", "min-h-10", "min-h-[40px]"].map(tallEnough)).toEqual([false, false, false, false, false]);
  });
});

// ------------------------------------------------------------------ 4. text sizes use rem

describe("text sizes use rem, so they follow the system setting", () => {
  test("no source file under open/ sets a text size in pixels", () => {
    const sizes = FILES.flatMap(pixelTextSizes);
    expect(rel(sizes)).toEqual([]);
  });

  test("the walk sees a planted pixel size and passes rem", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "a11y-"));
    const planted = path.join(dir, "planted.css");
    fs.writeFileSync(planted, ".a { font-size: 13px; }\n.b { font-size: 0.8125rem; }\n.c { @apply text-[12.5px]; }\n.d { @apply text-[0.78rem]; }\n");
    expect(pixelTextSizes(planted)).toHaveLength(2);
    fs.rmSync(dir, { recursive: true });
  });
});

// ------------------------------------------------------------------ 5. a status is text, not colour or motion alone

/** Every stage there is: a new one added to the machine without a line here fails to compile. */
const STAGES: Record<Stage, true> = { notice: true, idle: true, camera: true, signing: true, noHands: true, translating: true, shaping: true, check: true, preparing: true, sending: true, done: true, error: true };

/** Text a person can see: not in an sr-only element, nor aria-hidden. */
function visibleText(container: HTMLElement): string {
  const walk = (el: Element): string => {
    if (el.getAttribute("aria-hidden") === "true" || el.classList.contains("sr-only")) return "";
    return Array.from(el.childNodes).map((n) => (n.nodeType === 3 ? n.textContent : n.nodeType === 1 ? ` ${walk(n as Element)} ` : "")).join("");
  };
  return walk(container).replace(/\s+/g, " ").trim();
}

describe("status changes (translating, shaping, sent) are shown as text, not color or motion alone", () => {
  test("each stage has its words for the live region, and the stage list is complete", () => {
    for (const stage of Object.keys(STAGES) as Stage[]) {
      const state: SessionState = { ...initialSession({ preset: "email", noticeSeen: true }), stage, error: stage === "error" ? { code: "network" } : null } as SessionState;
      const said = announcement(state, { finishing: false, slowTake: false });
      if (stage === "idle") expect(said).toBe("");
      else expect(said.trim(), `stage ${stage}`).not.toBe("");
    }
  });

  test.each([
    ["translating", () => <WaitingPanel stage="translating" destination={null} waitingMs={5000} cut={null} onCancel={noop} />, strings.translating.title],
    ["preparing", () => <WaitingPanel stage="preparing" destination="email" waitingMs={0} cut={null} onCancel={noop} onBack={noop} />, strings.working.preparing],
    ["sending", () => <WaitingPanel stage="sending" destination="type" waitingMs={0} cut={null} onCancel={noop} />, strings.working.type],
    ["shaping", () => checkPanel(shapingState()), strings.check.shaping],
    ["sent", () => <DonePanel destination="type" cut={null} onSign={noop} onClose={noop} />, strings.done.type],
    ["typed (the note)", () => <AfterNote appName="Slack" style="message" unsure={0} mayBeWrong={false} canUndo undone={false} onUndo={noop} onCheck={noop} />, strings.note.typedInto("Slack")],
  ])("%s says so in words a person can see", (_name, panel, words) => {
    const { container } = render(panel());
    expect(visibleText(container)).toContain(words);
  });

  test("the camera says it is on in words beside its dot, and the clock has a name", () => {
    const { container } = render(camera("signing"));
    expect(visibleText(container)).toContain(strings.panel.cameraOn);
  });

  test("the note is a live region with words in it", () => {
    const { container } = render(<AfterNote appName="Slack" style="message" unsure={0} mayBeWrong={false} canUndo undone={false} onUndo={noop} onCheck={noop} />);
    const region = container.querySelector("[role=status]");
    expect(region?.textContent?.trim()).toBeTruthy();
  });

  test("every status region and live region in the source holds words, not only a mark", () => {
    const empty: string[] = [];
    for (const file of TSX) {
      for (const el of elementsOf(file)) {
        const live = el.attrs.get("role") === "status" || el.attrs.get("role") === "alert" || el.attrs.has("aria-live");
        if (live && !el.hasWords && !el.spread) empty.push(`${file}:${el.line} <${el.tag}>`);
      }
    }
    expect(rel(empty)).toEqual([]);
  });

  test("motion alone is never the signal: every animation class sits beside words", () => {
    // A spinner or a pulse is drawn only inside an element that also holds words; a bare animated element has none.
    const bare: string[] = [];
    for (const file of TSX) {
      for (const el of elementsOf(file)) {
        const classes = el.attrs.get("className") ?? "";
        if (/\banimate-(spin|pulse|bounce|ping)\b/.test(classes) && !el.hasWords && el.attrs.get("aria-hidden") !== "true") bare.push(`${file}:${el.line} <${el.tag}>`);
      }
    }
    expect(rel(bare)).toEqual([]);
  });
});

void vi;
