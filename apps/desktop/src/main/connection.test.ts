import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test, vi } from "vitest";
import { chooseMode, createConnection } from "./connection";
import { createSecrets } from "./secrets";
import type { BackendHost } from "./backendHost";
import type { SafeStorageLike, Secrets, SecretName } from "./secrets";

// Made-up values only; nothing here reaches a real host: every request goes to a fake fetch.
const TOKEN = "made_up_token_for_tests_0123456789abcdefghij";
const NEW_TOKEN = "made_up_token_for_tests_9876543210zyxwvutsrq";

function memorySecrets(initial: Partial<Record<SecretName, string>> = {}): Secrets & { values: Partial<Record<SecretName, string>> } {
  const values = { ...initial };
  return {
    values,
    get: (k) => values[k] ?? null,
    has: (k) => values[k] !== undefined,
    set: (k, v) => {
      if (v === null) delete values[k];
      else values[k] = v;
    },
  };
}

test("chooseMode: own keys when chosen and the Sign-Speak key is there; the invitation when its token is; the saved example only when allowed", () => {
  const has = (names: SecretName[]) => (k: SecretName) => names.includes(k);
  expect(chooseMode({ replay: false, chosen: "invitation", has: has([]) })).toBe("none");
  expect(chooseMode({ replay: false, chosen: "invitation", has: has(["invitationToken"]) })).toBe("invitation");
  expect(chooseMode({ replay: false, chosen: "ownKeys", has: has(["invitationToken", "signSpeakKey", "modelKey"]) })).toBe("ownKeys");
  // The Sign-Speak key alone is enough; the model key is not needed.
  expect(chooseMode({ replay: false, chosen: "ownKeys", has: has(["invitationToken", "signSpeakKey"]) })).toBe("ownKeys");
  expect(chooseMode({ replay: false, chosen: "invitation", has: has(["signSpeakKey"]) })).toBe("ownKeys");
  // The model key alone translates nothing.
  expect(chooseMode({ replay: false, chosen: "ownKeys", has: has(["invitationToken", "modelKey"]) })).toBe("invitation");
  expect(chooseMode({ replay: false, chosen: "ownKeys", has: has(["modelKey"]) })).toBe("none");
  expect(chooseMode({ replay: false, chosen: "invitation", has: has(["signSpeakKey", "modelKey"]) })).toBe("ownKeys");
  expect(chooseMode({ replay: true, chosen: "invitation", has: has(["invitationToken"]) })).toBe("replay");
  // An invitation known to be used up or refused never stands in the way of a Sign-Speak key; with no key it stays (its box asks).
  for (const done of ["spent", "ended"] as const) {
    expect(chooseMode({ replay: false, chosen: "invitation", has: has(["invitationToken", "signSpeakKey"]), done })).toBe("ownKeys");
    expect(chooseMode({ replay: false, chosen: "invitation", has: has(["invitationToken", "modelKey"]), done })).toBe("invitation");
  }
});

function claimFetch(status: number, body: unknown) {
  return vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));
}

const settings = (over: Partial<{ mode: "invitation" | "ownKeys"; hostedUrl: string }> = {}) => {
  let s = { mode: "invitation" as "invitation" | "ownKeys", hostedUrl: "https://signtype.example", ...over };
  return { load: () => s, save: (c: Partial<typeof s>) => void (s = { ...s, ...c }) };
};

test("a typed code is claimed at our server, its token stored, and the invitation is in use", async () => {
  const secrets = memorySecrets();
  const fetch = claimFetch(200, { token: TOKEN });
  const conn = createConnection({ secrets, settings: settings(), replay: false, fetch });
  expect(conn.mode()).toBe("none");
  const changes: string[] = [];
  conn.onChange(() => changes.push(conn.mode()));
  expect(await conn.claim("abcd efgh", false)).toEqual({ ok: true });
  const [url, init] = fetch.mock.calls[0]!;
  expect(String(url)).toBe("https://signtype.example/api/invitations/claim");
  expect(JSON.parse(String(init?.body))).toEqual({ code: "ABCD-EFGH" });
  expect(secrets.values.invitationToken).toBe(TOKEN);
  expect(conn.mode()).toBe("invitation");
  expect(conn.host()).not.toBeNull();
  expect(changes).toEqual(["invitation"]);
});

test("each refusal has its own reason, and nothing is stored", async () => {
  for (const [status, body, why] of [
    [404, { error: "invitation_needed" }, "wrong"],
    [410, { error: "code_used" }, "used"],
    [429, { error: "too_many_tries" }, "too_many_tries"],
    [500, { error: "upstream" }, "upstream"],
  ] as const) {
    const secrets = memorySecrets();
    const conn = createConnection({ secrets, settings: settings(), replay: false, fetch: claimFetch(status, body) });
    expect(await conn.claim("ABCD-EFGH", false)).toEqual({ ok: false, why });
    expect(secrets.values.invitationToken).toBeUndefined();
  }
  const offline = createConnection({ secrets: memorySecrets(), settings: settings(), replay: false, fetch: vi.fn(async () => Promise.reject(new TypeError("fetch failed"))) });
  expect(await offline.claim("ABCD-EFGH", false)).toEqual({ ok: false, why: "network" });
});

test("a code that is not a code is refused without asking the server", async () => {
  const fetch = claimFetch(200, { token: TOKEN });
  const conn = createConnection({ secrets: memorySecrets(), settings: settings(), replay: false, fetch });
  expect(await conn.claim("ABCD", false)).toEqual({ ok: false, why: "format" });
  expect(fetch).not.toHaveBeenCalled();
});

test("a different invitation in use is replaced only when the person agreed", async () => {
  const secrets = memorySecrets({ invitationToken: TOKEN });
  const fetch = claimFetch(200, { token: NEW_TOKEN });
  const conn = createConnection({ secrets, settings: settings(), replay: false, fetch });
  expect(await conn.claim("ABCD-EFGH", false)).toEqual({ ok: false, why: "inUse" });
  expect(fetch).not.toHaveBeenCalled();
  expect(secrets.values.invitationToken).toBe(TOKEN);
  expect(await conn.claim("ABCD-EFGH", true)).toEqual({ ok: true });
  expect(secrets.values.invitationToken).toBe(NEW_TOKEN);
});

test("after a delete of the data that left something (nothing is saved until a restart), a claim is refused before the code is used, and a key is not taken", async () => {
  const secrets = memorySecrets();
  let asked = 0;
  const fetch = (async (...args: Parameters<typeof globalThis.fetch>) => {
    asked++;
    return claimFetch(200, { token: TOKEN })(...args);
  }) as typeof globalThis.fetch;
  const conn = createConnection({ secrets, settings: settings(), replay: false, fetch, canSave: () => false });
  expect(await conn.claim("ABCD-EFGH", false)).toEqual({ ok: false, why: "storage" });
  expect(asked).toBe(0);
  expect(conn.saveKey("modelKey", MODEL_KEY)).toBe("storage");
  expect(secrets.values.modelKey).toBeUndefined();
});

test("when the token cannot be stored safely, the claim says so and the app stays as it was", async () => {
  const secrets = memorySecrets();
  secrets.set = () => {
    throw new Error("cannot encrypt");
  };
  const conn = createConnection({ secrets, settings: settings(), replay: false, fetch: claimFetch(200, { token: TOKEN }) });
  expect(await conn.claim("ABCD-EFGH", false)).toEqual({ ok: false, why: "storage" });
  expect(conn.mode()).toBe("none");
});

test("the hosted backend sends the token to our server only, as a Bearer header", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () =>
    new Response(JSON.stringify({ remainingSeconds: 60, avatarAvailable: false, videoMessages: false, practice: true }), { status: 200 }),
  );
  const conn = createConnection({ secrets: memorySecrets({ invitationToken: TOKEN }), settings: settings(), replay: false, fetch });
  expect(await conn.host()!.handle("allowance", [])).toEqual({ ok: true, value: { remainingSeconds: 60, avatarAvailable: false, videoMessages: false, practice: true } });
  const [url, init] = fetch.mock.calls[0]!;
  expect(String(url)).toBe("https://signtype.example/api/me");
  expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer ${TOKEN}`);
});

test("own keys go straight to the direct backend: no allowance and no meter", async () => {
  const fetch = vi.fn();
  const conn = createConnection({
    secrets: memorySecrets({ signSpeakKey: "s8k_sk_made_up_for_tests_000", modelKey: "sk-ant-made-up-for-tests-000" }),
    settings: settings({ mode: "ownKeys" }),
    replay: false,
    fetch,
  });
  expect(conn.mode()).toBe("ownKeys");
  expect(await conn.host()!.handle("allowance", [])).toEqual({ ok: true, value: { remainingSeconds: null, avatarAvailable: false, videoMessages: false } });
  expect(fetch).not.toHaveBeenCalled();
});

test("a correction goes out only on own keys and only while the person has corrections on; never with an invitation", async () => {
  let on = false;
  const c = { segmentId: "seg_1", rating: "bad", correction: "I met Jahn today." };
  const direct = vi.fn(async () => Response.json({ id: "fb_1", object: "feedback", segment_id: "seg_1", created_at: 1 }, { status: 201 }));
  const own = createConnection({
    secrets: memorySecrets({ signSpeakKey: "s8k_sk_made_up_for_tests_000", modelKey: "sk-ant-made-up-for-tests-000" }),
    settings: settings({ mode: "ownKeys" }),
    replay: false,
    fetch: direct as unknown as typeof fetch,
    mayCorrect: () => on,
  });
  await own.host()!.handle("feedback", [c]);
  expect(direct).not.toHaveBeenCalled();
  on = true;
  await own.host()!.handle("feedback", [c]);
  expect(direct).toHaveBeenCalledOnce();
  expect(String((direct.mock.calls[0] as unknown[])[0])).toMatch(/\/feedback$/);

  // With an invitation nothing is posted, whatever the stored setting says.
  const hosted = vi.fn(async () => Response.json({ ok: true }, { status: 202 }));
  const invited = createConnection({ secrets: memorySecrets({ invitationToken: TOKEN }), settings: settings(), replay: false, fetch: hosted as unknown as typeof fetch, mayCorrect: () => true });
  expect(invited.mode()).toBe("invitation");
  await invited.host()!.handle("feedback", [c]);
  expect(hosted).not.toHaveBeenCalled();
});

test("one correction at most for a segment and its text: Check then Type it, or Send again, posts nothing more", async () => {
  const direct = vi.fn(async () => Response.json({ id: "fb_1", object: "feedback", segment_id: "seg_1", created_at: 1 }, { status: 201 }));
  const s = settings({ mode: "ownKeys" });
  const own = createConnection({
    secrets: memorySecrets({ signSpeakKey: SS_KEY, modelKey: MODEL_KEY }),
    settings: s,
    replay: false,
    fetch: direct as unknown as typeof fetch,
    mayCorrect: () => true,
  });
  const c = { segmentId: "seg_1", rating: "bad", correction: "I met Jahn today." };
  await own.host()!.handle("feedback", [c]);
  await own.host()!.handle("feedback", [{ ...c }]);
  expect(direct).toHaveBeenCalledOnce();
  // A new backend (a key saved again) remembers it too.
  own.saveKey("modelKey", "sk-ant-made-up-for-tests-333");
  await own.host()!.handle("feedback", [c]);
  expect(direct).toHaveBeenCalledOnce();
  // Another text for the segment, or another segment, is a new correction.
  await own.host()!.handle("feedback", [{ ...c, correction: "I met Jahn yesterday." }]);
  await own.host()!.handle("feedback", [{ ...c, segmentId: "seg_2" }]);
  expect(direct).toHaveBeenCalledTimes(3);
});

test("replay and none give the page no host", () => {
  expect(createConnection({ secrets: memorySecrets({ invitationToken: TOKEN }), settings: settings(), replay: true }).host()).toBeNull();
  expect(createConnection({ secrets: memorySecrets(), settings: settings(), replay: false }).host()).toBeNull();
});

test("the saved example only in an app run from source that asks for it, or in the e2e run; never in a packaged app", async () => {
  const { replayAllowed } = await import("./connection");
  expect(replayAllowed({ packaged: true, e2e: null, env: { SIGNTYPE_REPLAY: "1" } })).toBe(false);
  expect(replayAllowed({ packaged: false, e2e: null, env: {} })).toBe(false);
  expect(replayAllowed({ packaged: false, e2e: null, env: { SIGNTYPE_REPLAY: "1" } })).toBe(true);
  expect(replayAllowed({ packaged: false, e2e: { replay: true }, env: {} })).toBe(true);
  expect(replayAllowed({ packaged: false, e2e: { replay: false }, env: { SIGNTYPE_REPLAY: "1" } })).toBe(false);
});

/** A made-up safeStorage, as a keychain locked at login: it cannot decrypt until `unlock()`. Never the real one. */
function lockedSafeStorage(): SafeStorageLike & { unlock(): void } {
  let locked = false;
  const seal = (text: string) => Buffer.concat([Buffer.from("ENC1"), Buffer.from(text, "utf8").map((b) => b ^ 0x5a)]);
  return {
    isEncryptionAvailable: () => true,
    encryptString: seal,
    decryptString(data: Buffer) {
      if (locked) throw new Error("cannot decrypt");
      return Buffer.from(data.subarray(4).map((b) => b ^ 0x5a)).toString("utf8");
    },
    unlock: () => void (locked = false),
    // Starts open, so the values can be stored; `lock` below shuts it.
    ...{ lock: () => void (locked = true) },
  } as SafeStorageLike & { unlock(): void; lock(): void };
}

function withLockedSecrets(work: (o: { secrets: Secrets; storage: ReturnType<typeof lockedSafeStorage> & { lock(): void }; file: string }) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), "signtype-connection-"));
  const file = join(dir, "secrets.json");
  const storage = lockedSafeStorage() as ReturnType<typeof lockedSafeStorage> & { lock(): void };
  return work({ secrets: createSecrets({ file, safeStorage: storage }), storage, file }).finally(() => rmSync(dir, { recursive: true, force: true }));
}

test("a stored invitation that cannot be read counts as none: a code can be claimed, and it replaces the unread entry", () =>
  withLockedSecrets(async ({ secrets, storage }) => {
    secrets.set("invitationToken", TOKEN);
    storage.lock();
    const fetch = claimFetch(200, { token: NEW_TOKEN });
    const conn = createConnection({ secrets, settings: settings(), replay: false, fetch });
    expect(conn.mode()).toBe("none");
    expect(conn.replacing()).toBeNull();
    // Kept while unread: a keychain locked at login may open later.
    expect(secrets.has("invitationToken")).toBe(true);
    expect(await conn.claim("ABCD-EFGH", false)).toEqual({ ok: true });
    // This fake fails every decrypt while locked, the new value too; opened, the new token is the one stored.
    storage.unlock();
    expect(secrets.get("invitationToken")).toBe(NEW_TOKEN);
    conn.recheck();
    expect(conn.mode()).toBe("invitation");
  }));

test("an unread invitation falls back to own keys, and is looked at again at the next open once it can be read", () =>
  withLockedSecrets(async ({ secrets, storage }) => {
    secrets.set("invitationToken", TOKEN);
    storage.lock();
    const conn = createConnection({ secrets, settings: settings(), replay: false, fetch: vi.fn() });
    expect(conn.mode()).toBe("none");
    // Nothing else stored: still none at the next open, and the entry is not removed.
    conn.recheck();
    expect(conn.mode()).toBe("none");
    expect(secrets.has("invitationToken")).toBe(true);
    const changes: string[] = [];
    conn.onChange(() => changes.push(conn.mode()));
    storage.unlock();
    conn.recheck();
    expect(conn.mode()).toBe("invitation");
    expect(changes).toEqual(["invitation"]);
    // Nothing changed: nobody is told.
    conn.recheck();
    expect(changes).toEqual(["invitation"]);
  }));

test("own keys are the fallback when the invitation cannot be read", () =>
  withLockedSecrets(async ({ secrets, storage }) => {
    secrets.set("signSpeakKey", "s8k_sk_made_up_for_tests_000");
    secrets.set("modelKey", "sk-ant-made-up-for-tests-000");
    secrets.set("invitationToken", TOKEN);
    const sealed = secrets.get("invitationToken");
    expect(sealed).toBe(TOKEN);
    // Only the token is unreadable: a fake that refuses that one value.
    const real = storage.decryptString.bind(storage);
    storage.decryptString = (data) => {
      const value = real(data);
      if (value === TOKEN) throw new Error("cannot decrypt");
      return value;
    };
    const conn = createConnection({ secrets, settings: settings(), replay: false, fetch: vi.fn() });
    expect(conn.mode()).toBe("ownKeys");
  }));

test("an invitation our server refused or that is used up gives way to a new code with no question", async () => {
  for (const [path, status, body] of [
    ["/api/takes/translate", 401, { error: "invitation_needed" }],
    ["/api/takes/translate", 402, { error: "allowance_spent" }],
    ["/api/me", 401, { error: "invitation_needed" }],
  ] as const) {
    const secrets = memorySecrets({ invitationToken: TOKEN });
    const fetch = vi.fn<typeof globalThis.fetch>(async (url) => {
      const u = String(url);
      if (u.endsWith("/api/invitations/claim")) return Response.json({ token: NEW_TOKEN });
      if (u.endsWith(path)) return Response.json(body, { status });
      return Response.json({ remainingSeconds: 0, avatarAvailable: false, videoMessages: false });
    });
    const conn = createConnection({ secrets, settings: settings(), replay: false, fetch });
    expect(conn.replacing()).toBe("invitation");
    const reply =
      path === "/api/me"
        ? await conn.host()!.handle("allowance", [])
        : await conn.host()!.handle("translate", [{ id: "t1", mimeType: "video/mp4", durationMs: 1000, bytes: new Uint8Array(8) }, { hint: "" }]);
    expect(reply).toMatchObject({ ok: false, code: body.error });
    expect(conn.replacing()).toBeNull();
    // Kept until a new code is accepted.
    expect(secrets.values.invitationToken).toBe(TOKEN);
    expect(await conn.claim("ABCD-EFGH", false)).toEqual({ ok: true });
    expect(secrets.values.invitationToken).toBe(NEW_TOKEN);
    expect(conn.replacing()).toBe("invitation");
  }
});

test("an allowance with no time left counts as used up", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ remainingSeconds: 0, avatarAvailable: false, videoMessages: false }));
  const conn = createConnection({ secrets: memorySecrets({ invitationToken: TOKEN }), settings: settings(), replay: false, fetch });
  await conn.host()!.handle("allowance", []);
  expect(conn.replacing()).toBeNull();
});

test("a code while on own keys is refused until the person agrees; then the keys stay in use, and the invitation is added", async () => {
  const secrets = memorySecrets({ signSpeakKey: "s8k_sk_made_up_for_tests_000", modelKey: "sk-ant-made-up-for-tests-000" });
  const fetch = claimFetch(200, { token: TOKEN });
  const conn = createConnection({ secrets, settings: settings({ mode: "ownKeys" }), replay: false, fetch });
  expect(conn.replacing()).toBe("ownKeys");
  expect(await conn.claim("ABCD-EFGH", false)).toEqual({ ok: false, why: "inUse" });
  expect(fetch).not.toHaveBeenCalled();
  expect(await conn.claim("ABCD-EFGH", true)).toEqual({ ok: true });
  expect(conn.mode()).toBe("ownKeys");
  expect(conn.status()).toMatchObject({ mode: "ownKeys", chosen: "ownKeys", invitation: true });
});

test("busy only while a backend has something under way", async () => {
  let answer: (r: Response) => void = () => {};
  const fetch = vi.fn<typeof globalThis.fetch>(() => new Promise<Response>((resolve) => (answer = resolve)));
  const conn = createConnection({ secrets: memorySecrets({ invitationToken: TOKEN }), settings: settings(), replay: false, fetch });
  expect(conn.busy()).toBe(false);
  const reply = conn.host()!.handle("allowance", []);
  expect(conn.busy()).toBe(true);
  answer(Response.json({ remainingSeconds: 60, avatarAvailable: false, videoMessages: false }));
  await reply;
  await conn.settled();
  expect(conn.busy()).toBe(false);
});

test("each answer sets the truth both ways: time added after used up, or a refusal that later turns good, gives the invitation back", async () => {
  let me: Response = Response.json({ remainingSeconds: 0, avatarAvailable: false, videoMessages: false });
  const fetch = vi.fn<typeof globalThis.fetch>(async () => me.clone());
  const conn = createConnection({ secrets: memorySecrets({ invitationToken: TOKEN }), settings: settings(), replay: false, fetch });
  await conn.host()!.handle("allowance", []);
  expect(conn.ended()).toBe("spent");
  expect(conn.replacing()).toBeNull();
  me = Response.json({ remainingSeconds: 120, avatarAvailable: false, videoMessages: false });
  await conn.host()!.handle("allowance", []);
  expect(conn.ended()).toBeNull();
  expect(conn.replacing()).toBe("invitation");
  me = Response.json({ error: "invitation_needed" }, { status: 401 });
  await conn.host()!.handle("allowance", []);
  expect(conn.ended()).toBe("ended");
  // Anything else says nothing either way.
  me = Response.json({ error: "upstream" }, { status: 500 });
  await conn.host()!.handle("allowance", []);
  expect(conn.ended()).toBe("ended");
  me = Response.json({ remainingSeconds: 30, avatarAvailable: false, videoMessages: false });
  await conn.host()!.handle("allowance", []);
  expect(conn.ended()).toBeNull();
});

const SS_KEY = "s8k_sk_made_up_for_tests_111";
const MODEL_KEY = "sk-ant-made-up-for-tests-111";

test("own keys saved from settings are used at once when nothing else is in use, and the pages are told", () => {
  const secrets = memorySecrets();
  const conn = createConnection({ secrets, settings: settings(), replay: false, fetch: vi.fn() });
  const changes: string[] = [];
  conn.onChange(() => changes.push(conn.mode()));
  // The Sign-Speak key alone is enough to translate with.
  expect(conn.saveKey("signSpeakKey", ` ${SS_KEY} `)).toBe("saved");
  expect(conn.mode()).toBe("ownKeys");
  expect(changes.at(-1)).toBe("ownKeys");
  expect(conn.saveKey("modelKey", MODEL_KEY)).toBe("saved");
  expect(secrets.values).toEqual({ signSpeakKey: SS_KEY, modelKey: MODEL_KEY });
  expect(conn.mode()).toBe("ownKeys");
  expect(conn.status()).toMatchObject({ mode: "ownKeys", keys: { signSpeakKey: true, modelKey: true }, invitation: false });
  // Removing the model key leaves the Sign-Speak key translating; removing that leaves nothing to translate with.
  expect(conn.saveKey("modelKey", null)).toBe("removed");
  expect(conn.mode()).toBe("ownKeys");
  expect(conn.saveKey("signSpeakKey", null)).toBe("removed");
  expect(conn.mode()).toBe("none");
});

test("a key is looked at before it is kept: blank, with a space inside, or too long is refused and nothing is stored", () => {
  const secrets = memorySecrets();
  const conn = createConnection({ secrets, settings: settings(), replay: false, fetch: vi.fn() });
  for (const bad of ["", "   ", "s8k sk made up", "x".repeat(600), "abc\u0000def"]) expect(conn.saveKey("signSpeakKey", bad)).toBe("refused");
  expect(secrets.values).toEqual({});
});

test("a key the system cannot keep safely is not saved, and nothing is written", () => {
  const conn = createConnection({
    secrets: { get: () => null, has: () => false, set: () => { throw new Error("cannot encrypt"); } },
    settings: settings(),
    replay: false,
    fetch: vi.fn(),
  });
  expect(conn.saveKey("modelKey", MODEL_KEY)).toBe("storage");
});

test("who pays: one way is in use at a time, and switching is one step, only to a way that is there", () => {
  const s = settings();
  const conn = createConnection({ secrets: memorySecrets({ invitationToken: TOKEN, signSpeakKey: SS_KEY, modelKey: MODEL_KEY }), settings: s, replay: false, fetch: vi.fn() });
  expect(conn.mode()).toBe("invitation");
  expect(conn.useMode("ownKeys")).toBe(true);
  expect(conn.mode()).toBe("ownKeys");
  expect(s.load().mode).toBe("ownKeys");
  expect(conn.useMode("invitation")).toBe(true);
  expect(conn.mode()).toBe("invitation");
  // Without a Sign-Speak key there is nothing to switch to; a model key alone is not a way to translate.
  const alone = createConnection({ secrets: memorySecrets({ invitationToken: TOKEN, modelKey: MODEL_KEY }), settings: settings(), replay: false, fetch: vi.fn() });
  expect(alone.useMode("ownKeys")).toBe(false);
  expect(alone.mode()).toBe("invitation");
  // The Sign-Speak key alone is.
  const one = createConnection({ secrets: memorySecrets({ invitationToken: TOKEN, signSpeakKey: SS_KEY }), settings: settings(), replay: false, fetch: vi.fn() });
  expect(one.useMode("ownKeys")).toBe(true);
  expect(one.mode()).toBe("ownKeys");
});

test("the last known allowance is kept for the menu and settings, and each answer that changes it is told", async () => {
  let me = Response.json({ remainingSeconds: 102, avatarAvailable: false, videoMessages: false });
  const fetch = vi.fn<typeof globalThis.fetch>(async () => me.clone());
  const conn = createConnection({ secrets: memorySecrets({ invitationToken: TOKEN }), settings: settings(), replay: false, fetch });
  const told: (number | null)[] = [];
  conn.onStatus(() => told.push(conn.status().remainingSeconds));
  expect(conn.status().remainingSeconds).toBeNull();
  await conn.readAllowance();
  expect(conn.status()).toMatchObject({ mode: "invitation", invitation: true, remainingSeconds: 102, ended: null });
  // A read the page asked for counts too.
  me = Response.json({ remainingSeconds: 40, avatarAvailable: false, videoMessages: false });
  await conn.host()!.handle("allowance", []);
  expect(told).toEqual([102, 40]);
  // Not at all while it is known to have ended: the dead token is sent only at the person's tap.
  me = Response.json({ error: "invitation_needed" }, { status: 401 });
  await conn.host()!.handle("allowance", []);
  const calls = fetch.mock.calls.length;
  await conn.readAllowance();
  expect(fetch.mock.calls.length).toBe(calls);
});

test("a key saved while the invitation is in use hangs up nothing and forgets nothing; the pages are still told", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ remainingSeconds: 102, avatarAvailable: false, videoMessages: false }));
  const conn = createConnection({ secrets: memorySecrets({ invitationToken: TOKEN }), settings: settings(), replay: false, fetch });
  await conn.readAllowance();
  const host = conn.host()!;
  const hangUp = vi.spyOn(host, "hangUpAll");
  const changes: string[] = [];
  const told: boolean[] = [];
  conn.onChange(() => changes.push(conn.mode()));
  conn.onStatus(() => told.push(conn.status().keys.signSpeakKey));
  expect(conn.saveKey("signSpeakKey", SS_KEY)).toBe("saved");
  expect(conn.saveKey("modelKey", MODEL_KEY)).toBe("saved");
  expect(conn.host()).toBe(host);
  expect(hangUp).not.toHaveBeenCalled();
  expect(conn.status()).toMatchObject({ mode: "invitation", remainingSeconds: 102, keys: { signSpeakKey: true, modelKey: true } });
  expect(changes).toEqual([]);
  expect(told).toEqual([true, true]);
  // Choosing the way already in use changes nothing either.
  expect(conn.useMode("invitation")).toBe(true);
  expect(conn.host()).toBe(host);
  expect(conn.status().remainingSeconds).toBe(102);
  // Choosing the other way does.
  expect(conn.useMode("ownKeys")).toBe(true);
  expect(conn.mode()).toBe("ownKeys");
  expect(changes).toEqual(["ownKeys"]);
});

test("a key in use changed while own keys translate: the backend is made again with it", () => {
  const conn = createConnection({ secrets: memorySecrets({ signSpeakKey: SS_KEY, modelKey: MODEL_KEY }), settings: settings({ mode: "ownKeys" }), replay: false, fetch: vi.fn() });
  const host = conn.host();
  expect(conn.saveKey("modelKey", "sk-ant-made-up-for-tests-222")).toBe("saved");
  expect(conn.host()).not.toBe(host);
  expect(conn.mode()).toBe("ownKeys");
});

test("with an invitation, a video message's clips go by the PUT it was given, and the message is handed on; the page gets the link only", async () => {
  const MESSAGE = "00000000-0000-4000-8000-000000000001";
  const fetch = vi.fn<typeof globalThis.fetch>(async (url) =>
    String(url).endsWith("/api/messages")
      ? new Response(JSON.stringify({ id: MESSAGE, url: "https://signtype.example/m/AAAAAAAAAAAAAAAAAAAAAA", uploads: ["https://upload.example/1"] }), { status: 201 })
      : new Response("{}", { status: 404 }),
  );
  const put = vi.fn(async () => "ok" as const);
  const onVideoMade = vi.fn();
  const conn = createConnection({ secrets: memorySecrets({ invitationToken: TOKEN }), settings: settings(), replay: false, fetch, put, onVideoMade });
  const reply = await conn.host()!.handle("createVideoMessage", [
    { english: "Hi.", takes: [{ id: "t1", mimeType: "video/webm", durationMs: 2000, bytes: new Uint8Array([1, 2]), phrases: [] }] },
  ]);
  expect(reply).toEqual({ ok: true, value: { id: MESSAGE, url: "https://signtype.example/m/AAAAAAAAAAAAAAAAAAAAAA", audioUrl: null } });
  const [, init] = fetch.mock.calls[0]!;
  expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer ${TOKEN}`);
  const [made, english] = onVideoMade.mock.calls[0]!;
  expect(english).toBe("Hi.");
  expect(await made.uploads.done).toBe(true);
  expect(put).toHaveBeenCalledWith("https://upload.example/1", expect.any(Blob), expect.any(Function), expect.any(AbortSignal));
});

test("own keys with no invitation offer no video message", async () => {
  const conn = createConnection({ secrets: memorySecrets({ signSpeakKey: "k1", modelKey: "k2" }), settings: settings({ mode: "ownKeys" }), replay: false, onVideoMade: () => {} });
  expect(conn.mode()).toBe("ownKeys");
  await expect(conn.host()!.handle("createVideoMessage", [{ english: "Hi.", takes: [{ id: "t1", mimeType: "video/webm", durationMs: 2000, bytes: new Uint8Array([1]), phrases: [] }] }])).rejects.toThrow();
});

/** Sign-Speak and our server, made up, on one fetch: each request recorded by host and path. */
function servicesAndServer(o: { videoMessages?: boolean; remainingSeconds?: number } = {}) {
  let remaining = o.remainingSeconds ?? 0;
  /** While set, a hang-up is answered only when it is let go: our server still holds the clip's seconds until then. */
  let hangUpHeld: Promise<void> | null = null;
  /** While set, our server answers a hang-up with a failure. */
  let hangUpFails = false;
  /** While set, a read of the time left is answered only when it is let go, with what is left then. */
  let readHeld: Promise<void> | null = null;
  const seen: { host: string; method: string; path: string; auth: string | null }[] = [];
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    seen.push({ host: url.host, method: init?.method ?? "GET", path: url.pathname, auth: headers.get("authorization") ?? headers.get("x-api-key") });
    const at = `${init?.method ?? "GET"} ${url.pathname}`;
    if (url.host === "api.sign-speak.com") {
      if (at === "POST /v1/sign/translations") return Response.json({ id: "slrtx_1", status: "completed", segments: [{ id: "seg_1", text: "I can meet Friday.", start: 0.4, end: 2.2 }], confidence: 0.91, usage: { input_seconds: 4 } });
      if (at === "POST /v1/realtime/client_secrets") return Response.json({ client_secret: { value: "cs_made_up" }, ice_servers: [] });
    }
    if (url.host === "api.anthropic.com" && at === "POST /v1/messages") {
      return Response.json({ id: "msg_1", type: "message", role: "assistant", model: "m", content: [{ type: "text", text: "I can meet on Friday." }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } });
    }
    if (url.host === "signtype.example") {
      if (at === "POST /api/live") return Response.json({ live: { liveId: LIVE_ID, iceServers: [] } });
      if (at === `POST /api/live/${LIVE_ID}/call`) {
        if (hangUpHeld && String(init?.body ?? "").includes("hangUp")) await hangUpHeld;
        if (hangUpFails && String(init?.body ?? "").includes("hangUp")) return Response.json({ error: "upstream" }, { status: 502 });
        return Response.json({});
      }
      if (at === "POST /api/takes/translate" && remaining <= 0) return Response.json({ error: "allowance_spent" }, { status: 402 });
      if (at === "POST /api/takes/translate") return Response.json({ takeId: TAKE.id, phrases: [{ id: "p1", text: "I can meet Friday.", startMs: 0, endMs: 900 }], raw: "I can meet Friday.", confidence: 0.9, remainingSeconds: remaining });
      if (at === "POST /api/live/settle") return Response.json({ ok: true, remainingSeconds: remaining });
      if (at === "POST /api/shape") return Response.json({ english: "I can meet on Friday, invitation.", doubtful: [], markersLost: false, keptAsTranslated: false });
      if (at === "POST /api/invitations/claim") return Response.json({ token: TOKEN });
      if (at === "GET /api/me" && readHeld) await readHeld;
      if (at === "GET /api/me") return Response.json({ remainingSeconds: remaining, avatarAvailable: false, videoMessages: o.videoMessages ?? false, practice: false });
    }
    return new Response("{}", { status: 404 });
  });
  const ours = () => seen.filter((s) => s.host === "signtype.example").map((s) => `${s.method} ${s.path}`);
  /** Holds every hang-up until the returned function is called. */
  const holdHangUps = () => {
    let letGo!: () => void;
    hangUpHeld = new Promise<void>((r) => (letGo = r));
    return () => {
      hangUpHeld = null;
      letGo();
    };
  };
  /** Holds every read of the time left until the returned function is called. */
  const holdReads = () => {
    let letGo!: () => void;
    readHeld = new Promise<void>((r) => (letGo = r));
    return () => {
      readHeld = null;
      letGo();
    };
  };
  return { fetch, seen, ours, setRemaining: (n: number) => void (remaining = n), holdHangUps, holdReads, failHangUps: () => void (hangUpFails = true) };
}

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
/** What the panel's cap comes from: the time left kept from reads made with nothing of the invitation's open. */
const timeLeft = (conn: ReturnType<typeof createConnection>) => conn.status().remainingSeconds;

const LIVE_ID = "7b0c3f9e-2d41-4c8a-9e5f-1a2b3c4d5e6f";
const TAKE = { id: "3f1e7a52-8d1b-4c3a-9a0e-0b5c2f9d4e11", mimeType: "video/mp4", durationMs: 4000, bytes: (() => {
  // An MP4 with a picture in it: an ftyp box, then an mdat box that runs to the end.
  const bytes = new Uint8Array(64);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 16);
  bytes.set([0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d], 4);
  view.setUint32(16, 48);
  bytes.set([0x6d, 0x64, 0x61, 0x74], 20);
  return bytes;
})() };
const SHAPE = { phrases: [{ id: "seg_1", text: "I can meet Friday.", startMs: 400, endMs: 2200 }], confidence: 0.91, drafts: [], preset: "message", names: [] };

test("with a Sign-Speak key and no model key, a take is translated on that key and the English comes as translated", async () => {
  const services = servicesAndServer();
  const conn = createConnection({ secrets: memorySecrets({ signSpeakKey: SS_KEY }), settings: settings({ mode: "ownKeys" }), replay: false, fetch: services.fetch });
  expect(conn.mode()).toBe("ownKeys");
  const host = conn.host()!;
  expect(await host.handle("translate", [TAKE, { hint: "" }])).toMatchObject({ ok: true, value: { raw: "I can meet Friday." } });
  expect(services.seen.find((s) => s.path === "/v1/sign/translations")!.auth).toBe(`Bearer ${SS_KEY}`);
  expect(await host.handle("shape", [SHAPE])).toEqual({ ok: true, value: { english: "I can meet Friday.", doubtful: [], markersLost: false, keptAsTranslated: false, untidied: true } });
  expect(services.seen.map((s) => s.host)).toEqual(["api.sign-speak.com"]);
});

test("with a Sign-Speak key and an invitation, Sign-Speak is called on the person's key and the clean-up goes through the invitation", async () => {
  const services = servicesAndServer({ videoMessages: true });
  const conn = createConnection({ secrets: memorySecrets({ signSpeakKey: SS_KEY, invitationToken: TOKEN }), settings: settings({ mode: "ownKeys" }), replay: false, fetch: services.fetch, onVideoMade: () => {} });
  expect(conn.mode()).toBe("ownKeys");
  const host = conn.host()!;
  await host.handle("translate", [TAKE, { hint: "" }]);
  await host.handle("openLive", [{ takeId: TAKE.id }]);
  expect(await host.handle("shape", [SHAPE])).toMatchObject({ ok: true, value: { english: "I can meet on Friday, invitation." } });
  // The invitation's seconds are not shown: none are counted down. Video messages still go through it.
  expect(await host.handle("allowance", [])).toEqual({ ok: true, value: { remainingSeconds: null, avatarAvailable: false, videoMessages: true } });
  // Our credit is never spent: no take and no live grant are asked of our server.
  expect(services.ours()).toEqual(["POST /api/shape", "GET /api/me"]);
  for (const s of services.seen.filter((x) => x.host === "api.sign-speak.com")) expect(s.auth).toBe(`Bearer ${SS_KEY}`);
  expect(services.seen.find((s) => s.path === "/api/shape")!.auth).toBe(`Bearer ${TOKEN}`);
  await conn.hangUpAll();
});

test("with both of a person's keys, nothing on the way from signing to English is asked of our server", async () => {
  const services = servicesAndServer();
  const conn = createConnection({ secrets: memorySecrets({ signSpeakKey: SS_KEY, modelKey: MODEL_KEY, invitationToken: TOKEN }), settings: settings({ mode: "ownKeys" }), replay: false, fetch: services.fetch });
  const host = conn.host()!;
  await host.handle("translate", [TAKE, { hint: "" }]);
  await host.handle("openLive", [{ takeId: TAKE.id }]);
  expect(await host.handle("shape", [SHAPE])).toMatchObject({ ok: true, value: { english: "I can meet on Friday.", keptAsTranslated: false } });
  expect(services.ours()).toEqual([]);
  await conn.hangUpAll();
});

/** A take, a live session and a clean-up, as the panel asks for them: what our server is asked is then in `ours()`. */
async function signOnce(host: BackendHost) {
  expect(await host.handle("translate", [TAKE, { hint: "" }])).toMatchObject({ ok: true, value: { raw: "I can meet Friday." } });
  expect(await host.handle("openLive", [{ takeId: TAKE.id }])).toMatchObject({ ok: true });
  return host.handle("shape", [SHAPE]);
}
/** Our server is never asked for a take or a live grant: no /api/takes and no /api/live at all. */
const noCreditAsked = (ours: string[]) => expect(ours.filter((p) => /\/api\/(takes|live)(\/|$)/.test(p.split(" ")[1]!))).toEqual([]);

test("key, then an invitation claimed: the key stays in use, and the invitation tidies the English and makes video messages", async () => {
  const services = servicesAndServer({ videoMessages: true });
  const s = settings();
  const conn = createConnection({ secrets: memorySecrets({ signSpeakKey: SS_KEY }), settings: s, replay: false, fetch: services.fetch, onVideoMade: () => {} });
  expect(conn.mode()).toBe("ownKeys");
  // A link asks first, saying the key stays in use.
  expect(conn.replacing()).toBe("ownKeys");
  expect(await conn.claim("abcd efgh", true)).toEqual({ ok: true });
  expect(conn.mode()).toBe("ownKeys");
  expect(s.load().mode).toBe("ownKeys");
  expect(await signOnce(conn.host()!)).toMatchObject({ ok: true, value: { english: "I can meet on Friday, invitation." } });
  // The invitation has no seconds, and it still makes video messages.
  expect(await conn.host()!.handle("allowance", [])).toMatchObject({ ok: true, value: { remainingSeconds: null, videoMessages: true } });
  expect(services.ours()).toEqual(["POST /api/invitations/claim", "POST /api/shape", "GET /api/me"]);
  noCreditAsked(services.ours());
  for (const x of services.seen.filter((x) => x.host === "api.sign-speak.com")) expect(x.auth).toBe(`Bearer ${SS_KEY}`);
  await conn.hangUpAll();
});

test("an invitation with no seconds, then a key saved: the key takes over at once, and the invitation still tidies the English", async () => {
  const services = servicesAndServer({ videoMessages: true });
  const conn = createConnection({ secrets: memorySecrets(), settings: settings(), replay: false, fetch: services.fetch, onVideoMade: () => {} });
  expect(await conn.claim("abcd efgh", false)).toEqual({ ok: true });
  expect(conn.mode()).toBe("invitation");
  await conn.readAllowance();
  // With no key, the spent box shows (the panel's): nothing else can translate.
  expect(conn.ended()).toBe("spent");
  expect(conn.mode()).toBe("invitation");
  const changes: string[] = [];
  conn.onChange(() => changes.push(conn.mode()));
  expect(conn.saveKey("signSpeakKey", SS_KEY)).toBe("saved");
  expect(conn.mode()).toBe("ownKeys");
  expect(changes).toEqual(["ownKeys"]);
  expect(conn.ended()).toBeNull();
  expect(await signOnce(conn.host()!)).toMatchObject({ ok: true, value: { english: "I can meet on Friday, invitation." } });
  expect(await conn.host()!.handle("allowance", [])).toMatchObject({ ok: true, value: { videoMessages: true } });
  expect(services.ours()).toEqual(["POST /api/invitations/claim", "GET /api/me", "POST /api/shape", "GET /api/me"]);
  noCreditAsked(services.ours());
  await conn.hangUpAll();
});

test("an invitation chosen over a saved key is kept while it has seconds; once they are used up, the key takes over by itself", async () => {
  const services = servicesAndServer({ remainingSeconds: 90 });
  const s = settings({ mode: "invitation" });
  const conn = createConnection({ secrets: memorySecrets({ invitationToken: TOKEN, signSpeakKey: SS_KEY }), settings: s, replay: false, fetch: services.fetch });
  expect(conn.mode()).toBe("invitation");
  await conn.readAllowance();
  expect(conn.mode()).toBe("invitation");
  const changes: string[] = [];
  conn.onChange(() => changes.push(conn.mode()));
  services.setRemaining(0);
  // The page's own read: its answer reaches the page before the change does.
  expect(await conn.host()!.handle("allowance", [])).toMatchObject({ ok: true, value: { remainingSeconds: 0 } });
  expect(changes).toEqual([]);
  await new Promise((r) => setTimeout(r, 0));
  expect(changes).toEqual(["ownKeys"]);
  expect(conn.mode()).toBe("ownKeys");
  // The person's choice is not changed: it was the invitation.
  expect(s.load().mode).toBe("invitation");
  // Looked at again at the next open, it stays on the key.
  conn.recheck();
  expect(conn.mode()).toBe("ownKeys");
  const before = services.ours().length;
  expect(await signOnce(conn.host()!)).toMatchObject({ ok: true, value: { english: "I can meet on Friday, invitation." } });
  noCreditAsked(services.ours().slice(before));
  // A new code is not asked about (the one replaced was used up), and with time on it, it is the person's choice again.
  expect(conn.replacing()).toBeNull();
  services.setRemaining(300);
  expect(await conn.claim("abcd efgh", false)).toEqual({ ok: true });
  expect(conn.mode()).toBe("invitation");
  await conn.hangUpAll();
});

test("a time-left read of 0 while a live clip holds the invitation's seconds is not used up: the mode stays and the call is not hung up", async () => {
  const services = servicesAndServer({ remainingSeconds: 20 });
  const conn = createConnection({ secrets: memorySecrets({ invitationToken: TOKEN, signSpeakKey: SS_KEY }), settings: settings({ mode: "invitation" }), replay: false, fetch: services.fetch });
  await conn.readAllowance();
  expect(conn.mode()).toBe("invitation");
  const host = conn.host()!;
  const changes: string[] = [];
  conn.onChange(() => changes.push(conn.mode()));
  // A live clip: its grant holds all 20 seconds, so our server says 0 until it settles.
  expect(await host.handle("openLive", [{ takeId: TAKE.id }])).toMatchObject({ ok: true, value: { liveId: LIVE_ID } });
  services.setRemaining(0);
  // The tray menu's read and settings' read, and the page's own, in the middle of the clip.
  await conn.readAllowance();
  expect(await host.handle("allowance", [])).toMatchObject({ ok: true, value: { remainingSeconds: 0 } });
  await new Promise((r) => setTimeout(r, 0));
  expect(conn.mode()).toBe("invitation");
  expect(conn.host()).toBe(host);
  expect(changes).toEqual([]);
  expect(conn.status()).toMatchObject({ mode: "invitation", ended: null });
  // Not hung up, and nothing on the key.
  expect(services.ours()).not.toContain(`POST /api/live/${LIVE_ID}/call`);
  expect(services.seen.filter((x) => x.host === "api.sign-speak.com")).toEqual([]);
  // The clip settles (here its seconds come back) and the call is hung up: a read after that says 20, and the mode stays.
  services.setRemaining(20);
  expect(await host.handle("liveCall", [LIVE_ID, { hangUp: true }])).toMatchObject({ ok: true });
  expect(await host.handle("allowance", [])).toMatchObject({ ok: true, value: { remainingSeconds: 20 } });
  expect(conn.mode()).toBe("invitation");
  // With nothing open or under way, a read of 0 is the invitation used up: then the key takes over.
  services.setRemaining(0);
  await conn.readAllowance();
  await new Promise((r) => setTimeout(r, 0));
  expect(conn.mode()).toBe("ownKeys");
  await conn.hangUpAll();
});

test("a refusal from our server counts as used up even with a clip under way", async () => {
  const services = servicesAndServer({ remainingSeconds: 20 });
  const conn = createConnection({ secrets: memorySecrets({ invitationToken: TOKEN, signSpeakKey: SS_KEY }), settings: settings({ mode: "invitation" }), replay: false, fetch: services.fetch });
  await conn.readAllowance();
  await conn.host()!.handle("openLive", [{ takeId: TAKE.id }]);
  services.setRemaining(0);
  // Our server refuses the recording: its own word, not a read of what is left.
  expect(await conn.host()!.handle("translate", [TAKE, { hint: "" }])).toMatchObject({ ok: false, code: "allowance_spent" });
  await new Promise((r) => setTimeout(r, 0));
  expect(conn.mode()).toBe("ownKeys");
  await conn.hangUpAll();
});

test("a claim while the keychain is locked keeps a saved own-keys choice", async () => {
  const stored = memorySecrets({ signSpeakKey: SS_KEY });
  let locked = true;
  const secrets: Secrets = { has: (k) => stored.has(k), get: (k) => (locked && k === "signSpeakKey" ? null : stored.get(k)), set: (k, v) => stored.set(k, v) };
  for (const chosen of ["ownKeys", "invitation"] as const) {
    locked = true;
    stored.set("invitationToken", null);
    const s = settings({ mode: chosen });
    const conn = createConnection({ secrets, settings: s, replay: false, fetch: claimFetch(200, { token: TOKEN }) });
    // The key cannot be read: nothing to translate with until the keychain opens.
    expect(conn.mode()).toBe("none");
    expect(await conn.claim("ABCD-EFGH", false)).toEqual({ ok: true });
    // The key was the way in use (chosen, or the only one there): the claim does not turn it off.
    expect(s.load().mode).toBe("ownKeys");
    // While the key cannot be read, the new invitation is what translates: the person is not left with nothing.
    expect(conn.mode(), chosen).toBe("invitation");
    locked = false;
    conn.recheck();
    expect(conn.mode()).toBe("ownKeys");
  }
});

test("an invitation our server refused, with a key saved: the key takes over, and nothing more is asked of the refused invitation", async () => {
  const services = servicesAndServer();
  const refused = vi.fn<typeof globalThis.fetch>(async (input, init) =>
    new URL(String(input)).host === "signtype.example" ? Response.json({ error: "invitation_needed" }, { status: 401 }) : services.fetch(input, init),
  );
  const conn = createConnection({ secrets: memorySecrets({ invitationToken: TOKEN, signSpeakKey: SS_KEY }), settings: settings(), replay: false, fetch: refused });
  await conn.readAllowance();
  await new Promise((r) => setTimeout(r, 0));
  expect(conn.mode()).toBe("ownKeys");
  const calls = refused.mock.calls.length;
  expect(await signOnce(conn.host()!)).toMatchObject({ ok: true, value: { english: "I can meet Friday.", untidied: true } });
  expect(refused.mock.calls.slice(calls).map(([u]) => new URL(String(u)).host)).not.toContain("signtype.example");
  await conn.hangUpAll();
});

test("the invitation's video messages are listed and deleted with its token, in either mode; with no invitation there are none", async () => {
  const MESSAGE = "00000000-0000-4000-8000-000000000001";
  const row = { id: MESSAGE, url: "https://signtype.example/m/AAAAAAAAAAAAAAAAAAAAAA", createdAt: "2026-12-16T15:00:00.000Z", start: "Hi.", state: "ready" };
  const fetch = vi.fn<typeof globalThis.fetch>(async (_url, init) =>
    init?.method === "DELETE" ? new Response(JSON.stringify({ videoRemoved: true }), { status: 200 }) : new Response(JSON.stringify({ messages: [row] }), { status: 200 }),
  );
  const secrets = memorySecrets({ invitationToken: TOKEN, signSpeakKey: "k1", modelKey: "k2" });
  const conn = createConnection({ secrets, settings: settings({ mode: "ownKeys" }), replay: false, fetch });
  expect(conn.mode()).toBe("ownKeys");
  const access = conn.videoMessages()!;
  expect(await access.list()).toEqual([{ ...row, spoken: null }]);
  expect(await access.remove(MESSAGE)).toEqual({ videoRemoved: true });
  const [listUrl, listInit] = fetch.mock.calls[0]!;
  const [deleteUrl, deleteInit] = fetch.mock.calls[1]!;
  expect(String(listUrl)).toBe("https://signtype.example/api/messages");
  expect(String(deleteUrl)).toBe(`https://signtype.example/api/messages/${MESSAGE}`);
  for (const init of [listInit, deleteInit]) expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer ${TOKEN}`);
  expect(createConnection({ secrets: memorySecrets(), settings: settings(), replay: false, fetch }).videoMessages()).toBeNull();
});

test("voicemails go through our server with the invitation's token: offered as its allowance says, sent with the two numbers only", async () => {
  const MESSAGE = "00000000-0000-4000-8000-000000000001";
  const VM = "11111111-2222-4333-8444-555555555555";
  let me: Response = new Response(JSON.stringify({ remainingSeconds: 60, avatarAvailable: false, videoMessages: true, voicemail: true }), { status: 200 });
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    const path = new URL(String(url)).pathname + new URL(String(url)).search;
    if (path === "/api/me") return me.clone();
    if (path === `/api/messages/${MESSAGE}/voicemail` && init?.method === "POST") return new Response(JSON.stringify({ ok: true, id: VM, status: "sending", reason: null, callerId: "account" }), { status: 200 });
    if (path === `/api/messages/${MESSAGE}/voicemail?voicemail=${VM}`) return new Response(JSON.stringify({ status: "delivered", reason: null }), { status: 200 });
    return new Response("{}", { status: 404 });
  });
  const conn = createConnection({ secrets: memorySecrets({ invitationToken: TOKEN }), settings: settings(), replay: false, fetch });
  const voicemail = conn.videoMessages()!.voicemail!;
  expect(await voicemail.offered()).toBe(true);
  expect(await voicemail.leave(MESSAGE, { phone: "416 555 0142", videophone: "212 555 0134" })).toEqual({ ok: true, id: VM, status: "sending", reason: null, callerId: "account" });
  const sent = fetch.mock.calls.find(([, init]) => init?.method === "POST")!;
  expect(JSON.parse(String(sent[1]!.body))).toEqual({ phone: "416 555 0142", videophone: "212 555 0134" });
  expect(new Headers(sent[1]!.headers).get("Authorization")).toBe(`Bearer ${TOKEN}`);
  expect(await voicemail.status(MESSAGE, VM)).toEqual({ status: "delivered", reason: null });
  // Not offered: the field absent (an older server, or the switch off), or the invitation ended (our server says 401).
  me = new Response(JSON.stringify({ remainingSeconds: 60, avatarAvailable: false, videoMessages: true }), { status: 200 });
  expect(await voicemail.offered()).toBe(false);
  me = new Response(JSON.stringify({ error: "invitation_ended" }), { status: 401 });
  expect(await voicemail.offered()).toBe(false);
  // On a person's own keys with no invitation: no video messages, so no voicemail, and nothing is asked.
  const calls = fetch.mock.calls.length;
  const own = createConnection({ secrets: memorySecrets({ signSpeakKey: SS_KEY }), settings: settings({ mode: "ownKeys" }), replay: false, fetch });
  expect(own.videoMessages()).toBeNull();
  expect(fetch.mock.calls.length).toBe(calls);
});

test("the voices the invitation is offered come from its allowance, as the panel's do, in one ask with whether voicemails are", async () => {
  let me = { remainingSeconds: 60, avatarAvailable: false, videoMessages: true, voicemail: true, spokenVoices: ["woman-2", "man-4"] } as Record<string, unknown>;
  const fetch = vi.fn<typeof globalThis.fetch>(async (url) =>
    new URL(String(url)).pathname === "/api/me" ? new Response(JSON.stringify(me), { status: 200 }) : new Response("{}", { status: 404 }),
  );
  const access = createConnection({ secrets: memorySecrets({ invitationToken: TOKEN }), settings: settings(), replay: false, fetch }).videoMessages()!;
  const [on, voices] = await Promise.all([access.voicemail!.offered(), access.voices!()]);
  expect([on, voices]).toEqual([true, ["woman-2", "man-4"]]);
  expect(fetch.mock.calls.filter(([u]) => new URL(String(u)).pathname === "/api/me")).toHaveLength(1);
  // Asked again later: a fresh answer. No video messages, or no voices sent (an older server): none offered.
  me = { ...me, videoMessages: false };
  expect(await access.voices!()).toEqual([]);
  me = { remainingSeconds: 60, avatarAvailable: false, videoMessages: true };
  expect(await access.voices!()).toEqual([]);
  expect(fetch.mock.calls).toHaveLength(3);
});

describe("the time left a clip's cap comes from: only a read made with nothing of the invitation's open", () => {
  test("(a) 20 s left, a key saved, a read of 0 in the middle of a clip on our live grant: the time left stays 20, and nothing moves to the key", async () => {
    const services = servicesAndServer({ remainingSeconds: 20 });
    const conn = createConnection({ secrets: memorySecrets({ invitationToken: TOKEN, signSpeakKey: SS_KEY }), settings: settings({ mode: "invitation" }), replay: false, fetch: services.fetch });
    await conn.readAllowance();
    expect(timeLeft(conn)).toBe(20);
    const host = conn.host()!;
    const told: (number | null)[] = [];
    conn.onStatus(() => told.push(timeLeft(conn)));
    await host.handle("openLive", [{ takeId: TAKE.id }]);
    // Our server holds the clip's 20 seconds: a read now says 0, the panel's own read made at the open among them.
    services.setRemaining(0);
    expect(await host.handle("allowance", [])).toMatchObject({ ok: true, value: { remainingSeconds: 0 } });
    await conn.readAllowance();
    await tick();
    expect(timeLeft(conn)).toBe(20);
    expect(told).toEqual([]);
    expect(conn.mode()).toBe("invitation");
    expect(conn.status().ended).toBeNull();
    await conn.hangUpAll();
  });

  test("(b) no key, 25 s left, the open's own read answered after the grant: 0 changes nothing, and the invitation is not used up", async () => {
    const services = servicesAndServer({ remainingSeconds: 25 });
    const conn = createConnection({ secrets: memorySecrets({ invitationToken: TOKEN }), settings: settings(), replay: false, fetch: services.fetch });
    await conn.readAllowance();
    const host = conn.host()!;
    // The read at the open is sent first, with nothing open; the grant second. Our server holds the clip's 25 seconds
    // before the read is answered, so its first and only answer is 0.
    const letRead = services.holdReads();
    const read = host.handle("allowance", []);
    await tick();
    await host.handle("openLive", [{ takeId: TAKE.id }]);
    services.setRemaining(0);
    letRead();
    expect(await read).toMatchObject({ ok: true, value: { remainingSeconds: 0 } });
    expect(services.ours().filter((x) => x === "GET /api/me")).toHaveLength(2);
    await tick();
    expect(timeLeft(conn)).toBe(25);
    expect(conn.status().ended).toBeNull();
    await conn.hangUpAll();
  });

  test("(c) no key, 45 s left, a read of 15 while the clip's grant holds 30: the time left stays 45, so the clip is not cut at 15", async () => {
    const services = servicesAndServer({ remainingSeconds: 45 });
    const conn = createConnection({ secrets: memorySecrets({ invitationToken: TOKEN }), settings: settings(), replay: false, fetch: services.fetch });
    await conn.readAllowance();
    const host = conn.host()!;
    await host.handle("openLive", [{ takeId: TAKE.id }]);
    services.setRemaining(15);
    expect(await host.handle("allowance", [])).toMatchObject({ ok: true, value: { remainingSeconds: 15 } });
    await tick();
    expect(timeLeft(conn)).toBe(45);
    await conn.hangUpAll();
  });

  test("(d) two clips back to back: a read made while the first's hang-up waits for its answer is not used; the time left is read again once it is answered", async () => {
    const services = servicesAndServer({ remainingSeconds: 30 });
    const conn = createConnection({ secrets: memorySecrets({ invitationToken: TOKEN }), settings: settings(), replay: false, fetch: services.fetch });
    await conn.readAllowance();
    const host = conn.host()!;
    await host.handle("openLive", [{ takeId: TAKE.id }]);
    services.setRemaining(0);
    // The clip is over and the page goes idle: main hangs its call up, and our server answers late.
    const letGo = services.holdHangUps();
    const hangingUp = conn.hangUpAll();
    await tick();
    // The next tap's read, while the first clip's seconds are still held: not used, for this clip or any other.
    expect(await host.handle("allowance", [])).toMatchObject({ ok: true, value: { remainingSeconds: 0 } });
    await tick();
    expect(timeLeft(conn)).toBe(30);
    const reads = () => services.ours().filter((x) => x === "GET /api/me").length;
    const readsBefore = reads();
    // The first clip used 8 seconds: once the hang-up is answered, the time left is read again, with nothing open.
    services.setRemaining(22);
    letGo();
    await hangingUp;
    await vi.waitFor(() => expect(timeLeft(conn)).toBe(22));
    expect(reads()).toBe(readsBefore + 1);
    // Nothing more is read once it is known.
    await tick(600);
    expect(reads()).toBe(readsBefore + 1);
  });

  test("a move to the key during a clip on our grant: released() says yes only once our call's hang-up is answered as done", async () => {
    const services = servicesAndServer({ remainingSeconds: 20 });
    const conn = createConnection({ secrets: memorySecrets({ invitationToken: TOKEN, signSpeakKey: SS_KEY }), settings: settings({ mode: "invitation" }), replay: false, fetch: services.fetch });
    await conn.readAllowance();
    await conn.host()!.handle("openLive", [{ takeId: TAKE.id }]);
    const letGo = services.holdHangUps();
    expect(conn.useMode("ownKeys")).toBe(true);
    let said: boolean | undefined;
    void conn.released().then((ok) => (said = ok));
    await tick(50);
    expect(said).toBeUndefined();
    letGo();
    await vi.waitFor(() => expect(said).toBe(true));
  });

  test("a move to the key whose hang-up of our call fails: released() says no, so the clip keeps its cap", async () => {
    const services = servicesAndServer({ remainingSeconds: 20 });
    const conn = createConnection({ secrets: memorySecrets({ invitationToken: TOKEN, signSpeakKey: SS_KEY }), settings: settings({ mode: "invitation" }), replay: false, fetch: services.fetch });
    await conn.readAllowance();
    await conn.host()!.handle("openLive", [{ takeId: TAKE.id }]);
    services.failHangUps();
    expect(conn.useMode("ownKeys")).toBe(true);
    expect(await conn.released()).toBe(false);
    // A move with nothing of ours open has nothing to wait for.
    expect(conn.useMode("invitation")).toBe(true);
    expect(await conn.released()).toBe(true);
  });

  test("after a clip, the time left is read again once, with nothing open; never against an invitation our server refused", async () => {
    const services = servicesAndServer({ remainingSeconds: 30 });
    const conn = createConnection({ secrets: memorySecrets({ invitationToken: TOKEN }), settings: settings(), replay: false, fetch: services.fetch });
    await conn.readAllowance();
    const host = conn.host()!;
    const reads = () => services.ours().filter((x) => x === "GET /api/me").length;
    let before = reads();
    services.setRemaining(26);
    expect(await host.handle("translate", [TAKE, { hint: "" }])).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(timeLeft(conn)).toBe(26));
    expect(reads()).toBe(before + 1);
    // A recording refused for time: used up, and nothing more is asked of it.
    services.setRemaining(0);
    before = reads();
    expect(await host.handle("translate", [TAKE, { hint: "" }])).toMatchObject({ ok: false, code: "allowance_spent" });
    await tick(600);
    expect(reads()).toBe(before);
    expect(conn.status().ended).toBe("spent");
  });

  test("a read made while nothing of the invitation's is open sets it, both ways; with no read yet there is none, so a clip has the 30-second limit", async () => {
    const services = servicesAndServer({ remainingSeconds: 12 });
    const conn = createConnection({ secrets: memorySecrets({ invitationToken: TOKEN }), settings: settings(), replay: false, fetch: services.fetch });
    expect(timeLeft(conn)).toBeNull();
    await conn.readAllowance();
    expect(timeLeft(conn)).toBe(12);
    services.setRemaining(40);
    await conn.readAllowance();
    expect(timeLeft(conn)).toBe(40);
  });
});

describe("invitationRefused: only a refusal ends the signed clips, a spent allowance does not", () => {
  const me = (r: Response) => vi.fn<typeof globalThis.fetch>(async () => r.clone());

  test("an invitation used up (no seconds) is not refused, in either mode; with a key saved too", async () => {
    const fetch = me(Response.json({ remainingSeconds: 0, avatarAvailable: false, videoMessages: false }));
    const conn = createConnection({ secrets: memorySecrets({ invitationToken: TOKEN }), settings: settings(), replay: false, fetch });
    expect(conn.invitationRefused()).toBe(false);
    await conn.host()!.handle("allowance", []);
    expect(conn.ended()).toBe("spent");
    expect(conn.invitationRefused()).toBe(false);
    // Own keys saved beside it: the key takes over, the spent invitation is still not a refused one.
    const both = createConnection({ secrets: memorySecrets({ invitationToken: TOKEN, signSpeakKey: "k".repeat(24) }), settings: settings(), replay: false, fetch });
    await both.host()!.handle("allowance", []);
    expect(both.invitationRefused()).toBe(false);
  });

  test("an invitation our server refused is refused, also once a key has taken over", async () => {
    const fetch = me(Response.json({ error: "invitation_needed" }, { status: 401 }));
    const conn = createConnection({ secrets: memorySecrets({ invitationToken: TOKEN }), settings: settings(), replay: false, fetch });
    await conn.host()!.handle("allowance", []);
    expect(conn.ended()).toBe("ended");
    expect(conn.invitationRefused()).toBe(true);
    const both = createConnection({ secrets: memorySecrets({ invitationToken: TOKEN, signSpeakKey: "k".repeat(24) }), settings: settings(), replay: false, fetch });
    await both.host()!.handle("allowance", []);
    await tick(50);
    expect(both.mode()).toBe("ownKeys");
    expect(both.ended()).toBeNull();
    expect(both.invitationRefused()).toBe(true);
  });
});
