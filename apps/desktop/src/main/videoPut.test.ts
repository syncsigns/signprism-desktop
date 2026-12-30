import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, expect, test } from "vitest";
import { nodePut } from "./videoPut";

let server: Server | undefined;
afterEach(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = undefined;
});

/** A server on this computer's loopback: what it was sent, and how it answers. */
async function serve(answer: (req: IncomingMessage, res: ServerResponse, body: Buffer) => void) {
  const got: { method: string; length: string | undefined; type: string | undefined; body: Buffer }[] = [];
  server = createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on("data", (c: Buffer) => parts.push(c));
    req.on("end", () => {
      const body = Buffer.concat(parts);
      got.push({ method: req.method ?? "", length: req.headers["content-length"], type: req.headers["content-type"], body });
      answer(req, res, body);
    });
  });
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${(server!.address() as AddressInfo).port}/upload/0`, got };
}

const clip = (bytes: number) => new Blob([new Uint8Array(bytes).map((_, i) => i % 251)], { type: "video/webm" });

test("PUTs the whole clip with its length and type, reports the bytes sent as they go, and is ok on a 2xx", async () => {
  const { url, got } = await serve((_req, res) => res.writeHead(200).end());
  const blob = clip(300_000);
  const seen: number[] = [];
  expect(await nodePut(url, blob, (n) => seen.push(n), new AbortController().signal)).toBe("ok");
  expect(got).toHaveLength(1);
  expect(got[0]).toMatchObject({ method: "PUT", length: "300000", type: "video/webm" });
  expect(Buffer.compare(got[0]!.body, Buffer.from(await blob.arrayBuffer()))).toBe(0);
  // More than one step, always rising, ending one byte short of the whole: the host's answer says it all arrived.
  expect(seen.length).toBeGreaterThan(1);
  expect(seen).toEqual([...seen].sort((a, b) => a - b));
  expect(seen.at(-1)).toBe(299_999);
});

test("a busy or failing host is worth trying again; any other refusal is not", async () => {
  for (const [status, result] of [[408, "again"], [429, "again"], [500, "again"], [503, "again"], [400, "refused"], [403, "refused"], [404, "refused"]] as const) {
    const { url } = await serve((_req, res) => res.writeHead(status).end());
    expect(await nodePut(url, clip(10), () => {}, new AbortController().signal)).toBe(result);
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;
  }
});

test("no connection is worth trying again", async () => {
  // Port 9 on the loopback: nothing listens there.
  expect(await nodePut("http://127.0.0.1:9/upload/0", clip(10), () => {}, new AbortController().signal)).toBe("again");
});

test("a clip goes only to an https address; plain http only to this computer's own loopback (the tests' own server)", async () => {
  const no = new AbortController().signal;
  expect(await nodePut("file:///etc/hosts", clip(10), () => {}, no)).toBe("refused");
  expect(await nodePut("not an address", clip(10), () => {}, no)).toBe("refused");
  // Plain http anywhere else is refused before any connection (a lookup of this name would fail as "again").
  expect(await nodePut("http://upload.invalid/clip", clip(10), () => {}, no)).toBe("refused");
  expect(await nodePut("http://10.0.0.1:9/clip", clip(10), () => {}, no)).toBe("refused");
  expect(await nodePut("http://127.0.0.1.example.invalid/clip", clip(10), () => {}, no)).toBe("refused");
  // https is tried: a name that does not exist is a lost connection, worth trying again.
  expect(await nodePut("https://upload.invalid/clip", clip(10), () => {}, no)).toBe("again");
  const { url, got } = await serve((_req, res) => res.writeHead(200).end());
  expect(await nodePut(url.replace("127.0.0.1", "localhost"), clip(10), () => {}, no)).toBe("ok");
  expect(got).toHaveLength(1);
});

test("a cancel (a delete) that comes while the clip is being read is seen: nothing is sent", async () => {
  const { url, got } = await serve((_req, res) => res.writeHead(200).end());
  const control = new AbortController();
  const real = clip(1000);
  // A clip whose bytes take a moment to read, as a large one from memory can; the delete comes meanwhile.
  const slow = {
    type: real.type,
    size: real.size,
    arrayBuffer: () => new Promise<ArrayBuffer>((resolve) => setTimeout(() => void real.arrayBuffer().then(resolve), 50)),
  } as Blob;
  const sending = nodePut(url, slow, () => {}, control.signal);
  setTimeout(() => control.abort(), 10);
  expect(await sending).toBe("again");
  await new Promise((r) => setTimeout(r, 100));
  expect(got).toHaveLength(0);
});

test("an abort stops the PUT at once", async () => {
  // The server never answers.
  const { url } = await serve(() => {});
  const stop = new AbortController();
  const put = nodePut(url, clip(1000), () => {}, stop.signal);
  setTimeout(() => stop.abort(), 50);
  expect(await put).toBe("again");
});

test("a PUT that sends nothing new for the stall time has lost its connection", async () => {
  const { url } = await serve(() => {});
  const started = Date.now();
  expect(await nodePut(url, clip(1000), () => {}, new AbortController().signal, { stallMs: 200 })).toBe("again");
  expect(Date.now() - started).toBeLessThan(2000);
});
