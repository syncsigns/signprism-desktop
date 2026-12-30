import { strings } from "../copy/strings";
import type { Context, ContextIcon, ContextSettings } from "../types";

// Contexts group apps by writing style and use a color accent on the navy panels.

/**
 * Four colors, and nothing else: the prism's pink, cyan and orange, and violet for Chat. Yellow is not
 * a context color: it marks unsure phrases only (`--st-doubt`).
 */
export const PALETTE = ["#E854AC", "#580CDF", "#33DCE8", "#F79D5C"] as const;
export type PaletteColor = (typeof PALETTE)[number];

/**
 * Map legacy context colors to their current equivalents. Violet is already in the palette.
 */
const BEFORE_PRISM: Record<string, PaletteColor> = {
  "#CF2AE1": "#E854AC", "#D434AD": "#E854AC",
  "#65C466": "#580CDF",
  "#F6C344": "#F79D5C", "#FAC231": "#F79D5C",
  "#4CABE2": "#33DCE8", "#5ABBBF": "#33DCE8",
};

/**
 * A saved context's color as a palette color: a palette color as it is, one of the seven from before the prism as
 * the color that took its place, and anything else as the first, so a settings file never fails to draw.
 */
export function paletteColorOf(hex: string): PaletteColor {
  const upper = hex.toUpperCase();
  return PALETTE.find((p) => p === upper) ?? BEFORE_PRISM[upper] ?? PALETTE[0];
}

/**
 * Terminals and code editors sit with AI tools: signing into one is almost always a prompt. `exact` stays a
 * style a person can choose.
 */
export const SHIPPED_CONTEXTS: Context[] = [
  {
    id: "ai",
    label: strings.contexts.ai,
    apps: [
      "Claude", "ChatGPT", "Copilot", "Gemini", "Perplexity", "Grok", "Grok Build",
      "Terminal", "iTerm2", "Warp", "Ghostty", "Windows Terminal", "PowerShell", "pwsh", "Command Prompt", "cmd",
      "Code", "Code - Insiders", "Visual Studio Code", "Cursor", "Zed", "Xcode",
    ],
    settings: { style: "prompt", after: "type", language: "en" },
    color: "#F79D5C",
    icon: "sparkle",
  },
  {
    id: "chat",
    label: strings.contexts.chat,
    apps: ["Slack", "Discord", "Messages", "WhatsApp", "Telegram", "Telegram Desktop", "Signal", "Microsoft Teams", "ms-teams"],
    settings: { style: "message", after: "type", language: "en" },
    color: "#580CDF",
    icon: "chat",
  },
  {
    id: "email",
    label: strings.contexts.email,
    apps: ["Mail", "Outlook", "Microsoft Outlook", "olk", "Spark", "Spark Desktop", "Thunderbird", "Superhuman"],
    settings: { style: "email", after: "checkWhenUnsure", language: "en" },
    color: "#33DCE8",
    icon: "mail",
  },
];

export interface ContextLook {
  label: string;
  color: string;
  icon: ContextIcon;
}

/** How "General" looks: every app that no context lists. */
export const FALLBACK_LOOK: ContextLook = { label: strings.contexts.fallback, color: "#E854AC", icon: "cursor" };

/** An app's name as it is compared: case and a trailing ".exe" or ".app" do not count, nor do spaces (WindowsTerminal.exe). */
export const appKey = (name: string) => name.trim().toLowerCase().replace(/\.(?:exe|app)$/, "").replace(/\s+/g, "");

function contextOf(appName: string | null, contexts: Context[]): Context | undefined {
  if (!appName?.trim()) return undefined;
  const key = appKey(appName);
  return contexts.find((context) => context.apps.some((app) => appKey(app) === key));
}

/** The settings of the first context that lists the app, else `fallback`. A null name gives `fallback`. */
export function contextFor(appName: string | null, contexts: Context[], fallback: ContextSettings): ContextSettings {
  return contextOf(appName, contexts)?.settings ?? fallback;
}

/** What the panel draws with for the app: its context's label, color and icon, or the fallback's. */
export function contextLook(appName: string | null, contexts: Context[]): ContextLook {
  const context = contextOf(appName, contexts);
  return context ? { label: context.label, color: context.color, icon: context.icon } : FALLBACK_LOOK;
}

// ---------------------------------------------------------------- colors

/** The brightest main-button shade at which white text reaches 4.5:1. */
export const BTN: Record<PaletteColor, number> = { "#E854AC": 0.84, "#580CDF": 1, "#33DCE8": 0.6, "#F79D5C": 0.76 };
/** Degrees of hue the glow leans toward a neighbor. */
export const LEAN: Record<PaletteColor, number> = { "#E854AC": -10, "#580CDF": 12, "#33DCE8": 12, "#F79D5C": -8 };
/** The light colors: everything is derived from `vivid(color)` for them, for more contrast. */
const LIGHT: readonly string[] = ["#33DCE8", "#F79D5C"];

type Rgb = [number, number, number];

const rgbOf = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
const hexOf = (rgb: Rgb) => `#${rgb.map((v) => v.toString(16).padStart(2, "0").toUpperCase()).join("")}`;

/** Python's round(): halves go to the even neighbor. The recipe is Python, and its values are the reference. */
function round(x: number): number {
  const floor = Math.floor(x);
  const diff = x - floor;
  if (diff > 0.5) return floor + 1;
  if (diff < 0.5) return floor;
  return floor % 2 === 0 ? floor : floor + 1;
}

/** Python's float `x % 1.0`, which is never negative. */
const mod1 = (x: number) => {
  const m = x % 1;
  return m < 0 ? m + 1 : m;
};

// Python's colorsys, line for line, so the floats (and the rounding) come out the same.
function rgbToHls(r: number, g: number, b: number): Rgb {
  const maxc = Math.max(r, g, b);
  const minc = Math.min(r, g, b);
  const sumc = maxc + minc;
  const rangec = maxc - minc;
  const l = sumc / 2;
  if (minc === maxc) return [0, l, 0];
  const s = l <= 0.5 ? rangec / sumc : rangec / (2 - maxc - minc);
  const rc = (maxc - r) / rangec;
  const gc = (maxc - g) / rangec;
  const bc = (maxc - b) / rangec;
  const h = r === maxc ? bc - gc : g === maxc ? 2 + rc - bc : 4 + gc - rc;
  return [mod1(h / 6), l, s];
}

function hlsToRgb(h: number, l: number, s: number): Rgb {
  if (s === 0) return [l, l, l];
  const m2 = l <= 0.5 ? l * (1 + s) : l + s - l * s;
  const m1 = 2 * l - m2;
  const v = (hue: number) => {
    hue = mod1(hue);
    if (hue < 1 / 6) return m1 + (m2 - m1) * hue * 6;
    if (hue < 0.5) return m2;
    if (hue < 2 / 3) return m1 + (m2 - m1) * (2 / 3 - hue) * 6;
    return m1;
  };
  return [v(h + 1 / 3), v(h), v(h - 1 / 3)];
}

function rgbToHsv(r: number, g: number, b: number): Rgb {
  const maxc = Math.max(r, g, b);
  const minc = Math.min(r, g, b);
  const rangec = maxc - minc;
  if (minc === maxc) return [0, 0, maxc];
  const s = rangec / maxc;
  const rc = (maxc - r) / rangec;
  const gc = (maxc - g) / rangec;
  const bc = (maxc - b) / rangec;
  const h = r === maxc ? bc - gc : g === maxc ? 2 + rc - bc : 4 + gc - rc;
  return [mod1(h / 6), s, maxc];
}

function hsvToRgb(h: number, s: number, v: number): Rgb {
  if (s === 0) return [v, v, v];
  const i = Math.trunc(h * 6);
  const f = h * 6 - i;
  const p = v * (1 - s);
  const q = v * (1 - s * f);
  const t = v * (1 - s * (1 - f));
  switch (i % 6) {
    case 0: return [v, t, p];
    case 1: return [q, v, p];
    case 2: return [p, v, t];
    case 3: return [p, q, v];
    case 4: return [t, p, v];
    default: return [v, p, q];
  }
}

const to255 = (c: Rgb): Rgb => c.map((x) => round(x * 255)) as Rgb;
const unit = (c: Rgb): Rgb => c.map((x) => x / 255) as Rgb;

/** Each of red, green and blue multiplied by `f`, rounded, at most 255. */
export function shade(hex: string, f: number): string {
  return hexOf(rgbOf(hex).map((v) => Math.min(255, round(v * f))) as Rgb);
}

/** Each of red, green and blue moved toward 255 by `a`. */
export function tint(hex: string, a: number): string {
  return hexOf(rgbOf(hex).map((v) => round(v + (255 - v) * a)) as Rgb);
}

/** The hue turned by `degrees`, keeping lightness and saturation. */
function turn(hex: string, degrees: number): string {
  const [h, l, s] = rgbToHls(...unit(rgbOf(hex)));
  return hexOf(to255(hlsToRgb(mod1(h + degrees / 360), l, s)));
}

/** For the two light colors: the same hue and brightness with saturation (HSV) raised to .90. The rest as given. */
export function vivid(hex: string): string {
  if (!LIGHT.includes(hex)) return hex;
  const [h, s, v] = rgbToHsv(...unit(rgbOf(hex)));
  return hexOf(to255(hsvToRgb(h, Math.max(s, 0.9), v)));
}

export interface Shades {
  /** Rises from the camera panel's foot, at .60. */
  glow: string;
  tileFrom: string;
  tileTo: string;
  buttonFrom: string;
  buttonTo: string;
}

const isPalette = (hex: string): hex is PaletteColor => (PALETTE as readonly string[]).includes(hex);

/**
 * One context color in shades of itself, for its accents: the camera panel's glow, the chip's tile and the main
 * button. The panels themselves are navy in every context. No gradient ever joins two palette colors.
 */
export function shades(color: string): Shades {
  if (!isPalette(color)) throw new Error("shades() takes a palette color");
  const base = vivid(color);
  const button = BTN[color];
  return {
    glow: turn(base, LEAN[color]),
    tileFrom: tint(base, 0.22),
    tileTo: shade(base, 0.8),
    buttonFrom: shade(base, button),
    buttonTo: shade(base, button * 0.74),
  };
}
