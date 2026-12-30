import { expect, test, vi } from "vitest";
import { FRAME_ENCODER_SOURCE } from "./frameEncoder";

// The worker's source run in a made-up worker scope: an OffscreenCanvas whose convertToBlob is controlled here.
type Reply = { id: number; blob?: unknown; ready?: boolean; bitmap?: unknown };
function worker(convert: (size: { width: number; height: number }, opts: unknown) => Promise<unknown>) {
  const replies: Reply[] = [];
  const transfers: unknown[][] = [];
  const scope: { onmessage: ((e: { data: unknown }) => void) | null; postMessage: (m: Reply, t?: unknown[]) => void } = {
    onmessage: null,
    postMessage: (m, t) => {
      replies.push(m);
      transfers.push(t ?? []);
    },
  };
  const drawn: unknown[] = [];
  class FakeOffscreen {
    constructor(public width: number, public height: number) {}
    getContext() {
      return { drawImage: (b: unknown) => void drawn.push(b), fillRect: () => {}, fillStyle: "" };
    }
    convertToBlob(opts: unknown) {
      return convert({ width: this.width, height: this.height }, opts);
    }
  }
  new Function("self", "OffscreenCanvas", FRAME_ENCODER_SOURCE)(scope, FakeOffscreen);
  const send = (data: unknown) => scope.onmessage!({ data });
  return { replies, drawn, send, transfers };
}
const bitmap = (width = 1280, height = 720) => ({ width, height, close: vi.fn() });

/** What a working convertToBlob gives: a JPEG, or what it was asked for. */
const jpeg = (opts: unknown) => ({ type: (opts as { type: string }).type, size: 1234 });

test("the frame encoder answers a ping only after one real test encode, then encodes each picture as a JPEG and answers with its id", async () => {
  const w = worker(async (size, opts) => (size.width === 1280 ? { size, opts } : jpeg(opts)));
  w.send({ id: 0 });
  await vi.waitFor(() => expect(w.replies).toEqual([{ id: 0, ready: true }]));
  const b = bitmap();
  w.send({ id: 1, bitmap: b, quality: 0.85 });
  await vi.waitFor(() => expect(w.replies).toHaveLength(2));
  expect(w.replies[1]).toEqual({ id: 1, blob: { size: { width: 1280, height: 720 }, opts: { type: "image/jpeg", quality: 0.85 } } });
  expect(w.drawn).toEqual([b]);
  expect(b.close).toHaveBeenCalled();
});

test("a slow encode holds up no other: each answer carries its own id, and a failed one answers null with its picture", async () => {
  let release!: (v: unknown) => void;
  const calls: number[] = [];
  const w = worker(() => {
    calls.push(calls.length + 1);
    if (calls.length === 1) return new Promise((r) => { release = r; });
    if (calls.length === 3) return Promise.reject(new Error("encoding failed"));
    return Promise.resolve("second");
  });
  w.send({ id: 1, bitmap: bitmap(), quality: 0.85 });
  w.send({ id: 2, bitmap: bitmap(), quality: 0.85 });
  w.send({ id: 3, bitmap: bitmap(), quality: 0.85 });
  await vi.waitFor(() => expect(w.replies).toHaveLength(2));
  expect(w.replies).toEqual([{ id: 2, blob: "second" }, { id: 3, blob: null, bitmap: expect.anything() }]);
  release("first");
  await vi.waitFor(() => expect(w.replies).toHaveLength(3));
  expect(w.replies[2]).toEqual({ id: 1, blob: "first" });
});

test("a picture that cannot be drawn answers null, and the worker goes on", async () => {
  const w = worker(async () => "ok");
  w.send({ id: 1, bitmap: null, quality: 0.85 });
  await vi.waitFor(() => expect(w.replies).toEqual([{ id: 1, blob: null }]));
  w.send({ id: 2, bitmap: bitmap(), quality: 0.85 });
  await vi.waitFor(() => expect(w.replies).toHaveLength(2));
  expect(w.replies[1]).toEqual({ id: 2, blob: "ok" });
});

test("the ping says not ready when its test encode fails, gives nothing, or gives no JPEG", async () => {
  for (const convert of [
    () => Promise.reject(new Error("no encoder")),
    async () => null,
    async () => ({ type: "image/png", size: 99 }),
    async (_size: unknown, opts: unknown) => ({ ...jpeg(opts), size: 0 }),
  ]) {
    const w = worker(convert);
    w.send({ id: 0 });
    await vi.waitFor(() => expect(w.replies).toEqual([{ id: 0, ready: false }]));
  }
});

test("the ping says not ready with no OffscreenCanvas at all", () => {
  const replies: Reply[] = [];
  const scope = { onmessage: null as ((e: { data: unknown }) => void) | null, postMessage: (m: Reply) => void replies.push(m) };
  new Function("self", "OffscreenCanvas", FRAME_ENCODER_SOURCE)(scope, undefined);
  scope.onmessage!({ data: { id: 0 } });
  return vi.waitFor(() => expect(replies).toEqual([{ id: 0, ready: false }]));
});

test("a picture the worker could not encode is handed back, open, so the page can encode it itself", async () => {
  const w = worker(() => Promise.reject(new Error("encoding failed")));
  const b = bitmap();
  w.send({ id: 4, bitmap: b, quality: 0.85 });
  await vi.waitFor(() => expect(w.replies).toHaveLength(1));
  expect(w.replies[0]).toEqual({ id: 4, blob: null, bitmap: b });
  expect(w.transfers.at(-1)).toEqual([b]);
  expect(b.close).not.toHaveBeenCalled();
});
