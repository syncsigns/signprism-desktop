import { describe, expect, test, vi } from "vitest";
import type { Frontmost } from "./frontmost";
import { createFakeListener } from "./keyListener";
import { defaultSettings } from "./settingsStore";
import { registerKeys } from "./shortcuts";
import { REPEAT_GAP_MS } from "./taps";
import { createQuitGate } from "./quitGate";
import { CLIPBOARD_TRY_MS, ClipboardBusy, createTyper, FRONT_WAIT_MS, KEYS_UP_WAIT_MS, PASTE_SETTLE_MS, POLL_MS, RESTORE_TRY_MS, restoreOnQuit, typeAtCursor } from "./typeAtCursor";
import type { ClipboardSnapshot, TypeDeps } from "./typeAtCursor";

const TEXTEDIT: Frontmost = { name: "TextEdit", pid: 501 };
const SLACK: Frontmost = { name: "Slack", pid: 777 };
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);

/** A clipboard in memory: what it holds, as the system's entries. */
function fakeClipboard(start: ClipboardSnapshot) {
  let held: ClipboardSnapshot = start;
  /** What the app itself last wrote: a copy of the same words by anyone else is another clipboard. */
  let own: ClipboardSnapshot | null = null;
  /** Whether the app's last write was plain, with no marks to keep it out of clipboard histories. */
  let plain: boolean | null = null;
  const holds = async (t: string) => held.items.length === 1 && held.items[0]!.length === 1 && held.items[0]![0]!.data === t;
  return {
    get held() {
      return held;
    },
    get plain() {
      return plain;
    },
    /** Someone else copies something. */
    copyElsewhere(text: string) {
      held = { items: [[{ type: "text/plain", data: text }]] };
    },
    /** Someone else copies something of any kind (a picture, files). */
    copyItems(s: ClipboardSnapshot) {
      held = structuredClone(s);
    },
    clipboard: {
      snapshot: async () => structuredClone(held),
      restore: async (s: ClipboardSnapshot) => void (held = structuredClone(s)),
      restorePlain: async (s: ClipboardSnapshot) => void (held = { items: s.items.map((i) => i.filter((e) => e.type === "text/plain" || e.type === "image/png")).filter((i) => i.length) }),
      writeText: async (t: string, o?: { plain?: boolean }) => {
        held = own = { items: [[{ type: "text/plain", data: t }]] };
        plain = o?.plain === true;
      },
      holds,
      ours: async (t: string) => held === own && (await holds(t)),
    },
  };
}

/** Every call recorded in order; the app in front, the permission and the keys as the test sets them. */
/**
 * busy: another program holds the clipboard open at this time (ms), as on Windows. Then, like Electron's, a read finds
 * nothing (here, as the platform layer tells it: an error) and a write does nothing, without an error.
 */
/**
 * slowRead: the app in front takes the paste in this long after the keys went out (a slow or busy app), and pastes
 * what the clipboard holds then: `pasted()` says what that was.
 */
function setup(o: { gate?: boolean; front?: (calls: number) => Frontmost | null; canSend?: boolean; exists?: boolean; held?: (ms: number) => boolean; pasteThrows?: boolean; restoreThrows?: boolean; start?: ClipboardSnapshot; onPaste?(): void; busy?: (ms: number) => boolean; slowRead?: number } = {}) {
  const calls: string[] = [];
  const lookedAgain: string[][] = [];
  let now = 0;
  let fronts = 0;
  const board = fakeClipboard(o.start ?? { items: [[{ type: "text/plain", data: "before" }]] });
  const rec = <T>(name: string, fn: () => T) => {
    calls.push(name);
    return fn();
  };
  /** With gate, the wait before a restore lasts until the test lets it go. */
  let open: () => void = () => {};
  let gate = new Promise<void>((resolve) => (open = resolve));
  const busy = () => o.busy?.(now) ?? false;
  /** When the slow app reads the clipboard, and what it found there. */
  let readAt: number | null = null;
  const pastes: unknown[] = [];
  const textHeld = () => board.held.items[0]?.find((e) => e.type === "text/plain")?.data ?? null;
  const readIfDue = (until: number) => {
    if (readAt !== null && readAt <= until) {
      pastes.push(textHeld());
      readAt = null;
    }
  };
  const refused = () => Promise.reject(new ClipboardBusy());
  const deps: TypeDeps = {
    clipboard: {
      snapshot: () => rec("snapshot", () => (busy() ? refused() : board.clipboard.snapshot())),
      restore: (s) =>
        rec("restore", () => {
          if (o.restoreThrows) throw new Error("refused");
          return busy() ? Promise.resolve() : board.clipboard.restore(s);
        }),
      restorePlain: (s) => rec("restorePlain", () => (busy() ? Promise.resolve() : board.clipboard.restorePlain(s))),
      writeText: (t, w) => rec(w?.plain ? "write plain" : "write", () => (busy() ? Promise.resolve() : board.clipboard.writeText(t, w))),
      holds: (t) => (busy() ? refused() : board.clipboard.holds(t)),
      ours: (t) => (busy() ? refused() : board.clipboard.ours(t)),
      pasted: () => void lookedAgain.push([...calls]),
    },
    hidePanel: async () => void calls.push("hide"),
    activate: async () => (calls.push("activate"), true),
    getFrontmost: async () => {
      calls.push("check");
      return (o.front ?? (() => TEXTEDIT))(++fronts);
    },
    exists: () => o.exists ?? true,
    canSendKeys: () => o.canSend ?? true,
    keysHeld: () => (o.held ? o.held(now) : false),
    sendPaste: async () => {
      calls.push("paste");
      if (o.slowRead !== undefined) readAt = now + o.slowRead;
      o.onPaste?.();
      if (o.pasteThrows) throw new Error("no paste");
    },
    sleep: async (ms) => {
      if (o.gate && ms === PASTE_SETTLE_MS) await gate;
      // The clipboard holds still through a wait: a read due within it finds what is there now.
      readIfDue(now + ms);
      now += ms;
    },
    now: () => now,
  };
  const release = () => {
    open();
    gate = new Promise<void>((resolve) => (open = resolve));
  };
  /** What the slow app pasted, each time: a read still due is made now. */
  const pasted = () => {
    readIfDue(Number.POSITIVE_INFINITY);
    return pastes;
  };
  return { deps, calls, board, elapsed: () => now, release, at: (ms: number) => (now = ms), pasted, lookedAgain };
}

/** Lets every promise that can move on do so. */
async function flush() {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("typeAtCursor", () => {
  // Run 50181654553: keys sent to a window brought to the front while its app was not answering were not handled as
  // typed: Type it's Undo took the first text out of a held Notepad and its paste never landed.
  test("a target that does not answer when asked for gets no key: the English is left on the clipboard, and the panel stays", async () => {
    const t = setup();
    t.deps.activate = async () => (t.calls.push("activate"), false);
    let stepRan = false;
    const result = await createTyper(t.deps).type(TEXTEDIT, "Hi.", { beforePaste: async () => (stepRan = true) });
    expect(result).toEqual({ typed: false, reason: "not_answering" });
    expect(stepRan).toBe(false);
    expect(t.calls).not.toContain("paste");
    expect(t.calls).not.toContain("hide");
    await flush();
    expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "Hi." }]] });
  });

  test("with keepClipboard (the note's offer), English that is not pasted never stays on the clipboard: the person's copy comes back", async () => {
    for (const [why, change] of [
      ["not answering", (t: ReturnType<typeof setup>) => (t.deps.activate = async () => false)],
      ["another app in front", (t: ReturnType<typeof setup>) => (t.deps.getFrontmost = async () => SLACK)],
      ["the step before the paste refused", () => {}],
    ] as const) {
      const t = setup();
      change(t);
      const typer = createTyper(t.deps);
      const result = await typer.type(TEXTEDIT, "Hi.", { keepClipboard: true, ...(why.startsWith("the step") ? { beforePaste: async () => false } : {}) });
      expect(result.typed, why).toBe(false);
      await typer.settled();
      expect(t.board.held, why).toEqual({ items: [[{ type: "text/plain", data: "before" }]] });
    }
  });

  // R2: an error before the step before the paste (the offer's Undo) leaves nothing of the English behind.
  test("with keepClipboard, an error before the step: the person's copy is back by the time the error comes out", async () => {
    for (const [why, change] of [
      ["activate throws", (t: ReturnType<typeof setup>) => (t.deps.activate = async () => Promise.reject(new Error("activate went wrong")))],
      ["the front cannot be read", (t: ReturnType<typeof setup>) => (t.deps.getFrontmost = async () => Promise.reject(new Error("no front")))],
    ] as const) {
      const t = setup();
      change(t);
      let stepRan = false;
      const typing = createTyper(t.deps).type(TEXTEDIT, "Hi.", { keepClipboard: true, beforePaste: async () => (stepRan = true) });
      await expect(typing, why).rejects.toThrow();
      expect(stepRan, why).toBe(false);
      expect(t.board.held, why).toEqual({ items: [[{ type: "text/plain", data: "before" }]] });
    }
    // Without keepClipboard (Type it from the check panel, which says where the English is), the English stays.
    const t = setup();
    t.deps.activate = async () => Promise.reject(new Error("activate went wrong"));
    await expect(createTyper(t.deps).type(TEXTEDIT, "Hi.")).rejects.toThrow();
    await flush();
    expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "Hi." }]] });
  });

  test("with keepClipboard, an error once the step has begun (its Undo may have gone out): the English is not taken off", async () => {
    const t = setup();
    const typer = createTyper(t.deps);
    await expect(typer.type(TEXTEDIT, "Hi.", { keepClipboard: true, beforePaste: async () => Promise.reject(new Error("undo went wrong")) })).rejects.toThrow();
    await typer.settled();
    expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "Hi." }]] });
  });

  test("the clipboard is told once the paste has gone out, for its second look at the mark; never when no paste went", async () => {
    const t = setup();
    await typeAtCursor(t.deps, TEXTEDIT, "Hi.");
    expect(t.lookedAgain).toHaveLength(1);
    expect(t.lookedAgain[0]!.at(-1)).toBe("paste");
    const failed = setup({ pasteThrows: true });
    await typeAtCursor(failed.deps, TEXTEDIT, "Hi.");
    expect(failed.lookedAgain).toEqual([]);
  });


  test("the calls happen in order: snapshot, write, activate, hide, check, check again, paste, restore", async () => {
    // Activate before the panel hides: on Windows only the app in front may hand the front on (platform.ts).
    const t = setup();
    expect(await typeAtCursor(t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: true });
    expect(t.calls).toEqual(["snapshot", "write", "activate", "hide", "check", "check", "paste", "restore"]);
    expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "before" }]] });
  });

  test("the paste comes PASTE_SETTLE_MS before the restore, and the English is on the clipboard when it does", async () => {
    let atPaste: unknown;
    const t = setup({ onPaste: () => (atPaste = structuredClone(t.board.held)) });
    const before = t.elapsed();
    await typeAtCursor(t.deps, TEXTEDIT, "Hi.");
    expect(atPaste).toEqual({ items: [[{ type: "text/plain", data: "Hi." }]] });
    expect(t.elapsed() - before).toBeGreaterThanOrEqual(PASTE_SETTLE_MS);
  });

  // Run 50372451260: the check panel let go of the keyboard for "sending", Windows had not given it to Notepad a second
  // later, and nothing asked for Notepad: the English was left on the clipboard though nobody else had the front.
  describe("the target not in front when the wait ends, on Windows", () => {
    const waitLooks = FRONT_WAIT_MS / POLL_MS + 1;
    const traced = (t: ReturnType<typeof setup>) => {
      const steps: [string, unknown][] = [];
      t.deps.trace = (step, detail) => void steps.push([step, detail]);
      return steps;
    };
    const inFrontRecords = (steps: [string, unknown][]) => steps.filter(([s]) => s === "target in front");

    test("nobody in front: the target is asked for once more, and once in front the Undo, then the paste", async () => {
      let asked = 0;
      const t = setup({ front: () => (asked > 0 ? TEXTEDIT : null) });
      const steps = traced(t);
      t.deps.askAgain = async (target) => (expect(target).toEqual(TEXTEDIT), asked++, t.calls.push("ask again"), "asked");
      const typer = createTyper(t.deps);
      const result = await typer.type(TEXTEDIT, "Hi.", { beforePaste: async () => (t.calls.push("undo"), true) });
      await typer.settled();
      expect(result).toEqual({ typed: true });
      expect(asked).toBe(1);
      const order = t.calls.filter((c) => c !== "check");
      expect(order).toEqual(["snapshot", "write", "activate", "hide", "ask again", "undo", "paste", "restore"]);
      expect(inFrontRecords(steps)).toEqual([["target in front", { ok: true, again: "asked" }]]);
    });

    test("another app in front: it is the person's choice, nothing is asked, no key goes, and the record names the app", async () => {
      const t = setup({ front: () => SLACK });
      const steps = traced(t);
      const askAgain = vi.fn(async () => "asked" as const);
      t.deps.askAgain = askAgain;
      expect(await typeAtCursor(t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: false, reason: "focus_changed" });
      expect(askAgain).not.toHaveBeenCalled();
      expect(t.calls).not.toContain("paste");
      expect(inFrontRecords(steps)).toEqual([["target in front", { ok: false, front: "another app", frontName: "Slack" }]]);
    });

    test("another window of the target's own app in front (a Save As): nothing is asked, and no key goes", async () => {
      const target: Frontmost = { ...TEXTEDIT, windowId: 1 };
      const t = setup({ front: () => ({ ...TEXTEDIT, windowId: 2 }) });
      t.deps.byWindow = true;
      const steps = traced(t);
      const askAgain = vi.fn(async () => "asked" as const);
      t.deps.askAgain = askAgain;
      expect(await typeAtCursor(t.deps, target, "Hi.")).toEqual({ typed: false, reason: "focus_changed" });
      expect(askAgain).not.toHaveBeenCalled();
      expect(t.calls).not.toContain("paste");
      expect(inFrontRecords(steps)).toEqual([["target in front", { ok: false, front: "the target's other window", frontName: "TextEdit" }]]);
    });

    test("a window of this app's own that the person chose has the keyboard: their choice, no key goes, and no second wait", async () => {
      const t = setup({ front: () => null });
      const steps = traced(t);
      t.deps.askAgain = async () => "our window";
      expect(await typeAtCursor(t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: false, reason: "focus_changed" });
      expect(t.calls).not.toContain("paste");
      expect(t.elapsed()).toBeLessThan(2 * FRONT_WAIT_MS);
      expect(inFrontRecords(steps)).toEqual([["target in front", { ok: false, again: "our window", front: "our window" }]]);
    });

    test("the first ask could not be made at all: no second ask, and the outcome comes as before", async () => {
      const t = setup({ front: () => null });
      const steps = traced(t);
      t.deps.activate = async () => (t.calls.push("activate"), "could not ask");
      const askAgain = vi.fn(async () => "asked" as const);
      t.deps.askAgain = askAgain;
      expect(await typeAtCursor(t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: false, reason: "focus_changed" });
      expect(askAgain).not.toHaveBeenCalled();
      expect(t.elapsed()).toBeLessThan(2 * FRONT_WAIT_MS);
      expect(inFrontRecords(steps)).toEqual([["target in front", { ok: false, again: "could not ask before", front: "none" }]]);
    });

    test("the first ask could not be made, and the target comes to the front: the English is pasted, as before", async () => {
      const t = setup();
      t.deps.activate = async () => "could not ask";
      expect(await typeAtCursor(t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: true });
    });

    test("asked once more and still not in front: no key goes, and it is not asked a third time", async () => {
      const t = setup({ front: () => null });
      const steps = traced(t);
      const askAgain = vi.fn(async () => "asked" as const);
      t.deps.askAgain = askAgain;
      expect(await typeAtCursor(t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: false, reason: "focus_changed" });
      expect(askAgain).toHaveBeenCalledTimes(1);
      expect(t.calls).not.toContain("paste");
      expect(t.elapsed()).toBeGreaterThanOrEqual(2 * FRONT_WAIT_MS);
      expect(inFrontRecords(steps)).toEqual([["target in front", { ok: false, again: "asked", front: "none" }]]);
      expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "Hi." }]] });
    });

    test("asked once more and the app does not answer: no key goes, reason not_answering", async () => {
      const t = setup({ front: () => null });
      t.deps.askAgain = async () => "not answering";
      expect(await typeAtCursor(t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: false, reason: "not_answering" });
      expect(t.calls).not.toContain("paste");
    });

    test("the target's app gone during the wait: nothing is asked, reason target_gone", async () => {
      const t = setup({ front: () => null });
      let looks = 0;
      t.deps.exists = () => ++looks === 1;
      const askAgain = vi.fn(async () => "asked" as const);
      t.deps.askAgain = askAgain;
      expect(await typeAtCursor(t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: false, reason: "target_gone" });
      expect(askAgain).not.toHaveBeenCalled();
    });

    test("with no second ask (a Mac): one wait, as before", async () => {
      const t = setup({ front: () => null });
      expect(await typeAtCursor(t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: false, reason: "focus_changed" });
      expect(t.calls.filter((c) => c === "check").length).toBeLessThanOrEqual(waitLooks + 1);
    });
  });

  test("if another app is frontmost after 1 second: no paste, no restore, reason focus_changed", async () => {
    const t = setup({ front: () => SLACK });
    expect(await typeAtCursor(t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: false, reason: "focus_changed" });
    expect(t.calls).not.toContain("paste");
    expect(t.calls).not.toContain("restore");
    expect(t.elapsed()).toBeGreaterThanOrEqual(FRONT_WAIT_MS);
    expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "Hi." }]] });
  });

  test("the target that comes to the front within the second is typed into", async () => {
    const t = setup({ front: (n) => (n < 4 ? SLACK : TEXTEDIT) });
    expect(await typeAtCursor(t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: true });
    // Four looks while it comes to the front, and one more right before the paste.
    expect(t.calls.filter((c) => c === "check")).toHaveLength(5);
  });

  test("if the target is gone: no paste, reason target_gone", async () => {
    const t = setup({ exists: false });
    expect(await typeAtCursor(t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: false, reason: "target_gone" });
    expect(t.calls).not.toContain("paste");
    expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "Hi." }]] });
  });

  test("without permission: no paste, reason no_permission, English left on the clipboard", async () => {
    const t = setup({ canSend: false });
    expect(await typeAtCursor(t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: false, reason: "no_permission" });
    // Written again plain: it is the person's now (final desktop review M3).
    expect(t.calls).toEqual(["snapshot", "write", "write plain"]);
    expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "Hi." }]] });
  });

  test("an image on the clipboard before is the same image after", async () => {
    const image: ClipboardSnapshot = {
      items: [[
        { type: "image/png", data: PNG },
        { type: 'electron application/osclipboard;format="public.tiff"', data: new Uint8Array([9, 9, 9]) },
      ]],
    };
    const t = setup({ start: image });
    await typeAtCursor(t.deps, TEXTEDIT, "Hi.");
    const after = t.board.held.items[0]!;
    expect(after.map((e) => e.type)).toEqual(["image/png", 'electron application/osclipboard;format="public.tiff"']);
    expect(Buffer.from(after[0]!.data as Uint8Array).equals(Buffer.from(PNG))).toBe(true);
  });

  test("a paste that throws leaves the English on the clipboard, as the panel then says, with reason paste_failed", async () => {
    const t = setup({ pasteThrows: true });
    expect(await typeAtCursor(t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: false, reason: "paste_failed" });
    expect(t.calls).not.toContain("restore");
    expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "Hi." }]] });
  });

  test("something copied by the person between the paste and the restore is kept", async () => {
    const t = setup({ onPaste: () => t.board.copyElsewhere("mine") });
    expect(await typeAtCursor(t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: true });
    expect(t.calls).not.toContain("restore");
    expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "mine" }]] });
  });

  test("an empty clipboard before is empty after", async () => {
    const t = setup({ start: { items: [] } });
    await typeAtCursor(t.deps, TEXTEDIT, "Hi.");
    expect(t.board.held).toEqual({ items: [] });
  });

  test("the paste waits until no key is held: the sign key, still down, must not join the paste's shortcut", async () => {
    const t = setup({ held: (ms) => ms < 300 });
    expect(await typeAtCursor(t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: true });
    expect(t.elapsed()).toBeGreaterThanOrEqual(300);
  });

  test("a key held past a second: no paste, reason keys_held, English left on the clipboard", async () => {
    const t = setup({ held: () => true });
    expect(await typeAtCursor(t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: false, reason: "keys_held" });
    expect(t.calls).not.toContain("paste");
    expect(t.elapsed()).toBeGreaterThanOrEqual(KEYS_UP_WAIT_MS);
    expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "Hi." }]] });
  });

  // Run 50193773472: Check then Type it stopped after "target in front" with no step after it: the keys-up wait ran out
  // (a key, most likely the Enter that chose Type it, still down for the listener after a second) and nothing said so.
  test("a key held past a second is recorded, with the keys the listener had down", async () => {
    const t = setup({ held: () => true });
    const traced: [string, unknown][] = [];
    t.deps.trace = (step, detail) => void traced.push([step, detail]);
    t.deps.heldKeys = () => ["Other"];
    await typeAtCursor(t.deps, TEXTEDIT, "Hi.");
    expect(traced.at(-1)).toEqual(["not typed", { reason: "keys_held", held: "Other" }]);
  });

  test("every way a typing ends without a paste is recorded with its reason", async () => {
    const cases: [string, (t: ReturnType<typeof setup>) => void, string][] = [
      ["no permission", (t) => void (t.deps.canSendKeys = () => false), "no_permission"],
      ["the app gone", (t) => void (t.deps.exists = () => false), "target_gone"],
      ["another app in front", (t) => void (t.deps.getFrontmost = async () => SLACK), "focus_changed"],
      ["not answering", (t) => void (t.deps.activate = async () => false), "not_answering"],
      ["the paste refused", (t) => void (t.deps.sendPaste = async () => Promise.reject(new Error("no"))), "paste_failed"],
    ];
    for (const [what, change, reason] of cases) {
      const t = setup();
      const traced: [string, unknown][] = [];
      t.deps.trace = (step, detail) => void traced.push([step, detail]);
      change(t);
      await typeAtCursor(t.deps, TEXTEDIT, "Hi.");
      expect(traced.at(-1), what).toEqual(["not typed", { reason }]);
    }
  });

  test("a typing that throws is recorded before the error goes on", async () => {
    const t = setup();
    const traced: [string, unknown][] = [];
    t.deps.trace = (step, detail) => void traced.push([step, detail]);
    t.deps.getFrontmost = async () => Promise.reject(new Error("no answer"));
    await expect(createTyper(t.deps).type(TEXTEDIT, "Hi.")).rejects.toThrow("no answer");
    expect(traced.at(-1)).toEqual(["not typed", { reason: "error" }]);
  });

  test("a record that itself fails never takes the place of the error", async () => {
    const t = setup();
    t.deps.trace = (step) => {
      if (step === "not typed") throw new Error("the record failed");
    };
    t.deps.getFrontmost = async () => Promise.reject(new Error("no answer"));
    await expect(createTyper(t.deps).type(TEXTEDIT, "Hi.")).rejects.toThrow("no answer");
  });

  test("a clipboard that cannot be read is not restored, and the English is still typed, without waiting", async () => {
    const t = setup();
    t.deps.clipboard.snapshot = async () => {
      throw new Error("unreadable");
    };
    expect(await typeAtCursor(t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: true });
    expect(t.calls).not.toContain("restore");
    // Only a busy clipboard is tried again: one that cannot be read never delays the paste.
    expect(t.elapsed()).toBeLessThan(PASTE_SETTLE_MS + 100);
  });

  test("the app in front is looked at again after the wait for held keys: a switch (Cmd+Tab let go) means no paste", async () => {
    let switched = false;
    const t = setup({
      held: (ms) => {
        if (ms >= 200) switched = true;
        return ms < 200;
      },
      front: () => (switched ? SLACK : TEXTEDIT),
    });
    expect(await typeAtCursor(t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: false, reason: "focus_changed" });
    expect(t.calls).not.toContain("paste");
    expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "Hi." }]] });
  });

  test("a restore that fails after a good paste is still typed: it is tried once more with the plain formats", async () => {
    const t = setup({ restoreThrows: true, start: { items: [[{ type: "text/plain", data: "before" }, { type: "x-private/thing", data: new Uint8Array([1]) }]] } });
    expect(await typeAtCursor(t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: true });
    expect(t.calls.slice(-2)).toEqual(["restore", "restorePlain"]);
    expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "before" }]] });
  });

  test("a plain restore that fails too is still typed", async () => {
    const t = setup({ restoreThrows: true });
    t.deps.clipboard.restorePlain = async () => {
      throw new Error("refused again");
    };
    expect(await typeAtCursor(t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: true });
  });

  test("a clipboard busy for a moment at the write: the English is written again until it reads back, and only then pasted", async () => {
    let atPaste: unknown;
    // Busy from the first write until the third.
    const writes = () => t.calls.filter((c) => c === "write").length;
    const t = setup({ busy: () => writes() > 0 && writes() < 3, onPaste: () => (atPaste = structuredClone(t.board.held)) });
    expect(await typeAtCursor(t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: true });
    expect(atPaste).toEqual({ items: [[{ type: "text/plain", data: "Hi." }]] });
    expect(writes()).toBe(3);
    expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "before" }]] });
  });

  test("a clipboard busy at the snapshot is read again once free: the person's clipboard is never taken for an empty one", async () => {
    const t = setup({ busy: (ms) => ms < 300 });
    expect(await typeAtCursor(t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: true });
    expect(t.calls.filter((c) => c === "snapshot").length).toBeGreaterThan(1);
    expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "before" }]] });
  });

  test("a clipboard that stays busy: no paste, reason clipboard_busy (the English is neither typed nor on the clipboard)", async () => {
    let asked = false;
    const t = setup({ busy: () => true });
    const result = await createTyper(t.deps).type(TEXTEDIT, "Hi.", { beforePaste: async () => (asked = true) });
    expect(result).toEqual({ typed: false, reason: "clipboard_busy" });
    expect(t.calls).not.toContain("paste");
    expect(asked).toBe(false);
    expect(t.elapsed()).toBeGreaterThanOrEqual(CLIPBOARD_TRY_MS);
    expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "before" }]] });
  });

  test("a clipboard busy at every last look before the paste: no paste, reason clipboard_busy, and the person's copy is put back", async () => {
    const t = setup();
    // Busy only at the look that comes right after the app in front is read (the last look before the paste).
    let justLooked = false;
    const getFrontmost = t.deps.getFrontmost;
    t.deps.getFrontmost = async () => {
      justLooked = true;
      return getFrontmost();
    };
    const holds = t.deps.clipboard.holds;
    t.deps.clipboard.holds = (text) => {
      if (justLooked) {
        justLooked = false;
        return Promise.reject(new ClipboardBusy());
      }
      return holds(text);
    };
    const typer = createTyper(t.deps);
    expect(await typer.type(TEXTEDIT, "Hi.")).toEqual({ typed: false, reason: "clipboard_busy" });
    expect(t.calls).not.toContain("paste");
    await typer.settled();
    expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "before" }]] });
  });

  test("the English is read back right before the paste: taken off the clipboard meanwhile, it is written again, and the newer copy is what comes back", async () => {
    let atPaste: unknown;
    const t = setup({ onPaste: () => (atPaste = structuredClone(t.board.held)) });
    t.deps.hidePanel = async () => t.board.copyElsewhere("something");
    expect(await typeAtCursor(t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: true });
    expect(atPaste).toEqual({ items: [[{ type: "text/plain", data: "Hi." }]] });
    expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "something" }]] });
  });

  test("a restore that meets a busy clipboard is tried again until it takes, and checked", async () => {
    let pastedAt = -1;
    const t = setup({ onPaste: () => (pastedAt = t.elapsed()), busy: (ms) => pastedAt >= 0 && ms > pastedAt + 100 && ms < pastedAt + PASTE_SETTLE_MS + 1000 });
    expect(await typeAtCursor(t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: true });
    expect(t.elapsed() - pastedAt).toBeGreaterThanOrEqual(PASTE_SETTLE_MS + 1000);
    expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "before" }]] });
  });

  test("a restore that does not take (the system dropped the write) is tried again", async () => {
    let restores = 0;
    const t = setup();
    const restore = t.deps.clipboard.restore;
    t.deps.clipboard.restore = async (s) => {
      if (++restores < 3) return;
      return restore(s);
    };
    expect(await typeAtCursor(t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: true });
    expect(restores).toBe(3);
    expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "before" }]] });
  });

  test("a restore that never takes is given up after a few seconds, with no error: the take is typed", async () => {
    let pastedAt = -1;
    const t = setup({ onPaste: () => (pastedAt = t.elapsed()), busy: () => pastedAt >= 0 });
    expect(await typeAtCursor(t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: true });
    expect(t.elapsed() - pastedAt).toBeGreaterThanOrEqual(PASTE_SETTLE_MS + RESTORE_TRY_MS);
    expect(t.elapsed() - pastedAt).toBeLessThan(PASTE_SETTLE_MS + RESTORE_TRY_MS + 500);
  });

  test("a restore tried again stops once the person copies something", async () => {
    let tries = 0;
    const t = setup();
    t.deps.clipboard.restore = async () => {
      tries++;
      if (tries === 2) t.board.copyElsewhere("mine");
      throw new Error("refused");
    };
    t.deps.clipboard.restorePlain = async () => {
      throw new Error("refused");
    };
    expect(await typeAtCursor(t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: true });
    expect(tries).toBe(2);
    expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "mine" }]] });
  });

  test("the step before the paste (Type it's Undo) runs once the English is on the clipboard and the target in front, then the paste", async () => {
    const t = setup();
    const typer = createTyper(t.deps);
    const result = await typer.type(TEXTEDIT, "Hi.", {
      beforePaste: async () => {
        t.calls.push(`before, clipboard ${JSON.stringify(t.board.held.items[0]![0]!.data)}`);
        return true;
      },
    });
    await typer.settled();
    expect(result).toEqual({ typed: true });
    expect(t.calls).toEqual(["snapshot", "write", "activate", "hide", "check", "check", 'before, clipboard "Hi."', "check", "paste", "restore"]);
  });

  test("a step before the paste that declines: no paste, the English stays on the clipboard, reason not_replaced", async () => {
    const t = setup();
    expect(await createTyper(t.deps).type(TEXTEDIT, "Hi.", { beforePaste: async () => false })).toEqual({ typed: false, reason: "not_replaced" });
    expect(t.calls).not.toContain("paste");
    expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "Hi." }]] });
  });

  test("leave() reads the English back, and says false when the clipboard stays busy", async () => {
    const t = setup({ busy: (ms) => ms < 200 });
    expect(await createTyper(t.deps).leave("Hi.")).toBe(true);
    expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "Hi." }]] });
    const stuck = setup({ busy: () => true });
    expect(await createTyper(stuck.deps).leave("Hi.")).toBe(false);
  });

  // Run 50158822923: a Notepad slow at its first use pasted the person's own clipboard, put back half a second after
  // the keys, in place of the English. Nothing tells when an app has read the clipboard, so the wait is long enough.
  test.each([1000, 1500, 2000, 2500])("an app that takes the paste in %i ms pastes the English, never the person's copy", async (ms) => {
    const t = setup({ slowRead: ms });
    expect(await typeAtCursor(t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: true });
    expect(t.pasted()).toEqual(["Hi."]);
    expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "before" }]] });
  });

  test("Type it after Check: an app slow to take the Undo and the paste pastes the new English, never the person's copy", async () => {
    const t = setup({ slowRead: 2500 });
    const typer = createTyper(t.deps);
    expect(await typer.type(TEXTEDIT, "Hi again.", { beforePaste: async () => true })).toEqual({ typed: true });
    await typer.settled();
    expect(t.pasted()).toEqual(["Hi again."]);
    expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "before" }]] });
  });

  test("the clipboard is put back three seconds after the paste", () => {
    expect(PASTE_SETTLE_MS).toBe(3000);
  });
});

describe("createTyper", () => {
  test("a take is typed before the clipboard is put back: the note does not wait for the restore", async () => {
    const t = setup({ gate: true });
    const typer = createTyper(t.deps);
    expect(await typer.type(TEXTEDIT, "Hi.")).toEqual({ typed: true });
    expect(t.calls).not.toContain("restore");
    t.release();
    await typer.settled();
    expect(t.calls.at(-1)).toBe("restore");
    expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "before" }]] });
  });

  test("a second take within the wait does not keep the first English as if it were the person's clipboard", async () => {
    const t = setup({ gate: true });
    const typer = createTyper(t.deps);
    await typer.type(TEXTEDIT, "Hi.");
    await typer.type(TEXTEDIT, " There.");
    t.release();
    await typer.settled();
    expect(t.calls.filter((c) => c === "snapshot")).toHaveLength(1);
    expect(t.calls.filter((c) => c === "restore")).toHaveLength(1);
    expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "before" }]] });
  });

  test("something copied between two quick takes is what comes back", async () => {
    const t = setup({ gate: true });
    const typer = createTyper(t.deps);
    await typer.type(TEXTEDIT, "Hi.");
    t.board.copyElsewhere("mine");
    await typer.type(TEXTEDIT, " There.");
    t.release();
    await typer.settled();
    expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "mine" }]] });
  });

  test("English left on the clipboard (no permission) is not taken away by the first take's restore", async () => {
    const t = setup({ gate: true });
    const typer = createTyper(t.deps);
    await typer.type(TEXTEDIT, "Hi.");
    t.deps.canSendKeys = () => false;
    expect(await typer.type(TEXTEDIT, "There.")).toEqual({ typed: false, reason: "no_permission" });
    t.release();
    await typer.settled();
    expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "There." }]] });
  });

  test("a take that starts while the restore is under way waits for it: its English is never kept as the person's, and no late restore lands on newer English", async () => {
    const t = setup({ gate: true });
    const ours = t.deps.clipboard.ours;
    let openHolds = () => {};
    let holdsGate: Promise<void> | null = null;
    t.deps.clipboard.ours = async (text) => {
      if (holdsGate) await holdsGate;
      return ours(text);
    };
    const typer = createTyper(t.deps);
    await typer.type(TEXTEDIT, "Hi.");
    holdsGate = new Promise<void>((resolve) => (openHolds = resolve));
    // The wait is up: the restore has begun, and is looking at the clipboard.
    t.release();
    await flush();
    const second = typer.type(TEXTEDIT, " There.");
    await flush();
    holdsGate = null;
    openHolds();
    expect(await second).toEqual({ typed: true });
    t.release();
    await typer.settled();
    expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "before" }]] });
  });

  test("leave(english) waits for a restore under way, so the restore never lands on the English left", async () => {
    const t = setup({ gate: true });
    const restore = t.deps.clipboard.restore;
    let openRestore = () => {};
    let restoreGate: Promise<void> | null = null;
    t.deps.clipboard.restore = async (snapshot) => {
      if (restoreGate) await restoreGate;
      return restore(snapshot);
    };
    const typer = createTyper(t.deps);
    await typer.type(TEXTEDIT, "Hi.");
    restoreGate = new Promise<void>((resolve) => (openRestore = resolve));
    // The wait is up: the restore has found the English still there and is putting the person's back.
    t.release();
    await flush();
    const left = typer.leave("There.");
    await flush();
    restoreGate = null;
    openRestore();
    await left;
    await typer.settled();
    expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "There." }]] });
  });

  test("the person copies the very same words as the English inside the wait: their copy is theirs, and stays", async () => {
    const t = setup({ gate: true });
    const typer = createTyper(t.deps);
    await typer.type(TEXTEDIT, "Hi.");
    t.board.copyElsewhere("Hi.");
    const copied = t.board.held;
    t.release();
    await typer.settled();
    expect(t.calls).not.toContain("restore");
    expect(t.board.held).toBe(copied);
  });

  test("the person copies the very same words inside the wait, then a second take: their copy, not the older one, comes back after it", async () => {
    const t = setup({ gate: true });
    const typer = createTyper(t.deps);
    await typer.type(TEXTEDIT, "Hi.");
    t.board.copyElsewhere("Hi.");
    expect(await typer.type(TEXTEDIT, " There.")).toEqual({ typed: true });
    t.release();
    await typer.settled();
    expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "Hi." }]] });
    expect(t.calls.filter((c) => c === "snapshot")).toHaveLength(2);
  });

  test("a restore dropped (leave, or a second take that could not be typed) is not waited for: nothing holds a Quit for it", async () => {
    const t = setup({ gate: true });
    const typer = createTyper(t.deps);
    await typer.type(TEXTEDIT, "Hi.");
    expect(typer.busy()).toBe(true);
    await typer.leave("There.");
    expect(typer.busy()).toBe(false);
    let settled = false;
    void typer.settled().then(() => (settled = true));
    await flush();
    expect(settled).toBe(true);
    t.release();
  });

  // Final desktop review M3: English left for the person to paste is theirs to keep, so clipboard histories may keep
  // it; only the English passing through for the app's own paste is marked to be skipped.
  test("English left for the person is written plain; the paste's own write keeps the marks", async () => {
    const typed = setup();
    expect(await typeAtCursor(typed.deps, TEXTEDIT, "Hi.")).toEqual({ typed: true });
    expect(typed.calls).toContain("write");
    expect(typed.calls).not.toContain("write plain");
    const left = setup();
    expect(await createTyper(left.deps).leave("Hi.")).toBe(true);
    expect(left.board.plain).toBe(true);
    expect(left.calls).not.toContain("write");
    for (const [why, change, reason] of [
      ["the paste threw", { pasteThrows: true }, "paste_failed"],
      ["no permission", { canSend: false }, "no_permission"],
      ["the app was gone", { exists: false }, "target_gone"],
    ] as const) {
      const t = setup(change);
      expect(await typeAtCursor(t.deps, TEXTEDIT, "Hi."), why).toEqual({ typed: false, reason });
      expect(t.board.held, why).toEqual({ items: [[{ type: "text/plain", data: "Hi." }]] });
      expect(t.board.plain, why).toBe(true);
    }
  });

  test("a paste not done, the person having copied something since, leaves their copy alone", async () => {
    const t = setup({ canSend: false });
    const deps = { ...t.deps, canSendKeys: () => (t.board.copyElsewhere("mine"), false) };
    expect(await typeAtCursor(deps, TEXTEDIT, "Hi.")).toEqual({ typed: false, reason: "no_permission" });
    expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "mine" }]] });
    expect(t.calls).not.toContain("write plain");
  });

  test("with keepClipboard, a paste not done puts the person's copy back and writes nothing plain", async () => {
    const t = setup({ canSend: false });
    const typer = createTyper(t.deps);
    expect(await typer.type(TEXTEDIT, "Hi.", { keepClipboard: true })).toEqual({ typed: false, reason: "no_permission" });
    await typer.settled();
    expect(t.calls).not.toContain("write plain");
    expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "before" }]] });
  });

  test("leave(english) puts the English on the clipboard and drops a restore still to come", async () => {
    const t = setup({ gate: true });
    const typer = createTyper(t.deps);
    await typer.type(TEXTEDIT, "Hi.");
    await typer.leave("There.");
    t.release();
    await typer.settled();
    expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "There." }]] });
  });
});

/** What a person may have copied: text, a picture, files. */
const COPIES: [string, ClipboardSnapshot][] = [
  ["text", { items: [[{ type: "text/plain", data: "mine" }]] }],
  ["a picture", { items: [[{ type: "image/png", data: PNG }]] }],
  ["files", { items: [[{ type: 'electron application/osclipboard;format="CF_HDROP"', data: new Uint8Array([7, 7, 7]) }, { type: "text/uri-list", data: "file:///C:/Users/me/report.docx" }]] }],
];

describe("a newer copy made by the person while a video clip is typed is never lost", () => {
  for (const [what, copy] of COPIES) {
    test(`${what}, copied before the paste (after the English was first put): the English is pasted, then their copy comes back`, async () => {
      let atPaste: unknown;
      const t = setup({ onPaste: () => (atPaste = structuredClone(t.board.held)) });
      t.deps.hidePanel = async () => t.board.copyItems(copy);
      expect(await typeAtCursor(t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: true });
      expect(atPaste).toEqual({ items: [[{ type: "text/plain", data: "Hi." }]] });
      expect(t.board.held).toEqual(copy);
    });

    test(`${what}, copied between the paste and the restore: their copy stays`, async () => {
      const t = setup({ onPaste: () => t.board.copyItems(copy) });
      expect(await typeAtCursor(t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: true });
      expect(t.calls).not.toContain("restore");
      expect(t.board.held).toEqual(copy);
    });

    test(`${what}, copied after the restore: it stays, and the next video clip puts it back too`, async () => {
      const t = setup();
      const typer = createTyper(t.deps);
      expect(await typer.type(TEXTEDIT, "Hi.")).toEqual({ typed: true });
      await typer.settled();
      t.board.copyItems(copy);
      await flush();
      expect(t.board.held).toEqual(copy);
      expect(await typer.type(TEXTEDIT, "There.")).toEqual({ typed: true });
      await typer.settled();
      expect(t.board.held).toEqual(copy);
    });
  }

  test("a newer copy that cannot be read: nothing is pasted, their copy is left alone, reason clipboard_changed", async () => {
    const t = setup();
    const mine: ClipboardSnapshot = { items: [[{ type: "image/png", data: PNG }]] };
    const snapshot = t.deps.clipboard.snapshot;
    t.deps.clipboard.snapshot = async () => {
      if (t.board.held.items[0]?.[0]?.type === "image/png") throw new Error("unreadable");
      return snapshot();
    };
    t.deps.hidePanel = async () => t.board.copyItems(mine);
    let asked = false;
    const result = await createTyper(t.deps).type(TEXTEDIT, "Hi.", { beforePaste: async () => (asked = true) });
    expect(result).toEqual({ typed: false, reason: "clipboard_changed" });
    expect(t.calls).not.toContain("paste");
    expect(asked).toBe(false);
    expect(t.board.held).toEqual(mine);
  });

  test("the read-back that never gets an answer puts the person's clipboard back: nothing says the English is on it", async () => {
    // Busy from the hide for longer than the read-back waits, then free in time for the restore.
    let hiddenAt = -1;
    const t = setup({ busy: (ms) => hiddenAt >= 0 && ms < hiddenAt + CLIPBOARD_TRY_MS + 200 });
    t.deps.hidePanel = async () => void (hiddenAt = t.elapsed());
    expect(await typeAtCursor(t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: false, reason: "clipboard_busy" });
    expect(t.calls).not.toContain("paste");
    expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "before" }]] });
  });
});

describe("no key goes out unless the target is in front at that moment", () => {
  test("another app comes to the front while the read-back waits on a busy clipboard: no paste, reason focus_changed, the English on the clipboard", async () => {
    let hiddenAt = -1;
    const t = setup({ busy: (ms) => hiddenAt >= 0 && ms < hiddenAt + 300, front: () => (hiddenAt >= 0 && t.elapsed() >= hiddenAt + 100 ? SLACK : TEXTEDIT) });
    t.deps.hidePanel = async () => void (hiddenAt = t.elapsed());
    let asked = false;
    const result = await createTyper(t.deps).type(TEXTEDIT, "Hi.", { beforePaste: async () => (asked = true) });
    expect(result).toEqual({ typed: false, reason: "focus_changed" });
    expect(asked).toBe(false);
    expect(t.calls).not.toContain("paste");
    expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "Hi." }]] });
  });

  test("another app comes to the front after the step before the paste (Type it's Undo): no paste, reason focus_changed", async () => {
    let undone = false;
    const t = setup({ front: () => (undone ? SLACK : TEXTEDIT) });
    const result = await createTyper(t.deps).type(TEXTEDIT, "Hi.", { beforePaste: async () => (undone = true) });
    expect(result).toEqual({ typed: false, reason: "focus_changed" });
    expect(t.calls).not.toContain("paste");
    expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "Hi." }]] });
  });

  test("the step before the paste is given the app in front as it was just read, and the front is read again before the paste", async () => {
    const t = setup({ front: () => ({ ...TEXTEDIT, windowId: 9 }) });
    let given: Frontmost | null = null;
    const typer = createTyper(t.deps);
    expect(
      await typer.type({ ...TEXTEDIT, windowId: 9 }, "Hi.", {
        beforePaste: async (front) => {
          given = front;
          t.calls.push("before");
          return true;
        },
      }),
    ).toEqual({ typed: true });
    await typer.settled();
    expect(given).toEqual({ ...TEXTEDIT, windowId: 9 });
    expect(t.calls).toEqual(["snapshot", "write", "activate", "hide", "check", "check", "before", "check", "paste", "restore"]);
  });

  test("on Windows (the id is the foreground window's own), another window of the same app in front: no paste, reason focus_changed", async () => {
    const t = setup({ front: () => ({ ...TEXTEDIT, windowId: 2 }) });
    t.deps.byWindow = true;
    expect(await typeAtCursor(t.deps, { ...TEXTEDIT, windowId: 1 }, "Hi.")).toEqual({ typed: false, reason: "focus_changed" });
    expect(t.calls).not.toContain("paste");
  });

  test("on a Mac (the id may be a dropdown, a hover card or a popover), a window id that changes between the opening and the paste: still typed", async () => {
    const t = setup({ front: (n) => ({ ...TEXTEDIT, windowId: 100 + n }) });
    expect(await typeAtCursor(t.deps, { ...TEXTEDIT, windowId: 7 }, "Hi.")).toEqual({ typed: true });
    expect(t.calls).toContain("paste");
  });

  test("the clipboard is looked at once more right before the paste: a copy made after the read-back is never pasted, the English is put again", async () => {
    let atPaste: unknown;
    let fronts = 0;
    const t = setup({
      onPaste: () => (atPaste = structuredClone(t.board.held)),
      // The person copies something while the app in front is read after the read-back (the Mac's helper takes a moment).
      front: () => {
        if (++fronts === 2) t.board.copyElsewhere("mine");
        return TEXTEDIT;
      },
    });
    expect(await typeAtCursor(t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: true });
    expect(atPaste).toEqual({ items: [[{ type: "text/plain", data: "Hi." }]] });
    expect(t.board.held).toEqual({ items: [[{ type: "text/plain", data: "mine" }]] });
  });

  test("a clipboard that keeps changing right before the paste: no paste after a few rounds, reason clipboard_changed", async () => {
    let n = 0;
    const t = setup({
      front: () => {
        t.board.copyElsewhere(`mine ${++n}`);
        return TEXTEDIT;
      },
    });
    expect(await typeAtCursor(t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: false, reason: "clipboard_changed" });
    expect(t.calls).not.toContain("paste");
  });
});

describe("quitting within the wait", () => {
  test("a Quit just after a paste is held until the person's clipboard is back, then goes through", async () => {
    vi.useFakeTimers();
    try {
      const t = setup();
      // Real waits, on the test's clock.
      t.deps.sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      t.deps.now = () => Date.now();
      const typer = createTyper(t.deps);
      expect(await typer.type(TEXTEDIT, "Hi.")).toEqual({ typed: true });
      let heldAtQuit: unknown = null;
      const gate = createQuitGate({ waits: [restoreOnQuit(typer)], quit: () => (heldAtQuit = structuredClone(t.board.held)) });
      let held = false;
      await vi.advanceTimersByTimeAsync(100);
      gate.beforeQuit({ preventDefault: () => (held = true) });
      expect(held).toBe(true);
      await vi.advanceTimersByTimeAsync(PASTE_SETTLE_MS + RESTORE_TRY_MS);
      expect(heldAtQuit).toEqual({ items: [[{ type: "text/plain", data: "before" }]] });
    } finally {
      vi.useRealTimers();
    }
  });

  test("a Quit with no restore to come is not held", () => {
    const typer = createTyper(setup().deps);
    let quit = 0;
    let held = false;
    createQuitGate({ waits: [restoreOnQuit(typer)], quit: () => quit++ }).beforeQuit({ preventDefault: () => (held = true) });
    expect(held).toBe(false);
    expect(quit).toBe(0);
  });
});

// Run 50193773472: the Enter that chose Type it stayed down for the key listener, its release missed, and the typing
// gave up after a second with the English on the clipboard. Run 50198837805: the panel's page never sees that Enter
// come up either. So the wait itself: an ordinary key that has not repeated, the only key down, is waited for until
// the listener forgets it (REPEAT_GAP_MS since it was seen) or sees it again.
describe("a key down with no repeat, its release missed", () => {
  const wired = () => {
    const t = setup();
    const listener = createFakeListener(() => t.elapsed());
    const shortcuts = { register: () => true, unregister: () => {} };
    const keys = registerKeys(defaultSettings("win32"), { sign: () => {} }, { listener, shortcuts, now: () => t.elapsed() });
    const traced: [string, unknown][] = [];
    t.deps.keysHeld = () => keys.held();
    t.deps.heldKeys = () => keys.heldKeys();
    t.deps.quietKey = () => keys.quietKey();
    t.deps.trace = (step, detail) => void traced.push([step, detail]);
    /** Something the listener sees at this time (ms), while the typing waits. */
    const at = (ms: number, fn: () => void) => {
      const sleep = t.deps.sleep;
      let done = false;
      t.deps.sleep = async (wait) => {
        await sleep(wait);
        if (!done && t.elapsed() >= ms) {
          done = true;
          fn();
        }
      };
    };
    return { t, listener, traced, at };
  };

  test("is waited for until the listener forgets it, then the English is typed, and the wait is recorded", async () => {
    const w = wired();
    let pastedAt = -1;
    const paste = w.t.deps.sendPaste;
    w.t.deps.sendPaste = async () => {
      pastedAt = w.t.elapsed();
      await paste();
    };
    w.listener.press("Other", true);
    expect(await typeAtCursor(w.t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: true });
    // Forgotten REPEAT_GAP_MS after it went down, at the next look.
    expect(pastedAt).toBeGreaterThan(REPEAT_GAP_MS);
    expect(pastedAt).toBeLessThanOrEqual(REPEAT_GAP_MS + 2 * POLL_MS);
    expect(w.traced).toContainEqual(["key with no repeat", { ok: true, waitedMs: pastedAt - KEYS_UP_WAIT_MS }]);
  });

  test("its release seen while waiting: typed then", async () => {
    const w = wired();
    w.listener.press("Other", true);
    w.at(1500, () => w.listener.press("Other", false));
    expect(await typeAtCursor(w.t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: true });
    expect(w.t.elapsed()).toBeLessThan(1500 + 100 + PASTE_SETTLE_MS + RESTORE_TRY_MS);
  });

  test("seen again while waiting (a repeat: it is held): no paste, the English on the clipboard, recorded", async () => {
    const w = wired();
    w.listener.press("Other", true);
    w.at(1800, () => w.listener.press("Other", true));
    expect(await typeAtCursor(w.t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: false, reason: "keys_held" });
    expect(w.t.calls).not.toContain("paste");
    expect(w.t.board.held).toEqual({ items: [[{ type: "text/plain", data: "Hi." }]] });
    expect(w.traced.slice(-2)).toEqual([
      ["key with no repeat", { ok: false, waitedMs: 800 }],
      ["not typed", { reason: "keys_held", held: "Other" }],
    ]);
  });

  test("a key that repeats ends at one second, as before", async () => {
    const w = wired();
    w.listener.press("Other", true);
    w.t.at(500);
    w.listener.press("Other", true);
    expect(await typeAtCursor(w.t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: false, reason: "keys_held" });
    expect(w.t.elapsed()).toBeLessThan(500 + KEYS_UP_WAIT_MS + 100);
  });

  test("a modifier held ends at one second, as before", async () => {
    const w = wired();
    w.listener.press("Modifier", true);
    expect(await typeAtCursor(w.t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: false, reason: "keys_held" });
    expect(w.t.elapsed()).toBeLessThan(KEYS_UP_WAIT_MS + 100);
    expect(w.traced.at(-1)).toEqual(["not typed", { reason: "keys_held", held: "Modifier" }]);
  });

  test("a plain take with no key down is not slowed by a millisecond", async () => {
    const w = wired();
    expect(await typeAtCursor(w.t.deps, TEXTEDIT, "Hi.")).toEqual({ typed: true });
    const base = setup();
    await typeAtCursor(base.deps, TEXTEDIT, "Hi.");
    expect(w.t.elapsed()).toBe(base.elapsed());
    expect(w.traced.some(([step]) => step === "key with no repeat")).toBe(false);
  });
});
