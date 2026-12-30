import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { brand, learn, PALETTE, shades, SHIPPED_CONTEXTS } from "@signtype/core";
import { firstRunChoice, createSettingsStore, defaultSettings, FALLBACK_KEYS, keepAppIn, LIMITS, parseSettings } from "./settingsStore";

const dirs: string[] = [];
const tempFile = () => {
  const dir = mkdtempSync(join(tmpdir(), "signtype-settings-"));
  dirs.push(dir);
  return join(dir, "settings.json");
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("defaultSettings", () => {
  test("defaults: RightOption on Mac, RightControl on Windows, contexts are SHIPPED_CONTEXTS, fallback is message and type, history false", () => {
    const mac = defaultSettings("darwin");
    expect(mac.signKey).toBe("RightOption");
    expect(mac.signToMeKey).toBe("RightOption+RightShift");
    const win = defaultSettings("win32");
    expect(win.signKey).toBe("RightControl");
    expect(win.signToMeKey).toBe("RightControl+RightShift");
    for (const s of [mac, win]) {
      expect(s.contexts).toEqual(SHIPPED_CONTEXTS);
      expect(s.fallback).toEqual({ style: "message", after: "type", language: "en" });
      expect(s.history).toBe(false);
      expect(s.feedbackOptIn).toBe(false);
      expect(s.firstRunDone).toBe(false);
      expect(s.noticeSeen).toBe(false);
      expect(s.names).toEqual([]);
      expect(s.mode).toBe("invitation");
      expect(s.hostedUrl).toBe(`https://${brand.address}`);
    }
  });

  test("the fallback keys are a shortcut Electron can register", () => {
    expect(FALLBACK_KEYS).toEqual({ signKey: "Alt+Shift+S", signToMeKey: "Alt+Shift+A" });
  });

  test("the defaults are copies: changing one changes nothing else", () => {
    const a = defaultSettings("darwin");
    a.contexts[0]!.apps.push("Mine");
    expect(defaultSettings("darwin").contexts[0]!.apps).not.toContain("Mine");
    expect(SHIPPED_CONTEXTS[0]!.apps).not.toContain("Mine");
  });
});

describe("parseSettings", () => {
  test("a settings file with unknown or missing keys loads with defaults filled in", () => {
    const s = parseSettings(JSON.stringify({ history: true, names: ["Jahn"], somethingElse: 1, mode: "ownKeys" }), "darwin");
    expect(s).toEqual({ ...defaultSettings("darwin"), history: true, names: ["Jahn"], mode: "ownKeys" });
    expect(s).not.toHaveProperty("somethingElse");
  });

  // A stale server address caused the origin check to reject new message links before upload.
  test("a file that holds the address from before 2026-12-18 loads with the app's address of now", () => {
    expect(parseSettings(JSON.stringify({ hostedUrl: "https://signtype.app" }), "darwin").hostedUrl).toBe(`https://${brand.address}`);
    expect(parseSettings(JSON.stringify({ hostedUrl: "https://signtype.app/" }), "win32").hostedUrl).toBe(`https://${brand.address}`);
  });

  test("any other https address in the file is kept: a server of the person's own", () => {
    expect(parseSettings(JSON.stringify({ hostedUrl: "https://signs.example.org" }), "darwin").hostedUrl).toBe("https://signs.example.org");
  });

  test("a value of the wrong kind is replaced by its default, and the rest is kept", () => {
    const s = parseSettings(
      JSON.stringify({ history: "yes", names: ["Jahn", 3], mode: "free", signKey: "", fallback: { style: "loud", after: "type", language: "en" }, noticeSeen: true }),
      "win32",
    );
    const d = defaultSettings("win32");
    expect(s.history).toBe(false);
    expect(s.names).toEqual(d.names);
    expect(s.mode).toBe("invitation");
    expect(s.signKey).toBe("RightControl");
    expect(s.fallback).toEqual(d.fallback);
    expect(s.noticeSeen).toBe(true);
  });

  test("a context that is not whole is dropped, and the person's own contexts are kept", () => {
    const own = { id: "notes", label: "Notes", apps: ["Notes"], settings: { style: "exact", after: "check", language: "en" }, color: "#580CDF", icon: "doc" };
    const s = parseSettings(JSON.stringify({ contexts: [own, { id: "broken" }, { ...own, id: "bad-color", color: "red" }] }), "darwin");
    expect(s.contexts).toEqual([own]);
  });

  // The colors changed on 2026-12-26 (AI tools orange, everything else pink). A file from before holds AI tools in
  // pink, and everything else is never in the file: both would be pink. Nothing in settings changes a color.
  test("a context the app comes with loads in the color the app gives it now; a person's own context keeps its color", () => {
    const own = { id: "notes", label: "Notes", apps: ["Notes"], settings: { style: "exact", after: "check", language: "en" }, color: "#E854AC", icon: "doc" };
    const s = parseSettings(JSON.stringify({ contexts: [{ ...SHIPPED_CONTEXTS[0], color: "#E854AC", apps: ["Claude", "Grok Build"] }, own] }), "darwin");
    expect(s.contexts.map((c) => [c.id, c.color])).toEqual([["ai", "#F79D5C"], ["notes", "#E854AC"]]);
    expect(s.contexts[0]!.apps).toEqual(["Claude", "Grok Build"]);
  });

  test("a context saved in one of the seven colors from before the prism loads in the prism color that took its place", () => {
    const before: [string, string][] = [
      ["#CF2AE1", "#E854AC"], ["#D434AD", "#E854AC"],
      ["#65C466", "#580CDF"], ["#580CDF", "#580CDF"],
      ["#F6C344", "#F79D5C"], ["#FAC231", "#F79D5C"],
      ["#4CABE2", "#33DCE8"], ["#5ABBBF", "#33DCE8"],
    ];
    const own = { label: "Notes", apps: ["Notes"], settings: { style: "exact", after: "check", language: "en" }, icon: "doc" };
    const s = parseSettings(JSON.stringify({ contexts: before.map(([color], i) => ({ ...own, id: `c${i}`, color: i % 2 ? color.toLowerCase() : color })) }), "darwin");
    expect(s.contexts.map((c) => c.color)).toEqual(before.map(([, now]) => now));
    // A file from before the prism, with the shipped contexts as they were then, loads whole and draws.
    const old = parseSettings(JSON.stringify({ contexts: [{ ...SHIPPED_CONTEXTS[0], color: "#CF2AE1" }, { ...SHIPPED_CONTEXTS[1], color: "#65C466" }, { ...SHIPPED_CONTEXTS[2], color: "#4CABE2" }] }), "darwin");
    expect(old.contexts).toEqual(SHIPPED_CONTEXTS);
    for (const c of old.contexts) expect(() => shades(c.color)).not.toThrow();
  });

  test("a context in a color outside the palette loads in the palette's first, so the panel can draw it", () => {
    const own = { id: "notes", label: "Notes", apps: [], settings: { style: "exact", after: "check", language: "en" }, color: "#123456", icon: "doc" };
    const s = parseSettings(JSON.stringify({ contexts: [own] }), "darwin");
    expect(s.contexts.map((c) => c.color)).toEqual([PALETTE[0]]);
  });

  test("a key setting longer than any key is not a key: the default is kept", () => {
    const s = parseSettings(JSON.stringify({ signKey: "A".repeat(LIMITS.key + 1), signToMeKey: `F13${"+F14".repeat(40)}` }), "darwin");
    expect(s.signKey).toBe("RightOption");
    expect(s.signToMeKey).toBe("RightOption+RightShift");
  });

  test("names: an over-long one is dropped and the list is cut at its limit", () => {
    const many = Array.from({ length: LIMITS.names + 10 }, (_, i) => `Name ${i}`);
    const s = parseSettings(JSON.stringify({ names: ["Jahn", "x".repeat(LIMITS.name + 1), ...many] }), "darwin");
    expect(s.names[0]).toBe("Jahn");
    expect(s.names).toHaveLength(LIMITS.names);
    expect(s.names.every((n) => n.length <= LIMITS.name)).toBe(true);
  });

  test("contexts: a repeated id keeps the first, over-long ones are dropped, and the list is cut at its limit", () => {
    const own = { id: "notes", label: "Notes", apps: ["Notes"], settings: { style: "exact", after: "check", language: "en" }, color: "#580CDF", icon: "doc" };
    const s = parseSettings(
      JSON.stringify({
        contexts: [
          own,
          { ...own, label: "Notes again" },
          { ...own, id: "long-label", label: "L".repeat(LIMITS.label + 1) },
          { ...own, id: "i".repeat(LIMITS.id + 1) },
          { ...own, id: "apps", apps: ["Mail", "m".repeat(LIMITS.app + 1)] },
        ],
      }),
      "darwin",
    );
    expect(s.contexts.map((c) => c.id)).toEqual(["notes", "apps"]);
    expect(s.contexts[0]!.label).toBe("Notes");
    expect(s.contexts[1]!.apps).toEqual(["Mail"]);

    const lots = Array.from({ length: LIMITS.contexts + 5 }, (_, i) => ({ ...own, id: `c${i}` }));
    expect(parseSettings(JSON.stringify({ contexts: lots }), "darwin").contexts).toHaveLength(LIMITS.contexts);
    const apps = Array.from({ length: LIMITS.apps + 5 }, (_, i) => `App ${i}`);
    expect(parseSettings(JSON.stringify({ contexts: [{ ...own, apps }] }), "darwin").contexts[0]!.apps).toHaveLength(LIMITS.apps);
  });

  test("no file, an empty file or one that is not JSON loads the defaults", () => {
    for (const text of [null, "", "{", "[]", "null", "3"]) expect(parseSettings(text, "darwin")).toEqual(defaultSettings("darwin"));
  });

  test("a shortcut or a pair of tap keys may be a key setting", () => {
    expect(parseSettings(JSON.stringify({ signKey: "F13", signToMeKey: "Control+Alt+A" }), "darwin")).toMatchObject({ signKey: "F13", signToMeKey: "Control+Alt+A" });
  });
});

test("a first-run review choice applies to General, chat, code, terminals and email", () => {
  const initial = defaultSettings("darwin");
  const checked = firstRunChoice(initial, "check");
  expect(checked.fallback.after).toBe("check");
  expect(checked.contexts.map((c) => c.settings.after)).toEqual(["check", "check", "check"]);
  expect(checked.contexts.map((c) => c.settings.style)).toEqual(initial.contexts.map((c) => c.settings.style));
  expect(firstRunChoice({ ...initial, ...checked }, "checkWhenUnsure").contexts.every((c) => c.settings.after === "checkWhenUnsure")).toBe(true);
});

describe("createSettingsStore", () => {
  test("saves a change and loads it back, defaults filled in", () => {
    const file = tempFile();
    const store = createSettingsStore(file, "darwin");
    expect(store.load()).toEqual(defaultSettings("darwin"));
    const saved = store.save({ noticeSeen: true, names: ["Jahn"] });
    expect(saved.noticeSeen).toBe(true);
    expect(createSettingsStore(file, "darwin").load()).toEqual({ ...defaultSettings("darwin"), noticeSeen: true, names: ["Jahn"] });
  });

  test("a change that is not valid is not saved", () => {
    const file = tempFile();
    const store = createSettingsStore(file, "darwin");
    store.save({ history: "yes" as unknown as boolean, firstRunDone: true });
    const back = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    expect(back.history).toBe(false);
    expect(back.firstRunDone).toBe(true);
  });

  test("a broken file on disk loads as the defaults", () => {
    const file = tempFile();
    writeFileSync(file, "not json");
    expect(createSettingsStore(file, "win32").load()).toEqual(defaultSettings("win32"));
  });
});

describe("keepAppIn", () => {
  test("moves the app into the chosen context and out of every other", () => {
    const contexts = keepAppIn(SHIPPED_CONTEXTS, "Slack", "email");
    expect(contexts.find((c) => c.id === "email")!.apps).toContain("Slack");
    expect(contexts.find((c) => c.id === "chat")!.apps).not.toContain("Slack");
    expect(SHIPPED_CONTEXTS.find((c) => c.id === "chat")!.apps).toContain("Slack");
  });

  test("the fallback takes the app out of every context; no app name changes nothing", () => {
    expect(keepAppIn(SHIPPED_CONTEXTS, "Slack", "fallback").some((c) => c.apps.includes("Slack"))).toBe(false);
    expect(keepAppIn(SHIPPED_CONTEXTS, null, "email")).toEqual(SHIPPED_CONTEXTS);
  });
});

test("after the data was deleted and something was left, nothing is saved: the old settings are never written back", () => {
  const file = tempFile();
  let open = true;
  const store = createSettingsStore(file, "darwin", { canWrite: () => open });
  store.save({ history: true });
  rmSync(file);
  open = false;
  expect(() => store.save({ history: false })).toThrow();
  expect(() => readFileSync(file)).toThrow();
});

describe("languages", () => {
  test("a saved settings file with no language reads as English, its other settings kept", () => {
    const file = JSON.stringify({
      contexts: [{ id: "ai", label: "AI tools", apps: ["Claude"], settings: { style: "prompt", after: "check" }, color: "#E854AC", icon: "sparkle" }],
      fallback: { style: "email", after: "checkWhenUnsure" },
    });
    const s = parseSettings(file, "darwin");
    // Its color is the app's of now for a context the app comes with (see parseSettings' tests), not the file's.
    expect(s.contexts).toEqual([{ id: "ai", label: "AI tools", apps: ["Claude"], settings: { style: "prompt", after: "check", language: "en" }, color: "#F79D5C", icon: "sparkle" }]);
    expect(s.fallback).toEqual({ style: "email", after: "checkWhenUnsure", language: "en" });
  });

  test("a language not in the list reads as English, and is never a reason to drop the context", () => {
    const file = JSON.stringify({
      contexts: [{ id: "ai", label: "AI tools", apps: [], settings: { style: "prompt", after: "type", language: "tlh" }, color: "#E854AC", icon: "sparkle" }],
      fallback: { style: "message", after: "type", language: 42 },
    });
    const s = parseSettings(file, "darwin");
    expect(s.contexts.map((c) => c.settings)).toEqual([{ style: "prompt", after: "type", language: "en" }]);
    expect(s.fallback.language).toBe("en");
  });

  test("a language in the list is kept, and so are the languages used lately, valid ones only, at most five", () => {
    const file = JSON.stringify({
      fallback: { style: "message", after: "check", language: "ar" },
      recentLanguages: ["de", "xx", "de", "ja", "es", "fr", "it", "pt"],
    });
    const s = parseSettings(file, "darwin");
    expect(s.fallback).toEqual({ style: "message", after: "check", language: "ar" });
    expect(s.recentLanguages).toEqual(["de", "ja", "es", "fr", "it"]);
    expect(defaultSettings("darwin").recentLanguages).toEqual([]);
  });

  test("the voice for a spoken version is kept; one not in the list is dropped", () => {
    expect(defaultSettings("darwin").voiceId).toBeNull();
    expect(parseSettings(JSON.stringify({ voiceId: "man-4" }), "darwin").voiceId).toBe("man-4");
    expect(parseSettings(JSON.stringify({ voiceId: "robot-1" }), "darwin").voiceId).toBeNull();
    const store = createSettingsStore(tempFile(), "darwin");
    store.save({ voiceId: "woman-2" });
    expect(store.load().voiceId).toBe("woman-2");
  });

  test("the videophone number for a voicemail, and whether it is added, are kept as typed; anything else reads as off and empty", () => {
    expect(defaultSettings("darwin").videophone).toEqual({ on: false, number: "" });
    expect(parseSettings(JSON.stringify({ videophone: { on: true, number: "212-555-0134" } }), "darwin").videophone).toEqual({ on: true, number: "212-555-0134" });
    for (const videophone of [{ on: "yes", number: "212" }, { on: true, number: 2125550134 }, { on: true, number: "2".repeat(41) }, "212-555-0134", null]) {
      expect(parseSettings(JSON.stringify({ videophone }), "darwin").videophone, JSON.stringify(videophone)).toEqual({ on: false, number: "" });
    }
    // Only the switch and the number are kept.
    expect(parseSettings(JSON.stringify({ videophone: { on: false, number: "", extra: 1 } }), "darwin").videophone).toEqual({ on: false, number: "" });
    const store = createSettingsStore(tempFile(), "darwin");
    store.save({ videophone: { on: true, number: "(212) 555-0134" } });
    expect(store.load().videophone).toEqual({ on: true, number: "(212) 555-0134" });
  });

  test("a settings file from before the videophone setting loads as off, with no number, and keeps everything else", () => {
    // Written as an older app wrote it: every setting it had, and no videophone.
    const older = { ...defaultSettings("darwin"), history: true, voiceId: "woman-2" } as Record<string, unknown>;
    delete older.videophone;
    const read = parseSettings(JSON.stringify(older), "darwin");
    expect(read.videophone).toEqual({ on: false, number: "" });
    expect(read).toMatchObject({ history: true, voiceId: "woman-2" });
  });

  test("a language saved is read back", () => {
    const store = createSettingsStore(tempFile(), "darwin");
    store.save({ fallback: { style: "message", after: "check", language: "zh-Hant" }, recentLanguages: ["zh-Hant"] });
    expect(store.load().fallback.language).toBe("zh-Hant");
    expect(store.load().recentLanguages).toEqual(["zh-Hant"]);
  });
});

describe("my signs", () => {
  test("a settings file with names and no signs loads with every name kept", () => {
    const names = ["Jahn", "Grandma Rose", "Acme Tools"];
    const s = parseSettings(JSON.stringify({ names, history: true }), "darwin");
    expect(s.names).toEqual(names);
    expect(s.signs).toEqual([]);
    expect(s.history).toBe(true);
  });

  test("signs are kept whole, each with its name on the list; one not whole, or for a name not on the list, is left out", () => {
    const signs = learn(learn([], "Grandma Rose", "water"), "Acme Tools", "the XT");
    const s = parseSettings(JSON.stringify({ names: ["Grandma Rose"], signs: [...signs, { id: "x", meaning: "Grandma Rose" }] }), "darwin");
    expect(s.signs).toEqual(signs.filter((x) => x.meaning === "Grandma Rose"));
  });

  test("saving a names list without a name drops what its sign was learned as", () => {
    const file = tempFile();
    const store = createSettingsStore(file, "darwin");
    store.save({ names: ["Grandma Rose", "Acme Tools"], signs: learn(learn([], "Grandma Rose", "water"), "Acme Tools", "the XT") });
    const after = store.save({ names: ["Acme Tools"] });
    expect(after.signs.map((x) => x.meaning)).toEqual(["Acme Tools"]);
    expect(createSettingsStore(file, "darwin").load().signs.map((x) => x.meaning)).toEqual(["Acme Tools"]);
  });
});
