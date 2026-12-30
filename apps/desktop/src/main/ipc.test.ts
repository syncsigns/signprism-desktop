import { describe, expect, test, vi } from "vitest";
import { pageOf, parseReport, parseSend, registerIpc } from "./ipc";
import type { IpcHandlers, Sender } from "./ipc";
import { CHANNELS } from "../shared/channels";

describe("parseReport", () => {
  test("takes a stage the panel can be in, and a size", () => {
    expect(parseReport({ stage: "camera", finishing: false, width: 380, height: 540 })).toEqual({ stage: "camera", finishing: false, width: 380, height: 540 });
  });

  test("refuses anything else", () => {
    for (const bad of [
      null,
      "camera",
      { stage: "flying", finishing: false, width: 380, height: 540 },
      { stage: "camera", finishing: "no", width: 380, height: 540 },
      { stage: "camera", finishing: false, width: -1, height: 540 },
      { stage: "camera", finishing: false, width: 380, height: Number.NaN },
      { stage: "camera", finishing: false, width: 380, height: 1e9 },
    ]) {
      expect(parseReport(bad), JSON.stringify(bad)).toBeNull();
    }
  });
});

describe("parseSend", () => {
  test("takes a destination and English, and what the note shows about it", () => {
    expect(parseSend("type", "I can meet on Friday.")).toEqual({
      destination: "type",
      english: "I can meet on Friday.",
      meta: { style: "message", unsure: 0, mayBeWrong: false, language: "en" },
      take: { id: 0, replaces: null },
      subject: null,
      practice: false,
    });
    expect(parseSend("type", "Hi.", { style: "prompt", unsure: 2, mayBeWrong: true })?.meta).toEqual({ style: "prompt", unsure: 2, mayBeWrong: true, language: "en" });
  });

  test("My signs: the offer the note shows, whole and in English only; anything else is none", () => {
    const offer = { meaning: "Grandma Rose", was: "water" };
    expect(parseSend("type", "Water.", { style: "message", offer })?.meta.offer).toEqual(offer);
    expect(parseSend("type", "Agua.", { style: "message", language: "es", offer })?.meta.offer).toBeNull();
    for (const bad of [{ meaning: 3, was: "water" }, { meaning: "x".repeat(101), was: "water" }, { meaning: "Rose", was: "x".repeat(81) }, "Rose"]) {
      expect(parseSend("type", "Water.", { style: "message", offer: bad })?.meta.offer, JSON.stringify(bad)).toBeNull();
    }
    expect(parseSend("type", "Water.", { style: "message" })?.meta.offer).toBeUndefined();
  });

  test("the language the note names: one from the list, else English", () => {
    expect(parseSend("type", "Hola.", { style: "message", language: "es" })?.meta.language).toBe("es");
    expect(parseSend("type", "Hola.", { style: "message", language: "tlh" })?.meta.language).toBe("en");
    expect(parseSend("type", "Hola.", { style: "message", language: 4 })?.meta.language).toBe("en");
  });

  test("what the note shows falls back to plain when it is malformed", () => {
    for (const bad of [{ style: "shout" }, { unsure: -1 }, { unsure: 1.5 }, { unsure: 1e6 }, { mayBeWrong: "yes" }, "x"]) {
      expect(parseSend("type", "Hi.", bad)?.meta, JSON.stringify(bad)).toEqual({ style: "message", unsure: 0, mayBeWrong: false, language: "en" });
    }
  });

  test("takes the take's number, and the number of the take it replaces", () => {
    expect(parseSend("type", "Hi.", { id: 4, replaces: 2 })?.take).toEqual({ id: 4, replaces: 2 });
    expect(parseSend("type", "Hi.", { id: 4, replaces: null })?.take).toEqual({ id: 4, replaces: null });
    expect(parseSend("type", "Hi.", { id: "x" })?.take).toEqual({ id: 0, replaces: null });
    // A replacement whose number is malformed still replaces: it matches no take, so nothing is pasted twice.
    expect(parseSend("type", "Hi.", { id: 4, replaces: "2" })?.take).toEqual({ id: 4, replaces: -1 });
  });

  test("says whether the English is a practice sample; anything but false counts as one, so it is never kept", () => {
    expect(parseSend("type", "Hi.", { practice: false })?.practice).toBe(false);
    expect(parseSend("type", "Hi.", { practice: true })?.practice).toBe(true);
    expect(parseSend("type", "Hi.", { practice: "no" })?.practice).toBe(true);
    expect(parseSend("type", "Hi.", {})?.practice).toBe(false);
  });

  test("carries an email draft's subject, and drops one that is not text or too long", () => {
    expect(parseSend("email", "Hi.", { subject: "Friday" })?.subject).toBe("Friday");
    expect(parseSend("email", "Hi.")?.subject).toBeNull();
    expect(parseSend("email", "Hi.", { subject: 3 })?.subject).toBeNull();
    expect(parseSend("email", "Hi.", { subject: "x".repeat(301) })?.subject).toBeNull();
  });

  test("refuses an unknown destination, no English, or English past any take's length", () => {
    expect(parseSend("fax", "hi")).toBeNull();
    expect(parseSend("type", 3)).toBeNull();
    expect(parseSend("type", "x".repeat(20_001))).toBeNull();
  });
});

describe("registerIpc", () => {
  function fakeIpc() {
    const handles = new Map<string, (event: Sender, ...args: unknown[]) => unknown>();
    const listeners = new Map<string, (event: Sender, ...args: unknown[]) => void>();
    return {
      handles,
      listeners,
      ipc: {
        handle: (channel: string, fn: (event: Sender, ...args: unknown[]) => unknown) => void handles.set(channel, fn),
        on: (channel: string, fn: (event: Sender, ...args: unknown[]) => void) => void listeners.set(channel, fn),
      },
    };
  }
  const handlers = (): IpcHandlers => ({
    panelInfo: vi.fn(() => ({ glass: "on" as const, live: false, radius: 9, windowCorners: false })),
    context: vi.fn(() => ({ appName: "Slack" })),
    settings: vi.fn(() => ({}) as never),
    saveSettings: vi.fn(() => ({}) as never),
    keys: vi.fn(() => ({ sign: true, signToMe: true, using: "single" as const, keys: { sign: "RightOption", signToMe: "RightOption+RightShift" } })),
    send: vi.fn(async () => {}),
    report: vi.fn(),
    layout: vi.fn(),
    noteHover: vi.fn(),
    noteSize: vi.fn(),
    noteUndo: vi.fn(),
    noteCheck: vi.fn(),
    noteOffer: vi.fn(),
    offerLost: vi.fn(),
    firstRunStatus: vi.fn(() => ({ platform: "darwin", canType: false, signKey: "Alt+Shift+S" })),
    firstRunOpen: vi.fn(),
    firstRunDone: vi.fn(),
    firstRunSize: vi.fn(),
    firstRunKey: vi.fn(),
    firstRunAfter: vi.fn(() => "type" as const),
    firstRunSetAfter: vi.fn(() => true),
    clip: vi.fn(async () => null),
    backend: vi.fn(async () => ({ ok: true as const, value: null })),
    connection: vi.fn(() => ({ mode: "none" as const, ended: null, keyReady: false })),
    released: vi.fn(async () => true),
    claim: vi.fn(async () => ({ ok: true as const })),
    account: vi.fn(() => ({ mode: "none" as const, chosen: "invitation" as const, invitation: false, ended: null, remainingSeconds: null, keys: { signSpeakKey: false, modelKey: false } })),
    saveKey: vi.fn(() => "saved" as const),
    useMode: vi.fn(() => true),
    capturing: vi.fn(),
    setSignKey: vi.fn(() => ({ ok: true as const })),
    openAccessibility: vi.fn(),
    seenApps: vi.fn(() => ["Slack"]),
    openSettings: vi.fn(),
    camera: vi.fn(),
    history: vi.fn(() => [{ id: "h0", english: "Made up.", app: null, at: 1, how: "typed" as const }]),
    historyRemove: vi.fn(),
    historyClear: vi.fn(),
    historyLeft: vi.fn(() => false),
    forgetData: vi.fn(async () => ({ ok: false as const, left: ["history" as const] })),
    historyCopy: vi.fn(),
    videoLinks: vi.fn(async () => ({ items: [], loaded: true })),
    videoLinkRemove: vi.fn(async () => "deleted" as const),
    videoLinkRetry: vi.fn(() => true),
    videoLinkSpoken: vi.fn(async () => true),
    videoLinkVoicemail: vi.fn(async () => ({ ok: true as const, id: "11111111-2222-4333-8444-555555555555", status: "sending" as const, reason: null, callerId: "account" as const })),
    videoLinkVoicemailStatus: vi.fn(async () => ({ status: "delivered" as const, reason: null })),
    videoLinkCopy: vi.fn(async () => true),
    videoLinkOpen: vi.fn(),
    videoLinkAudio: vi.fn(async () => "saved" as const),
    linkAudio: vi.fn(async () => "shared" as const),
    noteAudio: vi.fn(async () => "saved" as const),
    mySignTeach: vi.fn(() => "opened" as const),
    mySignClip: vi.fn(async () => true),
    mySignClipsLeft: vi.fn(() => true),
  });
  const ours = { senderFrame: { url: "app://panel/panel/index.html" } };
  const theirs = { senderFrame: { url: "https://example.com/" } };

  test("answers the app's own page", async () => {
    const fake = fakeIpc();
    const h = handlers();
    registerIpc(fake.ipc, h, (url) => url.startsWith("app://panel/"));
    expect(await fake.handles.get(CHANNELS.context)!(ours)).toEqual({ appName: "Slack" });
    fake.listeners.get(CHANNELS.report)!(ours, { stage: "check", finishing: false, width: 700, height: 400 });
    expect(h.report).toHaveBeenCalledWith({ stage: "check", finishing: false, width: 700, height: 400 });
    await fake.handles.get(CHANNELS.send)!(ours, "type", "Hello.");
    expect(h.send).toHaveBeenCalledWith("type", "Hello.", { style: "message", unsure: 0, mayBeWrong: false, language: "en" }, { id: 0, replaces: null }, null, false);
  });

  test("each page reaches only its own messages: the note's buttons only from the note, the first run's only from it", async () => {
    const fake = fakeIpc();
    const h = handlers();
    registerIpc(fake.ipc, h, (url) => url.startsWith("app://panel/"));
    const note = { senderFrame: { url: "app://panel/note/index.html" } };
    const first = { senderFrame: { url: "app://panel/first-run/index.html" } };
    fake.listeners.get(CHANNELS.noteHover)!(ours, true);
    fake.listeners.get(CHANNELS.noteUndo)!(ours);
    fake.listeners.get(CHANNELS.noteCheck)!(first);
    expect(h.noteHover).not.toHaveBeenCalled();
    expect(h.noteUndo).not.toHaveBeenCalled();
    expect(h.noteCheck).not.toHaveBeenCalled();
    fake.listeners.get(CHANNELS.noteHover)!(note, true);
    fake.listeners.get(CHANNELS.noteHover)!(note, "yes");
    fake.listeners.get(CHANNELS.noteSize)!(note, 80);
    fake.listeners.get(CHANNELS.noteSize)!(note, -3);
    fake.listeners.get(CHANNELS.noteUndo)!(note);
    fake.listeners.get(CHANNELS.noteCheck)!(note);
    fake.listeners.get(CHANNELS.noteOffer)!(ours);
    expect(h.noteOffer).not.toHaveBeenCalled();
    fake.listeners.get(CHANNELS.noteOffer)!(note);
    expect(h.noteOffer).toHaveBeenCalledOnce();
    // The panel page no longer has the take the note's offer asked for: only from the panel, only a take's number.
    fake.listeners.get(CHANNELS.offerLost)!(note, 4);
    fake.listeners.get(CHANNELS.offerLost)!(ours, "4");
    fake.listeners.get(CHANNELS.offerLost)!(ours, 4);
    expect(vi.mocked(h.offerLost).mock.calls).toEqual([[4]]);
    expect(h.noteHover).toHaveBeenCalledExactlyOnceWith(true);
    expect(h.noteSize).toHaveBeenCalledExactlyOnceWith(80);
    expect(h.noteUndo).toHaveBeenCalledOnce();
    expect(h.noteCheck).toHaveBeenCalledOnce();
    await expect(Promise.resolve().then(() => fake.handles.get(CHANNELS.send)!(note, "type", "x"))).rejects.toThrow();
    await expect(Promise.resolve().then(() => fake.handles.get(CHANNELS.firstRunStatus)!(ours))).rejects.toThrow();
    expect(await fake.handles.get(CHANNELS.firstRunStatus)!(first)).toEqual({ platform: "darwin", canType: false, signKey: "Alt+Shift+S" });
    fake.listeners.get(CHANNELS.firstRunOpen)!(note);
    fake.listeners.get(CHANNELS.firstRunOpen)!(first);
    fake.listeners.get(CHANNELS.firstRunDone)!(first);
    expect(h.firstRunOpen).toHaveBeenCalledOnce();
    expect(h.firstRunDone).toHaveBeenCalledOnce();
    // The first run's "choose another key" opens settings at the sign key: only from the first run's page.
    fake.listeners.get(CHANNELS.firstRunKey)!(ours);
    fake.listeners.get(CHANNELS.firstRunKey)!(theirs);
    fake.listeners.get(CHANNELS.firstRunKey)!(first);
    expect(h.firstRunKey).toHaveBeenCalledOnce();
    // The keyboard layout may come from any of the app's pages.
    fake.listeners.get(CHANNELS.layout)!(note, { KeyV: "v" });
    fake.listeners.get(CHANNELS.layout)!(theirs, { KeyV: "v" });
    expect(h.layout).toHaveBeenCalledExactlyOnceWith({ KeyV: "v" });
  });

  test("the first run's question: read and answered only from the first run, only with one of the three choices", async () => {
    const fake = fakeIpc();
    const h = handlers();
    registerIpc(fake.ipc, h, (url) => url.startsWith("app://panel/"));
    const first = { senderFrame: { url: "app://panel/first-run/index.html" } };
    await expect(Promise.resolve().then(() => fake.handles.get(CHANNELS.firstRunAfter)!(ours))).rejects.toThrow();
    await expect(Promise.resolve().then(() => fake.handles.get(CHANNELS.firstRunSetAfter)!(ours, "check"))).rejects.toThrow();
    await expect(Promise.resolve().then(() => fake.handles.get(CHANNELS.firstRunSetAfter)!(theirs, "check"))).rejects.toThrow();
    expect(await fake.handles.get(CHANNELS.firstRunAfter)!(first)).toBe("type");
    for (const bad of ["never", "", 3, null, { after: "check" }]) {
      await expect(Promise.resolve().then(() => fake.handles.get(CHANNELS.firstRunSetAfter)!(first, bad))).rejects.toThrow();
    }
    expect(h.firstRunSetAfter).not.toHaveBeenCalled();
    expect(await fake.handles.get(CHANNELS.firstRunSetAfter)!(first, "checkWhenUnsure")).toBe(true);
    expect(h.firstRunSetAfter).toHaveBeenCalledExactlyOnceWith("checkWhenUnsure");
  });

  test("adding a sign: only the settings window opens the panel for a sign, by an id; only the panel gives a video clip to keep", async () => {
    const fake = fakeIpc();
    const h = handlers();
    registerIpc(fake.ipc, h, (url) => url.startsWith("app://panel/"));
    const settings = { senderFrame: { url: "app://panel/settings/index.html" } };
    const note = { senderFrame: { url: "app://panel/note/index.html" } };
    const teach = (from: Sender, ...args: unknown[]) => Promise.resolve().then(() => fake.handles.get(CHANNELS.mySignTeach)!(from, ...args));
    for (const from of [ours, note, theirs]) await expect(teach(from, "sign-one")).rejects.toThrow();
    for (const bad of ["../x", "", "a b", 3, null, "x".repeat(65)]) await expect(teach(settings, bad)).rejects.toThrow();
    expect(await teach(settings, "sign-one")).toBe("opened");
    expect(vi.mocked(h.mySignTeach).mock.calls).toEqual([["sign-one"]]);

    const clip = (from: Sender, ...args: unknown[]) => Promise.resolve().then(() => fake.handles.get(CHANNELS.mySignClip)!(from, ...args));
    const bytes = new Uint8Array([1, 2, 3]);
    for (const from of [settings, note, theirs]) await expect(clip(from, "sign-one", bytes, "video/mp4")).rejects.toThrow();
    for (const bad of [
      ["../x", bytes, "video/mp4"],
      ["sign-one", "not bytes", "video/mp4"],
      ["sign-one", new Uint8Array(0), "video/mp4"],
      ["sign-one", new Uint8Array(4_300_001), "video/mp4"],
      ["sign-one", bytes, "text/html"],
      ["sign-one", bytes, `video/mp4;${"x".repeat(200)}`],
      ["sign-one", bytes],
    ]) {
      await expect(clip(ours, ...bad)).rejects.toThrow();
    }
    expect(h.mySignClip).not.toHaveBeenCalled();
    expect(await clip(ours, "sign-one", bytes, "video/webm;codecs=vp9")).toBe(true);
    // An ArrayBuffer, as the page may send it, is taken as its bytes.
    expect(await clip(ours, "sign-one", bytes.buffer, "video/mp4")).toBe(true);
    // Whether clips of a removed sign could not be deleted: asked by the settings window only.
    for (const from of [ours, note, theirs]) await expect(Promise.resolve().then(() => fake.handles.get(CHANNELS.mySignClipsLeft)!(from))).rejects.toThrow();
    expect(await fake.handles.get(CHANNELS.mySignClipsLeft)!(settings)).toBe(true);
    expect(vi.mocked(h.mySignClip).mock.calls.map(([id, b, m]) => [id, [...b], m])).toEqual([
      ["sign-one", [1, 2, 3], "video/webm;codecs=vp9"],
      ["sign-one", [1, 2, 3], "video/mp4"],
    ]);
  });

  test("a signed clip is asked for only by the panel (the notice) and the first run, and only by one of the seven names", async () => {
    const fake = fakeIpc();
    const h = handlers();
    registerIpc(fake.ipc, h, (url) => url.startsWith("app://panel/"));
    const first = { senderFrame: { url: "app://panel/first-run/index.html" } };
    const note = { senderFrame: { url: "app://panel/note/index.html" } };
    const settings = { senderFrame: { url: "app://panel/settings/index.html" } };
    for (const from of [note, settings, theirs]) await expect(Promise.resolve().then(() => fake.handles.get(CHANNELS.clip)!(from, "notice"))).rejects.toThrow();
    for (const bad of ["../../etc/passwd", "how-4", "notice.mp4", "", 7, null]) {
      await expect(Promise.resolve().then(() => fake.handles.get(CHANNELS.clip)!(first, bad))).rejects.toThrow();
    }
    expect(h.clip).not.toHaveBeenCalled();
    await fake.handles.get(CHANNELS.clip)!(first, "how-1");
    await fake.handles.get(CHANNELS.clip)!(ours, "notice");
    expect(vi.mocked(h.clip).mock.calls).toEqual([["how-1"], ["notice"]]);
  });

  test("pageOf names the app's pages by their path, on the app's scheme or the dev server", () => {
    expect(pageOf("app://panel/panel/index.html")).toBe("panel");
    expect(pageOf("app://panel/note/index.html")).toBe("note");
    expect(pageOf("http://localhost:5173/first-run/index.html")).toBe("firstRun");
    expect(pageOf("app://panel/other.html")).toBeNull();
    expect(pageOf("nonsense")).toBeNull();
  });

  test("refuses any other page, and anything malformed", async () => {
    const fake = fakeIpc();
    const h = handlers();
    registerIpc(fake.ipc, h, (url) => url.startsWith("app://panel/"));
    await expect(Promise.resolve().then(() => fake.handles.get(CHANNELS.context)!(theirs))).rejects.toThrow();
    fake.listeners.get(CHANNELS.report)!(theirs, { stage: "check", finishing: false, width: 700, height: 400 });
    fake.listeners.get(CHANNELS.report)!(ours, { stage: "nope" });
    expect(h.report).not.toHaveBeenCalled();
    await expect(Promise.resolve().then(() => fake.handles.get(CHANNELS.send)!(ours, "fax", "x"))).rejects.toThrow();
    expect(h.send).not.toHaveBeenCalled();
    await expect(Promise.resolve().then(() => fake.handles.get(CHANNELS.saveSettings)!(ours, "not an object"))).rejects.toThrow();
  });

  test("the panel may not change where the token goes or how the app translates: hostedUrl and mode are dropped", async () => {
    const fake = fakeIpc();
    const h = handlers();
    registerIpc(fake.ipc, h, (url) => url.startsWith("app://panel/"));
    await fake.handles.get(CHANNELS.saveSettings)!(ours, { hostedUrl: "https://elsewhere.example", mode: "ownKeys", noticeSeen: true });
    expect(h.saveSettings).toHaveBeenCalledExactlyOnceWith({ noticeSeen: true });
  });

  test("the backend is reached from the panel only, by a method name and a list of arguments", async () => {
    const fake = fakeIpc();
    const h = handlers();
    registerIpc(fake.ipc, h, (url) => url.startsWith("app://panel/"));
    const first = { senderFrame: { url: "app://panel/first-run/index.html" } };
    expect(await fake.handles.get(CHANNELS.backend)!(ours, "allowance", [])).toEqual({ ok: true, value: null });
    expect(h.backend).toHaveBeenCalledExactlyOnceWith("allowance", []);
    await expect(Promise.resolve().then(() => fake.handles.get(CHANNELS.backend)!(first, "allowance", []))).rejects.toThrow();
    await expect(Promise.resolve().then(() => fake.handles.get(CHANNELS.backend)!(ours, 7, []))).rejects.toThrow();
    await expect(Promise.resolve().then(() => fake.handles.get(CHANNELS.backend)!(ours, "allowance", "x"))).rejects.toThrow();
    expect(h.backend).toHaveBeenCalledOnce();
  });

  test("a code is claimed from the panel or the first run, as text with a yes or no to replacing", async () => {
    const fake = fakeIpc();
    const h = handlers();
    registerIpc(fake.ipc, h, (url) => url.startsWith("app://panel/"));
    const first = { senderFrame: { url: "app://panel/first-run/index.html" } };
    const note = { senderFrame: { url: "app://panel/note/index.html" } };
    expect(await fake.handles.get(CHANNELS.claim)!(ours, "ABCD-EFGH", false)).toEqual({ ok: true });
    expect(await fake.handles.get(CHANNELS.claim)!(first, "ABCD-EFGH", true)).toEqual({ ok: true });
    expect(await fake.handles.get(CHANNELS.connection)!(first)).toEqual({ mode: "none", ended: null, keyReady: false });
    await expect(Promise.resolve().then(() => fake.handles.get(CHANNELS.claim)!(note, "ABCD-EFGH", false))).rejects.toThrow();
    await expect(Promise.resolve().then(() => fake.handles.get(CHANNELS.claim)!(ours, "x".repeat(100), false))).rejects.toThrow();
    await expect(Promise.resolve().then(() => fake.handles.get(CHANNELS.claim)!(ours, "ABCD-EFGH", "yes"))).rejects.toThrow();
    await expect(Promise.resolve().then(() => fake.handles.get(CHANNELS.claim)!(theirs, "ABCD-EFGH", false))).rejects.toThrow();
    expect(h.claim).toHaveBeenCalledTimes(2);
  });

  test("whether the last move's hang-up of our calls was answered as done is the panel's to ask, and no other page's", async () => {
    const fake = fakeIpc();
    const h = handlers();
    registerIpc(fake.ipc, h, (url) => url.startsWith("app://panel/"));
    expect(await fake.handles.get(CHANNELS.released)!(ours)).toBe(true);
    for (const other of [{ senderFrame: { url: "app://panel/first-run/index.html" } }, { senderFrame: { url: "app://panel/settings/index.html" } }, theirs]) {
      await expect(Promise.resolve().then(() => fake.handles.get(CHANNELS.released)!(other))).rejects.toThrow();
    }
    expect(h.released).toHaveBeenCalledOnce();
  });

  const settingsPage = { senderFrame: { url: "app://panel/settings/index.html" } };

  test("the settings page reaches who pays, its own keys going in and never out, the sign key and the apps seen; no other page does", async () => {
    const fake = fakeIpc();
    const h = handlers();
    registerIpc(fake.ipc, h, (url) => url.startsWith("app://panel/"));
    expect(pageOf("app://panel/settings/index.html")).toBe("settings");
    expect(await fake.handles.get(CHANNELS.account)!(settingsPage)).toMatchObject({ mode: "none" });
    // A key goes in, and only a word comes back.
    expect(await fake.handles.get(CHANNELS.saveKey)!(settingsPage, "modelKey", "sk-ant-made-up")).toBe("saved");
    expect(h.saveKey).toHaveBeenCalledExactlyOnceWith("modelKey", "sk-ant-made-up");
    expect(await fake.handles.get(CHANNELS.saveKey)!(settingsPage, "signSpeakKey", null)).toBe("saved");
    for (const bad of [["invitationToken", "x"], ["modelKey", 3], ["modelKey", "x".repeat(5000)], ["hostedUrl", "x"]]) {
      await expect(Promise.resolve().then(() => fake.handles.get(CHANNELS.saveKey)!(settingsPage, ...bad))).rejects.toThrow();
    }
    expect(await fake.handles.get(CHANNELS.useMode)!(settingsPage, "ownKeys")).toBe(true);
    await expect(Promise.resolve().then(() => fake.handles.get(CHANNELS.useMode)!(settingsPage, "replay"))).rejects.toThrow();
    expect(await fake.handles.get(CHANNELS.setSignKey)!(settingsPage, "F13")).toEqual({ ok: true });
    await expect(Promise.resolve().then(() => fake.handles.get(CHANNELS.setSignKey)!(settingsPage, "x".repeat(65)))).rejects.toThrow();
    fake.listeners.get(CHANNELS.capturing)!(settingsPage, true);
    fake.listeners.get(CHANNELS.capturing)!(settingsPage, "yes");
    expect(h.capturing).toHaveBeenCalledExactlyOnceWith(true);
    fake.listeners.get(CHANNELS.openAccessibility)!(settingsPage);
    expect(h.openAccessibility).toHaveBeenCalledOnce();
    expect(await fake.handles.get(CHANNELS.seenApps)!(settingsPage)).toEqual(["Slack"]);
    expect(await fake.handles.get(CHANNELS.claim)!(settingsPage, "ABCD-EFGH", true)).toEqual({ ok: true });
    // The panel reaches none of these.
    for (const channel of [CHANNELS.account, CHANNELS.saveKey, CHANNELS.useMode, CHANNELS.setSignKey, CHANNELS.seenApps]) {
      await expect(Promise.resolve().then(() => fake.handles.get(channel)!(ours, "modelKey", "x"))).rejects.toThrow();
    }
    fake.listeners.get(CHANNELS.capturing)!(ours, true);
    expect(h.capturing).toHaveBeenCalledOnce();
  });

  test("only the settings page reads the history, deletes from it, or copies an entry, by its id", async () => {
    const fake = fakeIpc();
    const h = handlers();
    registerIpc(fake.ipc, h, (url) => url.startsWith("app://panel/"));
    expect(await fake.handles.get(CHANNELS.history)!(settingsPage)).toEqual([{ id: "h0", english: "Made up.", app: null, at: 1, how: "typed" }]);
    await fake.handles.get(CHANNELS.historyRemove)!(settingsPage, "h0");
    await fake.handles.get(CHANNELS.historyCopy)!(settingsPage, "h0");
    await fake.handles.get(CHANNELS.historyClear)!(settingsPage);
    expect(await fake.handles.get(CHANNELS.historyLeft)!(settingsPage)).toBe(false);
    expect(h.historyRemove).toHaveBeenCalledExactlyOnceWith("h0");
    expect(h.historyCopy).toHaveBeenCalledExactlyOnceWith("h0");
    expect(h.historyClear).toHaveBeenCalledOnce();
    await expect(Promise.resolve().then(() => fake.handles.get(CHANNELS.historyRemove)!(settingsPage, 3))).rejects.toThrow();
    await expect(Promise.resolve().then(() => fake.handles.get(CHANNELS.historyCopy)!(settingsPage, "x".repeat(65)))).rejects.toThrow();
    for (const channel of [CHANNELS.history, CHANNELS.historyRemove, CHANNELS.historyClear, CHANNELS.historyLeft, CHANNELS.historyCopy]) {
      await expect(Promise.resolve().then(() => fake.handles.get(channel)!(ours, "h0"))).rejects.toThrow();
    }
  });

  test("only the settings page lists the video messages, deletes one, sends one again, copies or opens its link, by its id", async () => {
    const fake = fakeIpc();
    const h = handlers();
    registerIpc(fake.ipc, h, (url) => url.startsWith("app://panel/"));
    const ID = "00000000-0000-4000-8000-000000000001";
    expect(await fake.handles.get(CHANNELS.videoLinks)!(settingsPage)).toEqual({ items: [], loaded: true });
    await fake.handles.get(CHANNELS.videoLinks)!(settingsPage, false);
    // Anything but false asks the server again.
    await fake.handles.get(CHANNELS.videoLinks)!(settingsPage, "no");
    expect(vi.mocked(h.videoLinks).mock.calls).toEqual([[true], [false], [true]]);
    expect(await fake.handles.get(CHANNELS.videoLinkRemove)!(settingsPage, ID)).toBe("deleted");
    expect(await fake.handles.get(CHANNELS.videoLinkRetry)!(settingsPage, ID)).toBe(true);
    expect(await fake.handles.get(CHANNELS.videoLinkSpoken)!(settingsPage, ID)).toBe(true);
    expect(await fake.handles.get(CHANNELS.videoLinkCopy)!(settingsPage, ID)).toBe(true);
    await fake.handles.get(CHANNELS.videoLinkOpen)!(settingsPage, ID);
    for (const fn of [h.videoLinkRemove, h.videoLinkRetry, h.videoLinkSpoken, h.videoLinkCopy, h.videoLinkOpen]) expect(fn).toHaveBeenCalledExactlyOnceWith(ID);
    // An id only, never an address or anything else.
    for (const channel of [CHANNELS.videoLinkRemove, CHANNELS.videoLinkRetry, CHANNELS.videoLinkSpoken, CHANNELS.videoLinkCopy, CHANNELS.videoLinkOpen]) {
      for (const bad of ["https://example.com/", 3, "x".repeat(37), `${ID} `]) {
        await expect(Promise.resolve().then(() => fake.handles.get(channel)!(settingsPage, bad))).rejects.toThrow();
      }
      await expect(Promise.resolve().then(() => fake.handles.get(channel)!(ours, ID))).rejects.toThrow();
    }
    await expect(Promise.resolve().then(() => fake.handles.get(CHANNELS.videoLinks)!(ours))).rejects.toThrow();
  });

  test("Message mix: a spoken version's file is saved or shared from settings by a link's id, and from the panel by the link it made; nothing else", async () => {
    const fake = fakeIpc();
    const h = handlers();
    registerIpc(fake.ipc, h, (url) => url.startsWith("app://panel/"));
    const ID = "00000000-0000-4000-8000-000000000001";
    const LINK = "https://signprism.app/m/AbCdEfGhIjKlMnOpQrStUv";
    expect(await fake.handles.get(CHANNELS.videoLinkAudio)!(settingsPage, ID, "save")).toBe("saved");
    await fake.handles.get(CHANNELS.videoLinkAudio)!(settingsPage, ID, "share");
    expect(vi.mocked(h.videoLinkAudio).mock.calls).toEqual([[ID, "save"], [ID, "share"]]);
    expect(await fake.handles.get(CHANNELS.linkAudio)!(ours, LINK, "share")).toBe("shared");
    expect(vi.mocked(h.linkAudio).mock.calls).toEqual([[LINK, "share"]]);
    for (const [page, args] of [
      [settingsPage, ["https://example.com/", "save"]],
      [settingsPage, [ID, "open"]],
      [settingsPage, [ID]],
      [ours, [ID, "save"]],
      [theirs, [ID, "save"]],
    ] as const) {
      await expect(Promise.resolve().then(() => fake.handles.get(CHANNELS.videoLinkAudio)!(page, ...args))).rejects.toThrow();
    }
    for (const [page, args] of [
      [ours, [3, "save"]],
      [ours, ["x".repeat(3000), "save"]],
      [ours, [LINK, "delete"]],
      [settingsPage, [LINK, "save"]],
      [theirs, [LINK, "save"]],
    ] as const) {
      await expect(Promise.resolve().then(() => fake.handles.get(CHANNELS.linkAudio)!(page, ...args))).rejects.toThrow();
    }
    expect(h.videoLinkAudio).toHaveBeenCalledTimes(2);
    expect(h.linkAudio).toHaveBeenCalledTimes(1);
  });

  test("Message mix: the note saves or shares the file of the link it shows, from the note only, naming no link", async () => {
    const fake = fakeIpc();
    const h = handlers();
    registerIpc(fake.ipc, h, (url) => url.startsWith("app://panel/"));
    const note = { senderFrame: { url: "app://panel/note/index.html" } };
    expect(await fake.handles.get(CHANNELS.noteAudio)!(note, "save")).toBe("saved");
    expect(await fake.handles.get(CHANNELS.noteAudio)!(note, "share")).toBe("saved");
    expect(vi.mocked(h.noteAudio).mock.calls).toEqual([["save"], ["share"]]);
    for (const [page, args] of [
      [note, ["open"]],
      [note, []],
      [note, ["https://signprism.app/m/AbCdEfGhIjKlMnOpQrStUv", "save"]],
      [ours, ["save"]],
      [settingsPage, ["save"]],
      [theirs, ["save"]],
    ] as const) {
      await expect(Promise.resolve().then(() => fake.handles.get(CHANNELS.noteAudio)!(page, ...args))).rejects.toThrow();
    }
    expect(h.noteAudio).toHaveBeenCalledTimes(2);
  });

  test("the review panel and settings can leave a voicemail, or asks how one went: exactly { messageId, phone, videophone }, nothing else", async () => {
    const fake = fakeIpc();
    const h = handlers();
    registerIpc(fake.ipc, h, (url) => url.startsWith("app://panel/"));
    const ID = "00000000-0000-4000-8000-000000000001";
    const VM = "11111111-2222-4333-8444-555555555555";
    const leave = (from: typeof settingsPage, ...args: unknown[]) => Promise.resolve().then(() => fake.handles.get(CHANNELS.videoLinkVoicemail)!(from, ...args));
    const ask = (from: typeof settingsPage, ...args: unknown[]) => Promise.resolve().then(() => fake.handles.get(CHANNELS.videoLinkVoicemailStatus)!(from, ...args));
    expect(await leave(settingsPage, { messageId: ID, phone: "4165550142", videophone: null })).toMatchObject({ ok: true });
    expect(await leave(settingsPage, { videophone: "2125550134", phone: "4165550142", messageId: ID })).toMatchObject({ ok: true });
    expect(vi.mocked(h.videoLinkVoicemail).mock.calls).toEqual([
      [{ messageId: ID, phone: "4165550142", videophone: null }],
      [{ messageId: ID, phone: "4165550142", videophone: "2125550134" }],
    ]);
    expect(await ask(settingsPage, ID, VM)).toEqual({ status: "delivered", reason: null });
    expect(h.videoLinkVoicemailStatus).toHaveBeenCalledExactlyOnceWith(ID, VM);
    const good = { messageId: ID, phone: "4165550142", videophone: null };
    const withSymbol = { ...good, [Symbol("x")]: 1 };
    const notPlain = Object.assign(Object.create({ audioUrl: "https://example.com/a.mp3" }) as object, good);
    for (const bad of [
      // The older shape: the id, then the numbers.
      [ID, { phone: "4165550142", videophone: null }],
      // A second argument, of any kind.
      [good, good],
      [good, undefined],
      [],
      [{ ...good, messageId: "https://example.com/" }],
      [{ ...good, phone: 4165550142 }],
      [{ ...good, phone: "4".repeat(41) }],
      [{ messageId: ID, phone: "4165550142" }],
      [{ messageId: ID, videophone: null }],
      [{ phone: "4165550142", videophone: null }],
      [{ ...good, videophone: 7 }],
      [{ ...good, videophone: undefined }],
      [{ ...good, audioUrl: "https://example.com/a.mp3" }],
      [{ ...good, callerId: "4165550199" }],
      [withSymbol],
      [notPlain],
      [[ID, "4165550142", null]],
      ["4165550142"],
      [null],
    ]) {
      await expect(leave(settingsPage, ...bad), String(bad.length)).rejects.toThrow("not a");
    }
    // The error never carries what was sent.
    const refused = await leave(settingsPage, { ...good, extra: "4165550142" }).catch((e: Error) => e.message);
    expect(refused).toBe("not a voicemail");
    for (const bad of [[ID, "not-a-voicemail"], ["x", VM], [ID, 3]]) await expect(ask(settingsPage, ...bad)).rejects.toThrow();
    expect(await leave(ours, good)).toMatchObject({ ok: true });
    expect(await ask(ours, ID, VM)).toMatchObject({ status: "delivered" });
    await expect(leave(ours, { ...good, extra: true })).rejects.toThrow();
    await expect(leave(theirs, good)).rejects.toThrow();
    await expect(ask(theirs, ID, VM)).rejects.toThrow();
    expect(h.videoLinkVoicemail).toHaveBeenCalledTimes(3);
  });

  test("only the settings page may delete this app's data from the computer, and it takes nothing from the page", async () => {
    const fake = fakeIpc();
    const h = handlers();
    registerIpc(fake.ipc, h, (url) => url.startsWith("app://panel/"));
    expect(await fake.handles.get(CHANNELS.forgetData)!(settingsPage, "/etc")).toEqual({ ok: false, left: ["history"] });
    expect(h.forgetData).toHaveBeenCalledExactlyOnceWith();
    await expect(Promise.resolve().then(() => fake.handles.get(CHANNELS.forgetData)!(ours))).rejects.toThrow();
    expect(h.forgetData).toHaveBeenCalledOnce();
  });

  test("neither page may change the keys, where the token goes or how the app translates through saveSettings", async () => {
    const fake = fakeIpc();
    const h = handlers();
    registerIpc(fake.ipc, h, (url) => url.startsWith("app://panel/"));
    await fake.handles.get(CHANNELS.saveSettings)!(settingsPage, { signKey: "F13", signToMeKey: "F14", mode: "ownKeys", hostedUrl: "https://x.example", names: ["Jahn"] });
    expect(h.saveSettings).toHaveBeenCalledExactlyOnceWith({ names: ["Jahn"] });
    expect(await fake.handles.get(CHANNELS.settings)!(settingsPage)).toEqual({});
  });

  test("the privacy opt-ins, history and corrections, are changed by the settings page only", async () => {
    const fake = fakeIpc();
    const h = handlers();
    registerIpc(fake.ipc, h, (url) => url.startsWith("app://panel/"));
    await fake.handles.get(CHANNELS.saveSettings)!(ours, { history: true, feedbackOptIn: true, names: ["Jahn"], noticeSeen: true, videophone: { on: true, number: "212 555 0134" } });
    await fake.handles.get(CHANNELS.saveSettings)!(settingsPage, { history: true, feedbackOptIn: true });
    // The videophone field is shared by the review panel and settings.
    await fake.handles.get(CHANNELS.saveSettings)!(settingsPage, { videophone: { on: true, number: "212 555 0134" } });
    expect(vi.mocked(h.saveSettings).mock.calls).toEqual([[{ names: ["Jahn"], noticeSeen: true, videophone: { on: true, number: "212 555 0134" } }], [{ history: true, feedbackOptIn: true }], [{ videophone: { on: true, number: "212 555 0134" } }]]);
  });

  test("the panel opens settings (the gear), at a section or at the first", () => {
    const fake = fakeIpc();
    const h = handlers();
    registerIpc(fake.ipc, h, (url) => url.startsWith("app://panel/"));
    fake.listeners.get(CHANNELS.openSettings)!(ours, "ownKeys");
    fake.listeners.get(CHANNELS.openSettings)!(ours);
    fake.listeners.get(CHANNELS.openSettings)!(ours, "../etc");
    fake.listeners.get(CHANNELS.openSettings)!(theirs, "general");
    expect(vi.mocked(h.openSettings).mock.calls).toEqual([["ownKeys"], [undefined], [undefined]]);
  });

  test("only the panel tells the camera's state, as true or false", () => {
    const fake = fakeIpc();
    const h = handlers();
    registerIpc(fake.ipc, h, (url) => url.startsWith("app://panel/"));
    fake.listeners.get(CHANNELS.camera)!(ours, true);
    fake.listeners.get(CHANNELS.camera)!(ours, "yes");
    fake.listeners.get(CHANNELS.camera)!(settingsPage, false);
    fake.listeners.get(CHANNELS.camera)!(theirs, false);
    fake.listeners.get(CHANNELS.camera)!(ours, false);
    expect(vi.mocked(h.camera).mock.calls).toEqual([[true], [false]]);
  });
});
