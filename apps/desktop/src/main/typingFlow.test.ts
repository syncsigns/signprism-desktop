import { describe, expect, test } from "vitest";
import { createAfterTyping, UNDO_MS } from "./afterTyping";
import type { Frontmost } from "./frontmost";
import type { NoteInfo } from "./noteController";
import { createTyper, PASTE_SETTLE_MS } from "./typeAtCursor";
import type { ClipboardSnapshot, TypeOptions, TypeResult } from "./typeAtCursor";
import { ClipboardBusyError, createTypingFlow } from "./typingFlow";
import type { FlowDeps } from "./typingFlow";

const TEXTEDIT: Frontmost = { name: "TextEdit", pid: 501 };
const SLACK: Frontmost = { name: "Slack", pid: 777 };
const META = { style: "message" as const, unsure: 0, mayBeWrong: false };

/** The flow with every outside part made up and recorded: the typer, the keys, the panel, the note. */
function setup(o: { byWindow?: boolean; front?: () => Frontmost | null; review?: boolean; offer?: boolean; typed?: TypeResult; leaves?: boolean; pasteFails?: () => boolean } = {}) {
  let now = 0;
  const calls: string[] = [];
  const after = createAfterTyping({ now: () => now });
  const shown: NoteInfo[] = [];
  const reviews: { appName: string | null; id: number }[] = [];
  const offers: number[] = [];
  const notChanged: NoteInfo[] = [];
  const typeOptions: (TypeOptions | undefined)[] = [];
  let undoGate: Promise<void> = Promise.resolve();
  let activateGate: Promise<void> = Promise.resolve();
  const deps: FlowDeps = {
    typer: {
      // As the real one: the app must be in front, then the step before the paste, then the paste.
      type: async (target, english, opts) => {
        calls.push(`type ${target.name}:${english}`);
        typeOptions.push(opts);
        if (o.typed) return o.typed;
        const inFront = (o.front ?? (() => TEXTEDIT))();
        if (inFront?.pid !== target.pid) return { typed: false, reason: "focus_changed" };
        if (opts?.beforePaste && !(await opts.beforePaste(inFront))) return { typed: false, reason: "not_replaced" };
        if (o.pasteFails?.()) return { typed: false, reason: "paste_failed" };
        calls.push("paste");
        return { typed: true };
      },
      leave: async (english) => {
        calls.push(`leave ${english}`);
        return o.leaves ?? true;
      },
    },
    keys: {
      byWindow: o.byWindow,
      hidePanel: async () => void calls.push("hide"),
      activate: async () => {
        calls.push("activate");
        await activateGate;
        return true;
      },
      getFrontmost: async () => (o.front ?? (() => TEXTEDIT))(),
      sleep: async (ms) => void (now += ms),
      now: () => now,
      canSendKeys: () => true,
      keysHeld: () => false,
      sendUndo: async () => {
        await undoGate;
        calls.push("undo");
      },
    },
    after,
    panel: {
      typingDone: (outcome) => void calls.push(`done ${outcome}`),
      review: (context, id) => {
        reviews.push({ ...context, id });
        return o.review ?? true;
      },
      takeOffer: (id) => {
        offers.push(id);
        return o.offer ?? true;
      },
    },
    note: {
      show: (info) => void shown.push(info),
      undone: () => void calls.push("note undone"),
      notUndone: (info) => void calls.push(`note not undone ${info.appName}`),
      notChanged: (info) => void notChanged.push(info),
      hide: () => void calls.push("note hide"),
    },
    changed: () => {},
    beforeKeys: async () => {},
    tookOut: (id) => void calls.push(`took out ${id}`),
  };
  const flow = createTypingFlow(deps);
  return {
    flow,
    deps,
    after,
    calls,
    shown,
    reviews,
    offers,
    notChanged,
    typeOptions,
    advance: (ms: number) => (now += ms),
    holdActivate: () => {
      let open = () => {};
      activateGate = new Promise((resolve) => (open = resolve));
      return () => {
        activateGate = Promise.resolve();
        open();
      };
    },
    holdUndo: () => {
      let open = () => {};
      undoGate = new Promise((resolve) => (open = resolve));
      return () => open();
    },
  };
}

/** One take typed into TextEdit, as take `id`. */
async function typedOnce(t: ReturnType<typeof setup>, id = 1) {
  t.flow.opened(TEXTEDIT);
  expect(await t.flow.type("I can meet on Friday.", META, { id, replaces: null })).toBeUndefined();
}

describe("typing a take", () => {
  test("is typed into the app in front when the panel opened, and the note shows", async () => {
    const t = setup();
    await typedOnce(t);
    expect(t.calls).toEqual(["type TextEdit:I can meet on Friday.", "paste", "done typed"]);
    expect(t.shown).toEqual([{ appName: "TextEdit", ...META, canUndo: true, undone: false }]);
    expect(t.after.last()).toMatchObject({ id: 1, text: "I can meet on Friday." });
  });

  test("a video message's link is typed the same way, with nothing after it, and the note says a link was typed", async () => {
    const t = setup();
    t.flow.opened(TEXTEDIT);
    const LINK = "https://signprism.app/m/AAAAAAAAAAAAAAAAAAAAAA";
    expect(await t.flow.type(`${LINK}\n`, { ...META, link: true }, { id: 1, replaces: null })).toBeUndefined();
    expect(t.calls).toEqual([`type TextEdit:${LINK}`, "paste", "done typed"]);
    expect(t.shown).toEqual([{ appName: "TextEdit", ...META, link: true, canUndo: true, undone: false }]);
  });

  test("with no app in front the English is left on the clipboard", async () => {
    const t = setup();
    t.flow.opened(null);
    expect(await t.flow.type("Hi.", META, { id: 1, replaces: null })).toEqual({ onClipboard: true });
    expect(t.calls).toEqual(["leave Hi.", "done clipboard"]);
  });

  test("a clipboard that cannot be written is an error for the page (which keeps the English): never said to be on it", async () => {
    const t = setup({ leaves: false });
    t.flow.opened(null);
    await expect(t.flow.type("Hi.", META, { id: 1, replaces: null })).rejects.toThrow(ClipboardBusyError);
    const busy = setup({ typed: { typed: false, reason: "clipboard_busy" } });
    busy.flow.opened(TEXTEDIT);
    await expect(busy.flow.type("Hi.", META, { id: 1, replaces: null })).rejects.toThrow(ClipboardBusyError);
    expect(busy.shown).toEqual([]);
  });

  test("a take that could not be pasted is left on the clipboard and shows no note", async () => {
    const t = setup({ typed: { typed: false, reason: "focus_changed" } });
    t.flow.opened(TEXTEDIT);
    expect(await t.flow.type("Hi.", META, { id: 1, replaces: null })).toEqual({ onClipboard: true });
    expect(t.shown).toEqual([]);
    expect(t.after.last()).toBeNull();
  });
});

describe("Undo", () => {
  // Review of run 50181654553, Minor 1: the tray's Undo, with settings in front, asks Windows for the target.
  test("an app that does not answer when asked for gets no Undo: its text and history entry stay, and the note says it was not undone", async () => {
    const t = setup();
    await typedOnce(t, 1);
    t.deps.keys.activate = async () => (t.calls.push("activate"), false);
    expect(await t.flow.undo(false)).toBe(false);
    expect(t.calls).not.toContain("undo");
    expect(t.calls.some((c) => c.startsWith("took out"))).toBe(false);
    expect(t.calls).toContain("note not undone TextEdit");
    expect(t.after.undoOffered()).toBe(true);
  });


  test("two undos at once (a double-click, or the note's and the menu's) send one", async () => {
    const t = setup();
    await typedOnce(t);
    const release = t.holdUndo();
    const first = t.flow.undo(false);
    const second = t.flow.undo(false);
    release();
    expect(await Promise.all([first, second])).toEqual([true, false]);
    expect(t.calls.filter((c) => c === "undo")).toHaveLength(1);
  });

  test("an undo still on its way when a newer take is typed sends nothing: it never undoes the newer take", async () => {
    const t = setup();
    await typedOnce(t);
    const release = t.holdActivate();
    const undo = t.flow.undo(false);
    await Promise.resolve();
    t.flow.opened(TEXTEDIT);
    await t.flow.type("And Saturday.", META, { id: 2, replaces: null });
    release();
    expect(await undo).toBe(false);
    expect(t.calls).not.toContain("undo");
    expect(t.calls).not.toContain("note undone");
    expect(t.after.last()?.id).toBe(2);
    expect(t.after.last()?.undone).toBe(false);
    expect(t.after.undoOffered()).toBe(true);
  });

  test("on Windows, Undo refuses another window of the same app and preserves the take", async () => {
    const target = { ...TEXTEDIT, windowId: 1 };
    let front = target;
    const t = setup({ front: () => front, byWindow: true });
    t.flow.opened(target);
    await t.flow.type("Friday", META, { id: 1, replaces: null, run: 41 });
    front = { ...target, windowId: 2 };
    expect(await t.flow.undo(false)).toBe(false);
    expect(t.calls).not.toContain("undo");
    expect(t.calls).not.toContain("took out 41");
    front = target;
    expect(await t.flow.undo(false)).toBe(true);
  });

  test("when the app does not come to the front, nothing is sent and Undo is offered again", async () => {
    let front: Frontmost = TEXTEDIT;
    const t = setup({ front: () => front });
    await typedOnce(t);
    front = SLACK;
    expect(await t.flow.undo(false)).toBe(false);
    expect(t.calls).not.toContain("undo");
    expect(t.after.undoOffered()).toBe(true);
  });
});

describe("the text taken out, for the history", () => {
  test("an Undo sent tells which take's text it took out, by main's number for the take, unique in the run", async () => {
    const t = setup();
    t.flow.opened(TEXTEDIT);
    // The page's numbers restart when it loads again; main's do not.
    await t.flow.type("I can meet on Friday.", META, { id: 1, replaces: null, run: 41 });
    expect(await t.flow.undo(false)).toBe(true);
    expect(t.calls).toContain("took out 41");
    expect(t.calls).not.toContain("took out 1");
  });

  test("Type it after Check tells of the first text only when it was really taken out", async () => {
    const t = setup();
    await typedOnce(t, 1);
    t.flow.check();
    await t.flow.type("Saturday.", META, { id: 2, replaces: 1 });
    expect(t.calls).toContain("took out 1");
    let front: Frontmost = TEXTEDIT;
    const kept = setup({ front: () => front });
    await typedOnce(kept, 1);
    kept.flow.check();
    front = SLACK;
    expect(await kept.flow.type("Saturday.", META, { id: 2, replaces: 1 })).toEqual({ onClipboard: true, firstKept: true });
    expect(kept.calls.some((c) => c.startsWith("took out"))).toBe(false);
  });
});

describe("Check, then Type it", () => {
  test("opens the check panel on that take, by its number, in the app it was typed into", async () => {
    const t = setup();
    await typedOnce(t, 5);
    t.flow.opened(SLACK);
    t.flow.idle();
    t.flow.check();
    expect(t.reviews).toEqual([{ appName: "TextEdit", id: 5 }]);
    expect(t.flow.front()).toEqual(TEXTEDIT);
  });

  test("when the panel cannot show it, the app to type into stays as it was", async () => {
    const t = setup({ review: false });
    await typedOnce(t);
    t.flow.opened(SLACK);
    t.flow.check();
    expect(t.flow.front()).toEqual(SLACK);
  });

  test("replaces the first text: one undo, then the new English", async () => {
    const t = setup();
    await typedOnce(t, 1);
    t.flow.check();
    expect(await t.flow.type("I can meet on Saturday.", META, { id: 2, replaces: 1 })).toBeUndefined();
    // The Undo comes inside the typing, once the new English is on the clipboard and the app in front, right before the paste.
    expect(t.calls.slice(-5)).toEqual(["type TextEdit:I can meet on Saturday.", "undo", "paste", "took out 1", "done typed"]);
  });

  // Run 50169958950: Type it once sent no Undo, and the record did not say why.
  test("a key reported while Type it is under way stops its Undo, and the record says why", async () => {
    let late = false;
    // The typer reads the app in front right before the Undo: the key's report comes then.
    const t = setup({ front: () => (late && t.after.key({ tMs: 1, key: "Other", down: true }), TEXTEDIT) });
    const traced: [string, unknown][] = [];
    const flow = createTypingFlow({ ...t.deps, trace: (step, detail) => void traced.push([step, detail]) });
    flow.opened(TEXTEDIT);
    await flow.type("I can meet on Friday.", META, { id: 1, replaces: null });
    flow.check();
    late = true;
    await flow.type("I can meet on Saturday.", META, { id: 2, replaces: 1 });
    expect(traced).toContainEqual(["undo not sent", { why: "1 keys since" }]);
  });

  // Run 50193773472: Type it stopped at the wait for keys up; the person is told the English is on the clipboard.
  test("Type it stopped by a key held: the first text stays, and the panel says the new English is on the clipboard", async () => {
    const o: Parameters<typeof setup>[0] = {};
    const kept = setup(o);
    await typedOnce(kept, 1);
    kept.flow.check();
    o.typed = { typed: false, reason: "keys_held" };
    expect(await kept.flow.type("I can meet on Saturday.", META, { id: 2, replaces: 1 })).toEqual({ onClipboard: true, firstKept: true });
    expect(kept.calls).toContain("done clipboard");
  });

  // Review of bd06229, I1: four ends of Type it come before the typer is called. Each is recorded with its reason, as
  // the typer's own ends are, so no Type it stops with nothing in the record.
  test("every end of the flow before the typer is recorded with its reason", async () => {
    const traced = (t: ReturnType<typeof setup>) => {
      const steps: [string, unknown][] = [];
      t.deps.trace = (step, detail) => void steps.push([step, detail]);
      return { flow: createTypingFlow(t.deps), steps };
    };
    // The check panel went back to idle: the replacement no longer waits.
    const gone = setup();
    const g = traced(gone);
    g.flow.opened(TEXTEDIT);
    await g.flow.type("I can meet on Friday.", META, { id: 1, replaces: null });
    g.flow.check();
    g.flow.idle();
    expect(await g.flow.type("Saturday.", META, { id: 2, replaces: 1 })).toEqual({ onClipboard: true, firstKept: true });
    expect(g.steps.at(-1)).toEqual(["not typed", { reason: "replacement_gone" }]);
    // The Undo was already under way elsewhere (the note's, or the menu's).
    const claimed = setup();
    const c = traced(claimed);
    c.flow.opened(TEXTEDIT);
    await c.flow.type("I can meet on Friday.", META, { id: 1, replaces: null });
    c.flow.check();
    claimed.after.claimUndo();
    expect(await c.flow.type("Saturday.", META, { id: 2, replaces: 1 })).toEqual({ onClipboard: true, firstKept: true });
    expect(c.steps.at(-1)).toEqual(["not typed", { reason: "undo_claimed" }]);
    // No app was in front when the panel opened.
    const none = setup();
    const n = traced(none);
    n.flow.opened(null);
    expect(await n.flow.type("Hi.", META, { id: 1, replaces: null })).toEqual({ onClipboard: true });
    expect(n.steps.at(-1)).toEqual(["not typed", { reason: "no_target" }]);
    // Nothing but spaces.
    const empty = setup();
    const e = traced(empty);
    e.flow.opened(TEXTEDIT);
    expect(await e.flow.type("  ", META, { id: 1, replaces: null })).toBeUndefined();
    expect(e.steps.at(-1)).toEqual(["not typed", { reason: "nothing_to_type" }]);
  });

  // Run 50181654553: an app that does not answer when asked for gets no key at all.
  test("Type it into an app that did not answer: the first text stays, and the panel says the new English is on the clipboard", async () => {
    const o: Parameters<typeof setup>[0] = {};
    const kept = setup(o);
    await typedOnce(kept, 1);
    kept.flow.check();
    o.typed = { typed: false, reason: "not_answering" };
    expect(await kept.flow.type("I can meet on Saturday.", META, { id: 2, replaces: 1 })).toEqual({ onClipboard: true, firstKept: true });
    expect(kept.calls).toContain("done clipboard");
    expect(kept.calls).not.toContain("undo");
  });

  // Run 50169958950: a Notepad held still through the Undo and the paste took the Undo and never the paste. The app
  // cannot see that; the edited English is not lost, since the note for it offers Check, which opens it again.
  test("after Type it, even one whose paste the app typed into never took, the note offers Check, which opens the edited English again", async () => {
    const t = setup();
    await typedOnce(t, 1);
    t.flow.check();
    expect(await t.flow.type("I can meet on Saturday.", META, { id: 2, replaces: 1 })).toBeUndefined();
    expect(t.shown.at(-1)).toMatchObject({ appName: "TextEdit" });
    t.flow.opened(SLACK);
    t.flow.check();
    expect(t.reviews.at(-1)).toEqual({ appName: "TextEdit", id: 2 });
  });

  test("a replaced message keeps its join: one that followed another in Japanese, replaced by English, gets its space", async () => {
    const t = setup();
    await typedOnce(t, 1);
    t.flow.opened(TEXTEDIT);
    await t.flow.type("日曜日も。", { ...META, language: "ja" }, { id: 2, replaces: null });
    expect(t.after.last()?.text).toBe("日曜日も。");
    t.flow.check();
    await t.flow.type("And Sunday.", META, { id: 3, replaces: 2 });
    expect(t.calls).toContain("type TextEdit: And Sunday.");
    // One that followed nothing stays with none.
    const alone = setup();
    await typedOnce(alone, 1);
    alone.flow.check();
    await alone.flow.type("I can meet on Saturday.", META, { id: 2, replaces: 1 });
    expect(alone.calls).toContain("type TextEdit:I can meet on Saturday.");
  });

  test("a clipboard that cannot be written: the first text is not undone, the page is told, and Type it can be tried again", async () => {
    let typed: TypeResult | undefined = { typed: false, reason: "clipboard_busy" };
    const t = setup();
    await typedOnce(t, 1);
    t.flow.check();
    t.deps.typer.type = async (target, english, opts) => {
      t.calls.push(`type ${target.name}:${english}`);
      if (typed) return typed;
      if (opts?.beforePaste && !(await opts.beforePaste(TEXTEDIT))) return { typed: false, reason: "not_replaced" };
      t.calls.push("paste");
      return { typed: true };
    };
    await expect(t.flow.type("I can meet on Saturday.", META, { id: 2, replaces: 1 })).rejects.toThrow(ClipboardBusyError);
    expect(t.calls).not.toContain("undo");
    expect(t.after.undoOffered()).toBe(true);
    typed = undefined;
    expect(await t.flow.type("I can meet on Saturday.", META, { id: 2, replaces: 1 })).toBeUndefined();
    expect(t.calls.slice(-4)).toEqual(["undo", "paste", "took out 1", "done typed"]);
  });

  for (const [what, spoil] of [
    ["after the minute for Undo is up", (t: ReturnType<typeof setup>) => t.advance(UNDO_MS + 1_000)],
    ["after a key pressed since", (t: ReturnType<typeof setup>) => t.after.key({ tMs: 1, key: "Other", down: true })],
  ] as const) {
    test(`${what}: never a second copy; the first text stays, the new English goes on the clipboard, and the panel says so`, async () => {
      const t = setup();
      await typedOnce(t, 1);
      t.flow.check();
      spoil(t);
      expect(await t.flow.type("I can meet on Saturday.", META, { id: 2, replaces: 1 })).toEqual({ onClipboard: true, firstKept: true });
      expect(t.calls).not.toContain("undo");
      // One paste: the first take's.
      expect(t.calls.filter((c) => c === "paste")).toHaveLength(1);
      expect(t.calls.at(-1)).toBe("done clipboard");
    });
  }

  test("an undo tried but not sent (the app did not come to the front) is the same: no second copy", async () => {
    let front: Frontmost = TEXTEDIT;
    const t = setup({ front: () => front });
    await typedOnce(t, 1);
    t.flow.check();
    front = SLACK;
    expect(await t.flow.type("Saturday.", META, { id: 2, replaces: 1 })).toEqual({ onClipboard: true, firstKept: true });
    expect(t.calls).not.toContain("undo");
    expect(t.calls.filter((c) => c === "paste")).toHaveLength(1);
    expect(t.after.undoOffered()).toBe(true);
  });

  test("a replacement for a take that is not the last one typed pastes nothing twice", async () => {
    const t = setup();
    await typedOnce(t, 1);
    t.flow.check();
    expect(await t.flow.type("Saturday.", META, { id: 3, replaces: 2 })).toEqual({ onClipboard: true, firstKept: true });
    expect(t.calls).not.toContain("undo");
  });

  test("the Undo is told the app really in front: another app there, and no Undo goes out", async () => {
    const t = setup();
    await typedOnce(t, 1);
    t.flow.check();
    t.deps.typer.type = async (_target, _english, opts) => {
      if (opts?.beforePaste && !(await opts.beforePaste(SLACK))) return { typed: false, reason: "not_replaced" };
      t.calls.push("paste");
      return { typed: true };
    };
    expect(await t.flow.type("Saturday.", META, { id: 2, replaces: 1 })).toEqual({ onClipboard: true, firstKept: true });
    expect(t.calls).not.toContain("undo");
    expect(t.after.undoOffered()).toBe(true);
  });

  for (const reason of ["focus_changed", "paste_failed"] as const) {
    test(`the Undo went out, then no paste (${reason}): the panel says the first text was removed and the new English is on the clipboard`, async () => {
      const t = setup();
      await typedOnce(t, 1);
      t.flow.check();
      t.deps.typer.type = async (_target, _english, opts) => {
        await opts!.beforePaste!(TEXTEDIT);
        return { typed: false, reason };
      };
      expect(await t.flow.type("Saturday.", META, { id: 2, replaces: 1 })).toEqual({ onClipboard: true, firstRemoved: true });
      expect(t.calls).toContain("undo");
      expect(t.calls).toContain("took out 1");
      expect(t.calls.at(-1)).toBe("done clipboard");
      expect(t.after.undoOffered()).toBe(false);
    });
  }

  test("a newer copy of the person's that could not be read (clipboard_changed): an error for the page, which keeps the English; the first text stays, and Type it can be tried again", async () => {
    const t = setup();
    await typedOnce(t, 1);
    t.flow.check();
    const type = t.deps.typer.type;
    t.deps.typer.type = async () => ({ typed: false, reason: "clipboard_changed" });
    await expect(t.flow.type("Saturday.", META, { id: 2, replaces: 1 })).rejects.toThrow(ClipboardBusyError);
    expect(t.calls).not.toContain("undo");
    t.deps.typer.type = type;
    expect(await t.flow.type("Saturday.", META, { id: 2, replaces: 1 })).toBeUndefined();
    expect(t.calls.slice(-4)).toEqual(["undo", "paste", "took out 1", "done typed"]);
  });

  test("the Undo went out, then the clipboard kept changing right before the paste (clipboard_changed): an error for the page; Try again types the new English with no second Undo", async () => {
    const t = setup();
    await typedOnce(t, 1);
    t.flow.check();
    const type = t.deps.typer.type;
    t.deps.typer.type = async (_target, _english, opts) => {
      await opts!.beforePaste!(TEXTEDIT);
      return { typed: false, reason: "clipboard_changed" };
    };
    await expect(t.flow.type("Saturday.", META, { id: 2, replaces: 1 })).rejects.toThrow(ClipboardBusyError);
    expect(t.calls.filter((c) => c === "undo")).toHaveLength(1);
    expect(t.calls).toContain("took out 1");
    t.deps.typer.type = type;
    expect(await t.flow.type("Saturday.", META, { id: 2, replaces: 1 })).toBeUndefined();
    expect(t.calls.filter((c) => c === "undo")).toHaveLength(1);
    expect(t.calls.slice(-3)).toEqual(["type TextEdit:Saturday.", "paste", "done typed"]);
  });

  test("a take the person already undid is typed as a new one", async () => {
    const t = setup();
    await typedOnce(t, 1);
    expect(await t.flow.undo(false)).toBe(true);
    t.flow.check();
    expect(await t.flow.type("Saturday.", META, { id: 2, replaces: 1 })).toBeUndefined();
    expect(t.calls.slice(-3)).toEqual(["type TextEdit:Saturday.", "paste", "done typed"]);
  });
});

describe("within the wait before the person's clipboard comes back", () => {
  test("a joined second take, then Undo, both inside it: each pastes its own English, and the clipboard comes back as the person had it", async () => {
    const t = setup();
    const text = (x: ClipboardSnapshot) => x.items[0]?.[0]?.data;
    let held: ClipboardSnapshot = { items: [[{ type: "text/plain", data: "mine, private" }]] };
    const atPaste: unknown[] = [];
    let open = () => {};
    const wait = new Promise<void>((resolve) => (open = resolve));
    t.deps.typer = createTyper({
      clipboard: {
        snapshot: async () => structuredClone(held),
        restore: async (x) => void (held = structuredClone(x)),
        restorePlain: async (x) => void (held = structuredClone(x)),
        writeText: async (x) => void (held = { items: [[{ type: "text/plain", data: x }]] }),
        holds: async (x) => held.items.length === 1 && text(held) === x,
        ours: async (x) => held.items.length === 1 && text(held) === x,
      },
      hidePanel: async () => {},
      activate: async () => true,
      getFrontmost: async () => TEXTEDIT,
      exists: () => true,
      canSendKeys: () => true,
      keysHeld: () => false,
      sendPaste: async () => void atPaste.push(text(held)),
      // The wait before the restore lasts until the test lets it go.
      sleep: async (ms) => (ms === PASTE_SETTLE_MS ? wait : undefined),
      now: () => 0,
    });
    await typedOnce(t);
    t.flow.opened(TEXTEDIT);
    expect(await t.flow.type("There.", META, { id: 2, replaces: null })).toBeUndefined();
    expect(await t.flow.undo(false)).toBe(true);
    expect(atPaste).toEqual(["I can meet on Friday.", " There."]);
    open();
    await (t.deps.typer as ReturnType<typeof createTyper>).settled();
    expect(t.calls).toContain("undo");
    expect(held).toEqual({ items: [[{ type: "text/plain", data: "mine, private" }]] });
  });
});

describe("the note's offer (My signs)", () => {
  const OFFERED = { ...META, offer: { meaning: "Grandma Rose", was: "water" } };

  test("the note shows the offer; taken, the page is asked for that take, and its English replaces the first by one Undo", async () => {
    const t = setup();
    t.flow.opened(TEXTEDIT);
    await t.flow.type("Water is here.", OFFERED, { id: 4, replaces: null });
    expect(t.shown.at(-1)).toMatchObject({ offer: { meaning: "Grandma Rose", was: "water" }, canUndo: true });
    t.flow.opened(SLACK);
    t.flow.idle();
    t.flow.offer();
    expect(t.offers).toEqual([4]);
    expect(t.calls).toContain("note hide");
    expect(t.flow.front()).toEqual(TEXTEDIT);
    expect(await t.flow.type("Grandma Rose is here.", META, { id: 5, replaces: 4 })).toBeUndefined();
    expect(t.calls.slice(-5)).toEqual(["type TextEdit:Grandma Rose is here.", "undo", "paste", "took out 4", "done typed"]);
  });

  test("no offer is taken once Undo is no longer offered, or with none to take", async () => {
    const t = setup();
    t.flow.opened(TEXTEDIT);
    await t.flow.type("Water is here.", OFFERED, { id: 4, replaces: null });
    t.advance(UNDO_MS);
    t.flow.offer();
    const u = setup();
    u.flow.opened(TEXTEDIT);
    await u.flow.type("Water is here.", META, { id: 4, replaces: null });
    u.flow.offer();
    expect([...t.offers, ...u.offers]).toEqual([]);
  });

  test("when the page cannot take it, the app to type into stays as it was, and the note says nothing was changed", async () => {
    const t = setup({ offer: false });
    t.flow.opened(TEXTEDIT);
    await t.flow.type("Water is here.", OFFERED, { id: 4, replaces: null });
    t.flow.opened(SLACK);
    t.flow.offer();
    expect(t.flow.front()).toEqual(SLACK);
    expect(t.notChanged).toEqual([expect.objectContaining({ appName: "TextEdit", offer: OFFERED.offer, notChanged: "kept" })]);
  });

  // M1: the note's offer never leaves the English on the clipboard, where no panel could say it is.
  test("the clip gone from the page: the note says nothing was changed, and a later Type it is not a replacement", async () => {
    const t = setup();
    t.flow.opened(TEXTEDIT);
    await t.flow.type("Water is here.", OFFERED, { id: 4, replaces: null });
    t.flow.offer();
    t.flow.offerLost(4);
    expect(t.notChanged).toEqual([expect.objectContaining({ notChanged: "kept", canUndo: true })]);
    t.flow.offerLost(4);
    expect(t.notChanged).toHaveLength(1);
  });

  test("Undo gone during the round trip: nothing is typed or left on the clipboard, and the note says nothing was changed", async () => {
    const t = setup();
    t.flow.opened(TEXTEDIT);
    await t.flow.type("Water is here.", OFFERED, { id: 4, replaces: null });
    t.flow.offer();
    t.advance(UNDO_MS);
    expect(await t.flow.type("Grandma Rose is here.", META, { id: 5, replaces: 4 })).toBeUndefined();
    expect(t.calls.filter((c) => c.startsWith("leave") || c.includes("Grandma Rose"))).toEqual([]);
    expect(t.notChanged).toEqual([expect.objectContaining({ notChanged: "kept" })]);
  });

  test("the paste does not land: the typer puts the person's clipboard back, and the note says nothing was changed", async () => {
    let fail = false;
    const t = setup({ front: () => (fail ? SLACK : TEXTEDIT) });
    t.flow.opened(TEXTEDIT);
    await t.flow.type("Water is here.", OFFERED, { id: 4, replaces: null });
    t.flow.offer();
    fail = true;
    expect(await t.flow.type("Grandma Rose is here.", META, { id: 5, replaces: 4 })).toBeUndefined();
    expect(t.typeOptions.at(-1)).toMatchObject({ keepClipboard: true });
    expect(t.typeOptions[0]?.keepClipboard).toBeFalsy();
    expect(t.calls.filter((c) => c.startsWith("leave"))).toEqual([]);
    expect(t.notChanged).toEqual([expect.objectContaining({ notChanged: "kept" })]);
  });

  test("the first text undone and then the paste failed: the English is kept on the clipboard, and the note says so", async () => {
    let fail = false;
    const t = setup({ pasteFails: () => fail });
    t.flow.opened(TEXTEDIT);
    await t.flow.type("Water is here.", OFFERED, { id: 4, replaces: null });
    t.flow.offer();
    fail = true;
    await t.flow.type("Grandma Rose is here.", META, { id: 5, replaces: 4 });
    expect(t.calls).toContain("undo");
    expect(t.calls).toContain("leave Grandma Rose is here.");
    expect(t.notChanged).toEqual([expect.objectContaining({ notChanged: "removed" })]);
  });

  // R1: the note never says the new English is on the clipboard when it could not be put there.
  test("the first text undone, the paste failed, and the clipboard cannot be written: the note says the first text was removed and the new English could not be put on the clipboard", async () => {
    let fail = false;
    const t = setup({ pasteFails: () => fail, leaves: false });
    t.flow.opened(TEXTEDIT);
    await t.flow.type("Water is here.", OFFERED, { id: 4, replaces: null });
    t.flow.offer();
    fail = true;
    expect(await t.flow.type("Grandma Rose is here.", META, { id: 5, replaces: 4 })).toBeUndefined();
    expect(t.calls).toContain("leave Grandma Rose is here.");
    expect(t.notChanged).toEqual([expect.objectContaining({ notChanged: "removedNotKept", canUndo: false })]);
  });

  test("R1: the typer throws after the Undo went out, and the clipboard cannot be written: the same note", async () => {
    const t = setup({ leaves: false });
    t.flow.opened(TEXTEDIT);
    await t.flow.type("Water is here.", OFFERED, { id: 4, replaces: null });
    t.flow.offer();
    t.deps.typer.type = async (_target, _english, opts) => {
      if (opts?.beforePaste) await opts.beforePaste(TEXTEDIT);
      throw new Error("paste went wrong");
    };
    expect(await t.flow.type("Grandma Rose is here.", META, { id: 5, replaces: 4 })).toBeUndefined();
    expect(t.notChanged).toEqual([expect.objectContaining({ notChanged: "removedNotKept", canUndo: false })]);
  });

  test("an offer whose English comes back empty types nothing, and the note says nothing was changed", async () => {
    const t = setup();
    t.flow.opened(TEXTEDIT);
    await t.flow.type("Water is here.", OFFERED, { id: 4, replaces: null });
    t.flow.offer();
    expect(await t.flow.type("  ", META, { id: 5, replaces: 4 })).toBeUndefined();
    expect(t.calls).not.toContain("undo");
    expect(t.notChanged).toEqual([expect.objectContaining({ notChanged: "kept", canUndo: true })]);
  });

  // Merge of build (bd06229, 878d8d4): every end of the offer's Type it is recorded with its reason, as Type it's are.
  test("every end of the offer path that types nothing is recorded with its reason", async () => {
    const traced = (t: ReturnType<typeof setup>) => {
      const steps: [string, unknown][] = [];
      t.deps.trace = (step, detail) => void steps.push([step, detail]);
      return { flow: createTypingFlow(t.deps), steps };
    };
    const offered = async (t: ReturnType<typeof setup>) => {
      const f = traced(t);
      f.flow.opened(TEXTEDIT);
      await f.flow.type("Water is here.", OFFERED, { id: 4, replaces: null });
      return f;
    };
    // The Undo was taken elsewhere during the round trip.
    const claimed = setup();
    const c = await offered(claimed);
    c.flow.offer();
    claimed.after.claimUndo();
    expect(await c.flow.type("Grandma Rose is here.", META, { id: 5, replaces: 4 })).toBeUndefined();
    expect(c.steps.at(-1)).toEqual(["not typed", { reason: "undo_claimed" }]);
    // The replacement no longer waits: the page went back to idle first.
    const gone = setup();
    const g = await offered(gone);
    g.flow.offer();
    g.flow.idle();
    expect(await g.flow.type("Grandma Rose is here.", META, { id: 5, replaces: 4 })).toBeUndefined();
    expect(g.steps.at(-1)).toEqual(["not typed", { reason: "replacement_gone" }]);
    // The page could not take the offer.
    const busy = setup({ offer: false });
    const b = await offered(busy);
    b.flow.offer();
    expect(b.steps.at(-1)).toEqual(["not typed", { reason: "offer_not_taken" }]);
    // The page no longer has the clip.
    const lost = setup();
    const l = await offered(lost);
    l.flow.offer();
    l.flow.offerLost(4);
    expect(l.steps.at(-1)).toEqual(["not typed", { reason: "offer_clip_gone" }]);
    expect([claimed, gone, busy, lost].flatMap((t) => t.notChanged.map((n) => n.notChanged))).toEqual(["kept", "kept", "kept", "kept"]);
  });

  // N4: an error after the Undo went out is never swallowed by the page with no word: the first text is gone.
  test("the typer throws after the Undo went out: the English is left on the clipboard, and the note says the first text was removed", async () => {
    let fail = false;
    const t = setup();
    t.flow.opened(TEXTEDIT);
    await t.flow.type("Water is here.", OFFERED, { id: 4, replaces: null });
    t.flow.offer();
    fail = true;
    const type = t.deps.typer.type;
    t.deps.typer.type = async (target, english, opts) => {
      if (!fail) return type(target, english, opts);
      if (opts?.beforePaste) await opts.beforePaste(TEXTEDIT);
      throw new Error("paste went wrong");
    };
    expect(await t.flow.type("Grandma Rose is here.", META, { id: 5, replaces: 4 })).toBeUndefined();
    expect(t.calls).toContain("undo");
    expect(t.calls).toContain("leave Grandma Rose is here.");
    expect(t.notChanged).toEqual([expect.objectContaining({ notChanged: "removed", canUndo: false })]);
  });

  test("the typer throws before any Undo: nothing is left on the clipboard, and the note says nothing was changed", async () => {
    const t = setup();
    t.flow.opened(TEXTEDIT);
    await t.flow.type("Water is here.", OFFERED, { id: 4, replaces: null });
    t.flow.offer();
    t.deps.typer.type = async () => {
      throw new Error("activate went wrong");
    };
    expect(await t.flow.type("Grandma Rose is here.", META, { id: 5, replaces: 4 })).toBeUndefined();
    expect(t.calls.filter((c) => c.startsWith("leave") || c === "undo")).toEqual([]);
    expect(t.notChanged).toEqual([expect.objectContaining({ notChanged: "kept" })]);
  });

  // R2: with the real typer, an error before the Undo never leaves the English on the person's clipboard under a
  // "Not changed" note.
  test("R2: the typer throws before any Undo: the person's clipboard is theirs again before the note says nothing was changed", async () => {
    const t = setup();
    const text = (x: ClipboardSnapshot) => x.items[0]?.[0]?.data;
    let held: ClipboardSnapshot = { items: [[{ type: "text/plain", data: "mine, private" }]] };
    let own: ClipboardSnapshot | null = null;
    let fail = false;
    t.deps.typer = createTyper({
      clipboard: {
        snapshot: async () => structuredClone(held),
        restore: async (x) => void (held = structuredClone(x)),
        restorePlain: async (x) => void (held = structuredClone(x)),
        writeText: async (x) => void (held = own = { items: [[{ type: "text/plain", data: x }]] }),
        holds: async (x) => held.items.length === 1 && text(held) === x,
        ours: async (x) => held === own && text(held) === x,
      },
      hidePanel: async () => {},
      activate: async () => {
        if (fail) throw new Error("activate went wrong");
        return true;
      },
      getFrontmost: async () => TEXTEDIT,
      exists: () => true,
      canSendKeys: () => true,
      keysHeld: () => false,
      sendPaste: async () => {},
      sleep: async () => {},
      now: () => 0,
    });
    const atNote: unknown[] = [];
    t.deps.note.notChanged = (info) => void atNote.push([info.notChanged, text(held)]);
    const flow = createTypingFlow(t.deps);
    flow.opened(TEXTEDIT);
    await flow.type("Water is here.", OFFERED, { id: 4, replaces: null });
    await (t.deps.typer as ReturnType<typeof createTyper>).settled();
    expect(text(held)).toBe("mine, private");
    flow.offer();
    fail = true;
    expect(await flow.type("Grandma Rose is here.", META, { id: 5, replaces: 4 })).toBeUndefined();
    expect(atNote).toEqual([["kept", "mine, private"]]);
  });
});

// Run 28's review, (d): Windows removes a key hook that is too slow to answer, with nothing said. The app then sees none
// of the person's keys, and an Undo could go out over their typing. On Windows an Undo goes only once the key listener
// has reported the app's own last keystroke (ownKeys.ts waitHeard); quick typing never waits on it.
describe("an Undo with the key listener silent since the paste", () => {
  const silent = (heard: boolean) => {
    const t = setup();
    const steps: [string, unknown][] = [];
    let asked = 0;
    t.deps.trace = (step, detail) => void steps.push([step, detail]);
    t.deps.listenerHeard = async () => (asked++, heard);
    const flow = createTypingFlow(t.deps);
    return { t, flow, steps, asked: () => asked };
  };

  test("quick typing never waits on it", async () => {
    const s = silent(false);
    s.flow.opened(TEXTEDIT);
    expect(await s.flow.type("I can meet on Friday.", META, { id: 1, replaces: null })).toBeUndefined();
    expect(s.asked()).toBe(0);
    expect(s.t.calls).toEqual(["type TextEdit:I can meet on Friday.", "paste", "done typed"]);
  });

  test("Type it after Check: no key at all; the first English stays, the new English is left on the clipboard, and the panel says so", async () => {
    const s = silent(false);
    s.flow.opened(TEXTEDIT);
    await s.flow.type("I can meet on Friday.", META, { id: 1, replaces: null });
    s.flow.check();
    expect(await s.flow.type("I can meet on Saturday.", META, { id: 2, replaces: 1 })).toEqual({ onClipboard: true, firstKept: true });
    expect(s.t.calls.slice(3)).toEqual(["note hide", "leave I can meet on Saturday.", "done clipboard"]);
    expect(s.steps).toContainEqual(["not typed", { reason: "listener_silent" }]);
  });

  test("the note's Undo: no key at all, and the note says it was not undone", async () => {
    const s = silent(false);
    s.flow.opened(TEXTEDIT);
    await s.flow.type("I can meet on Friday.", META, { id: 1, replaces: null });
    expect(await s.flow.undo(false)).toBe(false);
    expect(s.t.calls.slice(3)).toEqual(["note not undone TextEdit"]);
    expect(s.steps).toContainEqual(["undo not sent", { why: "the key listener is silent since the paste" }]);
    // For good: it has not worked for the whole time since the paste, so no Undo is safe for this take.
    expect(s.t.after.undoOffered()).toBe(false);
  });

  // The note's offer (My signs) undoes the first typing too: the same rule, and with no Undo nothing is left on the
  // clipboard (the offer never leaves it there) and the note says nothing was changed.
  test("the note's offer: no key at all, the typer never called, nothing left on the clipboard, and the note says nothing was changed, and why Undo is off", async () => {
    const s = silent(false);
    s.t.deps.undoKey = "Command+Z";
    s.flow.opened(TEXTEDIT);
    await s.flow.type("Water is here.", { ...META, offer: { meaning: "Grandma Rose", was: "water" } }, { id: 4, replaces: null });
    s.flow.offer();
    expect(await s.flow.type("Grandma Rose is here.", META, { id: 5, replaces: 4 })).toBeUndefined();
    expect(s.asked()).toBe(1);
    expect(s.t.calls.slice(3).filter((c) => c === "undo" || c === "paste" || c.startsWith("type ") || c.startsWith("leave"))).toEqual([]);
    expect(s.steps).toContainEqual(["not typed", { reason: "listener_silent" }]);
    expect(s.t.notChanged).toEqual([expect.objectContaining({ notChanged: "kept", canUndo: false, keysUnseen: { undoKey: "Command+Z" } })]);
    expect(s.t.after.undoOffered()).toBe(false);
  });

  test("the listener heard: Type it replaces the first text and the note's Undo goes, as before", async () => {
    const s = silent(true);
    s.flow.opened(TEXTEDIT);
    await s.flow.type("I can meet on Friday.", META, { id: 1, replaces: null });
    s.flow.check();
    expect(await s.flow.type("I can meet on Saturday.", META, { id: 2, replaces: 1 })).toBeUndefined();
    expect(s.t.calls).toContain("undo");
    const n = silent(true);
    n.flow.opened(TEXTEDIT);
    await n.flow.type("I can meet on Friday.", META, { id: 1, replaces: null });
    expect(await n.flow.undo(false)).toBe(true);
    expect(n.asked()).toBe(1);
  });
});

// The Undo rule, on both platforms (listenerKeeper.ts): an Undo is sent only when the key listener ran and gave its
// events for the whole time since the paste. Otherwise the note offers none and says why, with the key to press.
describe("Undo and the key listener since the paste", () => {
  const ruled = (o: { mark?: number; heard?: boolean } = {}) => {
    const t = setup();
    const asked: unknown[] = [];
    t.deps.listenerMark = () => o.mark ?? 3;
    t.deps.listenerHeard = async (of) => (asked.push(of.listenerMark), o.heard ?? true);
    t.deps.undoKey = "Command+Z";
    const shown: NoteInfo[] = [];
    t.deps.note = { ...t.deps.note, show: (info) => void shown.push(info), notUndone: (info) => void shown.push({ ...info, notUndone: true }) };
    const flow = createTypingFlow(t.deps);
    return { t, flow, asked, shown };
  };

  test("not known to work at the paste: typed at once all the same, and the note offers no Undo, saying why", async () => {
    const r = ruled({ mark: -1 });
    r.flow.opened(TEXTEDIT);
    expect(await r.flow.type("I can meet on Friday.", META, { id: 1, replaces: null })).toBeUndefined();
    expect(r.t.calls).toEqual(["type TextEdit:I can meet on Friday.", "paste", "done typed"]);
    expect(r.shown).toEqual([expect.objectContaining({ canUndo: false, keysUnseen: { undoKey: "Command+Z" } })]);
    expect(r.t.after.undoOffered()).toBe(false);
    expect(await r.flow.undo(false)).toBe(false);
    expect(r.t.calls).not.toContain("undo");
  });

  test("working at the paste: the note offers Undo, and the Undo asks about that take's own mark", async () => {
    const r = ruled({ mark: 3 });
    r.flow.opened(TEXTEDIT);
    await r.flow.type("I can meet on Friday.", META, { id: 1, replaces: null });
    expect(r.shown[0]).toMatchObject({ canUndo: true });
    expect(r.shown[0]!.keysUnseen).toBeUndefined();
    expect(await r.flow.undo(false)).toBe(true);
    expect(r.asked).toEqual([3]);
  });

  test("broken since: no key goes, and the note says why (never that the app is not answering), with Undo off for good", async () => {
    const r = ruled({ mark: 3, heard: false });
    r.flow.opened(TEXTEDIT);
    await r.flow.type("I can meet on Friday.", META, { id: 1, replaces: null });
    expect(await r.flow.undo(false)).toBe(false);
    expect(r.t.calls).not.toContain("undo");
    expect(r.shown.at(-1)).toMatchObject({ notUndone: true, canUndo: false, keysUnseen: { undoKey: "Command+Z" } });
    expect(r.t.after.undoOffered()).toBe(false);
  });

  test("Type it after Check, broken since: the first English stays and the new is left on the clipboard; Undo is off after", async () => {
    const r = ruled({ mark: 3, heard: false });
    r.flow.opened(TEXTEDIT);
    await r.flow.type("I can meet on Friday.", META, { id: 1, replaces: null });
    r.flow.check();
    expect(await r.flow.type("I can meet on Saturday.", META, { id: 2, replaces: 1 })).toEqual({ onClipboard: true, firstKept: true });
    expect(r.t.calls).not.toContain("undo");
    expect(r.t.after.undoOffered()).toBe(false);
  });
});

// Every way to ask for an Undo (the note's Undo, the menu's Undo, Type it after Check, the note's offer) is a click or a
// key that went through the system: the keeper is told at the moment it was asked, so the Undo waits for the listener to
// report it (listenerKeeper.ts asked, settled), and an Undo asked by nothing the listener could see is never sent.
describe("each way to ask for an Undo tells the keeper it was asked, before anything is awaited", () => {
  const told = (o: { offer?: boolean } = {}) => {
    const t = setup(o);
    const order: string[] = [];
    t.deps.asked = () => void order.push("asked");
    t.deps.listenerMark = () => 3;
    t.deps.listenerHeard = async () => (order.push("heard"), true);
    const flow = createTypingFlow(t.deps);
    return { t, flow, order };
  };

  test("the note's Undo and the menu's", async () => {
    const r = told();
    r.flow.opened(TEXTEDIT);
    await r.flow.type("I can meet on Friday.", META, { id: 1, replaces: null });
    expect(r.order).toEqual([]);
    await r.flow.undo(false);
    expect(r.order).toEqual(["asked", "heard"]);
  });

  test("Type it after Check", async () => {
    const r = told();
    r.flow.opened(TEXTEDIT);
    await r.flow.type("I can meet on Friday.", META, { id: 1, replaces: null });
    r.flow.check();
    await r.flow.type("I can meet on Saturday.", META, { id: 2, replaces: 1 });
    expect(r.order).toEqual(["asked", "heard"]);
  });

  test("the note's offer: told when it is taken (the click), not when its English comes back", async () => {
    const r = told({ offer: true });
    r.flow.opened(TEXTEDIT);
    await r.flow.type("I can meet on Friday.", { ...META, offer: { meaning: "Rose", was: "water" } }, { id: 1, replaces: null });
    r.flow.offer();
    expect(r.order).toEqual(["asked"]);
    await r.flow.type("I can meet Rose on Friday.", META, { id: 3, replaces: 1 });
    expect(r.order).toEqual(["asked", "heard"]);
  });
});
