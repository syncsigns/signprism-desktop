import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterEach, describe, expect, test, vi } from "vitest";
import { ASK_LIMIT_MS, ASK_READY_LINE, appActivateCommand, askForWindow, WHOLE_ASK_CAP_MS, createClipboard, createKeySender, KEY_CODES, MODIFIER, parseLayout, processExists, shortcutKey, takeKeyboard, TRANSIENT, typingDeps } from "./platform";
import type { AskResult, ClipboardLike, ClipboardItemLike } from "./platform";
import { createOwnKeys } from "./ownKeys";

/** uiohook-napi's own key table, read from its file (the native module is not loaded here). */
function uiohookKeys(): Record<string, number> {
  const file = createRequire(import.meta.url).resolve("uiohook-napi/dist/index.js");
  const table = /exports\.UiohookKey = \{([\s\S]*?)\n\};/.exec(readFileSync(file, "utf8"))![1]!;
  const keys: Record<string, number> = {};
  for (const m of table.matchAll(/^\s*(\w+): (0x[0-9A-Fa-f]+)(?: \| (0x[0-9A-Fa-f]+))?,/gm)) keys[m[1]!] = Number(m[2]) | Number(m[3] ?? 0);
  return keys;
}

describe("which key makes the paste and undo shortcuts", () => {
  const uio = uiohookKeys();

  test("the key codes are uiohook-napi's", () => {
    expect(KEY_CODES.KeyV).toBe(uio.V);
    expect(KEY_CODES.KeyZ).toBe(uio.Z);
    expect(KEY_CODES.KeyW).toBe(uio.W);
    expect(KEY_CODES.Period).toBe(uio.Period);
    expect(KEY_CODES.Slash).toBe(uio.Slash);
    expect(KEY_CODES.Digit1).toBe(uio["1"]);
    expect(MODIFIER.darwin).toBe(uio.Meta);
    expect(MODIFIER.win32).toBe(uio.Ctrl);
  });

  test("on a Mac with a US layout: V and Z where they are printed", () => {
    expect(shortcutKey({ platform: "darwin", letter: "v", layout: { KeyV: "v", KeyZ: "z" }, macLayoutId: "com.apple.keylayout.US" })).toBe(uio.V);
    expect(shortcutKey({ platform: "darwin", letter: "z", layout: null, macLayoutId: null })).toBe(uio.Z);
  });

  test("on a Mac with Dvorak or AZERTY: the key that types the letter, so undo is never Cmd+W", () => {
    const dvorak = { KeyV: "k", Period: "v", Slash: "z", KeyZ: ";" };
    expect(shortcutKey({ platform: "darwin", letter: "v", layout: dvorak, macLayoutId: "com.apple.keylayout.Dvorak" })).toBe(uio.Period);
    expect(shortcutKey({ platform: "darwin", letter: "z", layout: dvorak, macLayoutId: "com.apple.keylayout.Dvorak" })).toBe(uio.Slash);
    const azerty = { KeyW: "z", KeyZ: "w", KeyV: "v" };
    expect(shortcutKey({ platform: "darwin", letter: "z", layout: azerty, macLayoutId: "com.apple.keylayout.French" })).toBe(uio.W);
  });

  test("on a Mac with a layout that turns QWERTY under Command, or one with no Latin letters: where V and Z are on QWERTY", () => {
    const dvorak = { KeyV: "k", Period: "v", Slash: "z" };
    expect(shortcutKey({ platform: "darwin", letter: "v", layout: dvorak, macLayoutId: "com.apple.keylayout.DVORAK-QWERTYCMD" })).toBe(uio.V);
    const russian = { KeyV: "м", KeyZ: "я" };
    expect(shortcutKey({ platform: "darwin", letter: "z", layout: russian, macLayoutId: "com.apple.keylayout.Russian" })).toBe(uio.Z);
  });

  test("on Windows: always the V and Z keys, which Windows names by letter on every layout", () => {
    expect(shortcutKey({ platform: "win32", letter: "z", layout: { KeyW: "z" }, macLayoutId: null })).toBe(uio.Z);
    expect(shortcutKey({ platform: "win32", letter: "v", layout: { Period: "v" }, macLayoutId: null })).toBe(uio.V);
  });

  test("a layout from a page is kept only as known key codes and single letters", () => {
    expect(parseLayout({ KeyV: "v", Period: "z", Evil: "v", KeyZ: "zz", KeyX: 3 })).toEqual({ KeyV: "v", Period: "z" });
    expect(parseLayout("nope")).toBeNull();
  });
});

describe("sending the shortcuts", () => {
  test("Command+V on a Mac and Control+Z on Windows, each announced first as the app's own", () => {
    let now = 0;
    const own = createOwnKeys(() => now);
    const sent: [number, number[]][] = [];
    const mac = createKeySender({ platform: "darwin", keyTap: (k, m) => void sent.push([k, m]), own, layout: () => ({ layout: null, macLayoutId: null }) });
    mac.paste();
    const win = createKeySender({ platform: "win32", keyTap: (k, m) => void sent.push([k, m]), own, layout: () => ({ layout: null, macLayoutId: null }) });
    win.undo();
    expect(sent).toEqual([[KEY_CODES.KeyV, [MODIFIER.darwin]], [KEY_CODES.KeyZ, [MODIFIER.win32]]]);
    for (let i = 0; i < 2; i++) {
      expect(own.isOwn({ tMs: 0, key: "Modifier", down: true })).toBe(true);
      expect(own.isOwn({ tMs: 0, key: "Other", down: true })).toBe(true);
      expect(own.isOwn({ tMs: 0, key: "Other", down: false })).toBe(true);
      expect(own.isOwn({ tMs: 0, key: "Modifier", down: false })).toBe(true);
    }
    expect(own.isOwn({ tMs: 0, key: "Other", down: true })).toBe(false);
    now++;
  });
});

/** Electron's clipboard, faked: items of typed entries, written at once. */
/** A format the system lists but will not give. */
const UNREADABLE = Symbol("unreadable");

function fakeElectronClipboard(start: Record<string, unknown>[]) {
  let items = start;
  const writes: Record<string, unknown>[][] = [];
  class Item implements ClipboardItemLike {
    constructor(readonly entries: Record<string, unknown>) {}
    get types() {
      return Object.keys(this.entries);
    }
    async getType(type: string) {
      const v = this.entries[type];
      if (v === UNREADABLE) throw new Error("cannot read this format");
      return v as Blob;
    }
  }
  // busy: another program holds the clipboard open. Electron's reads then find nothing and its writes do nothing,
  // without an error; only asking whether a type is there (which needs no opening) still shows what is.
  const clipboard: ClipboardLike & { failMarked?: boolean; busy?: boolean } = {
    read: async () => (clipboard.busy ? [] : items.map((e) => new Item(e))),
    has: async (type) => items.some((e) => type in e),
    write: async (next) => {
      if (clipboard.busy) return;
      const entries = next.map((i) => (i as Item).entries);
      if (clipboard.failMarked && entries.some((e) => Object.keys(e).some((k) => k.includes("osclipboard")))) throw new Error("refused");
      writes.push(entries);
      items = entries;
    },
    writeText: async (t) => {
      if (clipboard.busy) return;
      writes.push([{ "text/plain": t }]);
      items = [{ "text/plain": t }];
    },
    readText: async () => {
      if (clipboard.busy) return "";
      const v = items[0]?.["text/plain"];
      return typeof v === "string" ? v : v instanceof Blob ? v.text() : "";
    },
    clear: () => void (clipboard.busy || (items = [])),
  };
  return { clipboard, Item, writes, get items() {
    return items;
  } };
}

describe("the clipboard", () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 7, 7]);

  test("an image and its other formats come back byte for byte, in one write", async () => {
    const raw = 'electron application/osclipboard;format="public.tiff"';
    const fake = fakeElectronClipboard([{ "image/png": new Blob([PNG]), [raw]: new Blob([new Uint8Array([1, 2])]) }]);
    const board = createClipboard({ clipboard: fake.clipboard, Item: fake.Item, platform: "darwin" });
    const snap = await board.snapshot();
    await board.writeText("Hi.");
    await board.restore(snap);
    const back = fake.items[0]!;
    expect(Object.keys(back)).toEqual(["image/png", raw]);
    expect(new Uint8Array(await (back["image/png"] as Blob).arrayBuffer())).toEqual(PNG);
    expect(new Uint8Array(await (back[raw] as Blob).arrayBuffer())).toEqual(new Uint8Array([1, 2]));
  });

  test("an empty clipboard is cleared again", async () => {
    const fake = fakeElectronClipboard([]);
    const board = createClipboard({ clipboard: fake.clipboard, Item: fake.Item, platform: "darwin" });
    const snap = await board.snapshot();
    await board.writeText("Hi.");
    await board.restore(snap);
    expect(fake.items).toEqual([]);
  });

  test("holds compares with line ends made equal: Windows may give LF back as CRLF, and the English is still the English", async () => {
    const fake = fakeElectronClipboard([]);
    const board = createClipboard({ clipboard: fake.clipboard, Item: fake.Item, platform: "win32" });
    await board.writeText("Line one.\nLine two.");
    // What Windows gives back after a round trip through CF_UNICODETEXT.
    await fake.clipboard.writeText("Line one.\r\nLine two.");
    expect(await board.holds("Line one.\nLine two.")).toBe(true);
    await fake.clipboard.writeText("Line one.\rLine two.");
    expect(await board.holds("Line one.\nLine two.")).toBe(true);
    // Any other change is someone's copy.
    await fake.clipboard.writeText("Line one.\r\nLine two!");
    expect(await board.holds("Line one.\nLine two.")).toBe(false);
    await fake.clipboard.writeText("Line one. Line two.");
    expect(await board.holds("Line one.\nLine two.")).toBe(false);
  });

  test("the English is marked as passing, for clipboard histories that honor it: on a Mac and on Windows", async () => {
    for (const platform of ["darwin", "win32"] as const) {
      const fake = fakeElectronClipboard([]);
      const board = createClipboard({ clipboard: fake.clipboard, Item: fake.Item, platform });
      await board.writeText("Hi.");
      expect(Object.keys(fake.items[0]!)).toEqual(["text/plain", ...Object.keys(TRANSIENT[platform])]);
      expect(await board.holds("Hi.")).toBe(true);
      expect(await board.holds("Hi")).toBe(false);
    }
    expect(Object.keys(TRANSIENT.darwin)).toEqual([
      'electron application/osclipboard;format="org.nspasteboard.TransientType"',
      'electron application/osclipboard;format="org.nspasteboard.AutoGeneratedType"',
    ]);
    expect(Object.keys(TRANSIENT.win32)).toEqual([
      'electron application/osclipboard;format="ExcludeClipboardContentFromMonitorProcessing"',
      'electron application/osclipboard;format="CanIncludeInClipboardHistory"',
      'electron application/osclipboard;format="CanUploadToCloudClipboard"',
    ]);
  });

  test("the app's own English is told from a copy of the same words by its marks: a copy, or the words written again without them, is not the app's", async () => {
    for (const platform of ["darwin", "win32"] as const) {
      const fake = fakeElectronClipboard([]);
      const board = createClipboard({ clipboard: fake.clipboard, Item: fake.Item, platform });
      await board.writeText("Hi.");
      expect(board.ownMarked?.()).toBe(true);
      expect(await board.ours("Hi.")).toBe(true);
      expect(await board.ours("Hi")).toBe(false);
      // The person copies the same words; or a clipboard manager writes them back without the marks. Either way the
      // clipboard is left alone: at worst the English stays, never the person's older copy put over theirs.
      await fake.clipboard.writeText("Hi.");
      expect(await board.holds("Hi.")).toBe(true);
      expect(await board.ours("Hi.")).toBe(false);
    }
  });

  // Run 50169958950: "marked" false in all 18 writes on Windows. Electron lists in read() only the types it maps; a raw
  // format of the system is asked for with has() (electron.d.ts: "To check for a raw format ... use has()").
  test("the marks are looked for with has(), as Electron asks raw formats to be: read() need not list them", async () => {
    const fake = fakeElectronClipboard([]);
    const read = fake.clipboard.read;
    fake.clipboard.read = async () => (await read()).map((i) => new fake.Item(Object.fromEntries(i.types.filter((t) => !t.includes("osclipboard")).map((t) => [t, (i as InstanceType<typeof fake.Item>).entries[t]]))));
    const board = createClipboard({ clipboard: fake.clipboard, Item: fake.Item, platform: "win32" });
    await board.writeText("Hi.");
    expect(board.ownMarked?.()).toBe(true);
    expect(await board.ours("Hi.")).toBe(true);
    await fake.clipboard.writeText("Hi.");
    expect(await board.ours("Hi.")).toBe(false);
  });

  // Run 50176176318: Windows listed CanIncludeInClipboardHistory and CanUploadToCloudClipboard (4 bytes each) and not
  // ExcludeClipboardContentFromMonitorProcessing, which was written with no bytes: a format with no data is dropped.
  test("every mark is written with at least one byte: a mark with no data is dropped by Windows", () => {
    for (const platform of ["darwin", "win32"] as const) for (const [type, data] of Object.entries(TRANSIENT[platform])) expect(data.length, type).toBeGreaterThan(0);
  });

  test("English written plain, for the person to keep, carries none of the marks: on a Mac and on Windows", async () => {
    for (const platform of ["darwin", "win32"] as const) {
      const fake = fakeElectronClipboard([]);
      const board = createClipboard({ clipboard: fake.clipboard, Item: fake.Item, platform });
      await board.writeText("Hi.", { plain: true });
      expect(Object.keys(fake.items[0]!), platform).toEqual(["text/plain"]);
      expect(await board.holds("Hi.")).toBe(true);
      // Not the app's to put anything back over by its marks: the text alone tells, as where no mark is kept.
      expect(board.ownMarked?.()).toBe(false);
      expect(await board.ours("Hi.")).toBe(true);
    }
  });

  test("on Windows the mark looked for is one Windows was seen to keep, CanIncludeInClipboardHistory", async () => {
    const fake = fakeElectronClipboard([]);
    const has = fake.clipboard.has;
    fake.clipboard.has = async (type) => !type.includes("ExcludeClipboardContentFromMonitorProcessing") && has(type);
    const board = createClipboard({ clipboard: fake.clipboard, Item: fake.Item, platform: "win32" });
    await board.writeText("Hi.");
    expect(board.ownMarked?.()).toBe(true);
  });

  // Review of run 11, Minor 2: no take waits for the second look.
  test("a mark not there at the first look is looked for again after the paste: the write does not wait for it", async () => {
    const fake = fakeElectronClipboard([]);
    const has = fake.clipboard.has;
    let looks = 0;
    fake.clipboard.has = async (type) => (type.includes("osclipboard") && ++looks === 1 ? false : has(type));
    const board = createClipboard({ clipboard: fake.clipboard, Item: fake.Item, platform: "win32" });
    await board.writeText("Hi.");
    expect(looks).toBe(1);
    board.pasted?.();
    expect(await board.ours("Hi.")).toBe(true);
    expect(looks).toBe(3);
    // Marked, as the second look found: a copy of the same words is not the app's.
    await fake.clipboard.writeText("Hi.");
    expect(await board.ours("Hi.")).toBe(false);
  });

  test("asked before the paste's second look (a second take, or no paste at all), the second look is made then", async () => {
    const fake = fakeElectronClipboard([]);
    const has = fake.clipboard.has;
    let looks = 0;
    fake.clipboard.has = async (type) => (type.includes("osclipboard") && ++looks === 1 ? false : has(type));
    const board = createClipboard({ clipboard: fake.clipboard, Item: fake.Item, platform: "win32" });
    await board.writeText("Hi.");
    expect(await board.ours("Hi.")).toBe(true);
    await fake.clipboard.writeText("Hi.");
    expect(await board.ours("Hi.")).toBe(false);
  });

  test("where the marks are not there when the English is written (refused, or not kept), the text alone tells, as before", async () => {
    const plain = fakeElectronClipboard([]);
    plain.clipboard.failMarked = true;
    const unmarked = createClipboard({ clipboard: plain.clipboard, Item: plain.Item, platform: "darwin" });
    await unmarked.writeText("Hi.");
    expect(unmarked.ownMarked?.()).toBe(false);
    expect(await unmarked.ours("Hi.")).toBe(true);
    const dropped = fakeElectronClipboard([]);
    dropped.clipboard.has = async (type) => !type.includes("osclipboard") && dropped.items.some((e) => type in e);
    const board = createClipboard({ clipboard: dropped.clipboard, Item: dropped.Item, platform: "win32" });
    await board.writeText("Hi.");
    expect(board.ownMarked?.()).toBe(false);
    expect(await board.ours("Hi.")).toBe(true);
  });

  test("only the English the app wrote last is its own: other words, or none written yet, are not", async () => {
    const fake = fakeElectronClipboard([{ "text/plain": "Hi." }]);
    const board = createClipboard({ clipboard: fake.clipboard, Item: fake.Item, platform: "darwin" });
    expect(await board.ours("Hi.")).toBe(false);
    await board.writeText("There.");
    await fake.clipboard.writeText("Hi.");
    expect(await board.ours("Hi.")).toBe(false);
  });

  test("if the marks are refused, the English is written plain", async () => {
    const fake = fakeElectronClipboard([]);
    fake.clipboard.failMarked = true;
    const board = createClipboard({ clipboard: fake.clipboard, Item: fake.Item, platform: "darwin" });
    await board.writeText("Hi.");
    expect(fake.items).toEqual([{ "text/plain": "Hi." }]);
  });

  test("one format that cannot be read is left out; the rest are kept", async () => {
    const fake = fakeElectronClipboard([{ "text/plain": "mine", "x-private/odd": UNREADABLE, "image/png": new Blob([PNG]) }]);
    const board = createClipboard({ clipboard: fake.clipboard, Item: fake.Item, platform: "darwin" });
    const snap = await board.snapshot();
    expect(snap.items[0]!.map((e) => e.type)).toEqual(["text/plain", "image/png"]);
  });

  test("a clipboard with something on it but nothing readable is a failed snapshot, so nothing half read is put back", async () => {
    const fake = fakeElectronClipboard([{ "x-private/odd": UNREADABLE }]);
    const board = createClipboard({ clipboard: fake.clipboard, Item: fake.Item, platform: "darwin" });
    await expect(board.snapshot()).rejects.toThrow();
  });

  test("a busy clipboard is told from an empty one: finding nothing while the system lists formats throws, to be tried again", async () => {
    const fake = fakeElectronClipboard([{ "text/plain": "mine" }]);
    const board = createClipboard({ clipboard: fake.clipboard, Item: fake.Item, platform: "win32" });
    fake.clipboard.busy = true;
    await expect(board.snapshot()).rejects.toThrow(/busy/);
    await expect(board.holds("Hi.")).rejects.toThrow(/busy/);
    fake.clipboard.busy = false;
    expect(await board.holds("mine")).toBe(true);
    const empty = fakeElectronClipboard([]);
    const none = createClipboard({ clipboard: empty.clipboard, Item: empty.Item, platform: "win32" });
    expect(await none.snapshot()).toEqual({ items: [] });
    expect(await none.holds("Hi.")).toBe(false);
  });

  test("restorePlain puts back only the standard formats", async () => {
    const raw = 'electron application/osclipboard;format="public.tiff"';
    const fake = fakeElectronClipboard([{ "text/plain": "mine", "image/png": new Blob([PNG]), [raw]: new Blob([new Uint8Array([1])]) }]);
    const board = createClipboard({ clipboard: fake.clipboard, Item: fake.Item, platform: "darwin" });
    const snap = await board.snapshot();
    await board.writeText("Hi.");
    await board.restorePlain(snap);
    expect(Object.keys(fake.items[0]!)).toEqual(["text/plain", "image/png"]);
  });
});

describe("the target app's process", () => {
  test("exists unless the system says there is no such process", () => {
    const err = (code: string) => () => {
      throw Object.assign(new Error(code), { code });
    };
    expect(processExists(42, () => {})).toBe(true);
    expect(processExists(42, err("EPERM"))).toBe(true);
    expect(processExists(42, err("ESRCH"))).toBe(false);
  });

  test("is brought to the front on Windows by its id, and only by a whole number", () => {
    expect(appActivateCommand(4242).at(-1)).toContain("(New-Object -ComObject WScript.Shell).AppActivate(4242) | Out-Null");
    expect(() => appActivateCommand(Number.NaN)).toThrow();
    expect(() => appActivateCommand(1.5)).toThrow();
  });

  test("on Windows the target is asked for by id only when a window of this app's own has the front; never on a Mac", async () => {
    // From the check panel (or settings, or the tray's menu) the front is handed back. Another app the person brought
    // to the front since keeps it: nothing is pulled away from it, and the English is left on the clipboard.
    const asked: number[] = [];
    const deps = (platform: NodeJS.Platform, ours: boolean) =>
      typingDeps({
        platform,
        clipboard: null as never,
        keys: null as never,
        hidePanel: async () => {},
        getFrontmost: async () => (ours ? null : { name: "Another app", pid: 8 }),
        oursInFront: async () => ours,
        canSendKeys: () => true,
        keysHeld: () => false,
        activateByPid: async (pid) => (asked.push(pid), { outcome: "answered" as const, startMs: 0, askMs: 0 }),
      });
    await deps("win32", true).activate({ name: "Notepad", pid: 7 });
    await deps("win32", false).activate({ name: "Notepad", pid: 7 });
    await deps("darwin", true).activate({ name: "TextEdit", pid: 7 });
    expect(asked).toEqual([7]);
  });

  // Run 50181654553: asking Windows for a window whose app does not answer (busy, or held still) never finished; the
  // keys then sent were not handled as typed. Asking a healthy app took 0.35 to 0.83 s, most of it PowerShell starting,
  // which on a cold or virtual machine can take longer than the limit: only the ask itself running long counts.
  describe("asking Windows for the target's window", () => {
    afterEach(() => vi.useRealTimers());
    /** A made-up PowerShell: says its first line after `startMs`, then ends after `askMs` more; null: never. */
    const fakeSpawn = (startMs: number | null, askMs: number | null) => {
      const made: { file: string; args: string[]; killed: boolean; running: boolean }[] = [];
      const spawn = (file: string, args: string[]) => {
        const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), kill: () => true });
        const rec = { file, args, killed: false, running: true };
        made.push(rec);
        const timers: ReturnType<typeof setTimeout>[] = [];
        const exit = (code: number | null) => {
          if (!rec.running) return;
          rec.running = false;
          for (const t of timers) clearTimeout(t);
          child.emit("close", code);
        };
        child.kill = () => {
          rec.killed = true;
          exit(null);
          return true;
        };
        if (startMs !== null)
          timers.push(
            setTimeout(() => {
              child.stdout.emit("data", Buffer.from(`${ASK_READY_LINE}\r\n`));
              if (askMs !== null) timers.push(setTimeout(() => exit(0), askMs));
            }, startMs),
          );
        return child;
      };
      return { spawn, made };
    };
    const ask = async (startMs: number | null, askMs: number | null) => {
      vi.useFakeTimers();
      const fake = fakeSpawn(startMs, askMs);
      const answer = askForWindow(7, { spawn: fake.spawn, now: () => Date.now() });
      await vi.runAllTimersAsync();
      return { answer: await answer, made: fake.made, timersLeft: vi.getTimerCount() };
    };

    test("a slow start and a quick ask: answered, with both times told", async () => {
      const { answer } = await ask(5_000, 300);
      expect(answer).toEqual({ outcome: "answered", startMs: 5_000, askMs: 300 });
    });

    test("a quick start and an ask that runs to its limit: not answering, and the asking is ended", async () => {
      const { answer, made, timersLeft } = await ask(400, null);
      expect(answer).toEqual({ outcome: "not answering", startMs: 400, askMs: ASK_LIMIT_MS });
      expect(made[0]!.killed).toBe(true);
      expect(made[0]!.running).toBe(false);
      expect(timersLeft).toBe(0);
    });

    test("the first line never comes: could not ask (no key is held back for it), and the asking is ended at its cap", async () => {
      const { answer, made, timersLeft } = await ask(null, null);
      expect(answer).toEqual({ outcome: "could not ask", startMs: WHOLE_ASK_CAP_MS, askMs: null });
      expect(made[0]!.killed).toBe(true);
      expect(made[0]!.running).toBe(false);
      expect(timersLeft).toBe(0);
    });

    test("a start so slow the whole cap comes before the ask's limit: could not ask, not a target not answering", async () => {
      const { answer } = await ask(WHOLE_ASK_CAP_MS - 500, null);
      expect(answer.outcome).toBe("could not ask");
    });

    test("PowerShell that fails, or cannot be started, says nothing about the app: could not ask", async () => {
      vi.useFakeTimers();
      const failing = () => {
        const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), kill: () => true });
        setTimeout(() => child.emit("error", new Error("ENOENT")), 10);
        return child;
      };
      const answer = askForWindow(7, { spawn: failing, now: () => Date.now() });
      await vi.runAllTimersAsync();
      expect((await answer).outcome).toBe("could not ask");
      expect(vi.getTimerCount()).toBe(0);
    });

    test("the script says its first line before it makes anything, then asks: no compiling on the way", () => {
      const script = appActivateCommand(4242).at(-1)!;
      expect(script.indexOf(ASK_READY_LINE)).toBeLessThan(script.indexOf("New-Object"));
      expect(script).toContain("AppActivate(4242)");
      expect(script).not.toContain("Add-Type");
    });
  });

  test("a target that did not answer when asked for is told to the typer, and recorded", async () => {
    const traced: [string, unknown][] = [];
    const deps = (answered: boolean) =>
      typingDeps({
        platform: "win32",
        clipboard: null as never,
        keys: null as never,
        hidePanel: async () => {},
        getFrontmost: async () => null,
        oursInFront: async () => true,
        canSendKeys: () => true,
        keysHeld: () => false,
        activateByPid: async () => (answered ? { outcome: "answered", startMs: 500, askMs: 40 } : { outcome: "not answering", startMs: 500, askMs: ASK_LIMIT_MS }),
        trace: (step, detail) => void traced.push([step, detail]),
      });
    expect(await deps(true).activate({ name: "Notepad", pid: 7 })).toBe(true);
    expect(await deps(false).activate({ name: "Notepad", pid: 7 })).toBe(false);
    expect(traced).toEqual([
      ["asked for the target", { ok: true, outcome: "answered", startMs: 500, askMs: 40 }],
      ["asked for the target", { ok: false, outcome: "not answering", startMs: 500, askMs: ASK_LIMIT_MS }],
    ]);
  });

  test("on Windows, the target is asked for once more when the wait for it ends with nobody else in front; never on a Mac", async () => {
    const traced: [string, unknown][] = [];
    const asked: number[] = [];
    const deps = (platform: NodeJS.Platform, outcome: AskResult["outcome"], ours: boolean, chosen = false) =>
      typingDeps({
        platform,
        clipboard: null as never,
        keys: null as never,
        hidePanel: async () => {},
        getFrontmost: async () => null,
        oursInFront: async () => ours,
        ourWindowChosen: () => chosen,
        canSendKeys: () => true,
        keysHeld: () => false,
        activateByPid: async (pid) => (asked.push(pid), { outcome, startMs: 300, askMs: outcome === "could not ask" ? null : 40 }),
        trace: (step, detail) => void traced.push([step, detail]),
      });
    expect(deps("darwin", "answered", false).askAgain).toBeUndefined();
    expect(await deps("win32", "answered", false).askAgain!({ name: "Notepad", pid: 7 })).toBe("asked");
    // A hidden panel that still holds the front is not a choice: the addon says ours, and the target is asked for.
    expect(await deps("win32", "not answering", true).askAgain!({ name: "Notepad", pid: 8 })).toBe("not answering");
    // Could not ask: nothing is known of the app, and the front is looked at next.
    expect(await deps("win32", "could not ask", false).askAgain!({ name: "Notepad", pid: 9 })).toBe("asked");
    // A window of this app's own that the person chose (settings, first run, the quit question): nothing is asked.
    expect(await deps("win32", "answered", true, true).askAgain!({ name: "Notepad", pid: 10 })).toBe("our window");
    expect(asked).toEqual([7, 8, 9]);
    expect(traced).toEqual([
      ["asked again for the target", { ok: true, outcome: "answered", ours: false, startMs: 300, askMs: 40 }],
      ["asked again for the target", { ok: false, outcome: "not answering", ours: true, startMs: 300, askMs: 40 }],
      ["asked again for the target", { ok: true, outcome: "could not ask", ours: false, startMs: 300 }],
    ]);
  });

  test("on Windows, a first ask that could not be made says so, so that no second ask is made", async () => {
    const deps = typingDeps({
      platform: "win32",
      clipboard: null as never,
      keys: null as never,
      hidePanel: async () => {},
      getFrontmost: async () => null,
      oursInFront: async () => true,
      canSendKeys: () => true,
      keysHeld: () => false,
      activateByPid: async () => ({ outcome: "could not ask", startMs: 8000, askMs: null }),
    });
    expect(await deps.activate({ name: "Notepad", pid: 7 })).toBe("could not ask");
  });

  test("the app in front is told by its window on Windows only (on a Mac the id may be a dropdown or a popover)", () => {
    const deps = (platform: NodeJS.Platform) =>
      typingDeps({
        platform,
        clipboard: null as never,
        keys: null as never,
        hidePanel: async () => {},
        getFrontmost: async () => null,
        oursInFront: async () => false,
        canSendKeys: () => true,
        keysHeld: () => false,
        activateByPid: async () => ({ outcome: "answered" as const, startMs: 0, askMs: 0 }),
      });
    expect(deps("win32").byWindow).toBe(true);
    expect(deps("darwin").byWindow).toBe(false);
  });

  describe("the check panel takes the keyboard", () => {
    const setup = (platform: NodeJS.Platform, ours: boolean) => {
      const calls: string[] = [];
      const d = {
        platform,
        focus: () => void calls.push("focus"),
        ours: async () => (calls.push("look"), ours),
        sleep: async () => {},
      };
      return { d, calls };
    };

    test("on a Mac, focus alone", async () => {
      const mac = setup("darwin", false);
      expect(await takeKeyboard(mac.d)).toBe("focused");
      expect(mac.calls).toEqual(["focus"]);
    });

    test("on Windows, focus, then the system is asked whether it took, for the trace; no key is pressed either way (run 50145161348: focused at the first ask)", async () => {
      const took = setup("win32", true);
      expect(await takeKeyboard(took.d)).toBe("focused");
      expect(took.calls).toEqual(["focus", "look"]);
      const refused = setup("win32", false);
      expect(await takeKeyboard(refused.d)).toBe("refused");
      expect(refused.calls).toEqual(["focus", "look"]);
    });
  });
});
