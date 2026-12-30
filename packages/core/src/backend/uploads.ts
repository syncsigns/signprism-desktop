// Sending a video message's takes straight from this device to the video host, one at a time, in order, so the first
// take (and the link) is ready first. A lost connection is tried again by itself; a take that still fails is
// reported, and the person can send it again. Nothing here knows the host: each take has its own upload address.

/** "again": worth trying again (no connection, a timeout, the host busy); "refused": the address will not take it. */
export type PutResult = "ok" | "again" | "refused";

/** One PUT of a whole take to its address, reporting the bytes sent so far. */
export type Put = (url: string, body: Blob, onProgress: (sent: number) => void, signal: AbortSignal) => Promise<PutResult>;

export type UploadStatus = "sending" | "retrying" | "failed" | "done" | "canceled";

export interface UploadProgress {
  status: UploadStatus;
  sentBytes: number;
  totalBytes: number;
}

export interface VideoUploads {
  current(): UploadProgress;
  /** Called on every change; returns how to stop listening. */
  subscribe(listener: (progress: UploadProgress) => void): () => void;
  /** Sends again the takes that failed. */
  retry(): void;
  /** Stops sending: the link was deleted. */
  cancel(): void;
  /** The current run: true once every take has arrived. A retry starts a new run. */
  readonly done: Promise<boolean>;
}

export interface SendOptions {
  put?: Put;
  /** Waits between tries; real time by default. */
  wait?: (ms: number) => Promise<void>;
  isOnline?: () => boolean;
  /** Resolves when the connection comes back. */
  whenOnline?: (signal: AbortSignal) => Promise<void>;
}

/** Tries for one take before it counts as failed, and the waits between them. Time offline is not counted. */
const WAITS_MS = [1_000, 3_000, 8_000];
/** A PUT that has sent nothing new for this long has lost its connection. */
const STALL_MS = 30_000;

/** A PUT with XMLHttpRequest, the one browser API that reports an upload's progress. */
export const xhrPut: Put = (url, body, onProgress, signal) =>
  new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    let stall: ReturnType<typeof setTimeout> | undefined;
    const settle = (result: PutResult) => {
      clearTimeout(stall);
      signal.removeEventListener("abort", abort);
      resolve(result);
    };
    const watch = () => {
      clearTimeout(stall);
      stall = setTimeout(() => xhr.abort(), STALL_MS);
    };
    const abort = () => xhr.abort();
    xhr.open("PUT", url);
    xhr.upload.onprogress = (e) => {
      watch();
      onProgress(e.loaded);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) settle("ok");
      else if (xhr.status === 408 || xhr.status === 429 || xhr.status >= 500) settle("again");
      else settle("refused");
    };
    xhr.onerror = () => settle("again");
    xhr.onabort = () => settle("again");
    xhr.ontimeout = () => settle("again");
    signal.addEventListener("abort", abort);
    watch();
    xhr.send(body);
  });

const realWait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const browserOnline = () => typeof navigator === "undefined" || navigator.onLine !== false;
const browserWhenOnline = (signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (typeof window === "undefined") return resolve();
    window.addEventListener("online", () => resolve(), { once: true, signal });
  });

export function sendTakes(items: readonly { url: string; blob: Blob }[], opts: SendOptions = {}): VideoUploads {
  const put = opts.put ?? xhrPut;
  const wait = opts.wait ?? realWait;
  const isOnline = opts.isOnline ?? browserOnline;
  const whenOnline = opts.whenOnline ?? browserWhenOnline;
  const totalBytes = items.reduce((sum, item) => sum + item.blob.size, 0);
  const sent = items.map(() => 0);
  // Handles can outlive the transfer in the message list. Hold only clips still needed for retries.
  const pending = new Map(items.map((item, i) => [i, item]));
  const listeners = new Set<(p: UploadProgress) => void>();
  const stop = new AbortController();
  let status: UploadStatus = "sending";
  let run: Promise<boolean>;

  const current = (): UploadProgress => ({ status, sentBytes: sent.reduce((a, b) => a + b, 0), totalBytes });
  const tell = () => listeners.forEach((listener) => listener(current()));
  const set = (next: UploadStatus) => {
    if (status === "canceled") return;
    status = next;
    tell();
  };

  /** A connection may never return. Cancellation must still settle the current run. */
  async function untilCanceled(pause: Promise<void>) {
    if (stop.signal.aborted) return;
    let wake!: () => void;
    const canceled = new Promise<void>((resolve) => { wake = resolve; });
    stop.signal.addEventListener("abort", wake, { once: true });
    try {
      await Promise.race([pause, canceled]);
    } finally {
      stop.signal.removeEventListener("abort", wake);
    }
  }

  async function sendOne(i: number): Promise<boolean> {
    const { url, blob } = pending.get(i)!;
    for (let tried = 0; ; ) {
      if (stop.signal.aborted) return false;
      const result = await put(url, blob, (n) => {
        sent[i] = Math.min(n, blob.size);
        tell();
      }, stop.signal);
      if (stop.signal.aborted) return false;
      if (result === "ok") {
        sent[i] = blob.size;
        pending.delete(i);
        tell();
        return true;
      }
      sent[i] = 0;
      if (result === "refused") return false;
      set("retrying");
      if (!isOnline()) {
        await untilCanceled(whenOnline(stop.signal));
        continue;
      }
      if (tried >= WAITS_MS.length) return false;
      await untilCanceled(wait(WAITS_MS[tried]!));
      tried += 1;
    }
  }

  async function sendAll(): Promise<boolean> {
    set("sending");
    let all = true;
    for (const i of pending.keys()) {
      const ok = await sendOne(i);
      if (stop.signal.aborted) return false;
      if (!ok) all = false;
      else if (status === "retrying") set("sending");
    }
    set(all ? "done" : "failed");
    return all;
  }

  run = sendAll();
  return {
    current,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    retry() {
      if (status !== "failed") return;
      run = sendAll();
    },
    cancel() {
      if (status === "done") return;
      status = "canceled";
      pending.clear();
      stop.abort();
      tell();
    },
    get done() {
      return run;
    },
  };
}
