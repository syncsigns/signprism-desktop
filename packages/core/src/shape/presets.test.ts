import { describe, expect, test } from "vitest";
import { strings } from "../copy/strings";
import type { Context, ContextSettings } from "../types";
import { BTN, contextFor, contextLook, FALLBACK_LOOK, LEAN, PALETTE, paletteColorOf, SHIPPED_CONTEXTS, shade, shades, tint, vivid } from "./presets";

const FALLBACK: ContextSettings = { style: "message", after: "type", language: "en" };

describe("contexts", () => {
  test("shipped in order: AI tools, Chat, Email", () => {
    expect(SHIPPED_CONTEXTS.map((c) => c.id)).toEqual(["ai", "chat", "email"]);
    expect(SHIPPED_CONTEXTS.map((c) => c.label)).toEqual([strings.contexts.ai, strings.contexts.chat, strings.contexts.email]);
    expect(SHIPPED_CONTEXTS.map((c) => [c.color, c.icon])).toEqual([
      ["#F79D5C", "sparkle"],
      ["#580CDF", "chat"],
      ["#33DCE8", "mail"],
    ]);
  });

  test("contextFor: Slack is message and type; Mail is email and checkWhenUnsure; Claude, 'WindowsTerminal.exe' and Cursor are prompt and type", () => {
    expect(contextFor("Slack", SHIPPED_CONTEXTS, FALLBACK)).toEqual({ style: "message", after: "type", language: "en" });
    expect(contextFor("Mail", SHIPPED_CONTEXTS, FALLBACK)).toEqual({ style: "email", after: "checkWhenUnsure", language: "en" });
    for (const app of ["Claude", "WindowsTerminal.exe", "Cursor"]) {
      expect(contextFor(app, SHIPPED_CONTEXTS, FALLBACK), app).toEqual({ style: "prompt", after: "type", language: "en" });
    }
  });

  // The active app helper can return "Grok Build" instead of "Grok".
  test("contextFor: Grok and Grok Build are prompt and type, as the other AI tools", () => {
    for (const app of ["Grok", "Grok Build"]) {
      expect(contextFor(app, SHIPPED_CONTEXTS, FALLBACK), app).toEqual({ style: "prompt", after: "type", language: "en" });
    }
  });

  test("matching ignores case and a trailing .exe", () => {
    expect(contextFor("slack.EXE", SHIPPED_CONTEXTS, FALLBACK).style).toBe("message");
    expect(contextFor("OUTLOOK.exe", SHIPPED_CONTEXTS, FALLBACK).style).toBe("email");
    expect(contextFor("Windows Terminal", SHIPPED_CONTEXTS, FALLBACK).style).toBe("prompt");
  });

  test("the names the systems give: a trailing .app is ignored, and Windows' process names are known", () => {
    const style = (app: string) => contextFor(app, SHIPPED_CONTEXTS, FALLBACK).style;
    for (const app of ["Microsoft Outlook", "olk.exe", "Mail.app", "Spark Desktop", "OUTLOOK.EXE"]) expect(style(app), app).toBe("email");
    for (const app of ["Telegram Desktop", "ms-teams.exe", "Slack.app"]) expect(style(app), app).toBe("message");
    for (const app of ["cmd.exe", "pwsh.exe", "Code - Insiders", "Visual Studio Code.app"]) expect(style(app), app).toBe("prompt");
  });

  test("an unknown app and a null name get the fallback", () => {
    const fallback: ContextSettings = { style: "exact", after: "check", language: "en" };
    expect(contextFor("Photoshop", SHIPPED_CONTEXTS, fallback)).toBe(fallback);
    expect(contextFor(null, SHIPPED_CONTEXTS, fallback)).toBe(fallback);
    expect(contextFor("", SHIPPED_CONTEXTS, fallback)).toBe(fallback);
  });

  test("an app a person moved to another context gets that context's settings", () => {
    const moved: Context[] = SHIPPED_CONTEXTS.map((c) =>
      c.id === "chat" ? { ...c, apps: c.apps.filter((a) => a !== "Slack") } : c.id === "email" ? { ...c, apps: [...c.apps, "Slack"] } : c,
    );
    expect(contextFor("Slack", moved, FALLBACK)).toEqual({ style: "email", after: "checkWhenUnsure", language: "en" });
    const own: Context = { id: "notes", label: "Notes", apps: ["Notion"], settings: { style: "exact", after: "check", language: "en" }, color: "#580CDF", icon: "doc" };
    expect(contextFor("notion", [...SHIPPED_CONTEXTS, own], FALLBACK)).toEqual({ style: "exact", after: "check", language: "en" });
  });

  test("contextLook gives the matching context's label, color and icon, else the fallback's", () => {
    expect(contextLook("Mail", SHIPPED_CONTEXTS)).toEqual({ label: strings.contexts.email, color: "#33DCE8", icon: "mail" });
    expect(contextLook("Finder", SHIPPED_CONTEXTS)).toEqual(FALLBACK_LOOK);
    expect(contextLook(null, SHIPPED_CONTEXTS)).toEqual({ label: strings.contexts.fallback, color: "#E854AC", icon: "cursor" });
  });

  test("every shipped and fallback color is from the palette", () => {
    for (const c of [...SHIPPED_CONTEXTS.map((x) => x.color), FALLBACK_LOOK.color]) expect(PALETTE).toContain(c);
  });
});

describe("colors", () => {
  test("the palette is the prism's pink, cyan and orange and violet for Chat, and nothing else; no yellow", () => {
    expect(PALETTE).toEqual(["#E854AC", "#580CDF", "#33DCE8", "#F79D5C"]);
    for (const table of [BTN, LEAN]) expect(Object.keys(table).sort()).toEqual([...PALETTE].sort());
  });

  test("a saved color from before becomes the palette color that took its place; violet stays violet", () => {
    const before: Record<string, string> = {
      "#CF2AE1": "#E854AC", "#D434AD": "#E854AC",
      "#65C466": "#580CDF",
      "#F6C344": "#F79D5C", "#FAC231": "#F79D5C",
      "#4CABE2": "#33DCE8", "#5ABBBF": "#33DCE8",
    };
    for (const [old, now] of Object.entries(before)) {
      expect(paletteColorOf(old), old).toBe(now);
      expect(paletteColorOf(old.toLowerCase()), old).toBe(now);
    }
  });

  test("a palette color stays as it is, in either case; any other color becomes the first, so shades() never throws", () => {
    for (const color of PALETTE) {
      expect(paletteColorOf(color)).toBe(color);
      expect(paletteColorOf(color.toLowerCase())).toBe(color);
    }
    expect(paletteColorOf("#123456")).toBe(PALETTE[0]);
    expect(() => shades(paletteColorOf("#123456"))).not.toThrow();
  });

  test("shade multiplies and rounds; tint moves toward white", () => {
    expect(shade("#E854AC", 0.1)).toBe("#170811");
    expect(shade("#808080", 1.5)).toBe("#C0C0C0");
    expect(tint("#000000", 0.5)).toBe("#808080");
    expect(tint("#E854AC", 0.22)).toBe("#ED7ABE");
  });

  test("vivid raises the light colors' saturation to .90 and leaves pink and violet", () => {
    expect(["#33DCE8", "#F79D5C"].map(vivid)).toEqual(["#17DAE8", "#F77619"]);
    expect(["#E854AC", "#580CDF"].map(vivid)).toEqual(["#E854AC", "#580CDF"]);
  });

  // Expected shades for each accent color.
  const RECIPE: Record<string, [glow: string, tileFrom: string, tileTo: string, buttonFrom: string, buttonTo: string]> = {
    "#E854AC": ["#E854C5", "#ED7ABE", "#BA438A", "#C34790", "#90346B"],
    "#580CDF": ["#820CDF", "#7D41E6", "#460AB2", "#580CDF", "#4109A5"],
    "#33DCE8": ["#17B0E8", "#4AE2ED", "#12AEBA", "#0E838B", "#0A6167"],
    "#F79D5C": ["#F75819", "#F9944C", "#C65E14", "#BC5A13", "#8B420E"],
  };

  test.each(Object.entries(RECIPE))("shades(%s) matches recipe.py", (color, [glow, tileFrom, tileTo, buttonFrom, buttonTo]) => {
    expect(shades(color)).toEqual({ glow, tileFrom, tileTo, buttonFrom, buttonTo });
  });

  test("shades refuses a color outside the palette", () => {
    expect(() => shades("#123456")).toThrow();
  });
});
