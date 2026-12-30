import { describe, expect, test } from "vitest";
import { sendTakes, type PutResult, type UploadProgress } from "./uploads";

const blob = (n: number) => new Blob([new Uint8Array(n)]);

/** A fake PUT: each call takes its answer from `answers` (the last repeats), reporting the whole size as sent first. */
function fakePut(...answers: PutResult[]) {
  const calls: { url: string; size: number }[] = [];
  const put = async (url: string, body: Blob, onProgress: (sent: number) => void) => {
    calls.push({ url, size: body.size });
    const answer = answers[Math.min(calls.length - 1, answers.length - 1)]!;
    if (answer === "ok") onProgress(body.size);
    else onProgress(Math.floor(body.size / 2));
    return answer;
  };
  return { put, calls };
}

/** No real waiting, and a connection that is always there unless a test says otherwise. */
const quick = { wait: async () => {}, isOnline: () => true, whenOnline: async () => {} };

describe("sendTakes", () => {
  test("sends each take to its own address, in order, one at a time, and reports the bytes sent", async () => {
    const { put, calls } = fakePut("ok");
    const seen: UploadProgress[] = [];
    const uploads = sendTakes(
      [
        { url: "https://up.test/1", blob: blob(100) },
        { url: "https://up.test/2", blob: blob(50) },
      ],
      { ...quick, put },
    );
    uploads.subscribe((p) => seen.push(p));
    expect(await uploads.done).toBe(true);
    expect(calls).toEqual([
      { url: "https://up.test/1", size: 100 },
      { url: "https://up.test/2", size: 50 },
    ]);
    expect(uploads.current()).toEqual({ status: "done", sentBytes: 150, totalBytes: 150 });
    expect(seen.map((p) => p.sentBytes)).toContain(100);
  });

  test("a lost connection is tried again by itself, and the take is sent whole", async () => {
    const { put, calls } = fakePut("again", "again", "ok");
    const statuses: string[] = [];
    const uploads = sendTakes([{ url: "https://up.test/1", blob: blob(10) }], { ...quick, put });
    uploads.subscribe((p) => statuses.push(p.status));
    expect(await uploads.done).toBe(true);
    expect(calls).toHaveLength(3);
    expect(statuses).toContain("retrying");
    expect(uploads.current()).toEqual({ status: "done", sentBytes: 10, totalBytes: 10 });
  });

  test("while the browser is offline it waits for the connection before trying again", async () => {
    let online = false;
    let back: () => void = () => {};
    const { put, calls } = fakePut("again", "ok");
    const uploads = sendTakes([{ url: "https://up.test/1", blob: blob(10) }], {
      put,
      wait: async () => {},
      isOnline: () => online,
      whenOnline: () => new Promise<void>((resolve) => (back = resolve)),
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toHaveLength(1);
    expect(uploads.current().status).toBe("retrying");
    online = true;
    back();
    expect(await uploads.done).toBe(true);
    expect(calls).toHaveLength(2);
  });

  test("after its tries a take is failed, the rest still go, and Try again sends only what failed", async () => {
    const answers: Record<string, PutResult[]> = { "https://up.test/1": ["again"], "https://up.test/2": ["ok"] };
    const calls: string[] = [];
    const put = async (url: string, body: Blob, onProgress: (sent: number) => void) => {
      calls.push(url);
      const answer = answers[url]!.shift() ?? answers[url]!.at(-1) ?? "again";
      if (answers[url]!.length === 0) answers[url]!.push(answer);
      if (answer === "ok") onProgress(body.size);
      return answer;
    };
    const uploads = sendTakes(
      [
        { url: "https://up.test/1", blob: blob(10) },
        { url: "https://up.test/2", blob: blob(20) },
      ],
      { ...quick, put },
    );
    expect(await uploads.done).toBe(false);
    expect(uploads.current()).toEqual({ status: "failed", sentBytes: 20, totalBytes: 30 });
    expect(calls.filter((u) => u.endsWith("/1"))).toHaveLength(4);
    answers["https://up.test/1"] = ["ok"];
    calls.length = 0;
    uploads.retry();
    expect(await uploads.done).toBe(true);
    expect(calls).toEqual(["https://up.test/1"]);
    expect(uploads.current()).toEqual({ status: "done", sentBytes: 30, totalBytes: 30 });
  });

  test("an address the host refuses is not tried again by itself", async () => {
    const { put, calls } = fakePut("refused");
    const uploads = sendTakes([{ url: "https://up.test/1", blob: blob(10) }], { ...quick, put });
    expect(await uploads.done).toBe(false);
    expect(calls).toHaveLength(1);
    expect(uploads.current().status).toBe("failed");
  });

  test("cancel settles an offline upload immediately without waiting for a connection", async () => {
    let offline!: () => void;
    const waiting = new Promise<void>((resolve) => { offline = resolve; });
    const uploads = sendTakes([{ url: "x", blob: blob(10) }], {
      put: async () => "again",
      isOnline: () => false,
      whenOnline: () => { offline(); return new Promise(() => {}); },
    });
    await waiting;
    uploads.cancel();
    expect(await Promise.race([uploads.done, new Promise((resolve) => setTimeout(() => resolve("pending"), 100))])).toBe(false);
    expect(uploads.current().status).toBe("canceled");
  });

  test("cancel stops the sending (a deleted link), and nothing more is sent", async () => {
    let release: () => void = () => {};
    const calls: string[] = [];
    const put = (url: string, _body: Blob, _p: (n: number) => void, signal: AbortSignal) => {
      calls.push(url);
      return new Promise<PutResult>((resolve) => {
        release = () => resolve("ok");
        signal.addEventListener("abort", () => resolve("again"));
      });
    };
    const uploads = sendTakes(
      [
        { url: "https://up.test/1", blob: blob(10) },
        { url: "https://up.test/2", blob: blob(10) },
      ],
      { ...quick, put },
    );
    await new Promise((r) => setTimeout(r, 0));
    uploads.cancel();
    release();
    expect(await uploads.done).toBe(false);
    expect(calls).toEqual(["https://up.test/1"]);
    expect(uploads.current().status).toBe("canceled");
  });
});
