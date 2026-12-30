import { describe, expect, test, vi } from "vitest";
import { strings } from "../copy/strings";
import { BackendError } from "../errors";
import type { ErrorCode } from "../errors";
import type { Take } from "../types";
import { claimInvitation, createHostedBackend, PREPARE_ASK_MS, SPOKEN_ASK_MS, VOICEMAIL_ASK_MS } from "./hosted";
import { createReplayBackend } from "./replay";

interface Call { url: string; init: RequestInit }

/** A fake fetch that answers each call with the next responder; the last one repeats. */
function fakeFetch(...responders: (() => Response | Promise<Response>)[]) {
  const calls: Call[] = [];
  const fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    calls.push({ url: String(input), init });
    return responders[Math.min(calls.length - 1, responders.length - 1)]!();
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}

const json = (status: number, body: unknown) => () =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const TAKE: Take = {
  id: "5f0c2a8e-1b7d-4c3a-9e2f-0a1b2c3d4e5f",
  blob: new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3])], { type: "video/webm;codecs=vp9" }),
  mimeType: "video/webm;codecs=vp9",
  durationMs: 7034.6,
};

const TRANSLATION = {
  takeId: TAKE.id,
  phrases: [{ id: "seg_1", text: "I can meet on Friday.", startMs: 0, endMs: 2000 }],
  raw: "I can meet on Friday.",
  confidence: 0.8,
};

async function codeOf(p: Promise<unknown>): Promise<ErrorCode | "resolved"> {
  try {
    await p;
    return "resolved";
  } catch (e) {
    if (e instanceof BackendError) return e.code;
    throw e;
  }
}

describe("createHostedBackend", () => {
  test("402 with { error: 'allowance_spent' } rejects with that code", async () => {
    const { fetch } = fakeFetch(json(402, { error: "allowance_spent" }));
    const backend = createHostedBackend({ baseUrl: "", fetch });
    expect(await codeOf(backend.translate(TAKE, { hint: "" }))).toBe("allowance_spent");
  });

  test("translate keeps a practice mark from our server, and refuses one that is not true or false", async () => {
    const answer = (practice: unknown) =>
      createHostedBackend({ baseUrl: "", fetch: async () => Response.json({ ...TRANSLATION, remainingSeconds: 60, practice }) }).translate(TAKE, { hint: "" });
    expect(await answer(true)).toEqual({ ...TRANSLATION, practice: true });
    expect(await codeOf(answer("yes"))).toBe("upstream");
  });

  test("translate sends takeId, durationMs and hint as form fields", async () => {
    const { fetch, calls } = fakeFetch(json(200, { ...TRANSLATION, remainingSeconds: 290 }));
    const backend = createHostedBackend({ baseUrl: "https://signtype.example", fetch });
    await backend.translate(TAKE, { hint: "Maya, Tuesday" });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://signtype.example/api/takes/translate");
    expect(calls[0]!.init.method).toBe("POST");
    const form = calls[0]!.init.body as FormData;
    expect(form.get("takeId")).toBe(TAKE.id);
    expect(form.get("durationMs")).toBe("7035");
    expect(form.get("hint")).toBe("Maya, Tuesday");
    const video = form.get("video") as Blob;
    expect(video.type).toBe("video/webm;codecs=vp9");
    expect(video.size).toBe(4);
  });

  test("translate gives the Translation alone, and hands the seconds left to onRemaining", async () => {
    const seen: number[] = [];
    const { fetch } = fakeFetch(json(200, { ...TRANSLATION, remainingSeconds: 290 }));
    const backend = createHostedBackend({ baseUrl: "", fetch, onRemaining: (s) => seen.push(s) });
    expect(await backend.translate(TAKE, { hint: "" })).toEqual(TRANSLATION);
    expect(seen).toEqual([290]);
  });

  test("after allowance_spent it asks the server what is really left, since a take longer than that is refused too", async () => {
    const seen: number[] = [];
    const { fetch, calls } = fakeFetch(json(402, { error: "allowance_spent" }), json(200, { remainingSeconds: 12, avatarAvailable: false, videoMessages: true }));
    const backend = createHostedBackend({ baseUrl: "", fetch, onRemaining: (s) => seen.push(s) });
    expect(await codeOf(backend.translate(TAKE, { hint: "" }))).toBe("allowance_spent");
    expect(calls.map((c) => c.url)).toEqual(["/api/takes/translate", "/api/me"]);
    expect(seen).toEqual([12]);
  });

  test("each { error } body becomes a BackendError with that code", async () => {
    const codes: [number, ErrorCode][] = [
      [401, "invitation_needed"], [413, "take_too_large"], [400, "take_too_long"], [422, "unreadable"],
      [503, "account_cap"], [504, "timeout"], [502, "upstream"], [502, "network"], [410, "invitations_gone"],
      // The browser version turned off on our server: its own code, so the person is not told the invitation is gone.
      [403, "browser_closed"],
    ];
    for (const [status, code] of codes) {
      const { fetch } = fakeFetch(json(status, { error: code }));
      expect(await codeOf(createHostedBackend({ baseUrl: "", fetch }).translate(TAKE, { hint: "" }))).toBe(code);
    }
  });

  test("a failed fetch is network; the take is sent once and never again by itself", async () => {
    const { fetch, calls } = fakeFetch(() => {
      throw new TypeError("Failed to fetch");
    });
    expect(await codeOf(createHostedBackend({ baseUrl: "", fetch }).translate(TAKE, { hint: "" }))).toBe("network");
    expect(calls).toHaveLength(1);
  });

  test("a body cut off mid-answer is network", async () => {
    const { fetch } = fakeFetch(() => new Response("{\"takeId\":", { status: 200, headers: { "Content-Type": "application/json" } }));
    expect(await codeOf(createHostedBackend({ baseUrl: "", fetch }).translate(TAKE, { hint: "" }))).toBe("network");
  });

  test("a 504 page from the host, not ours, is timeout; any other answer without our code is upstream", async () => {
    const page = (status: number) => () => new Response("<html>An error occurred</html>", { status, headers: { "Content-Type": "text/html" } });
    expect(await codeOf(createHostedBackend({ baseUrl: "", fetch: fakeFetch(page(504)).fetch }).translate(TAKE, { hint: "" }))).toBe("timeout");
    expect(await codeOf(createHostedBackend({ baseUrl: "", fetch: fakeFetch(page(500)).fetch }).translate(TAKE, { hint: "" }))).toBe("upstream");
    expect(await codeOf(createHostedBackend({ baseUrl: "", fetch: fakeFetch(json(400, { error: "forbidden" })).fetch }).translate(TAKE, { hint: "" }))).toBe("upstream");
  });

  test("an error never carries the server's words as its message", async () => {
    const { fetch } = fakeFetch(json(402, { error: "allowance_spent", message: "<script>" }));
    try {
      await createHostedBackend({ baseUrl: "", fetch }).translate(TAKE, { hint: "" });
    } catch (e) {
      expect((e as Error).message).not.toContain("<script>");
    }
  });

  test("with no token the cookie is sent, and no Authorization header", async () => {
    const { fetch, calls } = fakeFetch(json(200, { remainingSeconds: 300, avatarAvailable: true, videoMessages: true }));
    await createHostedBackend({ baseUrl: "", fetch }).allowance();
    expect(calls[0]!.url).toBe("/api/me");
    expect(calls[0]!.init.credentials).toBe("same-origin");
    expect(new Headers(calls[0]!.init.headers).has("Authorization")).toBe(false);
  });

  test("with a token it goes as a Bearer header, and no cookie is sent", async () => {
    const { fetch, calls } = fakeFetch(json(200, { remainingSeconds: 300, avatarAvailable: true, videoMessages: true }));
    await createHostedBackend({ baseUrl: "https://signtype.example", token: "tok", fetch }).allowance();
    expect(new Headers(calls[0]!.init.headers).get("Authorization")).toBe("Bearer tok");
    expect(calls[0]!.init.credentials).toBe("omit");
  });

  test("allowance reads /api/me", async () => {
    const { fetch } = fakeFetch(json(200, { remainingSeconds: 123, avatarAvailable: false, videoMessages: true }));
    expect(await createHostedBackend({ baseUrl: "", fetch }).allowance()).toEqual({ remainingSeconds: 123, avatarAvailable: false, videoMessages: true });
  });

  test("shape posts the input as JSON and gives the Shaped answer", async () => {
    const shaped = { english: "I can meet on Friday.", doubtful: [], markersLost: false, keptAsTranslated: true };
    const { fetch, calls } = fakeFetch(json(200, shaped));
    const input = { phrases: TRANSLATION.phrases, confidence: 0.8, drafts: [], preset: "message" as const, names: ["Maya"] };
    expect(await createHostedBackend({ baseUrl: "", fetch }).shape(input)).toEqual(shaped);
    expect(calls[0]!.url).toBe("/api/shape");
    expect(new Headers(calls[0]!.init.headers).get("Content-Type")).toBe("application/json");
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual(input);
  });

  test("shape sends the person's signs only when there are some, and reads the changes back", async () => {
    const shaped = {
      english: "Welcome to Acme Tools.",
      doubtful: [{ start: 11, end: 21 }],
      markersLost: false,
      keptAsTranslated: false,
      swaps: [{ span: { start: 11, end: 21 }, was: "the XT", meaning: "Acme Tools" }],
      offers: [],
    };
    const { fetch, calls } = fakeFetch(json(200, shaped), json(200, shaped));
    const backend = createHostedBackend({ baseUrl: "", fetch });
    const input = { phrases: TRANSLATION.phrases, confidence: 0.8, drafts: [], preset: "message" as const, names: ["Acme Tools"] };
    await backend.shape({ ...input, signs: [] });
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual(input);
    const signs = [{ meaning: "Acme Tools", readings: ["the XT"] }];
    expect(await backend.shape({ ...input, signs })).toEqual(shaped);
    expect(JSON.parse(calls[1]!.init.body as string)).toEqual({ ...input, signs });
  });

  test("changes that are not whole are upstream", async () => {
    const base = { english: "x", doubtful: [], markersLost: false, keptAsTranslated: false };
    for (const body of [{ ...base, swaps: [{ span: { start: 0, end: 1 }, was: 3, meaning: "A" }] }, { ...base, offers: "none" }, { ...base, swaps: [{ was: "a", meaning: "b" }] }]) {
      const { fetch } = fakeFetch(json(200, body));
      const shaped = createHostedBackend({ baseUrl: "", fetch }).shape({ phrases: [], confidence: null, drafts: [], preset: "message", names: [] });
      expect(await codeOf(shaped), JSON.stringify(body)).toBe("upstream");
    }
  });

  test("another language posts only what the route takes, and gives the result, or null when it failed", async () => {
    const made = { text: "Hola.", back: "Hello.", missing: [] };
    const { fetch, calls } = fakeFetch(json(200, { result: made }));
    const input = { english: "Hello.", language: "es" as const, names: ["Maya"], withBack: true };
    expect(await createHostedBackend({ baseUrl: "", fetch }).translateTo(input)).toEqual(made);
    expect(calls[0]!.url).toBe("/api/language");
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual(input);
    const failed = fakeFetch(json(200, { result: null }));
    expect(await createHostedBackend({ baseUrl: "", fetch: failed.fetch }).translateTo(input)).toBeNull();
    const back = fakeFetch(json(200, { back: "Hello." }));
    expect(await createHostedBackend({ baseUrl: "", fetch: back.fetch }).translateBack({ text: "Hola.", language: "es" })).toBe("Hello.");
    expect(JSON.parse(back.calls[0]!.init.body as string)).toEqual({ text: "Hola.", language: "es" });
    const odd = fakeFetch(json(200, { result: { text: 5 } }));
    await expect(createHostedBackend({ baseUrl: "", fetch: odd.fetch }).translateTo(input)).rejects.toMatchObject({ code: "upstream" });
  });

  test("feedback posts one correction to our server, with the invitation's token, and nothing else", async () => {
    const { fetch, calls } = fakeFetch(json(202, { ok: true }));
    const correction = { segmentId: "seg_1", rating: "bad" as const, correction: "I met Jahn today." };
    await createHostedBackend({ baseUrl: "https://x.test", token: "made-up-token", fetch }).feedback!(correction);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://x.test/api/feedback");
    expect(calls[0]!.init.method).toBe("POST");
    expect(new Headers(calls[0]!.init.headers).get("Authorization")).toBe("Bearer made-up-token");
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual(correction);
  });

  describe("prepare", () => {
    const QUESTION = { text: strings.check.question.which, span: { start: 16, end: 21 }, choices: [{ label: "dinner", replacement: "dinner" }, { label: "brunch", replacement: "brunch" }] };
    const ONE = { ...QUESTION, choices: [QUESTION.choices[0]!] };
    const INPUT = { english: "Can we meet for lunch?", doubtful: [{ start: 16, end: 21 }], drafts: ["Can we meet for dinner?"], destination: "email" as const };

    test("an answer whose button is not the words that go in, or whose words are long, carry a link or break a line, is not taken", async () => {
      const bad = [
        { ...QUESTION, choices: [{ label: "Today", replacement: "lunch today" }, QUESTION.choices[1]] },
        { ...QUESTION, choices: [{ label: "x".repeat(61), replacement: "x".repeat(61) }, QUESTION.choices[1]] },
        { ...QUESTION, choices: [{ label: "lunch at www.x.example", replacement: "lunch at www.x.example" }, QUESTION.choices[1]] },
        { ...QUESTION, choices: [{ label: "lunch\nnow", replacement: "lunch\nnow" }, QUESTION.choices[1]] },
      ];
      for (const question of bad) {
        const { fetch } = fakeFetch(json(200, { question, subject: "Lunch" }));
        expect(await createHostedBackend({ baseUrl: "https://x.test", token: "made-up-token", fetch }).prepare(INPUT)).toEqual({ question: null, subject: null });
      }
    });

    test("a question with one choice is taken as it is: one is enough, and so are two and three", async () => {
      for (const question of [ONE, QUESTION, { ...QUESTION, choices: [...QUESTION.choices, { label: "supper", replacement: "supper" }] }]) {
        const { fetch } = fakeFetch(json(200, { question, subject: "Lunch" }));
        expect(await createHostedBackend({ baseUrl: "https://x.test", token: "made-up-token", fetch }).prepare(INPUT)).toEqual({ question, subject: "Lunch" });
      }
    });

    test("a question whose words differ from the app's own (an older or newer server) is still taken, and carries the app's own words", async () => {
      for (const text of ["Did you mean dinner?", "Which of these did you sign?", ""]) {
        const { fetch } = fakeFetch(json(200, { question: { ...ONE, text }, subject: "Lunch" }));
        expect(await createHostedBackend({ baseUrl: "https://x.test", token: "made-up-token", fetch }).prepare(INPUT), text).toEqual({ question: ONE, subject: "Lunch" });
      }
    });

    test("a question with no words, or words that are not text, is not taken, and the subject is kept out too", async () => {
      const noText = Object.fromEntries(Object.entries(ONE).filter(([key]) => key !== "text"));
      for (const question of [noText, { ...ONE, text: 7 }, { ...ONE, text: null }, { ...ONE, text: ["Which?"] }]) {
        const { fetch } = fakeFetch(json(200, { question, subject: "Lunch" }));
        expect(await createHostedBackend({ baseUrl: "https://x.test", token: "made-up-token", fetch }).prepare(INPUT)).toEqual({ question: null, subject: null });
      }
    });

    test("asks our server once, with the invitation's token, and gives what it answers", async () => {
      const { fetch, calls } = fakeFetch(json(200, { question: QUESTION, subject: "Lunch" }));
      const prepared = await createHostedBackend({ baseUrl: "https://x.test", token: "made-up-token", fetch }).prepare(INPUT);
      expect(prepared).toEqual({ question: QUESTION, subject: "Lunch" });
      expect(calls).toHaveLength(1);
      expect(calls[0]!.url).toBe("https://x.test/api/prepare");
      expect(calls[0]!.init.method).toBe("POST");
      expect(new Headers(calls[0]!.init.headers).get("Authorization")).toBe("Bearer made-up-token");
      expect(JSON.parse(calls[0]!.init.body as string)).toEqual(INPUT);
    });

    test("a message already asked about says so", async () => {
      const { fetch, calls } = fakeFetch(json(200, { question: null, subject: "Lunch" }));
      await createHostedBackend({ baseUrl: "", fetch }).prepare({ ...INPUT, asked: true });
      expect(JSON.parse(calls[0]!.init.body as string)).toEqual({ ...INPUT, asked: true });
    });

    test("type and copy, and English the server would refuse as too long, never ask the server", async () => {
      const { fetch, calls } = fakeFetch(json(200, { question: QUESTION, subject: null }));
      const backend = createHostedBackend({ baseUrl: "", fetch });
      for (const destination of ["type", "copy"] as const) expect(await backend.prepare({ ...INPUT, destination })).toEqual({ question: null, subject: null });
      expect(await backend.prepare({ ...INPUT, english: "word ".repeat(500) })).toEqual({ question: null, subject: null });
      expect(await backend.prepare({ ...INPUT, english: "  " })).toEqual({ question: null, subject: null });
      // A post or a video message with no draft to offer a reading from (a recording), or no part marked, asks nothing.
      for (const destination of ["post", "video"] as const) {
        expect(await backend.prepare({ ...INPUT, destination, drafts: [] })).toEqual({ question: null, subject: null });
        expect(await backend.prepare({ ...INPUT, destination, doubtful: [] })).toEqual({ question: null, subject: null });
      }
      expect(calls).toHaveLength(0);
    });

    test("every failure gives no question and no subject, never an error: the send goes ahead", async () => {
      for (const answer of [json(500, { error: "upstream" }), json(401, { error: "invitation_needed" }), json(403, { error: "browser_closed" }), json(200, { question: "Which day?", subject: null }), json(200, { question: { ...QUESTION, choices: [] }, subject: null }), json(200, { question: { ...QUESTION, choices: [...QUESTION.choices, ...QUESTION.choices] }, subject: null }), json(200, { question: { ...QUESTION, text: 7 }, subject: null }), json(200, {}), () => new Response("<html>", { status: 504 })]) {
        const { fetch } = fakeFetch(answer);
        expect(await createHostedBackend({ baseUrl: "", fetch }).prepare(INPUT)).toEqual({ question: null, subject: null });
      }
      const dropped = fakeFetch(() => Promise.reject(new TypeError("offline")));
      expect(await createHostedBackend({ baseUrl: "", fetch: dropped.fetch }).prepare(INPUT)).toEqual({ question: null, subject: null });
    });

    test("a question whose span is outside the English is not taken", async () => {
      const { fetch } = fakeFetch(json(200, { question: { ...QUESTION, span: { start: 10, end: 400 } }, subject: "Lunch" }));
      expect(await createHostedBackend({ baseUrl: "", fetch }).prepare(INPUT)).toEqual({ question: null, subject: "Lunch" });
    });

    test("it gives up after PREPARE_ASK_MS, with the request cancelled", async () => {
      vi.useFakeTimers();
      try {
        let signal: AbortSignal | undefined;
        const fetch = (async (_: unknown, init?: RequestInit) => {
          signal = init?.signal ?? undefined;
          return new Promise<Response>((_, reject) => signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
        }) as typeof globalThis.fetch;
        const pending = createHostedBackend({ baseUrl: "", fetch }).prepare(INPUT);
        await vi.advanceTimersByTimeAsync(PREPARE_ASK_MS);
        expect(await pending).toEqual({ question: null, subject: null });
        expect(signal?.aborted).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  test("a 413 from the host, not JSON, is take_too_large: a bigger take would only be refused again", async () => {
    const { fetch } = fakeFetch(() => new Response("<html>Request Entity Too Large</html>", { status: 413 }));
    const backend = createHostedBackend({ baseUrl: "", fetch });
    expect(await codeOf(backend.translate(TAKE, { hint: "" }))).toBe("take_too_large");
  });

  test("after any failed translate, the time left is asked for again", async () => {
    for (const fail of [json(500, { error: "upstream" }), () => new Response("bad gateway", { status: 502 }), json(422, { error: "unreadable" })]) {
      const { fetch, calls } = fakeFetch(fail, json(200, { remainingSeconds: 41, avatarAvailable: false, videoMessages: false }));
      const seen: number[] = [];
      const backend = createHostedBackend({ baseUrl: "", fetch, onRemaining: (s) => seen.push(s) });
      await codeOf(backend.translate(TAKE, { hint: "" }));
      expect(calls.map((c) => c.url)).toEqual(["/api/takes/translate", "/api/me"]);
      expect(seen).toEqual([41]);
    }
  });

  test("a failed ask for the time left changes nothing, and the take's own error stands", async () => {
    const { fetch } = fakeFetch(json(500, { error: "upstream" }), () => Promise.reject(new TypeError("offline")));
    const seen: number[] = [];
    const backend = createHostedBackend({ baseUrl: "", fetch, onRemaining: (s) => seen.push(s) });
    expect(await codeOf(backend.translate(TAKE, { hint: "" }))).toBe("upstream");
    expect(seen).toEqual([]);
  });

  test("a 200 whose body is not the shape asked for is upstream", async () => {
    const bad = [
      { takeId: TAKE.id, raw: "x", confidence: 0.5 },
      { ...TRANSLATION, phrases: [{ id: "a", text: 3, startMs: 0, endMs: 1 }] },
      { ...TRANSLATION, confidence: "high" },
      null,
      [],
    ];
    for (const body of bad) {
      const { fetch } = fakeFetch(json(200, body), json(200, { remainingSeconds: 10, avatarAvailable: false, videoMessages: false }));
      expect(await codeOf(createHostedBackend({ baseUrl: "", fetch }).translate(TAKE, { hint: "" })), JSON.stringify(body)).toBe("upstream");
    }
    for (const body of [{ english: 4, doubtful: [], markersLost: false, keptAsTranslated: false }, { english: "x", doubtful: [{ start: "a", end: 1 }], markersLost: false, keptAsTranslated: false }, {}]) {
      const { fetch } = fakeFetch(json(200, body));
      const shaped = createHostedBackend({ baseUrl: "", fetch }).shape({ phrases: [], confidence: null, drafts: [], preset: "message", names: [] });
      expect(await codeOf(shaped), JSON.stringify(body)).toBe("upstream");
    }
    for (const body of [{ remainingSeconds: "5" }, {}]) {
      const { fetch } = fakeFetch(json(200, body));
      expect(await codeOf(createHostedBackend({ baseUrl: "", fetch }).allowance()), JSON.stringify(body)).toBe("upstream");
    }
  });

  describe("live", () => {
    const LIVE_ID = "0b6f9c1e-2a3d-4e5f-8a9b-0c1d2e3f4a5b";
    const ICE = [{ urls: ["stun:stun.example.test:3478"] }, { urls: ["turn:turn.example.test:3478"], username: "u", credential: "c" }];

    test("openLive posts the takeId, and the grant's callsUrl is built on our own server from the liveId", async () => {
      const { fetch, calls } = fakeFetch(json(200, { live: { liveId: LIVE_ID, iceServers: ICE, callsUrl: "https://evil.example/x" } }));
      const grant = await createHostedBackend({ baseUrl: "https://signtype.example/", token: "tok", fetch }).openLive({ takeId: TAKE.id });
      expect(grant).toEqual({ liveId: LIVE_ID, iceServers: ICE, callsUrl: `https://signtype.example/api/live/${LIVE_ID}/call` });
      expect(calls[0]!.url).toBe("https://signtype.example/api/live");
      expect(calls[0]!.init.method).toBe("POST");
      expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ takeId: TAKE.id });
      expect(new Headers(calls[0]!.init.headers).get("authorization")).toBe("Bearer tok");
    });

    test("openLive is null, never an error, when live is not given or the answer cannot be used", async () => {
      const cases = [
        json(200, { live: null }), json(503, { error: "account_cap" }), json(502, { error: "upstream" }), json(504, {}),
        () => Promise.reject(new TypeError("offline")),
        json(200, { live: { liveId: "../../x", iceServers: ICE } }), json(200, { live: { liveId: LIVE_ID, iceServers: [{ urls: 3 }] } }),
        json(200, {}), () => new Response("not json", { status: 200 }),
      ];
      for (const answer of cases) {
        const { fetch } = fakeFetch(answer);
        expect(await createHostedBackend({ baseUrl: "", fetch }).openLive({ takeId: TAKE.id })).toBeNull();
      }
    });

    test("openLive: no invitation rejects with invitation_needed, and a spent allowance with allowance_spent", async () => {
      expect(await codeOf(createHostedBackend({ baseUrl: "", fetch: fakeFetch(json(401, { error: "invitation_needed" })).fetch }).openLive({ takeId: TAKE.id }))).toBe("invitation_needed");
      expect(await codeOf(createHostedBackend({ baseUrl: "", fetch: fakeFetch(json(402, { error: "allowance_spent" })).fetch }).openLive({ takeId: TAKE.id }))).toBe("allowance_spent");
    });

    test("markLive posts liveId, takeId, at and the camera's seconds sent, and tells the time left once the take is finished, never at its start", async () => {
      // At "started" the server has reserved the take's 30 seconds: told then, the page would show them gone, and
      // lower the cap of the take being signed.
      const { fetch, calls } = fakeFetch(json(200, { ok: true, remainingSeconds: 240 }), json(200, { ok: true, remainingSeconds: 270 }));
      const seen: number[] = [];
      const backend = createHostedBackend({ baseUrl: "", fetch, onRemaining: (s) => seen.push(s) });
      expect(await backend.markLive({ liveId: LIVE_ID, takeId: TAKE.id, at: "started" })).toEqual({ ok: true });
      expect(calls[0]!.url).toBe("/api/live/settle");
      expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ liveId: LIVE_ID, takeId: TAKE.id, at: "started" });
      expect(seen).toEqual([]);
      expect(await backend.markLive({ liveId: LIVE_ID, takeId: TAKE.id, at: "finished", inputSeconds: 22.267 })).toEqual({ ok: true });
      expect(JSON.parse(String(calls[1]!.init.body))).toEqual({ liveId: LIVE_ID, takeId: TAKE.id, at: "finished", inputSeconds: 22.267 });
      expect(seen).toEqual([270]);
    });

    test("started passes on the seconds our server reserved, the most the take may run; without a number, none", async () => {
      const { fetch } = fakeFetch(
        json(200, { ok: true, remainingSeconds: 0, reservedSeconds: 15 }),
        json(200, { ok: true, remainingSeconds: 270 }),
        json(200, { ok: true, remainingSeconds: 0, reservedSeconds: 0 }),
        json(200, { ok: true, remainingSeconds: 0, reservedSeconds: "15" }),
      );
      const backend = createHostedBackend({ baseUrl: "", fetch });
      const started = () => backend.markLive({ liveId: LIVE_ID, takeId: TAKE.id, at: "started" });
      expect(await started()).toEqual({ ok: true, reservedSeconds: 15 });
      // An older server: no number, and the take keeps the cap it started with.
      expect(await started()).toEqual({ ok: true });
      // Not a reservation our server makes (at least 3 seconds), or not a number: unreadable, so not live.
      expect(await started()).toEqual({ ok: false });
      expect(await started()).toEqual({ ok: false });
    });

    test("a finished that fails asks what is left, as a failed translate does", async () => {
      const { fetch, calls } = fakeFetch(json(500, {}), json(200, { remainingSeconds: 250, avatarAvailable: false, videoMessages: false }));
      const seen: number[] = [];
      const backend = createHostedBackend({ baseUrl: "", fetch, onRemaining: (s) => seen.push(s) });
      expect(await backend.markLive({ liveId: LIVE_ID, takeId: TAKE.id, at: "finished" })).toEqual({ ok: false });
      expect(calls.map((c) => c.url)).toEqual(["/api/live/settle", "/api/me"]);
      expect(seen).toEqual([250]);
    });

    test("markLive is { ok: false } for a refusal and for any failure, never an error", async () => {
      for (const answer of [json(200, { ok: false }), json(401, { error: "invitation_needed" }), json(500, {}), () => Promise.reject(new TypeError("offline")), json(200, { ok: "yes" })]) {
        const { fetch } = fakeFetch(answer);
        expect(await createHostedBackend({ baseUrl: "", fetch }).markLive({ liveId: LIVE_ID, takeId: TAKE.id, at: "finished" })).toEqual({ ok: false });
      }
    });

    const GRANT = { liveId: LIVE_ID, iceServers: [], callsUrl: `https://signtype.example/api/live/${LIVE_ID}/call` };

    test("liveCall posts the offer, the candidates and the hang-up to the call's address, with the invitation", async () => {
      const { fetch, calls } = fakeFetch(json(200, { answer: "v=0\r\n" }), json(200, { ok: true }), json(200, { ok: true }));
      const backend = createHostedBackend({ baseUrl: "https://signtype.example", token: "tok", fetch });
      expect(await backend.liveCall(GRANT, { offer: "v=0\r\n" })).toEqual({ ok: true, answer: "v=0\r\n" });
      expect(await backend.liveCall(GRANT, { candidates: "a=end-of-candidates\r\n" })).toEqual({ ok: true });
      expect(await backend.liveCall(GRANT, { hangUp: true })).toEqual({ ok: true });
      expect(calls.map((c) => c.url)).toEqual(Array(3).fill(GRANT.callsUrl));
      expect(calls.map((c) => JSON.parse(String(c.init.body)))).toEqual([{ offer: "v=0\r\n" }, { candidates: "a=end-of-candidates\r\n" }, { hangUp: true }]);
      for (const c of calls) {
        expect(c.init.method).toBe("POST");
        expect(new Headers(c.init.headers).get("authorization")).toBe("Bearer tok");
        expect(new Headers(c.init.headers).get("content-type")).toBe("application/json");
      }
      // The hang-up still goes out as the page unloads.
      expect(calls.map((c) => c.init.keepalive ?? false)).toEqual([false, false, true]);
    });

    test("liveCall by the cookie sends no Bearer header", async () => {
      const { fetch, calls } = fakeFetch(json(200, { ok: true }));
      await createHostedBackend({ baseUrl: "", fetch }).liveCall({ ...GRANT, callsUrl: `/api/live/${LIVE_ID}/call` }, { hangUp: true });
      expect(new Headers(calls[0]!.init.headers).has("authorization")).toBe(false);
      expect(calls[0]!.init.credentials).toBe("same-origin");
    });

    test("liveCall never throws: a refusal, a closed call and anything else are told apart", async () => {
      const cases: [() => Response | Promise<Response>, string][] = [
        [json(400, { error: "unreadable" }), "refused"],
        [json(404, { error: "upstream" }), "gone"],
        [json(502, { error: "upstream" }), "failed"],
        [json(401, { error: "invitation_needed" }), "failed"],
        [() => Promise.reject(new TypeError("offline")), "failed"],
        [json(200, { answer: 4 }), "failed"],
        [() => new Response("not json", { status: 200 }), "failed"],
      ];
      for (const [answer, why] of cases) {
        const { fetch } = fakeFetch(answer);
        expect(await createHostedBackend({ baseUrl: "", fetch }).liveCall(GRANT, { offer: "v=0\r\n" })).toEqual({ ok: false, why });
      }
    });

    test("the replay backend gives no live session", async () => {
      const replay = createReplayBackend([{ translation: TRANSLATION }]);
      expect(await replay.openLive({ takeId: TAKE.id })).toBeNull();
      expect(await replay.markLive({ liveId: LIVE_ID, takeId: TAKE.id, at: "started" })).toEqual({ ok: false });
      expect(await replay.liveCall(GRANT, { hangUp: true })).toEqual({ ok: false, why: "gone" });
    });
  });
});

describe("claimInvitation", () => {
  const TOKEN = "made-up-token-for-tests-0123456789abcdefghij";

  test("posts the code to our server with no cookie, and gives the token", async () => {
    const { fetch, calls } = fakeFetch(json(200, { token: TOKEN }));
    expect(await claimInvitation({ baseUrl: "https://signtype.example", fetch }, "ABCD-EFGH")).toEqual({ ok: true, token: TOKEN });
    expect(calls[0]!.url).toBe("https://signtype.example/api/invitations/claim");
    expect(calls[0]!.init.method).toBe("POST");
    expect(calls[0]!.init.credentials).toBe("omit");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ code: "ABCD-EFGH" });
  });

  test("each refusal is told apart: a wrong code, a used or revoked one, too many tries, no connection", async () => {
    const at = async (...r: (() => Response | Promise<Response>)[]) => claimInvitation({ baseUrl: "https://signtype.example", fetch: fakeFetch(...r).fetch }, "ABCD-EFGH");
    expect(await at(json(404, { error: "invitation_needed" }))).toEqual({ ok: false, why: "wrong" });
    expect(await at(json(410, { error: "code_used" }))).toEqual({ ok: false, why: "used" });
    expect(await at(json(429, { error: "too_many_tries" }))).toEqual({ ok: false, why: "too_many_tries" });
    expect(await at(() => Promise.reject(new TypeError("offline")))).toEqual({ ok: false, why: "network" });
    expect(await at(json(500, {}))).toEqual({ ok: false, why: "upstream" });
    // A token that is not one our server makes is never kept.
    expect(await at(json(200, { token: "has spaces in it" }))).toEqual({ ok: false, why: "upstream" });
  });
});

describe("video messages", () => {
  const MADE = {
    id: "0b9d7e2c-3f1a-4c5b-8d6e-7f8a9b0c1d2e",
    url: "https://signprism.app/m/AbCdEfGhIjKlMnOpQrStUv",
    uploads: ["https://storage.example.test/u1", "https://storage.example.test/u2"],
  };
  const SECOND: Take = { ...TAKE, id: "6a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d", durationMs: 31_000.4 };
  const input = (takes = [TAKE, SECOND]) => ({
    takes: takes.map((take) => ({ take, phrases: TRANSLATION.phrases })),
    english: "I can meet on Friday.",
    voiceId: null,
  });

  test("create sends the English, each take's phrases and length, and gives the link at once; each take goes to its own address", async () => {
    const { fetch, calls } = fakeFetch(json(201, MADE));
    const puts: { url: string; size: number }[] = [];
    const backend = createHostedBackend({
      baseUrl: "https://signtype.example",
      token: "tok",
      fetch,
      put: async (url, body, onProgress) => {
        puts.push({ url, size: body.size });
        onProgress(body.size);
        return "ok";
      },
    });
    const made = await backend.createVideoMessage(input());
    expect(made).toMatchObject({ id: MADE.id, url: MADE.url, audioUrl: null });
    expect(calls[0]!.url).toBe("https://signtype.example/api/messages");
    expect(calls[0]!.init.method).toBe("POST");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
      english: "I can meet on Friday.",
      // A take's length is whole milliseconds, never over the 30 seconds a take may be.
      takes: [
        { phrases: TRANSLATION.phrases, durationMs: 7035 },
        { phrases: TRANSLATION.phrases, durationMs: 30_000 },
      ],
      voiceId: null,
    });
    expect(await made.uploads!.done).toBe(true);
    expect(puts).toEqual([
      { url: MADE.uploads[0], size: 4 },
      { url: MADE.uploads[1], size: 4 },
    ]);
  });

  test("Message mix: with the video left out no take is sent and nothing is uploaded; Text off is said; with neither, the body is today's", async () => {
    const puts: string[] = [];
    const put = async (url: string) => {
      puts.push(url);
      return "ok" as const;
    };
    const none = fakeFetch(json(201, { ...MADE, uploads: [] }), json(200, { audioUrl: "https://files.example.test/spoken/x.mp3" }));
    const noVideo = createHostedBackend({ baseUrl: "https://signtype.example", token: "tok", fetch: none.fetch, put });
    const made = await noVideo.createVideoMessage({ takes: [], english: "I can meet on Friday.", voiceId: "woman-3", leftOut: { video: false, text: false } });
    expect(JSON.parse(String(none.calls[0]!.init.body))).toEqual({ english: "I can meet on Friday.", takes: [], voiceId: "woman-3", text: false });
    expect(made.uploads).toBeUndefined();
    expect(await made.spoken).toBe("added");
    expect(puts).toEqual([]);
    // Only the message and its spoken version were asked for: nothing went to an upload address.
    expect(none.calls.map((c) => c.url)).toEqual(["https://signtype.example/api/messages", `https://signtype.example/api/messages/${MADE.id}/spoken`]);

    // With no voice, a message without video would have nothing in it: refused here, before anything is sent.
    const empty = fakeFetch(json(201, { ...MADE, uploads: [] }));
    await expect(createHostedBackend({ baseUrl: "", fetch: empty.fetch, put }).createVideoMessage({ takes: [], english: "x", voiceId: null, leftOut: { video: false } })).rejects.toThrow();
    expect(empty.calls).toEqual([]);

    // Text off with the video: the takes go as before.
    const textOff = fakeFetch(json(201, MADE));
    await createHostedBackend({ baseUrl: "", fetch: textOff.fetch, put }).createVideoMessage({ ...input(), leftOut: { text: false } });
    expect(JSON.parse(String(textOff.calls[0]!.init.body))).toMatchObject({ takes: [{}, {}], text: false });

    // Neither left out: exactly today's body, with no part named.
    const plain = fakeFetch(json(201, MADE));
    await createHostedBackend({ baseUrl: "", fetch: plain.fetch, put }).createVideoMessage({ ...input(), leftOut: {} });
    expect(Object.keys(JSON.parse(String(plain.calls[0]!.init.body)))).toEqual(["english", "takes", "voiceId"]);
  });

  test("an invitation with no video messages left is told so; an answer that is not a message is upstream", async () => {
    const made = (r: () => Response) => createHostedBackend({ baseUrl: "", fetch: fakeFetch(r).fetch }).createVideoMessage(input());
    expect(await codeOf(made(json(409, { error: "messages_spent" })))).toBe("messages_spent");
    // A link without video whose spoken version could not be made now: refused, with its reason (Message mix).
    expect(await codeOf(made(json(409, { error: "spoken_too_long" })))).toBe("spoken_too_long");
    expect(await codeOf(made(json(409, { error: "spoken_spent" })))).toBe("spoken_spent");
    expect(await codeOf(made(json(503, { error: "video_off" })))).toBe("upstream");
    expect(await codeOf(made(json(201, { ...MADE, uploads: [MADE.uploads[0]] })))).toBe("upstream");
    expect(await codeOf(made(json(201, { ...MADE, url: "javascript:alert(1)" })))).toBe("upstream");
  });

  test("a take with no clip is refused before anything is sent", async () => {
    const { fetch, calls } = fakeFetch(json(201, MADE));
    const empty: Take = { ...TAKE, blob: new Blob([]) };
    expect(await codeOf(createHostedBackend({ baseUrl: "", fetch }).createVideoMessage(input([empty])))).toBe("unreadable");
    expect(calls).toHaveLength(0);
  });

  test("with a voice, its spoken version is asked for once the message exists, with no English; the link does not wait for it", async () => {
    let answerSpoken: (r: Response) => void = () => {};
    const spokenAnswer = new Promise<Response>((resolve) => (answerSpoken = resolve));
    const { fetch, calls } = fakeFetch(json(201, MADE), () => spokenAnswer);
    const backend = createHostedBackend({ baseUrl: "https://signtype.example", token: "tok", fetch, put: async () => "ok" });
    const made = await backend.createVideoMessage({ ...input(), voiceId: "woman-3" });
    expect(made.url).toBe(MADE.url);
    expect(JSON.parse(String(calls[0]!.init.body)).voiceId).toBe("woman-3");
    expect(calls[1]!.url).toBe(`https://signtype.example/api/messages/${MADE.id}/spoken`);
    expect(calls[1]!.init.method).toBe("POST");
    expect(new Headers(calls[1]!.init.headers).get("Authorization")).toBe("Bearer tok");
    // Only the voice: the server makes it from the English it already holds.
    expect(JSON.parse(String(calls[1]!.init.body))).toEqual({ voiceId: "woman-3" });
    answerSpoken(json(200, { audioUrl: "https://files.example.test/spoken/abc.mp3" })());
    expect(await made.spoken).toBe("added");
  });

  test("a spoken version refused under the limits is 'spent'; anything else is 'failed'; none is asked for with no voice", async () => {
    const spoken = async (...after: (() => Response | Promise<Response>)[]) =>
      (await createHostedBackend({ baseUrl: "", fetch: fakeFetch(json(201, MADE), ...after).fetch, put: async () => "ok" }).createVideoMessage({ ...input(), voiceId: "man-1" })).spoken;
    expect(await spoken(json(409, { error: "spoken_spent" }))).toBe("spent");
    expect(await spoken(json(503, { error: "spoken_off" }))).toBe("failed");
    expect(await spoken(json(502, { error: "upstream" }))).toBe("failed");
    expect(await spoken(json(200, { audioUrl: "javascript:alert(1)" }))).toBe("failed");
    expect(await spoken(() => Promise.reject(new TypeError("offline")))).toBe("failed");
    const { fetch, calls } = fakeFetch(json(201, MADE));
    const none = await createHostedBackend({ baseUrl: "", fetch, put: async () => "ok" }).createVideoMessage(input());
    expect(none.spoken).toBeUndefined();
    expect(calls).toHaveLength(1);
  });

  test("too long for one is 'too_long'; a spoken version asked for again from a list goes to the same address", async () => {
    const backend = (after: () => Response | Promise<Response>) => createHostedBackend({ baseUrl: "https://signtype.example", fetch: fakeFetch(after).fetch, put: async () => "ok" });
    expect(await backend(json(409, { error: "spoken_too_long" })).addSpokenVersion!(MADE.id, "man-1")).toBe("too_long");
    const { fetch, calls } = fakeFetch(json(200, { audioUrl: "https://files.example.test/spoken/abc.mp3" }));
    expect(await createHostedBackend({ baseUrl: "https://signtype.example", fetch, put: async () => "ok" }).addSpokenVersion!(MADE.id, "man-1")).toBe("added");
    expect(calls[0]!.url).toBe(`https://signtype.example/api/messages/${MADE.id}/spoken`);
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({ voiceId: "man-1" });
  });

  test("the app gives up a little after the server's time is up: 'failed', and it can be asked again at once", async () => {
    vi.useFakeTimers();
    try {
      let aborted = false;
      const hang = (_url: string, init?: RequestInit) =>
        new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => ((aborted = true), reject(new DOMException("aborted", "AbortError")))));
      const backend = createHostedBackend({ baseUrl: "", fetch: hang as typeof fetch, put: async () => "ok" });
      const outcome = backend.addSpokenVersion!(MADE.id, "man-1");
      // Over the server's 60 s, and over the 65 s after which the server frees a making that ran out.
      expect(SPOKEN_ASK_MS).toBeGreaterThan(65_000);
      await vi.advanceTimersByTimeAsync(SPOKEN_ASK_MS - 1);
      expect(aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await outcome).toBe("failed");
      expect(aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  test("the voices offered come with the allowance; a server older than spoken versions offers none", async () => {
    const allowance = (body: unknown) => createHostedBackend({ baseUrl: "", fetch: fakeFetch(json(200, body)).fetch }).allowance();
    const base = { remainingSeconds: 10, avatarAvailable: false, videoMessages: true };
    expect(await allowance({ ...base, spokenVoices: ["woman-1"] })).toEqual({ ...base, spokenVoices: ["woman-1"] });
    expect((await allowance(base)).spokenVoices).toBeUndefined();
    expect(await codeOf(allowance({ ...base, spokenVoices: "woman-1" }))).toBe("upstream");
    // With them, the most characters one may be (Message mix); a server older than that says nothing.
    expect(await allowance({ ...base, spokenVoices: ["woman-1"], spokenLongest: 1_500 })).toEqual({ ...base, spokenVoices: ["woman-1"], spokenLongest: 1_500 });
    expect(await codeOf(allowance({ ...base, spokenVoices: ["woman-1"], spokenLongest: "1500" }))).toBe("upstream");
    expect(await codeOf(allowance({ ...base, spokenVoices: ["woman-1"], spokenLongest: -1 }))).toBe("upstream");
  });

  test("voicemails come with the allowance only as true or false; a server older than them sends none, which is no", async () => {
    const allowance = (body: unknown) => createHostedBackend({ baseUrl: "", fetch: fakeFetch(json(200, body)).fetch }).allowance();
    const base = { remainingSeconds: 10, avatarAvailable: false, videoMessages: true };
    expect((await allowance({ ...base, voicemail: true })).voicemail).toBe(true);
    expect((await allowance(base)).voicemail).toBeUndefined();
    expect(await codeOf(allowance({ ...base, voicemail: "yes" }))).toBe("upstream");
  });

  describe("voicemails", () => {
    const VM = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";

    test("Send posts only the two numbers to the message's voicemail address, once, with the invitation's token", async () => {
      const { fetch, calls } = fakeFetch(json(200, { id: VM, status: "sending", reason: null, callerId: "videophone" }));
      const backend = createHostedBackend({ baseUrl: "https://signtype.example", token: "tok", fetch });
      expect(await backend.leaveVoicemail!(MADE.id, { phone: "(416) 555-0142", videophone: "212-555-0134" })).toEqual({ ok: true, id: VM, status: "sending", reason: null, callerId: "videophone" });
      expect(calls).toHaveLength(1);
      expect(calls[0]!.url).toBe(`https://signtype.example/api/messages/${MADE.id}/voicemail`);
      expect(calls[0]!.init.method).toBe("POST");
      expect(new Headers(calls[0]!.init.headers).get("authorization")).toBe("Bearer tok");
      expect(calls[0]!.init.credentials).toBe("omit");
      expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ phone: "(416) 555-0142", videophone: "212-555-0134" });
      // No videophone number: null, never left out.
      await createHostedBackend({ baseUrl: "", fetch }).leaveVoicemail!(MADE.id, { phone: "4165550142", videophone: null });
      expect(JSON.parse(String(calls[1]!.init.body))).toEqual({ phone: "4165550142", videophone: null });
      expect(calls[1]!.init.credentials).toBe("same-origin");
    });

    test("each refusal is its own reason; an answer that cannot be read, or none, is 'unknown', never sent again", async () => {
      const leave = (...answers: (() => Response | Promise<Response>)[]) => {
        const faked = fakeFetch(...answers);
        return { faked, sent: createHostedBackend({ baseUrl: "", fetch: faked.fetch }).leaveVoicemail!(MADE.id, { phone: "4165550142", videophone: null }) };
      };
      const why = async (...answers: (() => Response | Promise<Response>)[]) => leave(...answers).sent;
      for (const code of ["bad_phone", "bad_videophone", "same_number"]) expect(await why(json(400, { error: code }))).toEqual({ ok: false, why: code });
      expect(await why(json(409, { error: "already" }))).toEqual({ ok: false, why: "already" });
      expect(await why(json(409, { error: "voicemail_spent" }))).toEqual({ ok: false, why: "spent" });
      expect(await why(json(409, { error: "no_spoken" }))).toEqual({ ok: false, why: "not_ready" });
      // Refused before anything was sent: it can be tried again.
      for (const [status, code] of [[502, "voicemail_failed"], [503, "voicemail_off"], [403, "not_allowed"], [404, "not_found"], [429, "too_many_tries"], [401, "invitation_needed"]] as const) {
        expect(await why(json(status, { error: code })), code).toEqual({ ok: false, why: "failed" });
      }
      // It may have gone: the app never sends it again by itself.
      const offline = leave(() => Promise.reject(new TypeError("offline")));
      expect(await offline.sent).toEqual({ ok: false, why: "unknown" });
      expect(offline.faked.calls).toHaveLength(1);
      expect(await why(json(504, "Gateway timeout"))).toEqual({ ok: false, why: "unknown" });
      // The server failed somewhere else: it may have been after the send.
      expect(await why(json(502, { error: "upstream" }))).toEqual({ ok: false, why: "unknown" });
      expect(await why(json(200, { id: "x", status: "sending" }))).toEqual({ ok: false, why: "unknown" });
      expect(await why(json(200, { id: VM, status: "lost", reason: null, callerId: "account" }))).toEqual({ ok: false, why: "unknown" });
      // A reason this app does not know reads as none.
      expect(await why(json(200, { id: VM, status: "failed", reason: "new_one", callerId: "account" }))).toEqual({ ok: true, id: VM, status: "failed", reason: null, callerId: "account" });
    });

    test("the app waits past the server's time for Send, then says it is not known", async () => {
      vi.useFakeTimers();
      try {
        const hang = (_url: string, init?: RequestInit) => new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
        const sent = createHostedBackend({ baseUrl: "", fetch: hang as typeof fetch }).leaveVoicemail!(MADE.id, { phone: "4165550142", videophone: null });
        expect(VOICEMAIL_ASK_MS).toBeGreaterThan(60_000);
        await vi.advanceTimersByTimeAsync(VOICEMAIL_ASK_MS);
        expect(await sent).toEqual({ ok: false, why: "unknown" });
      } finally {
        vi.useRealTimers();
      }
    });

    test("the status asks about one voicemail by its id, and gives null when it cannot be read", async () => {
      const { fetch, calls } = fakeFetch(json(200, { status: "failed", reason: "voicemail_full" }), json(200, { status: "delivered", reason: null }), json(404, { error: "not_found" }), json(200, { status: "sent" }));
      const backend = createHostedBackend({ baseUrl: "https://signtype.example", token: "tok", fetch });
      expect(await backend.voicemailStatus!(MADE.id, VM)).toEqual({ status: "failed", reason: "voicemail_full" });
      expect(calls[0]!.url).toBe(`https://signtype.example/api/messages/${MADE.id}/voicemail?voicemail=${VM}`);
      expect(calls[0]!.init.method ?? "GET").toBe("GET");
      expect(await backend.voicemailStatus!(MADE.id, VM)).toEqual({ status: "delivered", reason: null });
      expect(await backend.voicemailStatus!(MADE.id, VM)).toBeNull();
      expect(await backend.voicemailStatus!(MADE.id, VM)).toBeNull();
      expect(await createHostedBackend({ baseUrl: "", fetch: () => Promise.reject(new TypeError("offline")) }).voicemailStatus!(MADE.id, VM)).toBeNull();
    });
  });

  test("delete says whether the video host has removed the video", async () => {
    const { fetch, calls } = fakeFetch(json(200, { videoRemoved: false }), json(200, { videoRemoved: true }), json(404, { error: "not_found" }));
    const backend = createHostedBackend({ baseUrl: "", fetch });
    expect(await backend.deleteVideoMessage(MADE.id)).toEqual({ videoRemoved: false });
    expect(await backend.deleteVideoMessage(MADE.id)).toEqual({ videoRemoved: true });
    expect(calls[0]!.url).toBe(`/api/messages/${MADE.id}`);
    expect(calls[0]!.init.method).toBe("DELETE");
    expect(await codeOf(backend.deleteVideoMessage(MADE.id))).toBe("upstream");
  });
});
