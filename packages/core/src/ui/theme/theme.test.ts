// @vitest-environment jsdom
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { strings } from "../../copy/strings";
import { FALLBACK_LOOK, PALETTE, SHIPPED_CONTEXTS, shade, shades, vivid } from "../../shape/presets";
import type { ContextLook } from "../../shape/presets";
import { initialSession, reduceSession } from "../../session/machine";
import type { SessionEvent, SessionState } from "../../session/machine";
import type { SessionView } from "../../session/useSession";
import type { Destination, Shaped } from "../../types";
import { CameraPanel } from "../CameraPanel";
import { CheckPanel } from "../CheckPanel";
import { contextChoices } from "../contexts";
import { ErrorCard } from "../ErrorCard";
import { Notice } from "../Notice";
import { fakeTake, shapedOf, stubMedia, translationOf } from "../testkit";
import { Icon, ICON_NAMES } from "./icons";
import { lookVars } from "./look";
import { MOTION } from "./motion";

beforeEach(stubMedia);
afterEach(cleanup);

const HERE = path.dirname(fileURLToPath(import.meta.url));
const UI = path.join(HERE, "..");
const TOKENS = fs.readFileSync(path.join(HERE, "tokens.css"), "utf8");
const componentFiles = () =>
  [UI, path.join(UI, "primitives")].flatMap((dir) => fs.readdirSync(dir).filter((f) => f.endsWith(".tsx") && !f.includes(".test.")).map((f) => path.join(dir, f)));

// ---------------------------------------------------------------- color arithmetic (WCAG 2)
type Rgb = [number, number, number];
const rgbOf = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
const WHITE: Rgb = [255, 255, 255];
const over = (fg: Rgb, alpha: number, bg: Rgb): Rgb => fg.map((v, i) => v * alpha + bg[i]! * (1 - alpha)) as Rgb;
const luminance = (c: Rgb) => {
  const [r, g, b] = c.map((v) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};
/** Hue in degrees, lightness and saturation (HSL), each 0 to 1 but hue. */
const hsl = (c: Rgb) => {
  const [r, g, b] = c.map((v) => v / 255) as Rgb;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, l, s: 0 };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, l, s };
};
const hueGap = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
const parseColor = (value: string): Rgb | null => {
  const hex = value.match(/#[0-9a-f]{6}/i);
  if (hex) return rgbOf(hex[0]);
  const rgba = value.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  return rgba ? [Number(rgba[1]), Number(rgba[2]), Number(rgba[3])] : null;
};

/** The rule bodies for a selector, as written in tokens.css. */
const rules = (css: string, selector: string) => {
  const out: string[] = [];
  const re = new RegExp(`(^|[{},/])\\s*${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`, "g");
  for (const m of css.matchAll(re)) out.push(m[2]!);
  return out;
};
/** The body of an @media block. */
const media = (query: string) => {
  const start = TOKENS.indexOf(`@media (${query})`);
  if (start < 0) return "";
  let depth = 0;
  for (let i = TOKENS.indexOf("{", start); i < TOKENS.length; i++) {
    if (TOKENS[i] === "{") depth++;
    if (TOKENS[i] === "}" && --depth === 0) return TOKENS.slice(start, i + 1);
  }
  return "";
};

/** A color and its alpha as tokens.css writes it: `rgba(r, g, b, a)`. */
const rgbaOf = (value: string): { rgb: Rgb; alpha: number } => {
  const m = value.match(/rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)/);
  if (!m) throw new Error(`no rgba in ${value}`);
  return { rgb: [Number(m[1]), Number(m[2]), Number(m[3])], alpha: Number(m[4]) };
};
/** The background of a selector in tokens.css. */
const backgroundOf = (selector: string) => rgbaOf(rules(TOKENS, selector).join(";").match(/background:\s*([^;]+);/)![1]!);
/** A custom property's value in tokens.css. */
const tokenOf = (name: string) => TOKENS.match(new RegExp(`${name}:\\s*([^;]+);`))![1]!;
// The alphas the contrast tests use, read from where they are set, so the tests follow any change.
const CONTEXT_WELL = backgroundOf(".st-glass .st-well");
const BASE_WELL = backgroundOf(".st-well");
const LIVE_WELL = backgroundOf(".st-glass .st-live");
const DOUBT_WASH = rgbaOf(tokenOf("--st-doubt-wash"));
/** The camera panel's navy as glass: the base fill's stops at this alpha. */
const GLASS_ALPHA = rgbaOf(tokenOf("--st-base-glass")).alpha;
/** The base fill's lightest stop, where white has the least contrast. */
const NAVY = rgbOf("#1A2348");
/**
 * The context's glow at its strongest inside the camera panel: at the foot, straight above the ellipse's centre, which
 * sits below the panel. Read from the rule, so the tests follow any change.
 */
const GLOW = (() => {
  const m = rules(TOKENS, ".st-glass").join(";").match(/ellipse [\d.]+% ([\d.]+)% at 50% ([\d.]+)%, var\(--ctx-glow\), transparent ([\d.]+)%/)!;
  const [ry, cy, stop] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return { atFoot: 1 - (cy - 100) / ry / (stop / 100) };
})();
/** What is under text on the camera panel, at its brightest: the glow over the navy, solid or as glass over pure white. */
const cameraUnder = (color: string, where: "solid" | "glass over white"): Rgb => {
  const glow = rgbaOf(lookVars(color)["--ctx-glow"]!);
  const navy = where === "solid" ? NAVY : over(NAVY, GLASS_ALPHA, WHITE);
  return over(glow.rgb, glow.alpha * GLOW.atFoot, navy);
};

// ---------------------------------------------------------------- panels to look at
const DESTINATIONS: Destination[] = ["type", "email", "post", "video"];
const lookOf = (color: string): ContextLook => ({ label: strings.contexts.ai, color, icon: "sparkle" });
const view = (over: Partial<SessionView> = {}): SessionView => ({
  stream: null, videoRef: { current: null }, hands: "watching", handsHint: false, recording: true, signingMs: 7000, totalMs: 30_000, waitingMs: 0, ending: false, canSign: true, live: null, finishing: false, slowTake: false, ...over,
});

function checkState(shaped: Shaped = shapedOf("I can meet on Friday. Please send the forms.", { doubtful: [{ start: 29, end: 43 }] })): SessionState {
  const take = fakeTake();
  const events: SessionEvent[] = [
    { type: "open", after: "check", intent: "type", preset: "email" },
    { type: "handsRose" },
    { type: "takeEnded", take, cut: null },
    { type: "translated", translation: { ...translationOf("meet friday send form"), takeId: take.id } },
    { type: "shaped", shaped, seq: 1 },
  ];
  return events.reduce(reduceSession, initialSession({ preset: "email", noticeSeen: true }));
}

const cameraPanel = (color: string, over: Record<string, unknown> = {}) =>
  createElement(CameraPanel, {
    look: lookOf(color), stage: "signing", intent: "type", after: "type", preset: "prompt", destinations: DESTINATIONS, view: view(),
    onTap: () => {}, onCancel: () => {}, onIntent: () => {}, ...over,
  });

const checkPanel = (color: string, over: Record<string, unknown> = {}) =>
  createElement(CheckPanel, {
    state: checkState(), look: lookOf(color), choices: contextChoices(SHIPPED_CONTEXTS, { style: "message", after: "check", language: "en" }), chosenId: "email", guessedId: "email",
    appName: "Mail", destinations: DESTINATIONS, send: () => {}, onChoose: () => {}, onKeep: () => {}, kept: false, showInAsl: () => {}, ...over,
  });

const rootOf = (container: HTMLElement) => container.firstElementChild as HTMLElement;

describe("contrast", () => {
  test("the glow is still there at the camera panel's foot, and never stronger than .60", () => {
    expect(GLOW.atFoot).toBeGreaterThan(0.2);
    for (const color of PALETTE) expect(rgbaOf(lookVars(color)["--ctx-glow"]!).alpha, color).toBeLessThanOrEqual(0.6);
  });

  test("for every color in PALETTE, text at rgba(255,255,255,.78) on a well over the solid camera panel, where the glow is strongest, reaches 4.5:1", () => {
    for (const color of PALETTE) {
      const well = over(CONTEXT_WELL.rgb, CONTEXT_WELL.alpha, cameraUnder(color, "solid"));
      expect(contrast(over(WHITE, 0.78, well), well), color).toBeGreaterThanOrEqual(4.5);
    }
  });

  test("for every color in PALETTE, text at rgba(255,255,255,.84) on a well over the camera panel's glass on pure white, where the glow is strongest, reaches 4.5:1", () => {
    for (const color of PALETTE) {
      const well = over(CONTEXT_WELL.rgb, CONTEXT_WELL.alpha, cameraUnder(color, "glass over white"));
      expect(contrast(over(WHITE, 0.84, well), well), color).toBeGreaterThanOrEqual(4.5);
    }
  });

  test("English while you sign: for every color in PALETTE, forming words at .78 and the hint at .84 reach 4.5:1 on the live well, over the solid panel and over glass on pure white", () => {
    const forming = rgbaOf(rules(TOKENS, ".st-live-word[data-forming]").join(";").match(/color:\s*([^;]+);/)![1]!);
    expect(forming.alpha).toBe(0.78);
    for (const color of PALETTE) {
      for (const where of ["solid", "glass over white"] as const) {
        const well = over(LIVE_WELL.rgb, LIVE_WELL.alpha, cameraUnder(color, where));
        expect(contrast(over(WHITE, forming.alpha, well), well), `${color} ${where}`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(over(WHITE, 0.84, well), well), `${color} ${where}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  test("with More Contrast on, forming words are full white, on a darker live well", () => {
    const more = media("prefers-contrast: more");
    expect(rules(more, ".st-live-word[data-forming]").join(";")).toMatch(/color:\s*#FFFFFF/);
    const dark = rgbaOf(rules(more, ".st-glass .st-live").join(";").match(/background:\s*([^;]+);/)![1]!);
    expect(dark.alpha).toBeGreaterThan(LIVE_WELL.alpha);
  });

  test("for every color in PALETTE, white 18 px text on the bare glass (navy at .90 over pure white, the glow at its strongest) reaches 3:1", () => {
    for (const color of PALETTE) expect(contrast(WHITE, cameraUnder(color, "glass over white")), color).toBeGreaterThanOrEqual(3);
  });

  test("for every color in PALETTE, white reaches 4.5:1 on buttonFrom and on buttonTo", () => {
    for (const color of PALETTE) {
      const s = shades(color);
      expect(contrast(WHITE, rgbOf(s.buttonFrom)), color).toBeGreaterThanOrEqual(4.5);
      expect(contrast(WHITE, rgbOf(s.buttonTo)), color).toBeGreaterThanOrEqual(4.5);
    }
  });

  test("text at rgba(255,255,255,.78) and #F6C344 on a base well over the base fill's lightest stop #1A2348 each reach 4.5:1", () => {
    const well = over(BASE_WELL.rgb, BASE_WELL.alpha, rgbOf("#1A2348"));
    expect(contrast(over(WHITE, 0.78, well), well)).toBeGreaterThanOrEqual(4.5);
    // The doubtful phrase sits on its own wash, on the well.
    const doubt = rgbOf(tokenOf("--st-doubt"));
    expect(contrast(doubt, over(DOUBT_WASH.rgb, DOUBT_WASH.alpha, well))).toBeGreaterThanOrEqual(4.5);
  });

  test("the unsure mark's yellow is no context's color, nor close to one: yellow marks unsure phrases only", () => {
    const doubt = hsl(rgbOf(tokenOf("--st-doubt")));
    for (const color of PALETTE) expect(hueGap(doubt.h, hsl(rgbOf(vivid(color))).h), color).toBeGreaterThan(15);
  });

  test("white on the app color #4D5FE4 reaches 4.5:1", () => {
    expect(contrast(WHITE, rgbOf("#4D5FE4"))).toBeGreaterThanOrEqual(4.5);
  });
});

describe("the colors", () => {
  test("shade('#E854AC', .8) is '#BA438A' and shade('#F79D5C', .25) is '#3E2717'", () => {
    expect(shade("#E854AC", 0.8)).toBe("#BA438A");
    expect(shade("#F79D5C", 0.25)).toBe("#3E2717");
  });

  test("vivid('#F79D5C') is '#F77619', vivid('#33DCE8') is '#17DAE8', and vivid leaves hue and brightness unchanged", () => {
    expect(vivid("#F79D5C")).toBe("#F77619");
    expect(vivid("#33DCE8")).toBe("#17DAE8");
    for (const color of PALETTE) {
      const [a, b] = [rgbOf(color), rgbOf(vivid(color))];
      expect(hueGap(hsl(a).h, hsl(b).h), color).toBeLessThan(1.5);
      expect(Math.max(...a), color).toBe(Math.max(...b));
    }
  });

  test("for every color in PALETTE, lean(color) is within 24 degrees of the color's hue and has the same lightness and saturation", () => {
    // The lean is the glow: the vivid color turned toward a neighbor.
    for (const color of PALETTE) {
      const base = hsl(rgbOf(vivid(color)));
      const leaned = hsl(rgbOf(shades(color).glow));
      expect(hueGap(base.h, leaned.h), color).toBeLessThanOrEqual(24);
      expect(Math.abs(base.l - leaned.l), color).toBeLessThan(0.01);
      expect(Math.abs(base.s - leaned.s), color).toBeLessThan(0.02);
    }
  });

  test("no gradient in tokens.css or any component joins two different palette colors", () => {
    const palette = PALETTE.flatMap((c) => [c, vivid(c)]).map((c) => c.toLowerCase());
    for (const gradient of TOKENS.match(/(?:linear|radial)-gradient\([^;]*\)/g) ?? []) {
      for (const c of palette) expect(gradient.toLowerCase(), gradient).not.toContain(c);
    }
    for (const file of componentFiles()) expect(fs.readFileSync(file, "utf8"), file).not.toMatch(/gradient\(/);
    // The context's properties are all one color, in its own shades: never far from its hue.
    for (const color of PALETTE) {
      const hue = hsl(rgbOf(vivid(color))).h;
      for (const [name, value] of Object.entries(lookVars(color))) {
        const rgb = parseColor(value)!;
        if (Math.max(...rgb) < 40) continue; // too dark for its hue to be read
        expect(hueGap(hue, hsl(rgb).h), `${color} ${name}`).toBeLessThanOrEqual(26);
      }
    }
  });
});

describe("tokens.css", () => {
  test("the camera panel's glass is the base fill's navy at .90 with the context's glow, and nothing else of the context", () => {
    const [glass] = rules(TOKENS, ".st-glass");
    expect(glass).toContain("var(--st-base-glass)");
    expect(glass).toContain("var(--ctx-glow)");
    expect([...glass!.matchAll(/var\((--ctx-[a-z-]+)\)/g)].map((m) => m[1])).toEqual(["--ctx-glow"]);
    // The base fill's stops, each at GLASS_ALPHA.
    const stops = [...tokenOf("--st-base-glass").matchAll(/rgba\((\d+), (\d+), (\d+), ([\d.]+)\)/g)];
    expect(stops.map((m) => `#${[m[1], m[2], m[3]].map((v) => Number(v).toString(16).padStart(2, "0").toUpperCase()).join("")}`)).toEqual(
      [...tokenOf("--st-base-fill").matchAll(/#[0-9A-F]{6}/g)].map((m) => m[0]),
    );
    for (const m of stops) expect(Number(m[4])).toBe(GLASS_ALPHA);
  });

  test("on the camera panel the chip is drawn as on the base fill: no glass rule of its own", () => {
    expect(rules(TOKENS, ".st-glass .st-chip")).toEqual([]);
  });

  test("data-glass='off' removes backdrop-filter and uses the solid fill", () => {
    const [off] = rules(TOKENS, '.st-glass[data-glass="off"]');
    expect(off).toMatch(/(?<!-)backdrop-filter:\s*none/);
    expect(off).toContain("var(--st-base-fill)");
    expect(off).toContain("var(--ctx-glow)");
    const { container } = render(cameraPanel("#E854AC", { glass: "off" }));
    expect(rootOf(container).dataset.glass).toBe("off");
  });

  test("tokens.css sets the solid fill under prefers-reduced-transparency", () => {
    const block = media("prefers-reduced-transparency: reduce");
    expect(block).toContain("var(--st-base-fill)");
    expect(block).toMatch(/(?<!-)backdrop-filter:\s*none/);
  });

  test("tokens.css turns off animation and transition under prefers-reduced-motion", () => {
    const block = media("prefers-reduced-motion: reduce");
    expect(block).toContain("animation: none !important");
    expect(block).toContain("transition: none !important");
    expect(block).toContain(".st-root *");
  });

  test("only 'breathe' and 'soft' are declared with an infinite count", () => {
    const infinite = TOKENS.split(/\r?\n/).filter((line) => /\binfinite\b/.test(line));
    expect(infinite.map((line) => line.match(/st-[a-z]+/)?.[0]).sort()).toEqual(["st-breathe", "st-soft"]);
    for (const file of componentFiles()) expect(fs.readFileSync(file, "utf8"), file).not.toMatch(/\binfinite\b|animate-/);
  });

  // With either line ending: a checkout on Windows may have CRLF.
  for (const [ending, css] of [["LF", TOKENS], ["CRLF", TOKENS.replace(/\r?\n/g, "\r\n")]] as const) {
    test(`the camera-on dot stays clearly lit: white, never under .8, with a soft ring that does the breathing (${ending})`, () => {
      const block = css.slice(css.indexOf("@keyframes st-soft"));
      const end = /\}\r?\n\}/.exec(block);
      const body = block.slice(0, end ? end.index + end[0].length : 0);
      const opacities = [...body.matchAll(/opacity:\s*([\d.]+)/g)].map((m) => Number(m[1]));
      expect(Math.min(1, ...opacities)).toBeGreaterThanOrEqual(0.8);
      expect(body).toMatch(/box-shadow/);
      expect(rules(css, ".st-dot").join(";")).toMatch(/background:\s*#FFFFFF/);
    });
  }

  test("no duration in MOTION other than breatheMs is over 400", () => {
    for (const [key, value] of Object.entries(MOTION)) if (typeof value === "number" && key !== "breatheMs") expect(value, key).toBeLessThanOrEqual(400);
    // tokens.css carries the same numbers.
    expect(TOKENS).toContain(`--st-rise: ${MOTION.riseMs}ms`);
    expect(TOKENS).toContain(`--st-fade: ${MOTION.fadeMs}ms`);
    expect(TOKENS).toContain(`--st-press: ${MOTION.pressMs}ms`);
    expect(TOKENS).toContain(`--st-tick: ${MOTION.tickMs}ms`);
    expect(TOKENS).toContain(`--st-breathe: ${MOTION.breatheMs}ms`);
    const numbers = (text: string) => text.match(/cubic-bezier\(([^)]*)\)/)![1]!.split(",").map(Number);
    expect(numbers(TOKENS.slice(TOKENS.indexOf("--st-ease")))).toEqual(numbers(MOTION.ease));
  });

  test("no component file contains a hex color or a font-family; they come from tokens", () => {
    for (const file of componentFiles()) {
      const text = fs.readFileSync(file, "utf8");
      expect(text, file).not.toMatch(/#[0-9a-f]{3,8}\b/i);
      expect(text, file).not.toMatch(/font-family|fontFamily/);
    }
  });

  test("the check panel, the note and the settings window declare no backdrop-filter", () => {
    // Only the glass rules blur what is behind.
    const blurring = [...TOKENS.matchAll(/([^{}]+)\{[^}]*(?<!-)backdrop-filter:\s*blur/g)].map((m) => m[1]!.trim());
    expect(blurring.every((selector) => selector.endsWith(".st-glass")), blurring.join(" | ")).toBe(true);
    for (const file of componentFiles()) expect(fs.readFileSync(file, "utf8"), file).not.toMatch(/backdrop/);
    const { container } = render(checkPanel("#33DCE8"));
    expect(container.querySelector(".st-glass")).toBeNull();
  });

  test("Inter is shipped with the app, with its license beside it, and fetched from nowhere", () => {
    const urls = [...TOKENS.matchAll(/url\("([^"]+)"\)/g)].map((m) => m[1]!);
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      expect(url).not.toMatch(/^https?:/);
      expect(fs.existsSync(path.join(HERE, url)), url).toBe(true);
    }
    expect(fs.existsSync(path.join(HERE, "../../../assets/inter/LICENSE"))).toBe(true);
  });
});

describe("icons", () => {
  test("every icon component renders with #FFFFFF and takes no color prop", () => {
    for (const name of ICON_NAMES) {
      const { container } = render(createElement(Icon, { name, color: "#FF0000" } as never));
      const svg = container.querySelector("svg")!;
      const paints = [svg.getAttribute("fill"), svg.getAttribute("stroke")].filter((p) => p !== "none");
      expect(paints, name).toEqual(["#FFFFFF"]);
      expect(container.innerHTML, name).not.toContain("FF0000");
      expect(svg.getAttribute("aria-hidden"), name).toBe("true");
      cleanup();
    }
  });

  test("every button in the panels renders an icon and a text label", () => {
    const panels = [
      cameraPanel("#E854AC", { stage: "camera" }),
      cameraPanel("#E854AC"),
      checkPanel("#33DCE8"),
      createElement(Notice, { onAccept: () => {}, onCancel: () => {} }),
      createElement(ErrorCard, { code: "timeout", canRetry: true, canGoBack: false, send: () => {} }),
      createElement(ErrorCard, { code: "camera_busy", canRetry: false, canGoBack: false, send: () => {} }),
    ];
    for (const panel of panels) {
      const { container } = render(panel);
      // Open the toggles, so the buttons inside them are checked too.
      for (const name of [strings.check.whatChanged, strings.check.chip(strings.contexts.ai)]) {
        const toggle = screen.queryByRole("button", { name });
        if (toggle) fireEvent.click(toggle);
      }
      const buttons = [...container.querySelectorAll("button")];
      expect(buttons.length).toBeGreaterThan(0);
      for (const b of buttons) {
        const visible = [...b.childNodes].map((node) => (node instanceof HTMLElement && node.classList.contains("sr-only") ? "" : node.textContent ?? "")).join("").trim();
        expect(b.querySelector("svg"), b.outerHTML).not.toBeNull();
        expect(visible, b.outerHTML).not.toBe("");
      }
      cleanup();
    }
  });
});

describe("where the context's color goes", () => {
  test("the check panel has one context chip and no style buttons", () => {
    const { container } = render(checkPanel("#33DCE8"));
    expect(container.querySelectorAll("[data-chip]")).toHaveLength(1);
    for (const style of ["Message", "Prompt", "Exact", "Polished", "Casual"]) expect(screen.queryByRole("button", { name: style })).toBeNull();
  });

  test("the camera panel's glow, lit edge and main button come from shades() of the given context's color, and change when the context changes; its fill does not", () => {
    const { container, rerender } = render(cameraPanel("#E854AC"));
    const root = rootOf(container);
    expect(root.classList.contains("st-glass")).toBe(true);
    const read = (name: string) => root.style.getPropertyValue(name);
    const ai = shades("#E854AC");
    expect(read("--ctx-button-from")).toBe(ai.buttonFrom);
    expect(read("--ctx-button-to")).toBe(ai.buttonTo);
    expect(read("--ctx-glow")).toBe(lookVars("#E854AC")["--ctx-glow"]);
    expect(read("--ctx-edge")).toBe(lookVars("#E854AC")["--ctx-edge"]);
    expect(root.querySelector(".st-main")).not.toBeNull();
    rerender(cameraPanel("#580CDF"));
    const chat = shades("#580CDF");
    expect(read("--ctx-button-from")).toBe(chat.buttonFrom);
    expect(read("--ctx-glow")).toBe(lookVars("#580CDF")["--ctx-glow"]);
    // The camera before its first picture is navy too.
    expect(rules(TOKENS, ".st-camera").join(";")).toMatch(/background:\s*var\(--st-camera\)/);
    expect(Object.keys(lookVars("#580CDF"))).not.toContain("--ctx-camera");
  });

  test("the check panel, the note and the settings window use the base fill for every context", () => {
    // The note and the settings window are built in later tasks; the check panel, the notice and errors are here.
    for (const color of [...PALETTE, FALLBACK_LOOK.color]) {
      for (const panel of [checkPanel(color), createElement(Notice, { onAccept: () => {}, onCancel: () => {} }), createElement(ErrorCard, { code: "network", canRetry: true, canGoBack: false, send: () => {} })]) {
        const { container } = render(panel);
        const root = rootOf(container);
        expect(root.classList.contains("st-base"), color).toBe(true);
        expect(root.classList.contains("st-glass"), color).toBe(false);
        expect(root.getAttribute("style") ?? "", color).not.toContain("--ctx");
        cleanup();
      }
    }
  });

  test("on the check panel only the context chip and the main button change when the context changes", () => {
    const html = (color: string) => {
      const { container } = render(checkPanel(color));
      const colored = [...container.querySelectorAll("[style]")];
      for (const el of colored) expect(el.closest("[data-chip], .st-main"), el.outerHTML).not.toBeNull();
      const clone = container.cloneNode(true) as HTMLElement;
      for (const el of clone.querySelectorAll("[style]")) el.removeAttribute("style");
      cleanup();
      return clone.innerHTML.replace(/_r_\w+_/g, "id");
    };
    expect(html("#E854AC")).toBe(html("#580CDF"));
  });

  test("in the contexts list, the selected card and only the selected card is filled with its color", () => {
    render(checkPanel("#33DCE8"));
    fireEvent.click(screen.getByRole("button", { name: strings.check.chip(strings.contexts.ai) }));
    const cards = screen.getAllByRole("radio");
    expect(cards).toHaveLength(SHIPPED_CONTEXTS.length + 1);
    expect(cards.filter((c) => c.getAttribute("aria-checked") === "true").map((c) => c.textContent)).toEqual([expect.stringContaining(strings.contexts.email)]);
    const [selected] = rules(TOKENS, '.st-card[aria-checked="true"]');
    expect(selected).toContain("linear-gradient(90deg, var(--ctx-card-from), var(--ctx-card-to))");
    const [card] = rules(TOKENS, ".st-card");
    expect(card).toContain("background: rgba(255, 255, 255, 0.05)");
    // Each card carries its own color, for its edge and, when selected, its fill.
    for (const c of cards) expect(c.getAttribute("style")).toContain("--ctx-card-from");
  });
});

test("the camera's last picture is dimmed by its own rule, so with reduced motion it is dim at once; its fade is an animation", () => {
  const held = rules(TOKENS, ".st-still[data-held]").join(";");
  expect(held).toMatch(/filter:\s*brightness\(0?\.\d+\)/);
  expect(held).toMatch(/animation:\s*st-dim/);
});

// Reserving three lines' room kept from the start left a wide empty band under the image for a short sentence.
test("the English while signing is as tall as its lines, one at the least and three at the most (two on a short window)", () => {
  const all = rules(TOKENS, ".st-live-lines");
  expect(all.length).toBe(2);
  for (const r of all) expect(r).not.toMatch(/(^|[;\s])height:/);
  expect(all[0]).toMatch(/min-height:\s*1\.4em/);
  expect(all[0]).toMatch(/max-height:\s*calc\(3 \* 1\.4em\)/);
  expect(all[1]).toMatch(/max-height:\s*calc\(2 \* 1\.4em\)/);
  // The desktop panel's own rules (short is the screen's, not the window's) say the same.
  const panel = fs.readFileSync(path.join(HERE, "../../../../../apps/desktop/src/renderer/panel/panel.css"), "utf8");
  expect(rules(panel, "html:not([data-short]) .st-live-lines").join(";")).toMatch(/^\s*max-height:\s*calc\(3 \* 1\.4em\);\s*$/);
  expect(rules(panel, "html[data-short] .st-live-lines").join(";")).toMatch(/^\s*max-height:\s*calc\(2 \* 1\.4em\);\s*$/);
  expect(TOKENS).not.toContain(".st-you");
});

describe("focus rings", () => {
  test("a title the app moves focus to shows no ring: a heading is not a control", () => {
    expect(TOKENS).toMatch(/\.st-root h2\[tabindex="-1"\]:focus(-visible)?,?[^{]*\{[^}]*outline:\s*none/);
  });

  test("controls keep their rings, the chips moved by arrow keys too (tabindex -1 on a button is a control)", () => {
    expect(TOKENS).toMatch(/\.st-root :focus-visible\s*\{[^}]*outline:\s*2px solid #FFFFFF/);
    expect(TOKENS).not.toMatch(/\.st-root \[tabindex="-1"\]:focus/);
  });

  test("the clipboard mark is neutral: not the done color", () => {
    const rule = /\.st-clipboard-mark circle\s*\{([^}]*)\}/.exec(TOKENS)?.[1] ?? "";
    expect(rule).toMatch(/fill:/);
    expect(rule).not.toMatch(/--st-done/);
  });
});

