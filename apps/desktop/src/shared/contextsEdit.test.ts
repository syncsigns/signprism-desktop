import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { contextFor, learn, SHIPPED_CONTEXTS } from "@signtype/core";
import { createSettingsStore } from "../main/settingsStore";
import { addApp, addContext, addName, FALLBACK_ID, moveApp, removeApp, removeContext, removeEntry, removeName, renameContext, setContextLanguage, setContextSettings } from "./contextsEdit";
import { LIMITS } from "./limits";

const shipped = () => structuredClone(SHIPPED_CONTEXTS);
const fallback = { style: "message", after: "type", language: "en" } as const;

describe("the contexts editor", () => {
  test("moving an app to another context changes what contextFor returns for it, and survives a restart", () => {
    const dir = mkdtempSync(join(tmpdir(), "signtype-contexts-"));
    try {
      const file = join(dir, "settings.json");
      const store = createSettingsStore(file, "darwin");
      expect(contextFor("Slack", store.load().contexts, store.load().fallback).style).toBe("message");
      store.save({ contexts: moveApp(store.load().contexts, "Slack", "email") });
      const again = createSettingsStore(file, "darwin").load();
      expect(contextFor("Slack", again.contexts, again.fallback)).toEqual({ style: "email", after: "checkWhenUnsure", language: "en" });
      expect(again.contexts.find((c) => c.id === "chat")!.apps).not.toContain("Slack");
      // To General: out of every context.
      const out = moveApp(again.contexts, "Slack", FALLBACK_ID);
      expect(contextFor("Slack", out, fallback)).toEqual(fallback);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("the fallback context cannot be removed", () => {
    const contexts = shipped();
    expect(removeContext(contexts, FALLBACK_ID)).toBe(contexts);
    expect(removeContext(contexts, "chat").map((c) => c.id)).toEqual(["ai", "email"]);
  });

  test("a new context takes the palette color used least and an icon not yet in use, a name, and a unique id; none past the limit", () => {
    const made = addContext(shipped(), "New context")!;
    const added = made.at(-1)!;
    expect(added).toMatchObject({ label: "New context", apps: [], settings: { style: "message", after: "type", language: "en" } });
    // The four are each used once (General has pink): the first in the palette's order, then the next.
    expect(added.color).toBe("#E854AC");
    expect(addContext(made, "Another")!.at(-1)!.color).toBe("#580CDF");
    // A color no context uses is taken first, but never General's while another is free.
    expect(addContext(shipped().filter((c) => c.id !== "email"), "x")!.at(-1)!.color).toBe("#33DCE8");
    expect(addContext([], "x")!.at(-1)!.color).toBe("#580CDF");
    expect(["sparkle", "chat", "mail", "cursor"]).not.toContain(added.icon);
    expect(new Set(made.map((c) => c.id)).size).toBe(made.length);
    const two = addContext(made, "New context")!;
    expect(two.at(-1)!.id).not.toBe(added.id);
    let full = shipped();
    while (full.length < LIMITS.contexts) full = addContext(full, "x")!;
    expect(addContext(full, "x")).toBeNull();
  });

  test("a name is trimmed and kept within its limit; a blank one changes nothing", () => {
    const contexts = shipped();
    expect(renameContext(contexts, "chat", "  Team  ").find((c) => c.id === "chat")!.label).toBe("Team");
    expect(renameContext(contexts, "chat", "   ")).toBe(contexts);
    expect(renameContext(contexts, "chat", "x".repeat(80)).find((c) => c.id === "chat")!.label).toHaveLength(LIMITS.label);
  });

  test("style and After signing change for a context, or for General", () => {
    const changed = setContextSettings({ contexts: shipped(), fallback }, "email", { after: "check" });
    expect(changed.contexts.find((c) => c.id === "email")!.settings).toEqual({ style: "email", after: "check", language: "en" });
    expect(setContextSettings({ contexts: shipped(), fallback }, FALLBACK_ID, { style: "exact" }).fallback).toEqual({ style: "exact", after: "type", language: "en" });
  });

  test("an app typed in is trimmed, kept in one context only, and refused blank or past the limits", () => {
    const contexts = addApp(shipped(), "email", "  Slack ")!;
    expect(contexts.find((c) => c.id === "email")!.apps).toContain("Slack");
    expect(contexts.find((c) => c.id === "chat")!.apps).not.toContain("Slack");
    expect(addApp(shipped(), "email", "   ")).toBeNull();
    expect(addApp(shipped(), "email", "x".repeat(LIMITS.app + 1))).toBeNull();
    expect(removeApp(contexts, "email", "slack").find((c) => c.id === "email")!.apps).not.toContain("Slack");
  });

  test("names: trimmed, no repeats in any case, within the limits", () => {
    expect(addName(["Jahn"], " Mariel ")).toEqual({ ok: true, names: ["Jahn", "Mariel"] });
    expect(addName(["Jahn"], "jahn")).toEqual({ ok: false, why: "already" });
    expect(addName([], "  ")).toEqual({ ok: false, why: "blank" });
    expect(addName([], "x".repeat(LIMITS.name + 1))).toEqual({ ok: false, why: "tooLong" });
    expect(addName(Array.from({ length: LIMITS.names }, (_, i) => `N${i}`), "One")).toEqual({ ok: false, why: "full" });
    expect(removeName(["Jahn", "Mariel"], "Jahn")).toEqual(["Mariel"]);
  });
});

describe("a context's language", () => {
  const all = () => ({ contexts: shipped(), fallback: { ...fallback } });

  test("choosing a language sets Always check; the person can change it back, and it stays changed", () => {
    let s = setContextLanguage(all(), "chat", "es");
    expect(s.contexts.find((c) => c.id === "chat")!.settings).toEqual({ style: "message", after: "check", language: "es" });
    // The person sets it back to Type right away.
    s = setContextSettings(s, "chat", { after: "type" });
    expect(s.contexts.find((c) => c.id === "chat")!.settings.after).toBe("type");
    // Another language, or back to English, leaves it as it is.
    s = setContextLanguage(s, "chat", "de");
    expect(s.contexts.find((c) => c.id === "chat")!.settings).toEqual({ style: "message", after: "type", language: "de" });
    s = setContextLanguage(s, "chat", "en");
    expect(s.contexts.find((c) => c.id === "chat")!.settings).toEqual({ style: "message", after: "type", language: "en" });
    // And it stays changed through a save and a load.
    const dir = mkdtempSync(join(tmpdir(), "signtype-language-"));
    try {
      const store = createSettingsStore(join(dir, "settings.json"), "darwin");
      store.save(setContextSettings(setContextLanguage(all(), "email", "fr"), "email", { after: "type" }));
      expect(store.load().contexts.find((c) => c.id === "email")!.settings).toEqual({ style: "email", after: "type", language: "fr" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("General has a language too, and the same rule", () => {
    const s = setContextLanguage(all(), FALLBACK_ID, "ja");
    expect(s.fallback).toEqual({ style: "message", after: "check", language: "ja" });
    expect(s.contexts).toEqual(shipped());
  });

  test("a new context starts in English", () => {
    expect(addContext([], "Notes")![0]!.settings.language).toBe("en");
  });
});

describe("my signs and names", () => {
  test("removing a name removes its readings", () => {
    const signs = learn(learn(learn([], "Grandma Rose", "water"), "Grandma Rose", "rose bush"), "Acme Tools", "the XT");
    const after = removeEntry({ names: ["Grandma Rose", "Acme Tools"], signs }, "Grandma Rose");
    expect(after.names).toEqual(["Acme Tools"]);
    expect(after.signs.map((s) => s.meaning)).toEqual(["Acme Tools"]);
  });
});
