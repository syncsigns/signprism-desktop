import { afterEach, describe, expect, test, vi } from "vitest";
import { initialLiveState, reduceLive, SHOW_DRAFT, takeFinal } from "./events";
import type { LiveState } from "./events";
import { replayLive } from "./replayLive";

// Made-up events of the shape Sign-Speak sends. No saved take's text is used.
const delta = (item: string, text: string, end = 2) => ({ type: "slr.transcript.delta", item_id: item, text, segments: [{ id: "seg_d", start: 0, end, text }] });
const done = (item: string, segments: { start: number; end: number; text: string }[], confidence: number | null = 0.71) => ({
  type: "slr.transcript.done",
  item_id: item,
  text: segments.map((s) => s.text).join(" "),
  segments: segments.map((s, i) => ({ id: `seg_${i}`, ...s })),
  ...(confidence === null ? {} : { confidence }),
});
const run = (events: unknown[], from: LiveState = initialLiveState) => events.reduce<LiveState>(reduceLive, from);
/**
 * A take begun by the engine, whose rise is `rise` seconds into what it sends, and whose camera is SHOW_DRAFT.pastRiseMs
 * past the rise `pastRise` seconds in (Sign-Speak's seconds: frame numbers over 30).
 */
const begun = (rise: number, pastRise = rise + SHOW_DRAFT.pastRiseMs / 1000) =>
  run([{ type: "take.begin" }, { type: "sent slr.start" }, { type: "take.rise", atSeconds: rise }, { type: "take.pastRise", atSeconds: pastRise }]);

test("reduceLive: a delta replaces the text, never appends", () => {
  const s = run([delta("item_a", "the train"), delta("item_a", "the bus leaves")]);
  expect(s.text.settled + s.text.forming).not.toContain("train");
  expect(`${s.text.settled} ${s.text.forming}`.trim()).toBe("the bus leaves");
});

test("reduceLive: words unchanged across two deltas are settled; the rest are forming", () => {
  const one = run([delta("item_a", "we can meet")]);
  expect(one.text).toEqual({ settled: "", forming: "we can meet" });
  const two = run([delta("item_a", "we can meet Friday at")], one);
  expect(two.text).toEqual({ settled: "we can meet", forming: "Friday at" });
  const three = run([delta("item_a", "we could meet Friday at noon")], two);
  expect(three.text).toEqual({ settled: "we", forming: "could meet Friday at noon" });
});

test("reduceLive: done gives phrases in milliseconds, with the confidence", () => {
  const s = run([delta("item_a", "we can meet"), delta("item_a", "we can meet Friday"), done("item_a", [{ start: 0.4, end: 1.25, text: "We can meet" }, { start: 1.3, end: 2.0004, text: "on Friday." }], 0.71)]);
  expect(s.text).toEqual({ settled: "We can meet on Friday.", forming: "" });
  const final = takeFinal(s, (seconds) => seconds * 1000)!;
  expect(final.phrases).toEqual([
    { id: "seg_0", text: "We can meet", startMs: 400, endMs: 1250 },
    { id: "seg_1", text: "on Friday.", startMs: 1300, endMs: 2000 },
  ]);
  expect(final.raw).toBe("We can meet on Friday.");
  expect(final.confidence).toBe(0.71);
  expect(final.drafts).toEqual(["we can meet", "we can meet Friday"]);
});

test("reduceLive: a confidence that is missing or out of range is null", () => {
  expect(takeFinal(run([done("item_a", [{ start: 0, end: 1, text: "Yes." }], null)]), (s) => s * 1000)!.confidence).toBeNull();
  expect(takeFinal(run([done("item_a", [{ start: 0, end: 1, text: "Yes." }], 1.4)]), (s) => s * 1000)!.confidence).toBeNull();
});

test("reduceLive: a fatal error event ends in failed", () => {
  const admitted = run([{ type: "session.created" }, { type: "session.waiting", queue_position: 1 }, { type: "session.admitted", session: { id: "call_x" } }]);
  expect(admitted.server).toBe("admitted");
  expect(run([{ type: "error", error: { code: "session_waiting" } }], admitted).fatal).toBeNull();
  const failed = run([{ type: "error", error: { code: "internal_error", fatal: true } }], admitted);
  expect(failed.fatal).toBe("internal_error");
  // As the docs show it too: the flag beside the error object.
  expect(run([{ type: "error", fatal: true, error: { code: "quota_exceeded" } }], admitted).fatal).toBe("quota_exceeded");
  expect(run([{ type: "session.ended", reason: "hung_up" }], admitted)).toMatchObject({ server: "ended", ended: "hung_up" });
});

test("reduceLive: waiting, then admitted, with the place in line", () => {
  const waiting = run([{ type: "session.created" }, { type: "session.waiting", queue_position: 2 }]);
  expect(waiting).toMatchObject({ server: "waiting", queuePosition: 2 });
  expect(run([{ type: "session.admitted" }], waiting)).toMatchObject({ server: "admitted", queuePosition: null });
});

test("reduceLive: unknown and unreadable events are ignored", () => {
  const s = run([delta("item_a", "hello")]);
  for (const e of [null, 4, "slr.transcript.delta", [], { type: "usage.update", usage: { input_seconds: 3 } }, { type: "slr.started" }, { type: "something.new", text: "x" }, { type: "slr.transcript.delta", item_id: 5, text: "x" }]) {
    expect(reduceLive(s, e)).toBe(s);
  }
});

test("text for time before the hands rise is never shown", () => {
  // The rise is 1 second into what was sent. A draft that covers only that second is dropped, before and after the
  // engine knows where the rise falls; a phrase of the final that ends before it is dropped too.
  const unknown = run([{ type: "take.begin" }, { type: "sent slr.start" }, delta("item_a", "I don't know", 0.7)]);
  expect(unknown.text).toEqual({ settled: "", forming: "" });
  const s0 = begun(1);
  const early = run([delta("item_a", "I don't know", 0.9)], s0);
  expect(early.text).toEqual({ settled: "", forming: "" });
  const later = run([delta("item_a", "Hello there", 1.8)], early);
  expect(later.text.forming).toBe("Hello there");
  const final = run([done("item_a", [{ start: 0, end: 0.8, text: "I don't know." }, { start: 0.9, end: 2.2, text: "Hello there." }])], later);
  expect(final.text).toEqual({ settled: "Hello there.", forming: "" });
  expect(takeFinal(final, (s) => s * 1000)!.raw).toBe("Hello there.");
  // Only the drafts that were shown are kept for isUnsure.
  expect(takeFinal(final, (s) => s * 1000)!.drafts).toEqual(["Hello there"]);
});

test("a draft of the take's first utterance is shown only once it reaches SHOW_DRAFT.pastRiseMs past the rise; the final is not cut", () => {
  expect(SHOW_DRAFT.pastRiseMs).toBe(500);
  const s0 = begun(1);
  // Words made up for the time just after the rise could be the true first word: none is cut, the draft waits.
  const short = run([delta("item_a", "Name", 1.45)], s0);
  expect(short.text).toEqual({ settled: "", forming: "" });
  const reaches = run([delta("item_a", "Name what", 1.5)], short);
  expect(reaches.text.forming).toBe("Name what");
  // A later utterance is all past the rise.
  const next = run([done("item_a", [{ start: 0.2, end: 1.2, text: "Name what?" }]), delta("item_b", "Me", 0.1)], reaches);
  expect(next.text).toEqual({ settled: "Name what?", forming: "Me" });
  // The final keeps every phrase that ends after the rise, as before.
  const final = run([done("item_a", [{ start: 0.9, end: 1.1, text: "Name." }])], s0);
  expect(takeFinal(final, (x) => x * 1000)!.raw).toBe("Name.");
});

test("the draft gate is the frame the engine names as SHOW_DRAFT.pastRiseMs past the rise on the camera, not Sign-Speak's seconds", () => {
  // Sign-Speak's clock behind the camera's here: the frame that shows the camera half a second past the rise is 1.8 s
  // into what was sent, not 1.5.
  const s0 = run([{ type: "take.begin" }, { type: "sent slr.start" }, { type: "take.rise", atSeconds: 1 }]);
  // Until the engine has sent that frame, no draft of the first utterance can reach it: none is shown.
  const before = run([delta("item_a", "Name", 1.6)], s0);
  expect(before.text).toEqual({ settled: "", forming: "" });
  const named = run([{ type: "take.pastRise", atSeconds: 1.8 }], before);
  expect(run([delta("item_a", "Name", 1.7)], named).text).toEqual({ settled: "", forming: "" });
  expect(run([delta("item_a", "Name what", 1.8)], named).text.forming).toBe("Name what");
  // A new take forgets it.
  expect(run([{ type: "take.begin" }, { type: "take.rise", atSeconds: 0 }, delta("item_c", "Hi", 3)], named).text).toEqual({ settled: "", forming: "" });
});

test("a new take shows nothing of the last one, and its late events are ignored", () => {
  const first = run([delta("item_a", "one two"), done("item_a", [{ start: 0, end: 1, text: "One two." }])]);
  const second = run([{ type: "take.begin" }, { type: "sent slr.start" }, { type: "take.rise", atSeconds: 0 }, { type: "take.pastRise", atSeconds: 0.5 }], first);
  expect(second.text).toEqual({ settled: "", forming: "" });
  expect(takeFinal(second, (s) => s * 1000)).toBeNull();
  const late = run([delta("item_a", "one two three"), done("item_a", [{ start: 0, end: 1, text: "One two three." }])], second);
  expect(late.text).toEqual({ settled: "", forming: "" });
  const own = run([delta("item_b", "three"), done("item_b", [{ start: 0, end: 1, text: "Three." }])], late);
  expect(takeFinal(own, (s) => s * 1000)!.raw).toBe("Three.");
});

test("items are kept in order, each with its own drafts and final, so finals can be matched to their parts", () => {
  const s = run([
    delta("item_a", "one"), done("item_a", [{ start: 0, end: 1, text: "One." }]),
    { type: "sent slr.start" }, delta("item_b", "two"), delta("item_b", "two three"),
  ]);
  expect(s.take.items.map((i) => [i.id, i.final?.text ?? null])).toEqual([["item_a", "One."], ["item_b", null]]);
  expect(s.text).toEqual({ settled: "One. two", forming: "three" });
  // The take is not final while a part has no final.
  expect(takeFinal(s, (x) => x * 1000)).toBeNull();
  // A delta after its item's final changes nothing.
  expect(run([delta("item_a", "nothing")], s)).toBe(s);
});

describe("takeFinal", () => {
  test("is null until the take has a final", () => {
    expect(takeFinal(initialLiveState, (s) => s)).toBeNull();
    expect(takeFinal(run([delta("item_a", "hi")]), (s) => s)).toBeNull();
  });

  test("maps phrase times through the given clock", () => {
    const s = run([done("item_a", [{ start: 0.5, end: 1, text: "Hi." }])]);
    expect(takeFinal(s, (seconds) => seconds * 1250)!.phrases[0]).toMatchObject({ startMs: 625, endMs: 1250 });
  });

  test("a final with no segments keeps its text", () => {
    const s = run([{ type: "slr.transcript.done", item_id: "item_a", text: " Thank you. ", confidence: 0.5 }]);
    expect(takeFinal(s, (x) => x)).toMatchObject({ phrases: [], raw: "Thank you.", confidence: 0.5 });
  });
});

describe("replayLive", () => {
  afterEach(() => vi.useRealTimers());
  // A made-up log of the measuring tool's shape: milliseconds since the call opened, server and local events.
  const LOG = {
    events: [
      { at: 0, from: "local", event: { type: "call.opening" } },
      { at: 1800, from: "server", event: { type: "session.created" } },
      { at: 2100, from: "server", event: { type: "session.admitted" } },
      { at: 2110, from: "local", event: { type: "sent slr.start" } },
      { at: 3300, from: "server", event: delta("item_a", "we can") },
      { at: 4300, from: "server", event: delta("item_a", "we can meet") },
      { at: 6900, from: "server", event: done("item_a", [{ start: 0.5, end: 2, text: "We can meet." }]) },
    ],
  };

  test("plays the log with its timing through reduceLive", async () => {
    vi.useFakeTimers();
    const seen: string[] = [];
    const replay = replayLive(LOG, { onState: (s) => seen.push(`${s.server} ${s.text.settled}|${s.text.forming}`) });
    await vi.advanceTimersByTimeAsync(2100);
    expect(seen).toEqual(["admitted |"]);
    await vi.advanceTimersByTimeAsync(2200);
    expect(seen.at(-1)).toBe("admitted we can|meet");
    await vi.advanceTimersByTimeAsync(2600);
    const end = await replay.done;
    expect(end.text).toEqual({ settled: "We can meet.", forming: "" });
    expect(takeFinal(end, (s) => s * 1000)!.drafts).toEqual(["we can", "we can meet"]);
    expect(vi.getTimerCount()).toBe(0);
  });

  test("plays faster when asked, and stops where it is", async () => {
    vi.useFakeTimers();
    const seen: LiveState[] = [];
    const replay = replayLive(LOG, { onState: (s) => seen.push(s), speed: 2 });
    await vi.advanceTimersByTimeAsync(2200);
    expect(seen.at(-1)!.text).toEqual({ settled: "we can", forming: "meet" });
    replay.stop();
    expect((await replay.done).text.settled).toBe("we can");
    expect(vi.getTimerCount()).toBe(0);
  });
});
