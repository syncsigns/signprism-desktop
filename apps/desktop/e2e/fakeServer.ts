// Our server, faked for the e2e run, on this computer's loopback: nothing reaches a real host. The token is made up.
import { createServer } from "node:http";
import type { IncomingMessage, Server } from "node:http";
import type { AddressInfo } from "node:net";

export const TOKEN = "made_up_e2e_token_0123456789abcdefghijklmn";
export const ENGLISH = "Hello from the fake server.";
export const OFFER_RAW = "water is here";
export const OFFER_ENGLISH = "Water is here.";

export interface Seen { method: string; path: string; auth: string | null; origin: string | null; body: string }

/** What the fake answers, changeable while a test runs. */
export interface FakeState {
  /** In practice: the allowance says so, and so does each take's English, as our server's do. */
  practice: boolean;
  /** Seconds left on the invitation. */
  remaining: number;
  /** /api/me fails (500) this many more times. */
  meFails: number;
  /** /api/me answers this late. */
  meDelayMs: number;
  /** /api/live answers this late. */
  liveDelayMs: number;
  /**
   * While /api/live waits, our server holds the clip's seconds, as a live grant does: /api/me then says 0. It judges
   * the request by the time left as it came, and lets the seconds go as it answers.
   */
  liveHolds: boolean;
  /** The invitation was revoked: every request with its token is refused. */
  revoked: boolean;
  /**
   * My signs: each take comes back as OFFER_RAW, and shaping, when the request carries the person's signs, offers
   * "Water" as Grandma Rose (made up), as our server's shaping does for a one-word reading.
   */
  offer: boolean;
  /** Our server makes video messages (it has a video host, and is not in practice). */
  videoMessages: boolean;
  /** Each upload waits this long before it answers, so a test can see a video on its way. */
  uploadDelayMs: number;
  /**
   * Each upload waits until the test lets it go (letUploadsGo), so a video is on its way for as long as the test needs,
   * however slow the machine (run 32a3450: a 6 s wait ran out before the second click on Delete my data).
   */
  uploadHeld: boolean;
  /** Uploads are refused for good (403), so a video does not finish. */
  uploadRefused: boolean;
  /** The voices a spoken version may be in, as /api/me offers them (with video messages); none by default. */
  spokenVoices: string[];
  /** How a spoken version is answered: made, past the cap, too long, or the voice provider failed. */
  spokenAnswer: "added" | "spent" | "too_long" | "failed";
  /** Each spoken version waits until the test lets it go (holdSpoken), as a slow voice provider would. */
  spokenHeld: boolean;
  /**
   * Voicemails are offered to the invitation (with video messages), as our server's are once the admin turns them on.
   * The service behind them is a made-up one: each voicemail is taken, and then said to be delivered. No number is
   * called; the numbers in the tests are made up.
   */
  voicemail: boolean;
  /** The one question /api/prepare asks before an email, a post or a video message, until the message has been asked about. */
  question: { text: string; span: { start: number; end: number }; choices: { label: string; replacement: string }[] } | null;
}

/** A video message as the fake keeps it: its made-up link, and the bytes each of its uploads got. */
export interface FakeMessage { id: string; url: string; english: string; uploads: number; received: number[]; deleted: boolean; voiceIds: string[]; video: boolean; text: boolean }

/** A spoken version's file, as our server's link page route gives it: an ID3 tag, then an MPEG audio frame's start. */
export const FAKE_MP3 = Buffer.from([0x49, 0x44, 0x33, 0x04, 0, 0, 0, 0, 0, 0, 0xff, 0xfb, 0x90, 0x00, 0, 0, 0, 0]);

/** Our server, faked: codes by their first letter (A works, W is wrong, U is used, T is too many tries). */
export async function fakeServer(o: Partial<FakeState> & { practice: boolean }) {
  const state: FakeState = { remaining: 300, meFails: 0, meDelayMs: 0, liveDelayMs: 0, liveHolds: false, revoked: false, offer: false, videoMessages: false, uploadDelayMs: 0, uploadHeld: false, uploadRefused: false, spokenVoices: [], spokenAnswer: "added", spokenHeld: false, voicemail: false, question: null, ...o };
  /** The spoken versions waiting, let go by letSpokenGo. */
  const heldSpoken: (() => void)[] = [];
  /** The uploads waiting, let go by letUploadsGo. */
  const heldUploads: (() => void)[] = [];
  /** A message's spoken version as the list says it. */
  const spokenStates = new Map<string, string>();
  const seen: Seen[] = [];
  const messages: FakeMessage[] = [];
  let base = "";
  const read = (req: IncomingMessage) =>
    new Promise<string>((resolve) => {
      const parts: Buffer[] = [];
      req.on("data", (c: Buffer) => parts.push(c));
      req.on("end", () => resolve(Buffer.concat(parts).toString("latin1")));
    });
  const server: Server = createServer(async (req, res) => {
    const body = await read(req);
    const path = new URL(req.url ?? "/", "http://x").pathname;
    seen.push({ method: req.method ?? "", path, auth: req.headers.authorization ?? null, origin: req.headers.origin ?? null, body: path === "/api/takes/translate" || path.startsWith("/upload/") ? "(a take)" : body });
    const json = (status: number, value: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(value));
    };
    // The video host's upload addresses: no token, as the host's own are not ours.
    const upload = /^\/upload\/(\d+)\/(\d+)$/.exec(path);
    if (upload && req.method === "PUT") {
      if (state.uploadDelayMs) await new Promise((resolve) => setTimeout(resolve, state.uploadDelayMs));
      if (state.uploadHeld) await new Promise<void>((resolve) => heldUploads.push(resolve));
      if (state.uploadRefused) return void res.writeHead(403).end();
      messages[Number(upload[1])]!.received[Number(upload[2])] = Buffer.byteLength(body, "latin1");
      return void res.writeHead(200).end();
    }
    // The spoken version's file from the link page's own route, to whoever has the link (Message mix): no token, as at our server.
    const audioFor = /^\/m\/([A-Za-z0-9]+)\/audio$/.exec(path);
    if (audioFor && req.method === "GET") {
      const found = messages.find((m) => m.url === `${base}/m/${audioFor[1]}` && !m.deleted);
      if (!found || spokenStates.get(found.id) !== "added") return json(404, { error: "not_found" });
      res.writeHead(200, { "Content-Type": "audio/mpeg", "Content-Length": String(FAKE_MP3.length), "Content-Disposition": 'attachment; filename="spoken-version.mp3"' });
      return void res.end(FAKE_MP3);
    }
    const bearer = req.headers.authorization === `Bearer ${TOKEN}`;
    if (path === "/api/invitations/claim") {
      const code = String((JSON.parse(body || "{}") as { code?: string }).code ?? "");
      if (code.startsWith("A")) return json(200, { token: TOKEN });
      if (code.startsWith("U")) return json(410, { error: "code_used" });
      if (code.startsWith("T")) return json(429, { error: "too_many_tries" });
      return json(404, { error: "invitation_needed" });
    }
    if (!bearer || state.revoked) return json(401, { error: "invitation_needed" });
    if (path === "/api/me") {
      if (state.meDelayMs) await new Promise((resolve) => setTimeout(resolve, state.meDelayMs));
      if (state.meFails > 0) {
        state.meFails--;
        return json(500, { error: "upstream" });
      }
      const video = state.videoMessages && !state.practice;
      const spoken = video && state.spokenVoices.length ? { spokenVoices: state.spokenVoices } : {};
      const voicemail = video && state.voicemail && state.spokenVoices.length ? { voicemail: true } : {};
      return json(200, { remainingSeconds: state.remaining, avatarAvailable: false, videoMessages: video, practice: state.practice, ...spoken, ...voicemail });
    }
    // As our server does: under 3 seconds left, no live session ("allowance_spent"); otherwise none here either.
    if (path === "/api/live") {
      const left = state.remaining;
      if (state.liveHolds) state.remaining = 0;
      if (state.liveDelayMs) await new Promise((resolve) => setTimeout(resolve, state.liveDelayMs));
      if (state.liveHolds) state.remaining = left;
      return left < 3 ? json(402, { error: "allowance_spent" }) : json(200, { live: null });
    }
    if (path === "/api/takes/translate") {
      if (state.remaining <= 0) return json(402, { error: "allowance_spent" });
      const takeId = /name="takeId"\r\n\r\n([^\r]+)/.exec(body)?.[1] ?? "";
      const text = state.offer ? OFFER_RAW : ENGLISH;
      const english = { takeId, phrases: [{ id: "p1", text, startMs: 0, endMs: 900 }], raw: text, confidence: 0.95, remainingSeconds: state.remaining - 10 };
      return json(200, state.practice ? { ...english, practice: true } : english);
    }
    if (path === "/api/feedback") return json(202, { ok: true });
    if (path === "/api/messages" && req.method === "POST") {
      if (!state.videoMessages || state.practice) return json(503, { error: "video_off" });
      const asked = JSON.parse(body) as { english: string; takes: unknown[]; text?: boolean; voiceId?: string };
      // As our server does (Message mix): no takes only with a voice; text off only when said.
      if (asked.takes.length === 0 && !asked.voiceId) return json(400, { error: "unreadable" });
      const n = messages.length;
      const id = `00000000-0000-4000-8000-${String(n + 1).padStart(12, "0")}`;
      messages.push({ id, url: `${base}/m/${"A".repeat(20)}${String(n).padStart(2, "0")}`, english: asked.english, uploads: asked.takes.length, received: [], deleted: false, voiceIds: [], video: asked.takes.length > 0, text: asked.text !== false });
      return json(201, { id, url: messages[n]!.url, uploads: asked.takes.map((_, i) => `${base}/upload/${n}/${i}`) });
    }
    if (path === "/api/messages" && req.method === "GET") {
      const listed = messages.filter((m) => !m.deleted).reverse();
      const state = (m: FakeMessage) => (m.received.filter((x) => x !== undefined).length === m.uploads ? "ready" : "waiting");
      // As our server does: the whole English only on a row whose spoken version is made (what a voicemail carries).
      const spoken = (m: FakeMessage) => (spokenStates.has(m.id) ? { spoken: spokenStates.get(m.id), ...(spokenStates.get(m.id) === "added" ? { english: m.english } : {}) } : {});
      const parts = (m: FakeMessage) => ({ ...(m.video ? {} : { video: false }), ...(m.text ? {} : { text: false }) });
      return json(200, { messages: listed.map((m) => ({ id: m.id, url: m.url, createdAt: "2026-12-17T15:00:00.000Z", start: m.english, state: state(m), ...spoken(m), ...parts(m) })) });
    }
    const spokenFor = /^\/api\/messages\/([0-9a-f-]+)\/spoken$/.exec(path);
    if (spokenFor && req.method === "POST") {
      const found = messages.find((m) => m.id === spokenFor[1] && !m.deleted);
      const { voiceId } = JSON.parse(body) as { voiceId: string };
      if (!found || !state.spokenVoices.includes(voiceId)) return json(404, { error: "not_found" });
      if (state.spokenHeld) {
        spokenStates.set(found.id, "making");
        await new Promise<void>((resolve) => heldSpoken.push(resolve));
      }
      const answer = state.spokenAnswer;
      spokenStates.set(found.id, answer);
      if (answer === "spent") return json(409, { error: "spoken_spent" });
      if (answer === "too_long") return json(409, { error: "spoken_too_long" });
      if (answer === "failed") return json(502, { error: "upstream" });
      found.voiceIds.push(voiceId);
      return json(200, { audioUrl: `${base}/files/spoken/${"B".repeat(22)}.mp3` });
    }
    // A voicemail, as our server answers with the made-up service: the caller asked for is the account's, since a
    // made-up videophone number (555-0100 to 555-0199) never is; then delivered.
    const voicemailFor = /^\/api\/messages\/([0-9a-f-]+)\/voicemail$/.exec(path);
    if (voicemailFor) {
      const found = messages.find((m) => m.id === voicemailFor[1] && !m.deleted);
      if (!found || !state.voicemail || spokenStates.get(found.id) !== "added") return json(404, { error: "not_found" });
      const id = `11111111-2222-4333-8444-${String(found.uploads).padStart(12, "0")}`;
      if (req.method === "POST") return json(200, { id, status: "sending", reason: null, callerId: "account" });
      return json(200, { status: "delivered", reason: null });
    }
    const message = /^\/api\/messages\/([0-9a-f-]+)$/.exec(path);
    if (message && req.method === "DELETE") {
      const found = messages.find((m) => m.id === message[1] && !m.deleted);
      if (!found) return json(404, { error: "not_found" });
      found.deleted = true;
      return json(200, { videoRemoved: true });
    }
    // As our server does: a subject for an email, and the question only for a message not yet asked about.
    if (path === "/api/prepare") {
      const asked = JSON.parse(body || "{}") as { destination?: string; asked?: boolean };
      return json(200, { question: asked.asked ? null : state.question, subject: asked.destination === "email" ? "A fake subject" : null });
    }
    if (path === "/api/shape" && state.offer && Array.isArray((JSON.parse(body || "{}") as { signs?: unknown }).signs)) {
      const offers = [{ span: { start: 0, end: 5 }, was: "Water", meaning: "Grandma Rose" }];
      return json(200, { english: OFFER_ENGLISH, doubtful: [], markersLost: false, keptAsTranslated: false, offers });
    }
    if (path === "/api/shape") return json(200, { english: ENGLISH, doubtful: [], markersLost: false, keptAsTranslated: false });
    return json(404, { error: "upstream" });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  base = `http://127.0.0.1:${port}`;
  /** Lets every spoken version waiting go, answered as `state.spokenAnswer` says now. */
  const letSpokenGo = () => heldSpoken.splice(0).forEach((go) => go());
  /** Lets every upload waiting go (with uploadHeld off, the next ones are not held either). */
  const letUploadsGo = () => {
    state.uploadHeld = false;
    heldUploads.splice(0).forEach((go) => go());
  };
  return { url: base, seen, state, messages, letSpokenGo, heldSpoken: () => heldSpoken.length, letUploadsGo, heldUploads: () => heldUploads.length, close: () => {
      letSpokenGo();
      letUploadsGo();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
