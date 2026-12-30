import { expect, test, vi } from "vitest";
import type { ListedMessage, UploadProgress, VideoMessage, VideoUploads, VoicemailSent, VoicemailStatus } from "@signtype/core";
import { createVideoLinks, listMessages, typeVideoLink } from "./videoLinks";
import type { VideoAccess } from "./videoLinks";

const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const ORIGIN = "https://signtype.example";
const URL_OF = (n: number) => `${ORIGIN}/m/${"A".repeat(21)}${n}`;

/** Uploads that the test moves along. */
function uploads(first: UploadProgress) {
  let progress = first;
  const listeners = new Set<(p: UploadProgress) => void>();
  const u = {
    current: () => progress,
    subscribe: (fn: (p: UploadProgress) => void) => {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    retry: vi.fn(),
    cancel: vi.fn(),
    done: Promise.resolve(true),
    move(next: UploadProgress) {
      progress = next;
      for (const fn of listeners) fn(next);
    },
  };
  return u as VideoUploads & typeof u;
}
const made = (n: number, u = uploads({ status: "sending", sentBytes: 0, totalBytes: 100 })): VideoMessage & { uploads: ReturnType<typeof uploads> } => ({
  id: ID(n),
  url: URL_OF(n),
  audioUrl: null,
  uploads: u,
});
const listed = (n: number, state: ListedMessage["state"] = "ready"): ListedMessage => ({ id: ID(n), url: URL_OF(n), createdAt: "2026-12-16T15:00:00.000Z", start: `Earlier ${n}.`, state });

function access(list: ListedMessage[] | null = []): VideoAccess & { list: ReturnType<typeof vi.fn>; remove: ReturnType<typeof vi.fn> } {
  return { list: vi.fn(async () => list), remove: vi.fn(async () => ({ videoRemoved: true })) };
}

const NOW = new Date("2026-12-17T15:00:00.000Z");

test("the links made in this run come first, newest first, with their upload; then the invitation's others from the server", async () => {
  const server = access([listed(1, "waiting"), listed(3)]);
  const links = createVideoLinks({ origin: () => ORIGIN, access: () => server, changed: () => {}, now: () => NOW });
  links.add(made(1), "See you Tuesday. Bring the forms, and the keys to the back room, please.");
  links.add(made(2, uploads({ status: "sending", sentBytes: 40, totalBytes: 100 })), "Second.");
  const { items, loaded } = await links.view();
  expect(loaded).toBe(true);
  expect(items.map((i) => [i.id, i.state, i.upload, i.start])).toEqual([
    [ID(2), "waiting", { status: "sending", percent: 40 }, "Second."],
    [ID(1), "waiting", { status: "sending", percent: 0 }, "See you Tuesday. Bring the forms, and the keys to the back room, please."],
    [ID(3), "ready", null, "Earlier 3."],
  ]);
  expect(items[0]!.createdAt).toBe(NOW.toISOString());
});

test("with no answer from the server, this run's links still show, and the list says it is not loaded", async () => {
  const links = createVideoLinks({ origin: () => ORIGIN, access: () => access(null), changed: () => {}, now: () => NOW });
  links.add(made(1), "Hi.");
  expect(await links.view()).toMatchObject({ loaded: false, items: [{ id: ID(1) }] });
  // With no invitation on this computer: this run's links, and nothing to ask.
  const none = createVideoLinks({ origin: () => ORIGIN, access: () => null, changed: () => {}, now: () => NOW });
  expect(await none.view()).toEqual({ loaded: false, items: [] });
});

test("an upload's change is told when its status or its whole percent changes, not for every byte, and asks no new list", async () => {
  const changed = vi.fn();
  const links = createVideoLinks({ origin: () => ORIGIN, access: () => access(), changed, now: () => NOW });
  const m = made(1);
  links.add(m, "Hi.");
  // A message made: the server's list has changed too.
  expect(changed).toHaveBeenLastCalledWith(true);
  expect(changed).toHaveBeenCalledTimes(1);
  m.uploads.move({ status: "sending", sentBytes: 0.4, totalBytes: 100 });
  expect(changed).toHaveBeenCalledTimes(1);
  m.uploads.move({ status: "sending", sentBytes: 1, totalBytes: 100 });
  expect(changed).toHaveBeenCalledTimes(2);
  m.uploads.move({ status: "retrying", sentBytes: 0, totalBytes: 100 });
  m.uploads.move({ status: "done", sentBytes: 100, totalBytes: 100 });
  expect(changed).toHaveBeenCalledTimes(4);
  expect(changed).toHaveBeenLastCalledWith(false);
});

test("the server is asked for the list at each open; a view that is not fresh uses its last answer", async () => {
  const server = access([listed(3)]);
  const links = createVideoLinks({ origin: () => ORIGIN, access: () => server, changed: () => {}, now: () => NOW });
  const m = made(1, uploads({ status: "done", sentBytes: 100, totalBytes: 100 }));
  links.add(m, "Hi.");
  expect((await links.view()).items.map((i) => [i.id, i.upload])).toEqual([
    [ID(1), { status: "done", percent: 100 }],
    [ID(3), null],
  ]);
  expect(server.list).toHaveBeenCalledTimes(1);
  expect((await links.view(false)).loaded).toBe(true);
  expect(server.list).toHaveBeenCalledTimes(1);
  // A fresh view that fails says so, though the last answer was good.
  server.list.mockResolvedValueOnce(null);
  expect((await links.view(true)).loaded).toBe(false);
});

test("sending() is true while any clip is on its way (Quit asks first then); the tray's line says how far, or that one failed", async () => {
  const links = createVideoLinks({ origin: () => ORIGIN, access: () => access(), changed: () => {}, now: () => NOW });
  expect(links.sending()).toBe(false);
  expect(links.trayLine()).toBeNull();
  const a = made(1, uploads({ status: "sending", sentBytes: 50, totalBytes: 100 }));
  const b = made(2, uploads({ status: "retrying", sentBytes: 0, totalBytes: 300 }));
  links.add(a, "A.");
  links.add(b, "B.");
  expect(links.sending()).toBe(true);
  // All the bytes on their way, together.
  expect(links.trayLine()).toEqual({ kind: "sending", percent: 12 });
  a.uploads.move({ status: "done", sentBytes: 100, totalBytes: 100 });
  b.uploads.move({ status: "failed", sentBytes: 0, totalBytes: 300 });
  expect(links.sending()).toBe(false);
  expect(links.trayLine()).toEqual({ kind: "failed" });
  // Sent again: on its way once more.
  expect(links.retry(ID(2))).toBe(true);
  expect(b.uploads.retry).toHaveBeenCalledTimes(1);
  expect(links.retry(ID(9))).toBe(false);
});

test("a delete goes to the server; the link then leaves the list, its upload stopped; a refused one stays", async () => {
  const server = access([listed(3)]);
  const links = createVideoLinks({ origin: () => ORIGIN, access: () => server, changed: () => {}, now: () => NOW, wait: async () => {} });
  const m = made(1);
  links.add(m, "Hi.");
  await links.view();
  expect(await links.remove(ID(1))).toBe("deleted");
  expect(server.remove).toHaveBeenCalledWith(ID(1));
  expect(m.uploads.cancel).toHaveBeenCalledTimes(1);
  expect(links.sending()).toBe(false);
  server.list.mockResolvedValueOnce([listed(3)]);
  expect((await links.view()).items.map((i) => i.id)).toEqual([ID(3)]);

  server.remove.mockRejectedValueOnce(new Error("offline"));
  expect(await links.remove(ID(3))).toBe("failed");
  // One the host has not finished removing: the link has stopped, and it leaves the list.
  server.remove.mockResolvedValue({ videoRemoved: false });
  expect(await links.remove(ID(3))).toBe("pending");
  expect(server.remove).toHaveBeenCalledTimes(5);
  // With no invitation on this computer, nothing can be deleted.
  const none = createVideoLinks({ origin: () => ORIGIN, access: () => null, changed: () => {}, now: () => NOW });
  expect(await none.remove(ID(3))).toBe("failed");
});

test("a link's address is given only for a link in the list, by its id: the page never names an address", async () => {
  const links = createVideoLinks({ origin: () => ORIGIN, access: () => access([listed(3)]), changed: () => {}, now: () => NOW });
  links.add(made(1), "Hi.");
  expect(links.urlOf(ID(1))).toBe(URL_OF(1));
  expect(links.urlOf(ID(3))).toBeNull();
  await links.view();
  expect(links.urlOf(ID(3))).toBe(URL_OF(3));
  expect(links.urlOf("https://elsewhere.example")).toBeNull();
  // Only a link made in this run is typed as one.
  expect(links.made(URL_OF(1))).toBe(ID(1));
  expect(links.made(URL_OF(3))).toBeNull();
  expect(links.made("Hello.")).toBeNull();
});

test("listMessages asks our server with the invitation's token, and keeps only well-formed rows", async () => {
  const good = listed(1);
  const fetcher = vi.fn<typeof fetch>(async () =>
    new Response(JSON.stringify({ messages: [good, { ...listed(2), url: "javascript:alert(1)" }, { ...listed(3), state: "odd" }, { id: 4 }] }), { status: 200 }),
  );
  expect(await listMessages(fetcher, "https://signtype.example/", "tok")).toEqual([{ ...good, spoken: null }]);
  const [url, init] = fetcher.mock.calls[0]!;
  expect(String(url)).toBe("https://signtype.example/api/messages");
  expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer tok");
  expect(init?.credentials).toBe("omit");
  expect(await listMessages(vi.fn<typeof fetch>(async () => new Response("{}", { status: 401 })), "https://x.example", "tok")).toBeNull();
  expect(await listMessages(vi.fn<typeof fetch>(async () => new Response("not json", { status: 200 })), "https://x.example", "tok")).toBeNull();
  expect(await listMessages(vi.fn<typeof fetch>(async () => Promise.reject(new TypeError("offline"))), "https://x.example", "tok")).toBeNull();
});

test("a link from any address but our server's is never kept, typed, copied or opened, and its clips are stopped", async () => {
  const server = access([listed(3), { ...listed(4), url: "https://elsewhere.example/m/x" }, { ...listed(5), url: "http://signtype.example/m/y" }]);
  const changed = vi.fn();
  const links = createVideoLinks({ origin: () => ORIGIN, access: () => server, changed, now: () => NOW });
  const odd = { ...made(1), url: "https://signtype.example.elsewhere.example/m/z" };
  expect(() => links.add(odd, "Hi.")).toThrow();
  expect(odd.uploads.cancel).toHaveBeenCalledTimes(1);
  expect(changed).not.toHaveBeenCalled();
  expect(links.made(odd.url)).toBeNull();
  expect(links.urlOf(ID(1))).toBeNull();
  expect(links.sending()).toBe(false);
  // The server's rows from elsewhere are left out of the list, and so cannot be copied or opened.
  expect((await links.view()).items.map((i) => i.id)).toEqual([ID(3)]);
  expect(links.urlOf(ID(4))).toBeNull();
  expect(links.urlOf(ID(5))).toBeNull();
  // With no address for our server, no link is ours.
  const none = createVideoLinks({ origin: () => null, access: () => server, changed, now: () => NOW });
  expect(() => none.add(made(2), "Hi.")).toThrow();
});

test("only a link made in this run is typed, as English is, with nothing in its place and never a change of signs", () => {
  const links = createVideoLinks({ origin: () => ORIGIN, access: () => access(), changed: () => {}, now: () => NOW });
  links.add(made(1), "Hi.");
  const type = vi.fn((url: string, meta: object, take: object) => ({ url, meta, take }));
  const meta = { style: "message", unsure: 0, mayBeWrong: false, language: "fr", offer: { was: "Water", meaning: "Grandma Rose" } };
  const take = { id: "take-1", replaces: "earlier English", run: 7 };
  expect(typeVideoLink({ made: (u) => links.made(u), type }, URL_OF(1), meta, take)).toEqual({
    url: URL_OF(1),
    meta: { ...meta, language: "en", link: true, offer: null },
    take: { ...take, replaces: null },
  });
  // Any other text sent as a video message is refused, and nothing is typed.
  for (const other of ["https://elsewhere.example/m/x", URL_OF(3), "Hello.", `${URL_OF(1)}\n`]) {
    expect(() => typeVideoLink({ made: (u) => links.made(u), type }, other, meta, take)).toThrow();
  }
  expect(type).toHaveBeenCalledTimes(1);
});

test("the list: only a fresh view asks the server; one ask at a time; a calm wait after a failed ask; a failed ask keeps the rows shown", async () => {
  let clock = NOW.getTime();
  const server = access([listed(3)]);
  const links = createVideoLinks({ origin: () => ORIGIN, access: () => server, changed: () => {}, now: () => new Date(clock) });
  // Before any answer, a view that is not fresh (a video moving along) asks nothing.
  expect(await links.view(false)).toEqual({ loaded: false, items: [] });
  expect(server.list).not.toHaveBeenCalled();
  // Two fresh views at once share one ask.
  let answer: (rows: ListedMessage[] | null) => void = () => {};
  server.list.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
  const [a, b] = [links.view(), links.view()];
  answer([listed(3)]);
  expect((await a).items.map((i) => i.id)).toEqual([ID(3)]);
  expect((await b).items.map((i) => i.id)).toEqual([ID(3)]);
  expect(server.list).toHaveBeenCalledTimes(1);

  // A failed ask: the rows the person sees stay, said to be not loaded, with their addresses.
  server.list.mockResolvedValueOnce(null);
  expect(await links.view()).toMatchObject({ loaded: false, items: [{ id: ID(3) }] });
  expect(links.urlOf(ID(3))).toBe(URL_OF(3));
  expect(server.list).toHaveBeenCalledTimes(2);
  // Asked again at once (Try again, or each step of a video), the server is left a calm while; not fresh, never.
  for (let i = 0; i < 20; i++) await links.view(i % 2 === 0);
  expect(server.list).toHaveBeenCalledTimes(2);
  clock += 10_000;
  expect(await links.view()).toMatchObject({ loaded: true, items: [{ id: ID(3) }] });
  expect(server.list).toHaveBeenCalledTimes(3);
});

test("a spoken version is made apart from the send, in this process: the row says being made, then how it went, and tells whoever waits", async () => {
  let finish: (o: "added" | "spent") => void = () => {};
  const changed = vi.fn();
  const told = vi.fn();
  const links = createVideoLinks({ origin: () => ORIGIN, access: () => access([]), changed, now: () => NOW, onSpoken: told });
  links.add({ ...made(1), spoken: new Promise((resolve) => (finish = resolve)) }, "Hi.");
  links.add(made(2), "No voice.");
  expect(links.spokenOf(URL_OF(1))).toBe("making");
  expect(links.spokenOf(URL_OF(2))).toBeNull();
  expect((await links.view(false)).items.map((i) => [i.id, i.spoken])).toEqual([
    [ID(2), null],
    [ID(1), "making"],
  ]);
  changed.mockClear();
  finish("spent");
  await vi.waitFor(() => expect(told).toHaveBeenCalledWith(URL_OF(1), "spent"));
  expect(changed).toHaveBeenCalledWith(false);
  expect(links.spokenOf(URL_OF(1))).toBe("spent");
  expect((await links.view(false)).items.find((i) => i.id === ID(1))!.spoken).toBe("spent");
});

test("Add a spoken version again, from the list: only where it could not be made, in the voice remembered, by our server", async () => {
  const server = { ...access([{ ...listed(3), spoken: "failed" }, { ...listed(4), spoken: "spent" }]), addSpoken: vi.fn(async () => "added" as const) };
  let voice: string | null = "man-4";
  const links = createVideoLinks({ origin: () => ORIGIN, access: () => server, changed: () => {}, now: () => NOW, voice: () => voice });
  const { items } = await links.view();
  expect(items.map((i) => [i.spoken, i.canAddSpoken])).toEqual([
    ["failed", true],
    ["spent", false],
  ]);
  // None left, or too long, stays so: not asked again.
  expect(await links.addSpoken(ID(4))).toBe(false);
  expect(await links.addSpoken(ID(3))).toBe(true);
  expect(server.addSpoken).toHaveBeenCalledWith(ID(3), "man-4");
  await vi.waitFor(async () => expect((await links.view(false)).items[0]!.spoken).toBe("added"));
  // With no voice remembered, nothing is asked.
  // Once added, not again.
  expect(await links.addSpoken(ID(3))).toBe(false);
  voice = null;
  expect((await links.view()).items[0]!.canAddSpoken).toBe(false);
  expect(await links.addSpoken(ID(3))).toBe(false);
  expect(server.addSpoken).toHaveBeenCalledTimes(1);
});

test("Add a spoken version again uses the message's own voice while the invitation is offered it; the one remembered otherwise", async () => {
  const rows = [{ ...listed(3), spoken: "failed" as const, voiceId: "woman-2" }, { ...listed(4), spoken: "failed" as const }];
  const server = { ...access(rows), addSpoken: vi.fn(async () => "failed" as const), voices: vi.fn(async () => ["woman-2", "man-4"]) };
  const links = createVideoLinks({ origin: () => ORIGIN, access: () => server, changed: () => {}, now: () => NOW, voice: () => "man-4" });
  await links.view();
  expect(server.voices).toHaveBeenCalledTimes(1);
  expect(await links.addSpoken(ID(3))).toBe(true);
  expect(server.addSpoken).toHaveBeenLastCalledWith(ID(3), "woman-2");
  await vi.waitFor(async () => expect((await links.view(false)).items[0]!.spoken).toBe("failed"));
  expect(await links.addSpoken(ID(4))).toBe(true);
  expect(server.addSpoken).toHaveBeenLastCalledWith(ID(4), "man-4");
  // The row's voice is no longer offered to this invitation, or the voices could not be asked: the remembered one.
  for (const voices of [async () => ["man-4"], async () => [], async () => Promise.reject(new Error("offline"))]) {
    const other = { ...access(rows), addSpoken: vi.fn(async () => "failed" as const), voices: vi.fn(voices) };
    const again = createVideoLinks({ origin: () => ORIGIN, access: () => other, changed: () => {}, now: () => NOW, voice: () => "man-4" });
    await again.view();
    expect(await again.addSpoken(ID(3))).toBe(true);
    expect(other.addSpoken).toHaveBeenLastCalledWith(ID(3), "man-4");
  }
});

test("listMessages keeps a row's voice when it is a voice's id, and none otherwise", async () => {
  const rows = [
    { ...listed(1), spoken: "failed", voiceId: "woman-2" },
    { ...listed(2), spoken: "failed", voiceId: "../x" },
    { ...listed(3), spoken: "failed", voiceId: 7 },
    { ...listed(4), spoken: "failed" },
  ];
  const fetcher = (async () => new Response(JSON.stringify({ messages: rows }), { status: 200 })) as unknown as typeof fetch;
  expect((await listMessages(fetcher, ORIGIN, "token"))!.map((r) => r.voiceId)).toEqual(["woman-2", undefined, undefined, undefined]);
});

test("listMessages keeps a row's spoken version state when it is a known one, and none otherwise", async () => {
  const rows = [
    { ...listed(1), spoken: "too_long" },
    { ...listed(2), spoken: "something-new" },
    { ...listed(3) },
  ];
  const fetcher = (async () => new Response(JSON.stringify({ messages: rows }), { status: 200 })) as unknown as typeof fetch;
  expect((await listMessages(fetcher, ORIGIN, "token"))!.map((r) => r.spoken)).toEqual(["too_long", null, null]);
});

/** Our server's voicemails, for an invitation it offers them to (or not). */
function voicemailAccess(offered: boolean | "throws" = true) {
  return {
    offered: vi.fn(async () => {
      if (offered === "throws") throw new Error("ended");
      return offered;
    }),
    leave: vi.fn(async (): Promise<VoicemailSent> => ({ ok: true, id: "11111111-2222-4333-8444-555555555555", status: "sending", reason: null, callerId: "account" })),
    status: vi.fn(async (): Promise<VoicemailStatus | null> => ({ status: "delivered", reason: null })),
  };
}

test("listMessages keeps a row's whole English only with its spoken version made; an older server's rows, without it, still read", async () => {
  const rows = [
    { ...listed(1), spoken: "added", english: "Earlier 1, in full." },
    { ...listed(2), spoken: "failed", english: "Not kept: no spoken version made." },
    { ...listed(3), spoken: "added", english: 7 },
    { ...listed(4), spoken: "added", english: "a".repeat(4_001) },
    { ...listed(5), spoken: "added" },
  ];
  const fetcher = (async () => new Response(JSON.stringify({ messages: rows }), { status: 200 })) as unknown as typeof fetch;
  const got = (await listMessages(fetcher, ORIGIN, "token"))!;
  expect(got.map((r) => r.english)).toEqual(["Earlier 1, in full.", undefined, undefined, undefined, undefined]);
  expect(got).toHaveLength(5);
});

test("Leave it as a voicemail is offered only on a row whose spoken version is made, with its English, where our server offers voicemails", async () => {
  const rows = [
    { ...listed(1), spoken: "added" as const, english: "Earlier 1, in full." },
    { ...listed(2), spoken: "failed" as const },
    // From a server older than voicemails: no English, so no card.
    { ...listed(3), spoken: "added" as const },
  ];
  const vm = voicemailAccess();
  const server = { ...access(rows), voicemail: vm };
  const links = createVideoLinks({ origin: () => ORIGIN, access: () => server, changed: () => {}, now: () => NOW });
  const { items } = await links.view();
  expect(items.map((i) => [i.canVoicemail, i.english])).toEqual([
    [true, "Earlier 1, in full."],
    [false, undefined],
    [false, undefined],
  ]);
  // Sent only for that row, by our server, with the numbers checked again here (normalizePhone) and sent whole.
  expect(await links.leaveVoicemail(ID(1), { phone: "416 555 0142", videophone: null })).toMatchObject({ ok: true });
  expect(vm.leave).toHaveBeenCalledWith(ID(1), { phone: "4165550142", videophone: null });
  // A number that is not whole is refused here, and our server is not asked.
  expect(await links.leaveVoicemail(ID(1), { phone: "416 555 014", videophone: null })).toEqual({ ok: false, why: "bad_phone" });
  expect(await links.leaveVoicemail(ID(1), { phone: "4165550142", videophone: "212 555" })).toEqual({ ok: false, why: "bad_videophone" });
  expect(vm.leave).toHaveBeenCalledTimes(1);
  expect(await links.voicemailStatus(ID(1), "11111111-2222-4333-8444-555555555555")).toEqual({ status: "delivered", reason: null });
  // Any other row is refused here, and our server is not asked.
  for (const n of [2, 3, 9]) expect(await links.leaveVoicemail(ID(n), { phone: "416 555 0142", videophone: null })).toEqual({ ok: false, why: "failed" });
  expect(vm.leave).toHaveBeenCalledTimes(1);
  // Asked only about a link in the list.
  expect(await links.voicemailStatus(ID(9), "11111111-2222-4333-8444-555555555555")).toBeNull();
  expect(vm.status).toHaveBeenCalledTimes(1);
});

test("no voicemail is offered where our server does not offer them, the invitation has ended, or the server is older", async () => {
  const rows = [{ ...listed(1), spoken: "added" as const, english: "Earlier 1, in full." }];
  for (const voicemail of [voicemailAccess(false), voicemailAccess("throws"), undefined]) {
    const server = { ...access(rows), ...(voicemail ? { voicemail } : {}) };
    const links = createVideoLinks({ origin: () => ORIGIN, access: () => server, changed: () => {}, now: () => NOW });
    const { items } = await links.view();
    expect(items[0]!.canVoicemail).toBe(false);
    expect(items[0]!.english).toBeUndefined();
    expect(await links.leaveVoicemail(ID(1), { phone: "416 555 0142", videophone: null })).toEqual({ ok: false, why: "failed" });
    if (voicemail) expect(voicemail.leave).not.toHaveBeenCalled();
  }
});

test("a direct voicemail checks the invitation without opening Settings first", async () => {
  const server = { ...access([]), voicemail: voicemailAccess() };
  const links = createVideoLinks({ origin: () => ORIGIN, access: () => server, changed: () => {}, now: () => NOW });
  links.add({ ...made(1), spoken: Promise.resolve("added") }, "See you Tuesday.", { video: false, text: false });
  await vi.waitFor(() => expect(links.spokenOf(made(1).url)).toBe("added"));
  expect(await links.leaveVoicemail(ID(1), { phone: "4165550142", videophone: null })).toMatchObject({ ok: true });
  expect(server.voicemail.offered).toHaveBeenCalled();
  expect(server.voicemail.leave).toHaveBeenCalledTimes(1);
});

test("replacing an invitation forgets links, including old list responses arriving late", async () => {
  let finish!: (rows: ReturnType<typeof listed>[]) => void;
  const pending = new Promise<ReturnType<typeof listed>[]>((resolve) => { finish = resolve; });
  const old = { ...access([]), list: () => pending };
  let current = old;
  const links = createVideoLinks({ origin: () => ORIGIN, access: () => current, changed: () => {}, now: () => NOW });
  links.add(made(1), "Old message.");
  const loading = links.view();
  current = { ...old, list: async () => [] };
  links.reset();
  finish([listed(2)]);
  expect((await loading).items).toEqual([]);
  expect((await links.view()).items).toEqual([]);
  expect(links.urlOf(ID(1))).toBeNull();
  expect(links.urlOf(ID(2))).toBeNull();
});

test("a link made in this run offers it once its spoken version is made, with the English it was made from", async () => {
  let done!: (o: "added") => void;
  const server = { ...access([]), voicemail: voicemailAccess() };
  const links = createVideoLinks({ origin: () => ORIGIN, access: () => server, changed: () => {}, now: () => NOW });
  links.add({ ...made(1), spoken: new Promise((r) => (done = r)) }, "See you Tuesday.");
  expect((await links.view()).items[0]!.canVoicemail).toBe(false);
  done("added");
  await vi.waitFor(async () => expect((await links.view(false)).items[0]).toMatchObject({ canVoicemail: true, english: "See you Tuesday." }));
});

test("Message mix: listMessages keeps what a row's link leaves out, only as an exact false; an older server's rows name nothing", async () => {
  const rows = [
    { ...listed(1), video: false, text: false, spoken: "added" },
    { ...listed(2), text: false },
    { ...listed(3), video: true, text: "no" },
    { ...listed(4) },
  ];
  const fetcher = (async () => new Response(JSON.stringify({ messages: rows }), { status: 200 })) as unknown as typeof fetch;
  const got = (await listMessages(fetcher, ORIGIN, "token"))!;
  expect(got.map((r) => [r.video, r.text])).toEqual([
    [false, false],
    [undefined, false],
    [undefined, undefined],
    [undefined, undefined],
  ]);
  expect(Object.keys(got[3]!)).not.toContain("video");
});

test("Message mix: a link made without video has no clip to wait for; each row says what it has, and offers its audio file once made", async () => {
  let done!: (o: "added") => void;
  const server = access([{ ...listed(2), text: false, spoken: "added" }]);
  const links = createVideoLinks({ origin: () => ORIGIN, access: () => server, changed: () => {}, now: () => NOW });
  links.add({ id: ID(1), url: URL_OF(1), audioUrl: null, spoken: new Promise((r) => (done = r)) }, "See you Tuesday.", { video: false });
  const first = await links.view();
  expect(first.items[0]).toMatchObject({ id: ID(1), video: false, state: "ready", upload: null, spoken: "making", canSave: false });
  expect(first.items[0]!.text).toBeUndefined();
  expect(first.items[1]).toMatchObject({ id: ID(2), text: false, canSave: true });
  expect(first.items[1]!.video).toBeUndefined();
  expect(links.sending()).toBe(false);
  done("added");
  await vi.waitFor(async () => expect((await links.view(false)).items[0]).toMatchObject({ canSave: true }));
});
