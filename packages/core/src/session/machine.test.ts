import { describe, expect, test } from "vitest";
import type { Destination, Phrase, Shaped, Take, Translation } from "../types";
import { decideAfter, doubtfulIn, draftsForQuestion, finalEnglish, initialSession, mayType, readyFor, reduceSession, sendsRecording, sentText, shapingDrafts, shapingTakes, withOfferTaken } from "./machine";
import type { SessionEvent, SessionState, Stage } from "./machine";

let n = 0;
const take = (): Take => ({ id: `take-${++n}`, blob: new Blob(["x"]), mimeType: "video/mp4", durationMs: 4000 });
const phrase = (text: string): Phrase => ({ id: `p-${++n}`, text, startMs: 0, endMs: 1000 });
const translation = (t: Take, text: string, confidence: number | null = 0.9): Translation => ({
  takeId: t.id,
  phrases: [phrase(text)],
  raw: text,
  confidence,
});
const clean = (english: string): Shaped => ({ english, doubtful: [], markersLost: false, keptAsTranslated: false });

const fresh = (noticeSeen = true) => initialSession({ preset: "message", noticeSeen });
const run = (s: SessionState, ...events: SessionEvent[]) => events.reduce(reduceSession, s);
const open = (after: "type" | "checkWhenUnsure" | "check" = "check", intent: "type" | "copy" | "email" = "type"): SessionEvent => ({
  type: "open",
  after,
  intent,
  preset: "message",
});

/** Opens, signs one take and has it translated; the state is then in shaping. */
function signed(s: SessionState, text: string, after: "type" | "checkWhenUnsure" | "check" = "check") {
  const t = take();
  s = run(s, open(after), { type: "handsRose" }, { type: "takeEnded", take: t, cut: null }, { type: "translated", translation: translation(t, text) });
  return { s, t };
}

describe("reduceSession", () => {
  test("first open goes to notice; after it is accepted, opens go to camera", () => {
    let s = run(fresh(false), open());
    expect(s.stage).toBe("notice");
    s = run(s, { type: "noticeAccepted" });
    expect(s.stage).toBe("camera");
    expect(s.noticeSeen).toBe(true);
    s = run(s, { type: "cancel" }, open());
    expect(s.stage).toBe("camera");
  });

  test("camera → signing → translating → shaping → check on the happy path", () => {
    const t = take();
    const stages: Stage[] = [];
    let s = fresh();
    for (const e of [
      open(),
      { type: "handsRose" },
      { type: "takeEnded", take: t, cut: null },
      { type: "translated", translation: translation(t, "I can meet Friday") },
      { type: "shaped", shaped: clean("I can meet on Friday."), seq: 1 },
    ] satisfies SessionEvent[]) {
      s = reduceSession(s, e);
      stages.push(s.stage);
    }
    expect(stages).toEqual(["camera", "signing", "translating", "shaping", "check"]);
    expect(finalEnglish(s)).toBe("I can meet on Friday.");
  });

  test("no hands seen: the take is held, not sent; Send it anyway sends it as a normal take, Sign again drops it", () => {
    const t = take();
    let s = run(fresh(), open(), { type: "noHandsSeen", take: t, cut: null });
    expect(s.stage).toBe("noHands");
    expect(s.pending?.take).toBe(t);
    expect(run(s, { type: "handsRose" }).stage).toBe("noHands");
    const sent = run(s, { type: "sendAnyway" });
    expect(sent.stage).toBe("translating");
    expect(sent.pending?.take).toBe(t);
    expect(run(sent, { type: "translated", translation: translation(t, "hi") }).stage).toBe("shaping");
    s = run(s, { type: "signAgain" });
    expect(s.stage).toBe("camera");
    expect(s.pending).toBeNull();
    // Only from the camera stage: once signing, a take is a take.
    expect(run(fresh(), open(), { type: "handsRose" }, { type: "noHandsSeen", take: t, cut: null }).stage).toBe("signing");
    expect(run(fresh(), open(), { type: "noHandsSeen", take: t, cut: null }, { type: "cancel" }).stage).toBe("idle");
  });

  test("after Sign again or Sign more, cancel on the camera panel, while translating, or from an error goes back to the check panel as it was", () => {
    const { s: shaping } = signed(fresh(), "hi");
    const check = run(shaping, { type: "shaped", shaped: clean("Hi."), seq: shaping.shapeSeq }, { type: "edited", text: "Hello there." });
    const t = take();
    for (const way of ["signAgain", "signMore"] as const) {
      const camera = run(check, { type: way });
      expect(camera.stage).toBe("camera");
      const routes: SessionEvent[][] = [
        [{ type: "cancel" }],
        [{ type: "handsRose" }, { type: "cancel" }],
        [{ type: "handsRose" }, { type: "takeEnded", take: t, cut: null }, { type: "cancel" }],
        [{ type: "noHandsSeen", take: t, cut: null }, { type: "cancel" }],
        [{ type: "failed", code: "camera_refused" }, { type: "back" }],
        [{ type: "handsRose" }, { type: "takeEnded", take: t, cut: null }, { type: "failed", code: "unreadable" }, { type: "cancel" }],
      ];
      for (const route of routes) {
        const back = run(camera, ...route);
        const why = `${way}: ${route.map((e) => e.type).join(" → ")}`;
        expect(back.stage, why).toBe("check");
        expect(finalEnglish(back), why).toBe("Hello there.");
        expect(back.takes, why).toEqual(check.takes);
        expect(back.pending, why).toBeNull();
        expect(back.error, why).toBeNull();
      }
      // Once the new take is translated, its English has joined: cancel is as before.
      const joined = run(camera, { type: "handsRose" }, { type: "takeEnded", take: t, cut: null }, { type: "translated", translation: translation(t, "more") });
      expect(run(joined, { type: "cancel" }).stage).toBe("idle");
    }
    // From a first take there is nothing to go back to.
    expect(run(fresh(), open(), { type: "failed", code: "camera_refused" }, { type: "back" }).stage).toBe("error");
  });

  test("Sign again keeps the earlier take until the new one is translated", () => {
    const { s: shaping, t } = signed(fresh(), "hi");
    const check = run(shaping, { type: "shaped", shaped: clean("Hi."), seq: shaping.shapeSeq });
    const u = take();
    let s = run(check, { type: "signAgain" }, { type: "handsRose" }, { type: "takeEnded", take: u, cut: null });
    expect(s.takes.map((e) => e.take)).toEqual([t]);
    s = run(s, { type: "translated", translation: translation(u, "hello") });
    expect(s.takes.map((e) => e.take)).toEqual([u]);
  });

  test("Sign more keeps an edit: the new English is added after the edited text", () => {
    const { s: shaping } = signed(fresh(), "hi");
    const check = run(shaping, { type: "shaped", shaped: clean("Hi."), seq: shaping.shapeSeq }, { type: "edited", text: "Hello, Maya." });
    const u = take();
    let s = run(check, { type: "signMore" }, { type: "handsRose" }, { type: "takeEnded", take: u, cut: null }, { type: "translated", translation: translation(u, "see you friday") });
    expect(s.stage).toBe("shaping");
    // Only the new take is shaped.
    expect(shapingTakes(s).map((e) => e.take)).toEqual([u]);
    s = run(s, { type: "shaped", shaped: clean("See you on Friday."), seq: s.shapeSeq });
    expect(finalEnglish(s)).toBe("Hello, Maya. See you on Friday.");
  });

  test("shapeSeq only grows, across messages: a late shaping answer from a canceled message changes nothing", () => {
    const { s: first } = signed(fresh(), "hi");
    const old = first.shapeSeq;
    const canceled = run(first, { type: "cancel" });
    const { s: second } = signed(canceled, "bye");
    expect(second.shapeSeq).toBeGreaterThan(old);
    const late = run(second, { type: "shaped", shaped: clean("Hi."), seq: old });
    expect(late.stage).toBe("shaping");
    expect(late.shaped).toBeNull();
  });

  test("a late prepared or sent, from an earlier send, changes nothing", () => {
    const { s } = signed(fresh(), "hi");
    const check = run(s, { type: "shaped", shaped: clean("Hi."), seq: s.shapeSeq });
    const preparing = run(check, { type: "destinationChosen", destination: "email" });
    const stale = preparing.sendSeq - 1;
    expect(run(preparing, { type: "prepared", prepared: { subject: null, question: null }, seq: stale }).stage).toBe("preparing");
    const sending = run(preparing, { type: "prepared", prepared: { subject: null, question: null }, seq: preparing.sendSeq });
    expect(sending.stage).toBe("sending");
    expect(run(sending, { type: "sent", seq: stale }).stage).toBe("sending");
    expect(run(sending, { type: "sent", seq: sending.sendSeq }).stage).toBe("done");
    // A later message never takes an earlier one's answer.
    const next = run(run(sending, { type: "sent", seq: sending.sendSeq }), open());
    const { s: again } = signed(run(next, { type: "cancel" }), "bye");
    const ready = run(again, { type: "shaped", shaped: clean("Bye."), seq: again.shapeSeq }, { type: "destinationChosen", destination: "type" });
    expect(ready.sendSeq).toBeGreaterThan(sending.sendSeq);
    expect(run(ready, { type: "sent", seq: sending.sendSeq }).stage).toBe("sending");
  });

  test("a send that left the English on the clipboard ends at done, marked so; the next open clears the mark", () => {
    const { s } = signed(fresh(), "hi", "type");
    const sending = run(s, { type: "shaped", shaped: clean("Hi."), seq: s.shapeSeq });
    expect(sending.stage).toBe("sending");
    const done = run(sending, { type: "sent", seq: sending.sendSeq, onClipboard: true });
    expect(done.stage).toBe("done");
    expect(done.onClipboard).toBe(true);
    expect(run(sending, { type: "sent", seq: sending.sendSeq }).onClipboard).toBe(false);
    expect(run(done, open()).onClipboard).toBe(false);
  });

  test("a replacement that left the first text alone ends at done, marked so; the next open clears the mark", () => {
    const { s } = signed(fresh(), "hi", "type");
    const sending = run(s, { type: "shaped", shaped: clean("Hi."), seq: s.shapeSeq });
    const done = run(sending, { type: "sent", seq: sending.sendSeq, onClipboard: true, firstKept: true });
    expect(done).toMatchObject({ stage: "done", onClipboard: true, firstKept: true });
    expect(run(sending, { type: "sent", seq: sending.sendSeq, onClipboard: true }).firstKept).toBe(false);
    expect(run(done, open()).firstKept).toBe(false);
  });

  test("a replacement whose Undo went out but whose paste did not ends at done, marked so; the next open clears the mark", () => {
    const { s } = signed(fresh(), "hi", "type");
    const sending = run(s, { type: "shaped", shaped: clean("Hi."), seq: s.shapeSeq });
    const done = run(sending, { type: "sent", seq: sending.sendSeq, onClipboard: true, firstRemoved: true });
    expect(done).toMatchObject({ stage: "done", onClipboard: true, firstRemoved: true, firstKept: false });
    expect(run(sending, { type: "sent", seq: sending.sendSeq, onClipboard: true }).firstRemoved).toBe(false);
    expect(run(done, open()).firstRemoved).toBe(false);
  });

  test("review opens the check panel on a message already sent, as it was, and only from idle or done", () => {
    const { s } = signed(fresh(), "hi", "type");
    const sending = run(s, { type: "shaped", shaped: clean("Hi."), seq: s.shapeSeq });
    const sent = sending;
    const done = run(sending, { type: "sent", seq: sending.sendSeq });
    const idle = run(done, { type: "cancel" });
    const reviewed = run(idle, { type: "review", state: sent });
    expect(reviewed.stage).toBe("check");
    expect(reviewed.checked).toBe(true);
    expect(finalEnglish(reviewed)).toBe("Hi.");
    expect(reviewed.takes).toBe(sent.takes);
    expect(reviewed.destination).toBeNull();
    // The counters keep going: a late answer from the first send is never taken for the next.
    expect(reviewed.sendSeq).toBe(idle.sendSeq);
    expect(reviewed.shapeSeq).toBe(idle.shapeSeq);
    expect(run(done, { type: "review", state: sent }).stage).toBe("check");
    const camera = run(idle, open());
    expect(run(camera, { type: "review", state: sent })).toBe(camera);
  });

  test("a send that is slow: before 10 seconds nothing changes; after, Back and Escape return to the check panel as it was", () => {
    const { s } = signed(fresh(), "hi", "type");
    const sending = run(s, { type: "shaped", shaped: clean("Hi."), seq: s.shapeSeq });
    expect(sending.stage).toBe("sending");
    expect(sending.slow).toBe(false);
    // Before it is slow: no way out, and a slow mark for an earlier send changes nothing.
    expect(run(sending, { type: "cancel" }).stage).toBe("sending");
    expect(run(sending, { type: "back" }).stage).toBe("sending");
    expect(run(sending, { type: "sendSlow", seq: sending.sendSeq - 1 }).slow).toBe(false);
    const slow = run(sending, { type: "sendSlow", seq: sending.sendSeq });
    expect(slow.slow).toBe(true);
    for (const way of ["back", "cancel"] as const) {
      const back = run(slow, { type: way });
      expect(back.stage, way).toBe("check");
      expect(back.checked, way).toBe(true);
      expect(back.destination, way).toBeNull();
      expect(back.slow, way).toBe(false);
      expect(finalEnglish(back), way).toBe("Hi.");
      expect(back.sendSeq, way).toBeGreaterThan(slow.sendSeq);
      // The late answer from what went out changes nothing, and nothing fails or is sent again by itself.
      expect(run(back, { type: "sent", seq: slow.sendSeq }).stage, way).toBe("check");
    }
    // An edit is kept.
    const { s: s2 } = signed(fresh(), "hi");
    const edited = run(s2, { type: "shaped", shaped: clean("Hi."), seq: s2.shapeSeq }, { type: "edited", text: "Hello." }, { type: "destinationChosen", destination: "type" });
    const back = run(edited, { type: "sendSlow", seq: edited.sendSeq }, { type: "back" });
    expect(back.edited).toBe("Hello.");
    // A new send starts not slow.
    expect(run(back, { type: "destinationChosen", destination: "type" }).slow).toBe(false);
  });

  test("a send that went nowhere by the person's choice (a phone's share sheet closed): the check panel as it was, with no error", () => {
    const { s } = signed(fresh(), "hi");
    const check = run(s, { type: "shaped", shaped: clean("Hi."), seq: s.shapeSeq }, { type: "edited", text: "Hello." });
    const sending = run(check, { type: "destinationChosen", destination: "share" });
    expect(sending.stage).toBe("sending");
    expect(sending.destination).toBe("share");
    // One for an earlier send changes nothing.
    expect(run(sending, { type: "notSent", seq: sending.sendSeq - 1 })).toBe(sending);
    const back = run(sending, { type: "notSent", seq: sending.sendSeq });
    expect(back.stage).toBe("check");
    expect(back.error).toBeNull();
    expect(back.destination).toBeNull();
    expect(back.edited).toBe("Hello.");
    expect(back.sendSeq).toBeGreaterThan(sending.sendSeq);
    // A late answer from it changes nothing, and Share may be pressed again.
    expect(run(back, { type: "sent", seq: sending.sendSeq }).stage).toBe("check");
    expect(run(back, { type: "destinationChosen", destination: "share" }).stage).toBe("sending");
    // Outside sending it is nothing.
    expect(run(check, { type: "notSent", seq: check.sendSeq })).toBe(check);
  });

  test("a send to a phone's share sheet is marked slow like the rest, and Back from it returns to the check panel with the English kept", () => {
    const { s } = signed(fresh(), "hi");
    const check = run(s, { type: "shaped", shaped: clean("Hi."), seq: s.shapeSeq }, { type: "edited", text: "Hello." });
    const sharing = run(check, { type: "destinationChosen", destination: "share" });
    expect(sharing.stage).toBe("sending");
    // Before it is slow there is no way back, as for every destination.
    expect(run(sharing, { type: "back" }).stage).toBe("sending");
    const slow = run(sharing, { type: "sendSlow", seq: sharing.sendSeq });
    expect(slow.slow).toBe(true);
    for (const way of ["back", "cancel"] as const) {
      const back = run(slow, { type: way });
      expect(back.stage, way).toBe("check");
      expect(back.destination, way).toBeNull();
      expect(back.edited, way).toBe("Hello.");
      expect(back.error, way).toBeNull();
      // A sheet that settles late changes nothing.
      expect(run(back, { type: "sent", seq: slow.sendSeq }).stage, way).toBe("check");
    }
  });

  test("Escape while preparing returns to the check panel as it was, and a late prepared changes nothing", () => {
    const { s } = signed(fresh(), "hi");
    const check = run(s, { type: "shaped", shaped: clean("Hi."), seq: s.shapeSeq }, { type: "edited", text: "Hello." });
    const preparing = run(check, { type: "destinationChosen", destination: "email" });
    const back = run(preparing, { type: "cancel" });
    expect(back.stage).toBe("check");
    expect(back.destination).toBeNull();
    expect(back.edited).toBe("Hello.");
    expect(run(back, { type: "prepared", prepared: { subject: "x", question: null }, seq: preparing.sendSeq }).stage).toBe("check");
    // The button does what Escape does.
    expect(run(preparing, { type: "back" })).toEqual(back);
  });

  test("Sign again after an edit over several takes keeps the part about the earlier takes", () => {
    // Hi (edited to Hello, Maya.), then Sign more: see you friday.
    const { s: shaping } = signed(fresh(), "hi");
    const u = take();
    let s = run(
      shaping,
      { type: "shaped", shaped: clean("Hi."), seq: shaping.shapeSeq },
      { type: "edited", text: "Hello, Maya." },
      { type: "signMore" }, { type: "handsRose" }, { type: "takeEnded", take: u, cut: null }, { type: "translated", translation: translation(u, "see you friday") },
    );
    s = run(s, { type: "shaped", shaped: clean("See you on Friday."), seq: s.shapeSeq });
    // A second edit over both, that leaves the last take's English as it was: the earlier part can be told apart.
    const both = run(s, { type: "edited", text: "Hello, dear Maya. See you on Friday." });
    const v = take();
    let again = run(both, { type: "signAgain" }, { type: "handsRose" }, { type: "takeEnded", take: v, cut: null }, { type: "translated", translation: translation(v, "see you monday") });
    expect(shapingTakes(again).map((e) => e.take)).toEqual([v]);
    again = run(again, { type: "shaped", shaped: clean("See you on Monday."), seq: again.shapeSeq });
    expect(finalEnglish(again)).toBe("Hello, dear Maya. See you on Monday.");
    // An edit that also changed the last take's English cannot be split: the earlier edit is kept.
    const mixed = run(s, { type: "edited", text: "Hello, dear Maya. See you Friday!" });
    const w = take();
    let other = run(mixed, { type: "signAgain" }, { type: "handsRose" }, { type: "takeEnded", take: w, cut: null }, { type: "translated", translation: translation(w, "see you monday") });
    other = run(other, { type: "shaped", shaped: clean("See you on Monday."), seq: other.shapeSeq });
    expect(finalEnglish(other)).toBe("Hello, Maya. See you on Monday.");
  });

  test("signAgain replaces the last take; signMore adds one; finalEnglish covers all takes in order", () => {
    let { s } = signed(fresh(), "first");
    s = run(s, { type: "shaped", shaped: clean("First."), seq: s.shapeSeq });
    // Sign more: a second take is added after the first.
    const second = take();
    s = run(s, { type: "signMore" }, { type: "handsRose" }, { type: "takeEnded", take: second, cut: null }, { type: "translated", translation: translation(second, "second") });
    expect(s.takes.map((x) => x.translation.raw)).toEqual(["first", "second"]);
    s = run(s, { type: "shaped", shaped: clean("First. Second."), seq: s.shapeSeq });
    expect(finalEnglish(s)).toBe("First. Second.");
    // Sign again: the second is replaced, the first kept.
    const third = take();
    s = run(s, { type: "signAgain" }, { type: "handsRose" }, { type: "takeEnded", take: third, cut: null }, { type: "translated", translation: translation(third, "third") });
    expect(s.takes.map((x) => x.translation.raw)).toEqual(["first", "third"]);
    expect(s.takes.map((x) => x.take.id)).toEqual([s.takes[0]!.take.id, third.id]);
  });

  test("edited text wins over shaped text, and a later preset change keeps the edit", () => {
    let { s } = signed(fresh(), "meet friday");
    s = run(s, { type: "shaped", shaped: clean("Meet Friday."), seq: s.shapeSeq }, { type: "edited", text: "Meet me Friday." });
    expect(finalEnglish(s)).toBe("Meet me Friday.");
    s = run(s, { type: "presetChanged", preset: "email" });
    expect(s.preset).toBe("email");
    expect(s.stage).toBe("shaping");
    s = run(s, { type: "shaped", shaped: clean("I can meet on Friday."), seq: s.shapeSeq });
    expect(s.stage).toBe("check");
    expect(finalEnglish(s)).toBe("Meet me Friday.");
  });

  test("cancel returns to idle and drops the takes, except from Sign again or Sign more, where it goes back to the English already made", () => {
    const t = take();
    const reach: Record<Exclude<Stage, "idle">, SessionEvent[]> = {
      notice: [],
      camera: [open()],
      signing: [open(), { type: "handsRose" }],
      noHands: [open(), { type: "noHandsSeen", take: t, cut: null }],
      translating: [open(), { type: "handsRose" }, { type: "takeEnded", take: t, cut: null }],
      shaping: [open(), { type: "handsRose" }, { type: "takeEnded", take: t, cut: null }, { type: "translated", translation: translation(t, "hi") }],
      check: [open(), { type: "handsRose" }, { type: "takeEnded", take: t, cut: null }, { type: "translated", translation: translation(t, "hi") }, { type: "shaped", shaped: clean("Hi."), seq: 1 }],
      preparing: [open(), { type: "handsRose" }, { type: "takeEnded", take: t, cut: null }, { type: "translated", translation: translation(t, "hi") }, { type: "shaped", shaped: clean("Hi."), seq: 1 }, { type: "destinationChosen", destination: "email" }],
      sending: [open(), { type: "handsRose" }, { type: "takeEnded", take: t, cut: null }, { type: "translated", translation: translation(t, "hi") }, { type: "shaped", shaped: clean("Hi."), seq: 1 }, { type: "destinationChosen", destination: "type" }],
      done: [open(), { type: "handsRose" }, { type: "takeEnded", take: t, cut: null }, { type: "translated", translation: translation(t, "hi") }, { type: "shaped", shaped: clean("Hi."), seq: 1 }, { type: "destinationChosen", destination: "type" }, { type: "sent", seq: 1 }],
      error: [open(), { type: "failed", code: "camera_refused" }],
    };
    for (const [stage, events] of Object.entries(reach)) {
      let s = run(stage === "notice" ? fresh(false) : fresh(), ...(stage === "notice" ? [open()] : events));
      expect(s.stage, stage).toBe(stage);
      s = run(s, { type: "cancel" });
      // What has gone out cannot be called back: there is no cancel while sending, until it is slow.
      if (stage === "sending") {
        expect(s.stage).toBe("sending");
        continue;
      }
      // Getting an email, a post or a video ready has sent nothing yet: back to the check panel.
      if (stage === "preparing") {
        expect(s.stage).toBe("check");
        expect(s.destination).toBeNull();
        expect(finalEnglish(s)).toBe("Hi.");
        continue;
      }
      expect(s.stage, stage).toBe("idle");
      expect(s.takes, stage).toEqual([]);
      expect(s.pending, stage).toBeNull();
      expect(s.shaped, stage).toBeNull();
      expect(s.edited, stage).toBeNull();
      expect(s.error, stage).toBeNull();
    }
  });

  test("a failed translate keeps the take and offers retry with the same take id", () => {
    const t = take();
    let s = run(fresh(), open(), { type: "handsRose" }, { type: "takeEnded", take: t, cut: null }, { type: "failed", code: "network" });
    expect(s.stage).toBe("error");
    expect(s.error?.retry).toMatchObject({ type: "takeEnded", take: { id: t.id } });
    s = run(s, { type: "retry" });
    expect(s.stage).toBe("translating");
    expect(s.pending?.take.id).toBe(t.id);
  });

  test("a take refused for the invitation's time or access is held, offers no Try again, and is sent once more only when asked to resend", () => {
    for (const code of ["allowance_spent", "invitation_needed"] as const) {
      const t = take();
      let s = run(fresh(), open(), { type: "handsRose" }, { type: "takeEnded", take: t, cut: null }, { type: "failed", code });
      expect(s.stage).toBe("error");
      expect(s.error?.retry).toBeNull();
      expect(s.error?.refused?.take.id).toBe(t.id);
      s = run(s, { type: "resend" });
      expect(s.stage).toBe("translating");
      expect(s.pending).toMatchObject({ take: { id: t.id }, by: "recording" });
      expect(s.error).toBeNull();
      // Once: a second resend, or one after it went, does nothing.
      expect(run(s, { type: "resend" })).toBe(s);
    }
  });

  test("resend does nothing when no refused take is held: another error, or a live take with no recording", () => {
    const t = take();
    const network = run(fresh(), open(), { type: "handsRose" }, { type: "takeEnded", take: t, cut: null }, { type: "failed", code: "network" });
    expect(run(network, { type: "resend" })).toBe(network);
    const liveOnly = run(fresh(), open(), { type: "handsRose" }, { type: "takeEnded", take: t, cut: null, live: true, noRecording: "take_empty" }, { type: "failed", code: "allowance_spent" });
    expect(liveOnly.stage).toBe("error");
    expect(liveOnly.error?.refused).toBeUndefined();
    expect(run(liveOnly, { type: "resend" })).toBe(liveOnly);
    // Nothing held after the person moves on.
    const refused = run(fresh(), open(), { type: "handsRose" }, { type: "takeEnded", take: t, cut: null }, { type: "failed", code: "allowance_spent" });
    const closed = run(refused, { type: "cancel" });
    expect(run(closed, { type: "resend" })).toBe(closed);
  });

  test("held: a refused recording stays in translating, never the error, until it is sent once more or let go", () => {
    for (const code of ["allowance_spent", "invitation_needed"] as const) {
      const t = take();
      const sent = run(fresh(), open(), { type: "handsRose" }, { type: "takeEnded", take: t, cut: "hidden" });
      const held = run(sent, { type: "failed", code, hold: true });
      expect(held.stage).toBe("translating");
      expect(held.error).toBeNull();
      expect(held.pending).toMatchObject({ take: { id: t.id }, cut: "hidden", by: "recording", refused: code });
      // Not sent again while held: a recording held is not one to send.
      expect(sendsRecording(held)).toBe(false);
      // Sent once more: straight back to translating with the same recording, no other stage between.
      const again = run(held, { type: "resend" });
      expect(again.stage).toBe("translating");
      expect(again.pending).toEqual({ take: t, cut: "hidden", by: "recording" });
      expect(sendsRecording(again)).toBe(true);
      expect(run(again, { type: "resend" })).toBe(again);
      // Let go: the plain could-not-translate error, never the refusal's own words; Try again sends the same recording,
      // and nothing is held for a later resend.
      const shown = run(held, { type: "release" });
      expect(shown.stage).toBe("error");
      expect(shown.error).toEqual({ code: "not_translated", retry: { type: "takeEnded", take: t, cut: "hidden" } });
      expect(shown.pending).toBeNull();
      expect(run(shown, { type: "resend" })).toBe(shown);
      const tried = run(shown, { type: "retry" });
      expect(tried.stage).toBe("translating");
      expect(tried.pending).toEqual({ take: t, cut: "hidden", by: "recording" });
      // Cancel lets it go with nothing shown.
      expect(run(held, { type: "cancel" }).stage).toBe("idle");
    }
  });

  test("hold changes nothing for other errors, for a live take with no recording, or outside translating", () => {
    const t = take();
    const sent = run(fresh(), open(), { type: "handsRose" }, { type: "takeEnded", take: t, cut: null });
    expect(run(sent, { type: "failed", code: "network", hold: true })).toEqual(run(sent, { type: "failed", code: "network" }));
    const liveOnly = run(fresh(), open(), { type: "handsRose" }, { type: "takeEnded", take: t, cut: null, live: true, noRecording: "take_empty" });
    expect(run(liveOnly, { type: "failed", code: "allowance_spent", hold: true }).stage).toBe("error");
    const signing = run(fresh(), open(), { type: "handsRose" });
    expect(run(signing, { type: "failed", code: "allowance_spent", hold: true }).stage).toBe("error");
    // Release does nothing unless a refusal is held.
    expect(run(sent, { type: "release" })).toBe(sent);
  });

  test("after a timeout the retry carries the new take id it was given", () => {
    const t = take();
    const again = { ...t, id: "fresh-id" };
    let s = run(fresh(), open(), { type: "handsRose" }, { type: "takeEnded", take: t, cut: null });
    s = run(s, { type: "failed", code: "timeout", retry: { type: "takeEnded", take: again, cut: null } });
    expect(s.error?.retry).toMatchObject({ take: { id: "fresh-id" } });
    s = run(s, { type: "retry" });
    expect(s.pending?.take.id).toBe("fresh-id");
  });

  test("unreadable shows the error stage with Sign again, and no English", () => {
    const t = take();
    let s = run(fresh(), open(), { type: "handsRose" }, { type: "takeEnded", take: t, cut: null }, { type: "failed", code: "unreadable" });
    expect(s.stage).toBe("error");
    expect(s.error).toEqual({ code: "unreadable", retry: null });
    expect(finalEnglish(s)).toBe("");
    expect(s.takes).toEqual([]);
    s = run(s, { type: "signAgain" });
    expect(s.stage).toBe("camera");
  });

  test("a second open while translating is ignored", () => {
    const t = take();
    const s = run(fresh(), open(), { type: "handsRose" }, { type: "takeEnded", take: t, cut: null });
    expect(run(s, open())).toBe(s);
  });

  test("a translation that arrives after cancel, or for a replaced take, changes nothing", () => {
    const t = take();
    let s = run(fresh(), open(), { type: "handsRose" }, { type: "takeEnded", take: t, cut: null }, { type: "cancel" });
    expect(run(s, { type: "translated", translation: translation(t, "late") })).toBe(s);
    // Cancelled, opened again, and a new take is being translated: the old answer is not this take's.
    const next = take();
    s = run(s, open(), { type: "handsRose" }, { type: "takeEnded", take: next, cut: null });
    expect(run(s, { type: "translated", translation: translation(t, "late") })).toBe(s);
  });

  test("a shaped answer for an older shaping changes nothing", () => {
    let { s } = signed(fresh(), "meet friday");
    const first = s.shapeSeq;
    s = run(s, { type: "presetChanged", preset: "email" });
    expect(run(s, { type: "shaped", shaped: clean("Old."), seq: first })).toBe(s);
  });

  test("with after 'type', the machine goes shaping → sending with no check stage", () => {
    const { s } = signed(fresh(), "hi", "type");
    const next = run(s, { type: "shaped", shaped: clean("Hi."), seq: s.shapeSeq });
    expect(next.stage).toBe("sending");
    expect(next.destination).toBe("type");
  });

  test("while shaping, mayType says whether the English may still be typed with no check", () => {
    expect(mayType(signed(fresh(), "hi", "type").s)).toBe(true);
    expect(mayType(signed(fresh(), "hi", "checkWhenUnsure").s)).toBe(true);
    expect(mayType(signed(fresh(), "hi", "check").s)).toBe(false);
    // Once the check panel has shown, it shows again.
    let { s } = signed(fresh(), "hi", "checkWhenUnsure");
    s = run(s, { type: "shaped", shaped: { ...clean("Hi."), markersLost: true }, seq: s.shapeSeq }, { type: "presetChanged", preset: "email" });
    expect(s.stage).toBe("shaping");
    expect(mayType(s)).toBe(false);
    // A take for email always checks; so does a cut-short take when unsure ones are checked.
    const t = take();
    expect(mayType(run(fresh(), open("type", "email"), { type: "handsRose" }, { type: "takeEnded", take: t, cut: null }, { type: "translated", translation: translation(t, "hi") }))).toBe(false);
    const u = take();
    expect(mayType(run(fresh(), open("checkWhenUnsure"), { type: "handsRose" }, { type: "takeEnded", take: u, cut: "hidden" }, { type: "translated", translation: translation(u, "hi") }))).toBe(false);
  });

  test("a take cut short counts as unsure when the context checks when unsure", () => {
    const t = take();
    let s = run(fresh(), open("checkWhenUnsure"), { type: "handsRose" }, { type: "takeEnded", take: t, cut: "cameraLost" });
    s = run(s, { type: "translated", translation: translation(t, "hi") }, { type: "shaped", shaped: clean("Hi."), seq: 1 });
    expect(s.stage).toBe("check");
    expect(s.cut).toBe("cameraLost");
  });

  test("a preset change after the check returns to the check, never sends by itself", () => {
    const c = signed(fresh(), "hi", "type").s;
    // The person chose a destination on the camera panel, so the check showed; then they change the context.
    let next = run({ ...c, intent: "email" },{ type: "shaped", shaped: clean("Hi."), seq: c.shapeSeq }, { type: "presetChanged", preset: "prompt" });
    next = run(next, { type: "shaped", shaped: clean("Hi."), seq: next.shapeSeq });
    expect(next.stage).toBe("check");
  });

  test("destinationChosen for email, post or video goes to preparing; for type or copy, straight to sending", () => {
    const { s } = signed(fresh(), "hi");
    const ready = run(s, { type: "shaped", shaped: clean("Hi."), seq: s.shapeSeq });
    for (const d of ["email", "post", "video"] as const) expect(run(ready, { type: "destinationChosen", destination: d }).stage, d).toBe("preparing");
    for (const d of ["type", "copy"] as const) expect(run(ready, { type: "destinationChosen", destination: d }).stage, d).toBe("sending");
  });

  test("destinations stay off while shaping", () => {
    const { s } = signed(fresh(), "hi");
    expect(s.stage).toBe("shaping");
    expect(run(s, { type: "destinationChosen", destination: "type" })).toBe(s);
  });

  test("on the camera panel, a destination sets where this take goes, and each open starts at the given intent", () => {
    let s = run(fresh(), open("type", "type"), { type: "destinationChosen", destination: "email" });
    expect(s.stage).toBe("camera");
    expect(s.intent).toBe("email");
    s = run(s, { type: "cancel" }, open("type", "type"));
    expect(s.intent).toBe("type");
  });

  test("a question from prepare is asked on the check panel; an answer replaces its span and sends", () => {
    const { s } = signed(fresh(), "hi");
    let next = run(s, { type: "shaped", shaped: clean("Meet at the cafe."), seq: s.shapeSeq }, { type: "destinationChosen", destination: "email" });
    next = run(next, {
      type: "prepared",
      seq: next.sendSeq,
      prepared: { subject: "Friday", question: { text: "Which cafe?", span: { start: 12, end: 16 }, choices: [{ label: "Blue", replacement: "Blue Cafe" }] } },
    });
    expect(next.stage).toBe("check");
    expect(next.question?.text).toBe("Which cafe?");
    next = run(next, { type: "answered", choice: 0 });
    expect(finalEnglish(next)).toBe("Meet at the Blue Cafe.");
    // The draft goes at the answer, with the subject made before it ("Friday" does not use the part).
    expect(next.stage).toBe("sending");
    expect(next.destination).toBe("email");
    expect(next.subject).toBe("Friday");
  });

  test("a failed send offers to send again to the same place", () => {
    const { s } = signed(fresh(), "hi");
    let next = run(s, { type: "shaped", shaped: clean("Hi."), seq: s.shapeSeq }, { type: "destinationChosen", destination: "type" }, { type: "failed", code: "send_failed" });
    expect(next.stage).toBe("error");
    next = run(next, { type: "retry" });
    expect(next.stage).toBe("sending");
    expect(finalEnglish(next)).toBe("Hi.");
  });
});

describe("a failed send keeps the English", () => {
  const failedSend = (destination: Destination) => {
    const { s } = signed(fresh(), "hi");
    const atCheck = run(s, { type: "shaped", shaped: clean("Hi."), seq: s.shapeSeq });
    expect(atCheck.stage).toBe("check");
    const failed = run(atCheck, { type: "destinationChosen", destination }, ...(destination === "copy" ? [] : [{ type: "prepared", seq: atCheck.sendSeq + 1, prepared: { subject: null, question: null } } as SessionEvent]), { type: "failed", code: "send_failed" });
    expect(failed.stage).toBe("error");
    return { atCheck, failed };
  };

  test.each(["copy", "email", "post"] as Destination[])("after a failed %s, Back and Escape both return to the check panel as it was", (d) => {
    const { atCheck, failed } = failedSend(d);
    for (const e of [{ type: "back" }, { type: "cancel" }] as SessionEvent[]) {
      const next = run(failed, e);
      expect(next.stage).toBe("check");
      expect(finalEnglish(next)).toBe("Hi.");
      expect(next.takes).toEqual(atCheck.takes);
      expect(next.error).toBeNull();
      expect(next.destination).toBeNull();
    }
  });

  test("a failed translate with no English yet still closes on Escape", () => {
    const t = take();
    const s = run(fresh(), open(), { type: "handsRose" }, { type: "takeEnded", take: t, cut: null }, { type: "failed", code: "unreadable" });
    expect(s.stage).toBe("error");
    expect(run(s, { type: "cancel" }).stage).toBe("idle");
    expect(run(s, { type: "back" }).stage).toBe("error");
  });
});

describe("practice", () => {
  test("a sample from a server in practice is never typed by itself: it goes to the check, whatever the setting", () => {
    const t = take();
    const s = run(fresh(), open("type"), { type: "handsRose" }, { type: "takeEnded", take: t, cut: null }, {
      type: "translated",
      translation: { ...translation(t, "hi"), practice: true },
    });
    expect(mayType(s)).toBe(false);
    expect(run(s, { type: "shaped", shaped: clean("Hi."), seq: s.shapeSeq }).stage).toBe("check");
    // The same take without the mark is typed.
    const u = take();
    const plain = run(fresh(), open("type"), { type: "handsRose" }, { type: "takeEnded", take: u, cut: null }, { type: "translated", translation: translation(u, "hi") });
    expect(run(plain, { type: "shaped", shaped: clean("Hi."), seq: plain.shapeSeq }).stage).toBe("sending");
  });
});

describe("decideAfter", () => {
  const doubt: Shaped = { ...clean("Hi there."), doubtful: [{ start: 3, end: 8 }] };

  test("decideAfter: type + no doubt sends; checkWhenUnsure + a doubtful span checks; checkWhenUnsure + clean sends; check always checks", () => {
    expect(decideAfter(clean("Hi."), "type", "type")).toBe("send");
    expect(decideAfter(doubt, "checkWhenUnsure", "type")).toBe("check");
    expect(decideAfter(clean("Hi."), "checkWhenUnsure", "type")).toBe("send");
    expect(decideAfter(clean("Hi."), "check", "type")).toBe("check");
    expect(decideAfter(doubt, "type", "type")).toBe("send");
  });

  test("decideAfter: markersLost or keptAsTranslated counts as unsure", () => {
    expect(decideAfter({ ...clean("Hi."), markersLost: true }, "checkWhenUnsure", "type")).toBe("check");
    expect(decideAfter({ ...clean("Hi."), keptAsTranslated: true }, "checkWhenUnsure", "type")).toBe("check");
  });

  test("decideAfter: English with no clean-up to make it with (untidied) is not unsure by itself: quick typing stays quick", () => {
    expect(decideAfter({ ...clean("Hi."), untidied: true }, "checkWhenUnsure", "type")).toBe("send");
    expect(decideAfter({ ...clean("Hi there."), doubtful: [{ start: 0, end: 9 }], untidied: true }, "checkWhenUnsure", "type")).toBe("check");
  });

  test("decideAfter: an intent of email, post or video always checks, whatever the setting", () => {
    for (const intent of ["email", "post", "video", "copy"] as const) {
      for (const after of ["type", "checkWhenUnsure", "check"] as const) expect(decideAfter(clean("Hi."), after, intent)).toBe("check");
    }
  });
});

describe("a live take", () => {
  /** Opens and signs a take that waits for its live English. */
  function waitingLive(s: SessionState = fresh(), over: Partial<Extract<SessionEvent, { type: "takeEnded" }>> = {}) {
    const t = take();
    s = run(s, open(), { type: "handsRose" }, { type: "takeEnded", take: t, cut: null, live: true, ...over });
    return { s, t };
  }

  test("Done goes to translating at once, waiting for live: the recording is not sent while it waits", () => {
    const { s, t } = waitingLive();
    expect(s.stage).toBe("translating");
    expect(s.pending).toMatchObject({ take: t, by: "live" });
    expect(sendsRecording(s)).toBe(false);
  });

  test("a live result becomes the same translated step as a recording's, and the recording is never sent", () => {
    const { s: waiting, t } = waitingLive();
    const english = translation(t, "I can meet Friday");
    const s = run(waiting, { type: "translated", translation: english, by: "live" });
    expect(s.stage).toBe("shaping");
    expect(s.takes).toEqual([{ take: t, translation: english }]);
    // A recording's answer for the same take, should one ever come, changes nothing.
    expect(run(waiting, { type: "translated", translation: translation(t, "other") })).toBe(waiting);
  });

  test("no live result: the take turns to its recording, once, with the same take id", () => {
    const { s: waiting, t } = waitingLive();
    const s = run(waiting, { type: "liveMissed", takeId: t.id });
    expect(s.stage).toBe("translating");
    expect(s.pending).toMatchObject({ take: { id: t.id }, by: "recording" });
    expect(sendsRecording(s)).toBe(true);
    // Told twice, or for another take, nothing more happens; a live answer after it is not taken.
    expect(run(s, { type: "liveMissed", takeId: t.id })).toBe(s);
    expect(run(waiting, { type: "liveMissed", takeId: "another" })).toBe(waiting);
    expect(run(s, { type: "translated", translation: translation(t, "late"), by: "live" })).toBe(s);
    // The recording's answer goes on as before.
    expect(run(s, { type: "translated", translation: translation(t, "from the recording") }).stage).toBe("shaping");
  });

  test("a recording that failed, with live English, goes on; with none, the recording's failure shows, with no retry", () => {
    const { s: waiting, t } = waitingLive(fresh(), { noRecording: "take_stalled" });
    expect(run(waiting, { type: "translated", translation: translation(t, "saved"), by: "live" }).stage).toBe("shaping");
    const s = run(waiting, { type: "liveMissed", takeId: t.id });
    expect(s.stage).toBe("error");
    expect(s.error).toEqual({ code: "take_stalled", retry: null });
    expect(s.pending).toBeNull();
  });

  test("a late live result after cancel, or for another take, changes nothing", () => {
    const { s: waiting, t } = waitingLive();
    const cancelled = run(waiting, { type: "cancel" });
    expect(cancelled.stage).toBe("idle");
    expect(run(cancelled, { type: "translated", translation: translation(t, "late"), by: "live" })).toBe(cancelled);
    expect(run(cancelled, { type: "liveMissed", takeId: t.id })).toBe(cancelled);
    const next = waitingLive(cancelled);
    expect(run(next.s, { type: "translated", translation: translation(t, "for the old take"), by: "live" })).toBe(next.s);
  });

  test("Sign again and Sign more: a live take replaces or follows the last, and cancel while it waits goes back to the English", () => {
    const first = signed(fresh(), "first");
    let s = run(first.s, { type: "shaped", shaped: clean("First."), seq: 1 });
    for (const [event, count] of [["signAgain", 1], ["signMore", 2]] as const) {
      const before = s;
      const t = take();
      let next = run(before, { type: event }, { type: "handsRose" }, { type: "takeEnded", take: t, cut: null, live: true });
      expect(run(next, { type: "cancel" })).toEqual({ ...before, shapeSeq: before.shapeSeq, sendSeq: before.sendSeq });
      next = run(next, { type: "translated", translation: translation(t, "again"), by: "live" });
      expect(next.takes).toHaveLength(count);
      expect(next.takes.at(-1)!.take).toBe(t);
      s = before;
    }
  });

  test("a failed translate of the recording after live missed is retried as a recording, with the same take", () => {
    const { s: waiting, t } = waitingLive();
    let s = run(waiting, { type: "liveMissed", takeId: t.id }, { type: "failed", code: "network" });
    expect(s.error?.retry).toMatchObject({ type: "takeEnded", take: t });
    s = run(s, { type: "retry" });
    expect(s.pending).toMatchObject({ take: t, by: "recording" });
  });

  test("a live take's drafts go into the shaping input for that take, and only takes that have them", () => {
    const first = waitingLive();
    const t = first.t;
    let s = run(first.s, { type: "translated", translation: { ...translation(t, "meet me after lunch"), drafts: ["meet me", "meet me at the blue door"] }, by: "live" });
    expect(shapingDrafts(shapingTakes(s))).toEqual(["meet me", "meet me at the blue door"]);
    s = run(s, { type: "shaped", shaped: clean("Meet me after lunch."), seq: 1 }, { type: "signMore" }, { type: "handsRose" });
    const t2 = take();
    s = run(s, { type: "takeEnded", take: t2, cut: null }, { type: "translated", translation: translation(t2, "see you") });
    expect(shapingDrafts(shapingTakes(s))).toEqual(["meet me see you", "meet me at the blue door see you"]);
    expect(shapingDrafts(shapingTakes(signed(fresh(), "no drafts").s))).toEqual([]);
  });
});

describe("the drafts a question may use", () => {
  const live = (s: SessionState, text: string, drafts: string[]) => {
    const t = take();
    return run(s, { type: "handsRose" }, { type: "takeEnded", take: t, cut: null }, { type: "translated", translation: { ...translation(t, text), drafts } });
  };
  const shaped = (s: SessionState, english: string, doubtful: { start: number; end: number }[] = []) => run(s, { type: "shaped", shaped: { ...clean(english), doubtful }, seq: s.shapeSeq });
  const part = (english: string, word: string) => [{ start: english.indexOf(word), end: english.indexOf(word) + word.length }];

  test("one clip: its last two drafts; a recording: none", () => {
    const english = "Bring the blue folder.";
    const one = shaped(live(run(fresh(), open("check")), "bring blue folder", ["bring the red folder", "bring the blue folder"]), english, part(english, "blue"));
    expect(draftsForQuestion(one)).toEqual(["bring the red folder", "bring the blue folder"]);
    const recorded = shaped(signed(fresh(), "bring blue folder").s, english, part(english, "blue"));
    expect(draftsForQuestion(recorded)).toEqual([]);
  });

  test("after an edit and then Sign more, the drafts are those of the clips shaping saw, never the edited clip's", () => {
    let s = shaped(live(run(fresh(), open("check")), "tell dan about the diner", ["tell Dan about the diner", "tell Dana about the dinner"]), "Tell Dana about dinner.");
    s = run(s, { type: "edited", text: "Tell Dana about dinner." }, { type: "signMore" });
    s = live(s, "bring blue folder", ["bring the blue folder", "bring the blue folder"]);
    const english = "Bring the blue folder.";
    s = shaped(s, english, part(english, "Bring"));
    expect(shapingTakes(s)).toHaveLength(1);
    expect(draftsForQuestion(s)).toEqual(["bring the blue folder", "bring the blue folder"]);
    expect(finalEnglish(s)).toBe("Tell Dana about dinner. Bring the blue folder.");
    expect(doubtfulIn(s)).toEqual([{ start: 24, end: 29 }]);
  });

  test("a message of two clips with no edit gets none: a part of one clip could be matched with words of the other's", () => {
    const first = shaped(live(run(fresh(), open("check")), "tell dana about dinner", ["tell Dan about diner", "tell Dana about dinner"]), "Tell Dana about dinner.");
    let s = run(first, { type: "signMore" });
    s = live(s, "bring blue folder", ["bring the red folder", "bring the blue folder"]);
    const english = "Tell Dana about dinner. Bring the blue folder.";
    s = shaped(s, english, part(english, "blue"));
    expect(shapingTakes(s)).toHaveLength(2);
    expect(doubtfulIn(s).length).toBe(1);
    expect(draftsForQuestion(s)).toEqual([]);
  });

  test("after an edit, a part signed again or with no marked part: none", () => {
    const english = "Bring the blue folder.";
    const s = shaped(live(run(fresh(), open("check")), "bring blue folder", ["bring the red folder", "bring the blue folder"]), english, part(english, "blue"));
    expect(draftsForQuestion(run(s, { type: "edited", text: "Bring the blue folder now." }))).toEqual([]);
    const unmarked = shaped(live(run(fresh(), open("check")), "bring blue folder", ["bring the red folder", "bring the blue folder"]), english, []);
    expect(draftsForQuestion(unmarked)).toEqual([]);
  });
});

describe("another language", () => {
  const made = (text: string, missing: string[] = [], back: string | null = null) => ({ text, back, missing });
  const openIn = (language: "en" | "es" | "de" | "ar", after: "type" | "checkWhenUnsure" | "check" = "type", intent: "type" | "copy" | "video" = "type"): SessionEvent =>
    ({ type: "open", after, intent, preset: "message", language });
  /** Opens in a language, signs one take, has it translated and shaped. */
  function shapedIn(language: "en" | "es" | "de", after: "type" | "checkWhenUnsure" | "check", english = "Meet Anna at 3.", intent: "type" | "copy" | "video" = "type") {
    const t = take();
    let s = run(fresh(), openIn(language, after, intent), { type: "handsRose" }, { type: "takeEnded", take: t, cut: null }, { type: "translated", translation: translation(t, english) });
    s = run(s, { type: "shaped", shaped: clean(english), seq: s.shapeSeq });
    return s;
  }

  test("with the intent set to Video message no result is made; another destination chosen on the check panel makes it then", () => {
    let s = shapedIn("es", "check", "Meet Anna at 3.", "video");
    expect(s.stage).toBe("check");
    expect(s.other).toBeNull();
    // A video message goes in English, at once.
    expect(readyFor(s, "video")).toBe(true);
    expect(sentText(run(s, { type: "destinationChosen", destination: "video" }), "video")).toBe("Meet Anna at 3.");
    // Typing waits for the result, which is made now and shown first.
    expect(readyFor(s, "type")).toBe(false);
    s = run(s, { type: "destinationChosen", destination: "type" });
    expect(s.stage).toBe("check");
    expect(s.other).toMatchObject({ language: "es", result: "making" });
    s = run(s, { type: "inLanguage", seq: s.other!.seq, result: made("Reúnete con Anna a las 3.", [], "Meet Anna at 3."), withBack: true });
    s = run(s, { type: "destinationChosen", destination: "type" });
    expect(s.stage).toBe("sending");
    expect(sentText(s, "type")).toBe("Reúnete con Anna a las 3.");
  });

  test("English past 2,000 characters is not sent to be made: the check panel says so, and only the English can go", () => {
    const long = `${"word ".repeat(400)}end.`;
    expect(long.length).toBeGreaterThan(2000);
    let s = shapedIn("es", "type", long);
    expect(s.stage).toBe("check");
    expect(s.other?.result).toBe("tooLong");
    expect(readyFor(s, "type")).toBe(false);
    expect(run(s, { type: "languageRetry" }).other?.result).toBe("tooLong");
    s = run(s, { type: "languageChanged", language: "en" });
    expect(s.other).toBeNull();
    expect(sentText(run(s, { type: "destinationChosen", destination: "type" }), "type")).toBe(long);
    // An edit that brings it under the limit makes it.
    expect(run(shapedIn("es", "check", long), { type: "edited", text: "Short now." }).other?.result).toBe("making");
  });

  describe("a result still being made, after Video message and back to the check panel", () => {
    /** The check panel with the Spanish being made: Always check, or a video intent and then Copy. */
    const making = () => [
      shapedIn("es", "check"),
      run(shapedIn("es", "check", "Meet Anna at 3.", "video"), { type: "destinationChosen", destination: "copy" }),
    ];
    /** Video message, then what happens to it, then the way back. */
    const ways: [string, (s: SessionState) => SessionState][] = [
      ["Back from getting ready", (s) => run(s, { type: "back" })],
      ["Escape from getting ready", (s) => run(s, { type: "cancel" })],
      ["Back from a slow send", (s) => {
        const sending = run(s, { type: "prepared", prepared: { question: null, subject: null }, seq: s.sendSeq });
        return run(sending, { type: "sendSlow", seq: sending.sendSeq }, { type: "back" });
      }],
      ["Back from a failed send", (s) => run(s, { type: "failed", code: "upstream" }, { type: "back" })],
      ["a question while getting ready", (s) => run(s, { type: "prepared", prepared: { question: { text: "Which Anna?", span: { start: 5, end: 9 }, choices: [] }, subject: null }, seq: s.sendSeq })],
    ];
    for (const [name, way] of ways)
      test(`${name}: it is asked for again under a new number, and its answer is taken`, () => {
        for (const start of making()) {
          expect(start.other?.result).toBe("making");
          const video = run(start, { type: "destinationChosen", destination: "video" });
          expect(video.stage).toBe("preparing");
          // The Spanish answers while the panel is away: it is dropped.
          const away = run(video, { type: "inLanguage", seq: start.other!.seq, result: made("Hola.", [], "Hello."), withBack: true });
          const back = way(away);
          expect(back.stage).toBe("check");
          expect(back.other?.result).toBe("making");
          expect(back.other!.seq).toBeGreaterThan(start.other!.seq);
          // The old answer is still dropped; the new one is taken.
          expect(run(back, { type: "inLanguage", seq: start.other!.seq, result: made("Viejo.", [], "Old."), withBack: true }).other?.result).toBe("making");
          const done = run(back, { type: "inLanguage", seq: back.other!.seq, result: made("Hola.", [], "Hello."), withBack: true });
          expect(readyFor(done, "copy")).toBe(true);
        }
      });

    test("a result already made is kept when coming back, not asked for again", () => {
      let s = shapedIn("es", "check");
      s = run(s, { type: "inLanguage", seq: s.other!.seq, result: made("Hola.", [], "Hello."), withBack: true });
      const back = run(s, { type: "destinationChosen", destination: "video" }, { type: "back" });
      expect(back.stage).toBe("check");
      expect(back.other?.result).toEqual(s.other?.result);
      expect(back.other?.back).toEqual({ text: "Hello." });
    });
  });

  test("an email draft in another language takes no English subject; in English it keeps its own", () => {
    let s = shapedIn("es", "check");
    s = run(s, { type: "inLanguage", seq: s.other!.seq, result: made("Hola.", [], "Hello."), withBack: true });
    const email = run(s, { type: "destinationChosen", destination: "email" });
    expect(email.stage).toBe("preparing");
    const prepared = run(email, { type: "prepared", prepared: { question: null, subject: "Meeting" }, seq: email.sendSeq });
    expect(prepared.stage).toBe("sending");
    expect(prepared.subject).toBeNull();
    expect(sentText(prepared, "email")).toBe("Hola.");
    const english = shapedIn("en", "check");
    const inEnglish = run(english, { type: "destinationChosen", destination: "email" });
    expect(run(inEnglish, { type: "prepared", prepared: { question: null, subject: "Meeting" }, seq: inEnglish.sendSeq }).subject).toBe("Meeting");
  });

  test("English makes no call: there is nothing to make, and the flow is as before", () => {
    const typed = shapedIn("en", "type");
    expect(typed.other).toBeNull();
    expect(typed.stage).toBe("sending");
    expect(sentText(typed, "type")).toBe("Meet Anna at 3.");
    const checked = shapedIn("en", "check");
    expect(checked.other).toBeNull();
    expect(checked.stage).toBe("check");
  });

  test("with Type right away, the result is made from the shaped English and typed without the check, and no translation back is asked", () => {
    let s = shapedIn("es", "type");
    expect(s.stage).toBe("shaping");
    expect(mayType(s)).toBe(true);
    expect(s.other).toMatchObject({ language: "es", english: "Meet Anna at 3.", result: "making", back: null });
    s = run(s, { type: "inLanguage", seq: s.other!.seq, result: made("Reúnete con Anna a las 3."), withBack: false });
    expect(s.stage).toBe("sending");
    expect(s.destination).toBe("type");
    expect(sentText(s, "type")).toBe("Reúnete con Anna a las 3.");
    expect(s.other?.back).toBeNull();
  });

  test("with Always check, the check panel opens at once, and the result comes there with its translation back", () => {
    let s = shapedIn("es", "check");
    expect(s.stage).toBe("check");
    expect(s.other?.result).toBe("making");
    // Nothing goes while it is made.
    expect(run(s, { type: "destinationChosen", destination: "type" }).stage).toBe("check");
    s = run(s, { type: "inLanguage", seq: s.other!.seq, result: made("Hola.", [], "Hello."), withBack: true });
    expect(s.stage).toBe("check");
    expect(s.other).toMatchObject({ result: { text: "Hola." }, back: { text: "Hello." } });
    s = run(s, { type: "destinationChosen", destination: "type" });
    expect(s.stage).toBe("sending");
    expect(sentText(s, "type")).toBe("Hola.");
  });

  test("a translation back that failed says so", () => {
    let s = shapedIn("es", "check");
    s = run(s, { type: "inLanguage", seq: s.other!.seq, result: made("Hola.", [], null), withBack: true });
    expect(s.other?.back).toBe("failed");
  });

  test("anything missing makes the result unsure: Check when unsure opens the check panel, and the translation back is asked then", () => {
    let s = shapedIn("es", "checkWhenUnsure");
    expect(s.stage).toBe("shaping");
    s = run(s, { type: "inLanguage", seq: s.other!.seq, result: made("Reúnete con Ana a las tres.", ["3", "Anna"]), withBack: false });
    expect(s.stage).toBe("check");
    expect(s.checked).toBe(true);
    expect(s.other?.back).toBe("asking");
    s = run(s, { type: "backMade", seq: s.other!.seq, back: "Meet Ana at three." });
    expect(s.other?.back).toEqual({ text: "Meet Ana at three." });
    // A clean result is typed.
    let clean2 = shapedIn("es", "checkWhenUnsure");
    clean2 = run(clean2, { type: "inLanguage", seq: clean2.other!.seq, result: made("Reúnete con Anna a las 3."), withBack: false });
    expect(clean2.stage).toBe("sending");
  });

  test("a failure never types the English: the check panel opens; Try again makes it again; Use the English goes back to English", () => {
    let s = shapedIn("es", "type");
    s = run(s, { type: "inLanguage", seq: s.other!.seq, result: null, withBack: false });
    expect(s.stage).toBe("check");
    expect(s.other?.result).toBe("failed");
    expect(run(s, { type: "destinationChosen", destination: "type" }).stage).toBe("check");
    const again = run(s, { type: "languageRetry" });
    expect(again.other).toMatchObject({ result: "making", english: "Meet Anna at 3." });
    expect(again.other!.seq).toBeGreaterThan(s.other!.seq);
    const english = run(s, { type: "languageChanged", language: "en" });
    expect(english.other).toBeNull();
    expect(english.language).toBe("en");
    const sent = run(english, { type: "destinationChosen", destination: "type" });
    expect(sent.stage).toBe("sending");
    expect(sentText(sent, "type")).toBe("Meet Anna at 3.");
  });

  test("editing the English makes the result again, and a result for the English before the edit is dropped", () => {
    let s = shapedIn("es", "check");
    const first = s.other!.seq;
    s = run(s, { type: "inLanguage", seq: first, result: made("Hola.", [], "Hello."), withBack: true });
    s = run(s, { type: "edited", text: "Meet Anna at 4." });
    expect(s.other).toMatchObject({ english: "Meet Anna at 4.", result: "making", back: null });
    const second = s.other!.seq;
    expect(second).toBeGreaterThan(first);
    expect(run(s, { type: "inLanguage", seq: first, result: made("Viejo."), withBack: true }).other?.result).toBe("making");
    s = run(s, { type: "inLanguage", seq: second, result: made("Reúnete con Anna a las 4.", [], "Meet Anna at 4."), withBack: true });
    expect(sentText(run(s, { type: "destinationChosen", destination: "type" }), "type")).toBe("Reúnete con Anna a las 4.");
  });

  test("a result that comes after cancel, or after the language changed, is dropped", () => {
    const s = shapedIn("es", "check");
    const seq = s.other!.seq;
    const cancelled = run(s, { type: "cancel" }, openIn("es", "check"));
    expect(run(cancelled, { type: "inLanguage", seq, result: made("Hola."), withBack: true })).toEqual(cancelled);
    const changed = run(s, { type: "languageChanged", language: "de" });
    expect(changed.other).toMatchObject({ language: "de", result: "making" });
    expect(run(changed, { type: "inLanguage", seq, result: made("Hola."), withBack: true }).other?.result).toBe("making");
  });

  test("a change on the camera panel is for one clip only", () => {
    let s = run(fresh(), openIn("es", "check"), { type: "languageChanged", language: "de" });
    expect(s.language).toBe("de");
    const t = take();
    s = run(s, { type: "handsRose" }, { type: "takeEnded", take: t, cut: null }, { type: "translated", translation: translation(t, "hi") });
    s = run(s, { type: "shaped", shaped: clean("Hi."), seq: s.shapeSeq });
    expect(s.other?.language).toBe("de");
    s = run(s, { type: "cancel" }, openIn("es", "check"));
    expect(s.language).toBe("es");
  });

  test("a video message, the spoken version and voicemail use the English, never the result", () => {
    let s = shapedIn("es", "check", "Meet Anna at 3.", "copy");
    s = run(s, { type: "inLanguage", seq: s.other!.seq, result: made("Hola.", [], "Hello."), withBack: true });
    expect(sentText(s, "video")).toBe("Meet Anna at 3.");
    expect(sentText(s, "copy")).toBe("Hola.");
    // A failed result still lets the video message go, in English.
    let failed = shapedIn("es", "check", "Meet Anna at 3.", "copy");
    failed = run(failed, { type: "inLanguage", seq: failed.other!.seq, result: null, withBack: true });
    expect(run(failed, { type: "destinationChosen", destination: "video" }).stage).toBe("preparing");
  });

  test("Check on a message typed right away asks for the translation back", () => {
    let s = shapedIn("es", "type");
    s = run(s, { type: "inLanguage", seq: s.other!.seq, result: made("Hola."), withBack: false }, { type: "sent", seq: s.sendSeq + 1 });
    expect(s.stage).toBe("done");
    const reviewed = run(s, { type: "review", state: s });
    expect(reviewed.stage).toBe("check");
    expect(reviewed.other?.back).toBe("asking");
    expect(reviewed.other!.seq).toBeGreaterThan(s.other!.seq);
  });

  test("back from Sign again while the result was still being made asks for it again", () => {
    let s = shapedIn("es", "check");
    const seq = s.other!.seq;
    s = run(s, { type: "signAgain" }, { type: "cancel" });
    expect(s.stage).toBe("check");
    expect(s.other?.result).toBe("making");
    expect(s.other!.seq).toBeGreaterThan(seq);
  });

  test("a new style shapes again, and the result is made again from the new English", () => {
    let s = shapedIn("es", "check");
    s = run(s, { type: "inLanguage", seq: s.other!.seq, result: made("Hola.", [], "Hello."), withBack: true });
    s = run(s, { type: "presetChanged", preset: "email" });
    expect(s.stage).toBe("shaping");
    expect(s.other).toBeNull();
    s = run(s, { type: "shaped", shaped: clean("Please meet Anna at 3."), seq: s.shapeSeq });
    expect(s.other).toMatchObject({ english: "Please meet Anna at 3.", result: "making" });
  });
});

describe("my signs", () => {
  /** "the act me tools" changed to Acme Tools, and "water" offered as Grandma Rose. */
  const withSigns: Shaped = {
    english: "Acme Tools sent water today.",
    doubtful: [{ start: 0, end: 10 }],
    markersLost: false,
    keptAsTranslated: false,
    swaps: [{ span: { start: 0, end: 10 }, was: "The act me tools", meaning: "Acme Tools" }],
    offers: [{ span: { start: 16, end: 21 }, was: "water", meaning: "Grandma Rose" }],
  };
  function checking(language: "en" | "es" = "en") {
    const t = take();
    let s = run(fresh(), { type: "open", after: "check", intent: "type", preset: "message", language }, { type: "handsRose" }, { type: "takeEnded", take: t, cut: null });
    s = run(s, { type: "translated", translation: translation(t, "the act me tools sent water today") });
    return run(s, { type: "shaped", shaped: withSigns, seq: s.shapeSeq });
  }

  test("Put it back and taking an offer change the English on the check panel", () => {
    let s = run(checking(), { type: "swapUndone", index: 0 });
    expect(finalEnglish(s)).toBe("The act me tools sent water today.");
    expect(s.shaped?.swaps).toEqual([]);
    expect(s.shaped?.doubtful).toEqual([]);
    s = run(s, { type: "offerTaken", index: 0 });
    expect(finalEnglish(s)).toBe("The act me tools sent Grandma Rose today.");
    expect(s.shaped?.offers).toEqual([]);
    expect(s.stage).toBe("check");
  });

  test("with another language, the result is made again from the changed English, as after an edit", () => {
    let s = checking("es");
    s = run(s, { type: "inLanguage", seq: s.other!.seq, result: { text: "Acme Tools envió agua hoy.", back: null, missing: [] }, withBack: false });
    const seq = s.languageSeq;
    s = run(s, { type: "swapUndone", index: 0 });
    expect(s.other).toMatchObject({ result: "making", english: "The act me tools sent water today." });
    expect(s.languageSeq).toBeGreaterThan(seq);
    s = run(s, { type: "offerTaken", index: 0 });
    expect(s.other).toMatchObject({ result: "making", english: "The act me tools sent Grandma Rose today." });
  });

  test("after the person edited the English, or away from the check panel, nothing changes", () => {
    const edited = run(checking(), { type: "edited", text: "The act me tools sent water today!" });
    expect(run(edited, { type: "swapUndone", index: 0 })).toBe(edited);
    expect(run(edited, { type: "offerTaken", index: 0 })).toBe(edited);
    const sending = run(checking(), { type: "destinationChosen", destination: "type" });
    expect(run(sending, { type: "swapUndone", index: 0 })).toBe(sending);
  });

  test("withOfferTaken gives a message as sent with its first offer taken, or null when there is none to take", () => {
    const sent = run(checking(), { type: "destinationChosen", destination: "type" });
    expect(finalEnglish(withOfferTaken(sent, 0)!)).toBe("Acme Tools sent Grandma Rose today.");
    expect(withOfferTaken(run(sent, { type: "sent", seq: sent.sendSeq }), 1)).toBeNull();
    expect(withOfferTaken({ ...sent, edited: "Something else." }, 0)).toBeNull();
  });
});


describe("one question before email, post or video", () => {
  const QUESTION = {
    text: "Which day?",
    span: { start: 16, end: 21 },
    choices: [
      { label: "Today", replacement: "lunch today" },
      { label: "Tomorrow", replacement: "lunch tomorrow" },
    ],
  };
  const ENGLISH = "Can we meet for lunch? Thanks.";
  /** The check panel for a signed message; `intent` is where it was meant to go. */
  function checking(english = ENGLISH, doubtful: { start: number; end: number }[] = []) {
    const { s, t } = signed(fresh(), "can we meet for lunch");
    return { s: run(s, { type: "shaped", shaped: { ...clean(english), doubtful }, seq: s.shapeSeq }), t };
  }
  /** Asked for `destination`, and the model asked its question. */
  function asking(destination: Destination = "email", english = ENGLISH) {
    const base = checking(english);
    const preparing = run(base.s, { type: "destinationChosen", destination });
    expect(preparing.stage).toBe("preparing");
    return { ...base, preparing, s: run(preparing, { type: "prepared", seq: preparing.sendSeq, prepared: { subject: "Lunch", question: QUESTION } }) };
  }

  test("a message has not been asked about until a prepare comes back; then it has, whether or not it asked", () => {
    const { s } = checking();
    expect(s.asked).toBe(false);
    const preparing = run(s, { type: "destinationChosen", destination: "post" });
    expect(preparing.asked).toBe(false);
    expect(run(preparing, { type: "prepared", seq: preparing.sendSeq, prepared: { question: null, subject: null } }).asked).toBe(true);
    expect(asking().s.asked).toBe(true);
  });

  test("a late prepared, or one the person went back from, is not taken as asked", () => {
    const { s } = checking();
    const preparing = run(s, { type: "destinationChosen", destination: "email" });
    const back = run(preparing, { type: "back" });
    expect(run(back, { type: "prepared", seq: preparing.sendSeq, prepared: { question: QUESTION, subject: null } }).asked).toBe(false);
  });

  test("the answer is remembered for the message: across an edit, Sign more and a new destination; a new message starts again", () => {
    let { s } = asking();
    s = run(s, { type: "fine" }, { type: "failed", code: "send_failed" }, { type: "back" });
    expect(s.asked).toBe(true);
    s = run(s, { type: "edited", text: "Can we meet for lunch at noon?" });
    expect(s.asked).toBe(true);
    s = run(s, { type: "signMore" });
    expect(s.asked).toBe(true);
    s = run(s, { type: "cancel" });
    expect(s.asked).toBe(true);
    expect(run(s, { type: "cancel" }, open()).asked).toBe(false);
  });

  test("a choice replaces exactly the span; for a post or a video message it then sends", () => {
    for (const destination of ["post", "video"] as const) {
      const next = run(asking(destination).s, { type: "answered", choice: 1 });
      expect(finalEnglish(next)).toBe("Can we meet for lunch tomorrow? Thanks.");
      expect(next.stage).toBe("sending");
      expect(next.destination).toBe(destination);
      expect(next.question).toBeNull();
    }
  });

  test("a choice for an email goes on at once with the subject made with the question: no second prepare", () => {
    const base = checking();
    const preparing = run(base.s, { type: "destinationChosen", destination: "email" });
    const q = run(preparing, { type: "prepared", seq: preparing.sendSeq, prepared: { subject: "Meeting", question: QUESTION } });
    const answered = run(q, { type: "answered", choice: 0 });
    expect(answered.stage).toBe("sending");
    expect(finalEnglish(answered)).toBe("Can we meet for lunch today? Thanks.");
    expect(answered.subject).toBe("Meeting");
    expect(answered.asked).toBe(true);
    expect(answered.question).toBeNull();
  });

  test("a choice drops the subject when the subject uses the part's old words; a subject that does not is kept", () => {
    const text = (subject: string) => {
      const base = checking();
      const preparing = run(base.s, { type: "destinationChosen", destination: "email" });
      const q = run(preparing, { type: "prepared", seq: preparing.sendSeq, prepared: { subject, question: QUESTION } });
      return run(q, { type: "answered", choice: 1 });
    };
    // The part asked about is "lunch": a subject that names it would now disagree with the message.
    expect(text("Lunch").subject).toBeNull();
    expect(text("Can we meet for Lunch?").subject).toBeNull();
    expect(text("Meeting").subject).toBe("Meeting");
    // Only the whole word counts: "brunch" does not use "lunch".
    expect(text("Brunch plans").subject).toBe("Brunch plans");
    expect(finalEnglish(text("Lunch"))).toBe("Can we meet for lunch tomorrow? Thanks.");
  });

  test("a choice that leaves the English as it was keeps the subject", () => {
    const base = checking();
    const preparing = run(base.s, { type: "destinationChosen", destination: "email" });
    const q = run(preparing, { type: "prepared", seq: preparing.sendSeq, prepared: { subject: "Lunch", question: { ...QUESTION, choices: [{ label: "Same", replacement: "lunch" }, QUESTION.choices[1]!] } } });
    const answered = run(q, { type: "answered", choice: 0 });
    expect(finalEnglish(answered)).toBe(ENGLISH);
    expect(answered.subject).toBe("Lunch");
  });

  test("It is fine as it is sends the English unchanged, with the subject made with the question", () => {
    const fine = run(asking("email").s, { type: "fine" });
    expect(fine.stage).toBe("sending");
    expect(finalEnglish(fine)).toBe(ENGLISH);
    expect(fine.subject).toBe("Lunch");
    expect(fine.question).toBeNull();
    expect(fine.edited).toBeNull();
  });

  test("an answer that is not a choice, or with no question open, changes nothing", () => {
    const { s } = asking();
    expect(run(s, { type: "answered", choice: 2 })).toBe(s);
    expect(run(s, { type: "answered", choice: -1 })).toBe(s);
    const { s: none } = checking();
    expect(run(none, { type: "answered", choice: 0 })).toBe(none);
    expect(run(none, { type: "fine" })).toBe(none);
    expect(run(none, { type: "signPart" })).toBe(none);
  });

  test("a choice in another language makes it again from the English as answered, and shows it before it goes", () => {
    let s = shapedForLanguage();
    s = run(s, { type: "destinationChosen", destination: "post" }, { type: "prepared", seq: s.sendSeq + 1, prepared: { subject: null, question: QUESTION } });
    expect(s.stage).toBe("check");
    s = run(s, { type: "answered", choice: 0 });
    expect(s.stage).toBe("check");
    expect(s.other).toMatchObject({ result: "making", english: "Can we meet for lunch today? Thanks." });
    expect(s.destination).toBeNull();
  });
  function shapedForLanguage() {
    const t = take();
    let s = run(fresh(), { type: "open", after: "check", intent: "type", preset: "message", language: "es" }, { type: "handsRose" }, { type: "takeEnded", take: t, cut: null }, { type: "translated", translation: translation(t, "can we meet for lunch") });
    s = run(s, { type: "shaped", shaped: clean(ENGLISH), seq: s.shapeSeq });
    return run(s, { type: "inLanguage", seq: s.other!.seq, result: { text: "¿Podemos almorzar? Gracias.", back: null, missing: [] }, withBack: false });
  }

  test("an edit drops a question: its span no longer holds", () => {
    const { s } = asking();
    const edited = run(s, { type: "edited", text: "Hello." });
    expect(edited.question).toBeNull();
    expect(edited.destination).toBeNull();
    expect(edited.asked).toBe(true);
    expect(edited.stage).toBe("check");
  });

  describe("Sign that part again", () => {
    /** Question open, the part asked to be signed again. */
    const atCamera = () => {
      const { s, t } = asking("email");
      return { before: s, t, s: run(s, { type: "signPart" }) };
    };

    test("opens the camera for a take that replaces the span; the destination stays the main one", () => {
      const { s, before } = atCamera();
      expect(s.stage).toBe("camera");
      expect(s.mode).toBe("part");
      expect(s.part).toEqual(QUESTION.span);
      expect(s.question).toBeNull();
      expect(s.intent).toBe("email");
      expect(s.before).toEqual(before);
    });

    test("the take's English replaces the span, fitted to it, and the check panel comes back with nothing sent", () => {
      const { t: first, ...camera } = atCamera();
      let s = camera.s;
      const part = take();
      s = run(s, { type: "handsRose" }, { type: "takeEnded", take: part, cut: null }, { type: "translated", translation: translation(part, "lunch on Friday.") });
      expect(s.stage).toBe("check");
      expect(finalEnglish(s)).toBe("Can we meet for lunch on Friday? Thanks.");
      expect(s.edited).toBe("Can we meet for lunch on Friday? Thanks.");
      // The clip stays the one signed; the part's take only gave its English.
      expect(s.takes.map((x) => x.take.id)).toEqual([first.id]);
      expect(s.mode).toBe("append");
      expect(s.part).toBeNull();
      expect(s.question).toBeNull();
      expect(s.destination).toBeNull();
      expect(s.before).toBeNull();
      expect(s.asked).toBe(true);
      expect(s.checked).toBe(true);
    });

    test("another language is made again from the new English", () => {
      let s = shapedForLanguage();
      s = run(s, { type: "destinationChosen", destination: "post" }, { type: "prepared", seq: s.sendSeq + 1, prepared: { subject: null, question: QUESTION } }, { type: "signPart" });
      const part = take();
      s = run(s, { type: "handsRose" }, { type: "takeEnded", take: part, cut: null }, { type: "translated", translation: translation(part, "lunch on Friday") });
      expect(s.stage).toBe("check");
      expect(s.other).toMatchObject({ result: "making", english: "Can we meet for lunch on Friday? Thanks." });
    });

    test("Escape on the camera goes back to the check panel with the question as it was", () => {
      const { s, before } = atCamera();
      const back = run(s, { type: "cancel" });
      expect(back.stage).toBe("check");
      expect(back.question).toEqual(QUESTION);
      expect(back.destination).toBe("email");
      expect(finalEnglish(back)).toBe(finalEnglish(before));
    });

    test("a failed translation, and Back, return to the question too", () => {
      let { s } = atCamera();
      const part = take();
      s = run(s, { type: "handsRose" }, { type: "takeEnded", take: part, cut: null }, { type: "failed", code: "upstream" });
      expect(s.stage).toBe("error");
      expect(run(s, { type: "back" }).question).toEqual(QUESTION);
    });

    test("after an edit, the part's place is in the English as edited", () => {
      let { s } = checking();
      s = run(s, { type: "edited", text: "Hi Anna. Can we meet for lunch?" });
      // Edited English has no doubtful parts; a part signed again still goes into the English as it stands.
      const preparing = run(s, { type: "destinationChosen", destination: "post" });
      const asked = run(preparing, { type: "prepared", seq: preparing.sendSeq, prepared: { subject: null, question: { ...QUESTION, span: { start: 25, end: 30 } } } });
      const part = take();
      const done = run(asked, { type: "signPart" }, { type: "handsRose" }, { type: "takeEnded", take: part, cut: null }, { type: "translated", translation: translation(part, "lunch on Friday") });
      expect(finalEnglish(done)).toBe("Hi Anna. Can we meet for lunch on Friday?");
    });
  });

  describe("doubtfulIn: the doubtful parts, as offsets into the English prepare is given", () => {
    test("as shaped, they are shaping's own", () => {
      const { s } = checking(ENGLISH, [{ start: 16, end: 21 }]);
      expect(doubtfulIn(s)).toEqual([{ start: 16, end: 21 }]);
    });
    test("after an edit there are none: the places are not known", () => {
      const { s } = checking(ENGLISH, [{ start: 16, end: 21 }]);
      expect(doubtfulIn(run(s, { type: "edited", text: "Can we meet for lunch? Thanks!" }))).toEqual([]);
    });
    test("English the person edited before Sign more comes first, and the offsets move past it", () => {
      let { s } = checking(ENGLISH);
      s = run(s, { type: "edited", text: "Hi Anna." }, { type: "signMore" });
      const more = take();
      s = run(s, { type: "handsRose" }, { type: "takeEnded", take: more, cut: null }, { type: "translated", translation: translation(more, "lunch") });
      s = run(s, { type: "shaped", shaped: { ...clean("Lunch?"), doubtful: [{ start: 0, end: 5 }] }, seq: s.shapeSeq });
      expect(finalEnglish(s)).toBe("Hi Anna. Lunch?");
      expect(doubtfulIn(s)).toEqual([{ start: 9, end: 14 }]);
    });
  });
});

describe("the one question, prepared ahead", () => {
  const QUESTION = { text: "Which day?", span: { start: 16, end: 21 }, choices: [{ label: "Today", replacement: "lunch today" }, { label: "Tomorrow", replacement: "lunch tomorrow" }] };
  const ENGLISH = "Can we meet for lunch? Thanks.";
  const checking = () => {
    const { s } = signed(fresh(), "can we meet for lunch");
    return run(s, { type: "shaped", shaped: clean(ENGLISH), seq: s.shapeSeq });
  };
  const held = (s: ReturnType<typeof checking>, prepared: { question: typeof QUESTION | null; subject: string | null }, english = ENGLISH) => run(s, { type: "held", english, prepared });

  test("a held result is kept for the English it was made for, and the message counts as asked", () => {
    const s = held(checking(), { question: null, subject: "Lunch" });
    expect(s.held).toEqual({ english: ENGLISH, prepared: { question: null, subject: "Lunch" } });
    expect(s.asked).toBe(true);
    expect(s.stage).toBe("check");
  });

  test("a held result for other English is dropped, and does not count as asking", () => {
    const s = held(checking(), { question: QUESTION, subject: "Lunch" }, "Something else.");
    expect(s.held).toBeNull();
    expect(s.asked).toBe(false);
  });

  test("a held result that comes after the person has gone on (not on the check panel or getting ready) changes nothing", () => {
    const s = checking();
    const sending = run(s, { type: "destinationChosen", destination: "copy" });
    expect(run(sending, { type: "held", english: ENGLISH, prepared: { question: null, subject: null } })).toBe(sending);
  });

  test("with a result held and no question, an email goes straight to sending with the subject: no getting ready", () => {
    const s = run(held(checking(), { question: null, subject: "Lunch plans" }), { type: "destinationChosen", destination: "email" });
    expect(s.stage).toBe("sending");
    expect(s.subject).toBe("Lunch plans");
    expect(s.destination).toBe("email");
    expect(s.question).toBeNull();
  });

  test("with a question held, the click shows the card at once, and the question is spent", () => {
    const s = run(held(checking(), { question: QUESTION, subject: "Lunch" }), { type: "destinationChosen", destination: "email" });
    expect(s.stage).toBe("check");
    expect(s.question).toEqual(QUESTION);
    expect(s.destination).toBe("email");
    expect(s.subject).toBe("Lunch");
    expect(s.held?.prepared.question).toBeNull();
    // Answered: sending at once; the held result now stands for the answered English, with no question.
    const answered = run(s, { type: "answered", choice: 1 });
    expect(answered.stage).toBe("sending");
    expect(answered.held).toEqual({ english: "Can we meet for lunch tomorrow? Thanks.", prepared: { question: null, subject: null } });
  });

  test("a held result serves a post or a video message too; a subject is kept only for an email's own", () => {
    for (const destination of ["post", "video"] as const) {
      const s = run(held(checking(), { question: null, subject: "Lunch" }), { type: "destinationChosen", destination });
      expect(s.stage).toBe("sending");
    }
  });

  test("a held result goes stale when the English changes: an edit, Sign more, a choice; the click then gets ready as before", () => {
    const edited = run(held(checking(), { question: QUESTION, subject: "Lunch" }), { type: "edited", text: "Can we meet for lunch at noon?" });
    expect(run(edited, { type: "destinationChosen", destination: "email" }).stage).toBe("preparing");
    const more = run(held(checking(), { question: null, subject: "Lunch" }), { type: "signMore" });
    expect(more.stage).toBe("camera");
  });

  test("with no result held, the click gets ready as it did, and what comes back is held for the English", () => {
    const preparing = run(checking(), { type: "destinationChosen", destination: "email" });
    expect(preparing.stage).toBe("preparing");
    const sending = run(preparing, { type: "prepared", seq: preparing.sendSeq, prepared: { question: null, subject: "Lunch" } });
    expect(sending.stage).toBe("sending");
    expect(sending.held).toEqual({ english: ENGLISH, prepared: { question: null, subject: "Lunch" } });
  });

  test("a held result and then the same result from the click's wait (one shared call) settle once", () => {
    const preparing = run(checking(), { type: "destinationChosen", destination: "email" });
    const both = run(preparing, { type: "held", english: ENGLISH, prepared: { question: QUESTION, subject: "Lunch" } }, { type: "prepared", seq: preparing.sendSeq, prepared: { question: QUESTION, subject: "Lunch" } });
    expect(both.stage).toBe("check");
    expect(both.question).toEqual(QUESTION);
  });

  test("a held result is for the message: a new message holds none", () => {
    const s = run(held(checking(), { question: null, subject: "Lunch" }), { type: "cancel" }, open());
    expect(s.held).toBeNull();
  });

  test("in another language the subject is never held to the draft, as before", () => {
    const t = take();
    let s = run(fresh(), { type: "open", after: "check", intent: "type", preset: "message", language: "es" }, { type: "handsRose" }, { type: "takeEnded", take: t, cut: null }, { type: "translated", translation: translation(t, "can we meet for lunch") });
    s = run(s, { type: "shaped", shaped: clean(ENGLISH), seq: s.shapeSeq });
    s = run(s, { type: "inLanguage", seq: s.other!.seq, result: { text: "¿Podemos almorzar? Gracias.", back: null, missing: [] }, withBack: false });
    s = run(s, { type: "held", english: ENGLISH, prepared: { question: null, subject: "Lunch" } }, { type: "destinationChosen", destination: "email" });
    expect(s.stage).toBe("sending");
    expect(s.subject).toBeNull();
  });
});

describe("closing the question without answering it", () => {
  const QUESTION = { text: "Which day?", span: { start: 16, end: 21 }, choices: [{ label: "lunch today", replacement: "lunch today" }, { label: "lunch tomorrow", replacement: "lunch tomorrow" }] };
  const ENGLISH = "Can we meet for lunch? Thanks.";
  const asking = (destination: Destination = "email") => {
    const { s } = signed(fresh(), "can we meet for lunch");
    const base = run(s, { type: "shaped", shaped: clean(ENGLISH), seq: s.shapeSeq }, { type: "held", english: ENGLISH, prepared: { question: QUESTION, subject: "Plans" } });
    return run(base, { type: "destinationChosen", destination });
  };

  test("Cancel with a question open closes the card and stays on the check panel: the message kept, nothing sent, the destinations back", () => {
    const open = asking();
    expect(open.question).toEqual(QUESTION);
    const closed = run(open, { type: "cancel" });
    expect(closed.stage).toBe("check");
    expect(closed.question).toBeNull();
    expect(closed.destination).toBeNull();
    expect(closed.takes).toEqual(open.takes);
    expect(finalEnglish(closed)).toBe(ENGLISH);
    expect(closed.asked).toBe(true);
  });

  test("the question is not remembered as answered: the next send to email, post or video shows it again, from the held answer", () => {
    const closed = run(asking(), { type: "cancel" });
    expect(closed.held?.prepared.question).toEqual(QUESTION);
    for (const destination of ["email", "post", "video"] as const) {
      const again = run(closed, { type: "destinationChosen", destination });
      expect(again.stage).toBe("check");
      expect(again.question).toEqual(QUESTION);
    }
    // Type and Copy go as they always did.
    expect(run(closed, { type: "destinationChosen", destination: "copy" }).stage).toBe("sending");
  });

  test("a second Cancel on the check panel discards, as it always has", () => {
    const closed = run(asking(), { type: "cancel" });
    expect(run(closed, { type: "cancel" }).stage).toBe("idle");
  });

  test("the event the Edit button sends does the same, and an edit then makes the held answer stale", () => {
    const closed = run(asking(), { type: "questionClosed" });
    expect(closed.stage).toBe("check");
    expect(closed.question).toBeNull();
    expect(closed.held?.prepared.question).toEqual(QUESTION);
    const edited = run(closed, { type: "edited", text: "Can we meet for lunch at noon?" }, { type: "destinationChosen", destination: "email" });
    expect(edited.stage).toBe("preparing");
  });

  test("with no question open it changes nothing", () => {
    const { s } = signed(fresh(), "hi");
    const checking = run(s, { type: "shaped", shaped: clean(ENGLISH), seq: s.shapeSeq });
    expect(run(checking, { type: "questionClosed" })).toBe(checking);
  });

  test("Cancel with a question open does not take the way back to before Sign more: the card closes first", () => {
    const open = run(asking(), { type: "signMore" });
    expect(open.stage).toBe("camera");
    // Back from the camera restores the question; Cancel there closes the card, not the whole message.
    const back = run(open, { type: "cancel" });
    expect(back.question).toEqual(QUESTION);
    const closed = run(back, { type: "cancel" });
    expect(closed.stage).toBe("check");
    expect(closed.question).toBeNull();
  });

  test("a question that came through the wait (not held ahead) is held again when closed", () => {
    const { s } = signed(fresh(), "can we meet for lunch");
    const base = run(s, { type: "shaped", shaped: clean(ENGLISH), seq: s.shapeSeq }, { type: "destinationChosen", destination: "email" });
    const open = run(base, { type: "prepared", seq: base.sendSeq, prepared: { question: QUESTION, subject: null } });
    expect(run(open, { type: "cancel" }).held?.prepared.question).toEqual(QUESTION);
  });
});

describe("the next video clip (adding a sign)", () => {
  test("from the check panel straight to the camera with nothing of the last clip kept, and Escape there closes the panel", () => {
    const { s: shaping } = signed(fresh(), "water is coming");
    const check = run(shaping, { type: "shaped", shaped: clean("water is coming"), seq: shaping.shapeSeq });
    expect(check.stage).toBe("check");
    const next = run(check, { type: "nextClip" });
    expect(next.stage).toBe("camera");
    expect(next.takes).toEqual([]);
    expect(next.shaped).toBeNull();
    expect(next.before).toBeNull();
    expect(next.after).toBe(check.after);
    // Nothing to go back to: Escape on this camera panel closes it, as on the first.
    expect(run(next, { type: "cancel" }).stage).toBe("idle");
  });

  test("from any other stage it does nothing", () => {
    for (const s of [fresh(), run(fresh(), open()), run(fresh(), open(), { type: "handsRose" })]) expect(run(s, { type: "nextClip" })).toBe(s);
  });
});
