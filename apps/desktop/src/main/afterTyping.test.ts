import { describe, expect, test } from "vitest";
import { canUndo, createAfterTyping, createOurKeyboard, JOIN_MS, joinText, LATE_KEY_MS, UNDO_MS, undoLast, undoRefused } from "./afterTyping";
import type { Frontmost } from "./frontmost";

const app: Frontmost = { name: "TextEdit", pid: 501 };
const other: Frontmost = { name: "Slack", pid: 777 };

describe("joinText", () => {
  test("joinText strips trailing line breaks, so no take ever ends in Enter", () => expect(joinText("ok\n\n", null, app, 0)).toBe("ok"));

  test("Windows line breaks and spaces after them go too; line breaks inside stay, to be pasted", () => {
    expect(joinText("one\r\ntwo \r\n ", null, app, 0)).toBe("one\r\ntwo");
  });

  test("joinText adds one leading space after a take into the same app 10 seconds ago, none after 61 seconds or into another app", () => {
    expect(joinText("Then.", { pid: 501, atMs: 0 }, app, 10_000)).toBe(" Then.");
    expect(joinText("Then.", { pid: 501, atMs: 0 }, app, 61_000)).toBe("Then.");
    expect(joinText("Then.", { pid: 501, atMs: 0 }, other, 10_000)).toBe("Then.");
    expect(joinText("  Then.", { pid: 501, atMs: 0 }, app, JOIN_MS - 1)).toBe(" Then.");
  });

  test("in Chinese, Japanese and Thai a message joins the one before with no space; in other languages with one", () => {
    for (const language of ["zh-Hans", "zh-Hant", "ja", "th"] as const) expect(joinText("然后。", { pid: 501, atMs: 0 }, app, 10_000, language), language).toBe("然后。");
    expect(joinText("Luego.", { pid: 501, atMs: 0 }, app, 10_000, "es")).toBe(" Luego.");
    expect(joinText("Then.", { pid: 501, atMs: 0 }, app, 10_000, "en")).toBe(" Then.");
  });

  test("nothing to type stays nothing: no lone space", () => {
    expect(joinText("\n", { pid: 501, atMs: 0 }, app, 1000)).toBe("");
  });
});

describe("canUndo", () => {
  const fresh = { typedPid: 501, frontPid: 501, keysSince: 0, msSince: 5_000 };
  test("true in the same app, with no key since, within a minute", () => expect(canUndo(fresh)).toBe(true));
  test("canUndo is false after any key press, in another app, or after 60 seconds", () => {
    expect(canUndo({ ...fresh, keysSince: 1 })).toBe(false);
    expect(canUndo({ ...fresh, frontPid: 777 })).toBe(false);
    expect(canUndo({ ...fresh, frontPid: null })).toBe(false);
    expect(canUndo({ ...fresh, msSince: UNDO_MS })).toBe(false);
  });
});

describe("undoLast", () => {
  const deps = (o: { canSend?: boolean; held?: boolean } = {}) => {
    const sent: string[] = [];
    return {
      sent,
      deps: {
        canSendKeys: () => o.canSend ?? true,
        keysHeld: () => o.held ?? false,
        sleep: async () => {},
        sendUndo: async () => void sent.push("undo"),
      },
    };
  };
  const ok = { typedPid: 501, frontPid: 501, keysSince: 0, msSince: 1_000 };

  test("undoLast sends undo once and never when canUndo is false", async () => {
    const a = deps();
    expect(await undoLast(a.deps, ok)).toBe(true);
    expect(a.sent).toEqual(["undo"]);
    const b = deps();
    expect(await undoLast(b.deps, { ...ok, keysSince: 1 })).toBe(false);
    expect(await undoLast(b.deps, { ...ok, frontPid: 777 })).toBe(false);
    expect(b.sent).toEqual([]);
  });

  test("never without permission, and never while a key is held (it would join the undo's shortcut)", async () => {
    const a = deps({ canSend: false });
    expect(await undoLast(a.deps, ok)).toBe(false);
    const b = deps({ held: true });
    expect(await undoLast(b.deps, ok)).toBe(false);
    expect([...a.sent, ...b.sent]).toEqual([]);
  });
});

describe("why an Undo is not sent, for the record", () => {
  const ok = { canSendKeys: () => true, keysHeld: () => false };
  const fresh = { typedPid: 501, frontPid: 501, keysSince: 0, msSince: 5_000 };
  test("each condition is named: no take, another app in front, a key since, too late, no permission, a key held", () => {
    expect(undoRefused(ok, fresh)).toBeNull();
    expect(undoRefused(ok, null)).toBe("a newer take");
    expect(undoRefused(ok, { ...fresh, frontPid: 777 })).toBe("another app in front");
    expect(undoRefused(ok, { ...fresh, keysSince: 2 })).toBe("2 keys since");
    expect(undoRefused(ok, { ...fresh, msSince: UNDO_MS })).toBe("too late");
    expect(undoRefused({ ...ok, canSendKeys: () => false }, fresh)).toBe("no permission");
    expect(undoRefused({ ...ok, keysHeld: () => true }, fresh)).toBe("a key held");
  });
});

describe("the last take typed", () => {
  const setup = () => {
    let now = 0;
    const after = createAfterTyping({ now: () => now });
    return { after, advance: (ms: number) => (now += ms) };
  };
  const info = { style: "message" as const, unsure: 0, mayBeWrong: false };

  test("counts the person's keys since the paste; a key let go is not a key", () => {
    const { after } = setup();
    after.typed(app, " Hi.", info, 1);
    after.key({ tMs: 1, key: "Other", down: false });
    expect(after.last()?.keysSince).toBe(0);
    after.key({ tMs: 2, key: "Other", down: true });
    expect(after.last()?.keysSince).toBe(1);
  });

  test("a click outside the app's own windows ends the offer of Undo, as a key does (another field may have the cursor)", () => {
    let onOurs = false;
    const after = createAfterTyping({ now: () => 0, pointerOnOurs: () => onOurs });
    after.typed(app, "Hi.", info, 1);
    onOurs = true;
    after.key({ tMs: 1, key: "Mouse", down: true });
    after.key({ tMs: 1, key: "Mouse", down: false });
    expect(after.undoOffered()).toBe(true);
    onOurs = false;
    after.key({ tMs: 2, key: "Mouse", down: false });
    expect(after.undoOffered()).toBe(true);
    after.key({ tMs: 3, key: "Mouse", down: true });
    expect(after.undoOffered()).toBe(false);
  });

  test("a click while the app's own menu is open is a click on the menu", () => {
    const after = createAfterTyping({ now: () => 0, pointerOnOurs: () => false });
    after.typed(app, "Hi.", info, 1);
    after.menuOpen(true);
    after.key({ tMs: 1, key: "Mouse", down: true });
    after.menuOpen(false);
    expect(after.undoOffered()).toBe(true);
  });

  // The Undo rule (listenerKeeper.ts): an Undo only while the key listener has worked since the paste.
  test("the key listener broke since the paste: keysUnseen() ends the offer of Undo for good, and says whether it ended one", () => {
    const { after } = setup();
    expect(after.keysUnseen()).toBe(false);
    after.typed(app, "Hi.", info, 1, 1, false, 4);
    expect(after.last()).toMatchObject({ listenerMark: 4, unseen: false });
    expect(after.keysUnseen()).toBe(true);
    expect(after.undoOffered()).toBe(false);
    expect(after.claimUndo()).toBeNull();
    expect(after.last()?.unseen).toBe(true);
    expect(after.keysUnseen()).toBe(false);
    // A new take starts clean.
    after.typed(app, "Hi.", info, 2);
    expect(after.undoOffered()).toBe(true);
  });

  test("Undo is claimed at once: a second claim gets nothing; given back it is offered again; once done, never", () => {
    const { after } = setup();
    after.typed(app, "Hi.", info, 7);
    const first = after.claimUndo();
    expect(first?.id).toBe(7);
    expect(after.claimUndo()).toBeNull();
    expect(after.undoOffered()).toBe(false);
    after.releaseUndo(first!);
    expect(after.undoOffered()).toBe(true);
    const second = after.claimUndo();
    expect(second).not.toBeNull();
    after.undone(second!);
    after.releaseUndo(second!);
    expect(after.undoOffered()).toBe(false);
  });

  test("Undo is offered while no key has gone down and the minute is not up; never twice", () => {
    const { after, advance } = setup();
    expect(after.undoOffered()).toBe(false);
    after.typed(app, "Hi.", info, 1);
    expect(after.undoOffered()).toBe(true);
    advance(UNDO_MS);
    expect(after.undoOffered()).toBe(false);
    after.typed(app, "Hi.", info, 1);
    after.undone(after.last()!);
    expect(after.undoOffered()).toBe(false);
  });

  test("keys typed into the app's own windows (the check panel's Enter) do not count", () => {
    let ours = false;
    const after = createAfterTyping({ now: () => 0, oursHasKeyboard: () => ours });
    after.typed(app, "Hi.", info, 1);
    ours = true;
    after.key({ tMs: 1, key: "Other", down: true });
    expect(after.last()?.keysSince).toBe(0);
    ours = false;
    after.key({ tMs: 2, key: "Other", down: true });
    expect(after.last()?.keysSince).toBe(1);
  });

  // Run 50169958950: Type it chosen by a real Enter on the check panel was refused once (no Undo, the first text kept).
  // The key listener reported that Enter only after the panel had gone for the typing, when the app's own windows no
  // longer had the keyboard, so it was counted as a key pressed in the app typed into.
  test("the Enter pressed on the app's own panel, reported only after the panel has gone, is not a key in the app typed into", () => {
    let t = 0;
    let focused = false;
    const ours = createOurKeyboard({ now: () => t, focusedNow: () => focused });
    const after = createAfterTyping({ now: () => t, oursHasKeyboard: ours.had });
    after.typed(app, "Hi.", info, 1);
    // Check: the check panel takes the keyboard. Enter goes down on it; Type it hides the panel at once.
    focused = true;
    t = 5_000;
    focused = false;
    ours.left();
    // The listener's report of that Enter comes now, some tens of milliseconds later.
    t += 60;
    after.key({ tMs: t, key: "Other", down: true });
    expect(after.last()?.keysSince).toBe(0);
    expect(after.undoOffered()).toBe(true);
  });

  test("a key reported once that grace is over counts: one pressed in the app typed into still ends the offer of Undo", () => {
    let t = 0;
    const ours = createOurKeyboard({ now: () => t, focusedNow: () => false });
    const after = createAfterTyping({ now: () => t, oursHasKeyboard: ours.had });
    after.typed(app, "Hi.", info, 1);
    ours.left();
    t += LATE_KEY_MS;
    after.key({ tMs: t, key: "Other", down: true });
    expect(after.last()?.keysSince).toBe(1);
  });

  // Run 50225071355: Type it once sent no Undo, "1 keys since", and the record could not say which key or click was
  // counted. Each key and click while the Undo is still open (up to and with the first counted) is recorded: its kind
  // only, never which key; how long after the paste; whether it was counted; for a click, whether the pointer was on
  // ours.
  test("each key and click since the paste is recorded by kind, until the first one counted", () => {
    let t = 0;
    let onOurs = true;
    const seen: unknown[] = [];
    const after = createAfterTyping({ now: () => t, oursHasKeyboard: () => t < 2000, pointerOnOurs: () => onOurs, seen: (s) => void seen.push(s) });
    after.key({ tMs: t, key: "Other", down: true });
    expect(seen).toEqual([]);
    after.typed(app, "Hi.", info, 1);
    t = 1500;
    after.key({ tMs: t, key: "Other", down: true });
    after.key({ tMs: t, key: "Other", down: false });
    after.key({ tMs: t, key: "Mouse", down: true });
    // Type it has claimed the Undo (run 50225071355's case): a key now is still recorded.
    after.claimUndo();
    t = 2600;
    onOurs = false;
    after.key({ tMs: t, key: "Mouse", down: true });
    t = 2700;
    after.key({ tMs: t, key: "Other", down: true });
    expect(seen).toEqual([
      { kind: "Other", msSincePaste: 1500, counted: false },
      { kind: "Mouse", msSincePaste: 1500, counted: false, pointerOnOurs: true },
      { kind: "Mouse", msSincePaste: 2600, counted: true, pointerOnOurs: false },
    ]);
  });

  test("on Windows the record of a key since the paste says how late the hook reported it", () => {
    const seen: unknown[] = [];
    const after = createAfterTyping({ now: () => 4184, oursHasKeyboard: () => false, seen: (s) => void seen.push(s) });
    after.typed(app, "Hi.", info, 1);
    after.key({ tMs: 4184, key: "Modifier", down: true, sysMs: 99, lagMs: 4180 });
    expect(seen).toEqual([{ kind: "Modifier", msSincePaste: 0, counted: true, lagMs: 4180 }]);
  });

  test("the app's own keyboard tells, for the record, whether one of its windows has it, and how long since one gave it up", () => {
    let t = 0;
    let focused = true;
    const ours = createOurKeyboard({ now: () => t, focusedNow: () => focused });
    expect(ours.state()).toEqual({ ours: true });
    t = 1000;
    focused = false;
    ours.left();
    t = 1450;
    expect(ours.state()).toEqual({ ours: false, msSinceLeft: 450 });
  });

  test("keys go uncounted while the app's own menu is open: they go to the menu, not to the app typed into", () => {
    const { after } = setup();
    after.typed(app, "Hi.", info, 1);
    after.menuOpen(true);
    after.key({ tMs: 1, key: "Other", down: true });
    after.menuOpen(false);
    expect(after.last()?.keysSince).toBe(0);
  });

  test("the state for canUndo: the app typed into, keys since, time since", () => {
    const { after, advance } = setup();
    after.typed(app, " Hi.", info, 1);
    advance(2_000);
    const claimed = after.last()!;
    expect(after.undoState(claimed, 501)).toEqual({ typedPid: 501, frontPid: 501, keysSince: 0, msSince: 2_000 });
    expect(after.last()).toMatchObject({ target: app, text: " Hi.", id: 1, ...info });
    // A newer take typed since: the claimed one can no longer be undone.
    after.typed(app, " There.", info, 2);
    expect(after.undoState(claimed, 501)).toBeNull();
  });
});
