// A video message's clip, sent from the main process straight to its upload address at the video host. The page has
// no part in it: the clip keeps going while the panel is down, and Quit can ask first while one is on its way. The
// same answers as the browser's PUT (core's uploads.ts): a busy host or a lost connection is worth trying again, any
// other refusal is not. The length is sent with it, so any host takes it in one piece.
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import type { ClientRequest } from "node:http";
import type { Put, PutResult } from "@signtype/core";

/** A PUT that has sent nothing new for this long, or had no answer, has lost its connection (as core's xhrPut). */
export const STALL_MS = 30_000;
/** The names of this computer's own loopback, the one place a clip may go over plain http. */
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);
/** How much goes to the network at a time: the bytes sent are told after each. */
const CHUNK = 64 * 1024;

export const nodePut = (async (url, body, onProgress, signal, o: { stallMs?: number } = {}) => {
  let address: URL;
  try {
    address = new URL(url);
  } catch {
    return "refused";
  }
  // The person's video goes only over https. Plain http only to this computer's own loopback: the tests' own server.
  if (address.protocol !== "https:" && !(address.protocol === "http:" && LOOPBACK.has(address.hostname))) return "refused";
  if (signal.aborted) return "again";
  const bytes = new Uint8Array(await body.arrayBuffer());
  // A cancel (a delete) that came while the clip was being read: nothing is sent.
  if (signal.aborted) return "again";
  const stallMs = o.stallMs ?? STALL_MS;
  return new Promise<PutResult>((resolve) => {
    const send = address.protocol === "https:" ? httpsRequest : httpRequest;
    const req: ClientRequest = send(address, {
      method: "PUT",
      headers: { "Content-Length": String(bytes.byteLength), ...(body.type ? { "Content-Type": body.type } : {}) },
    });
    let settled = false;
    let stall: ReturnType<typeof setTimeout> | undefined;
    const settle = (result: PutResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(stall);
      signal.removeEventListener("abort", abort);
      resolve(result);
    };
    function abort() {
      req.destroy();
      settle("again");
    }
    const watch = () => {
      clearTimeout(stall);
      stall = setTimeout(abort, stallMs);
    };
    req.on("response", (res) => {
      // The answer's body is not needed; it is read so the connection is let go.
      res.resume();
      const status = res.statusCode ?? 0;
      if (status >= 200 && status < 300) settle("ok");
      else if (status === 408 || status === 429 || status >= 500) settle("again");
      else settle("refused");
    });
    req.on("error", () => settle("again"));
    signal.addEventListener("abort", abort);
    watch();
    // One piece at a time, each told once the network has taken it.
    const next = (from: number) => {
      if (settled) return;
      if (from >= bytes.byteLength) {
        req.end();
        return;
      }
      const to = Math.min(bytes.byteLength, from + CHUNK);
      req.write(bytes.subarray(from, to), (error) => {
        if (error || settled) return;
        watch();
        // Bytes handed to the network can run ahead of what has arrived: the whole is told only by the host's answer
        // (core's sendTakes counts a clip whole once it is "ok"), so the list never says 100% while it waits.
        onProgress(Math.min(to, bytes.byteLength - 1));
        next(to);
      });
    };
    next(0);
  });
}) satisfies Put;
