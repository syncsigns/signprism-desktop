import { afterEach, describe, expect, test, vi } from "vitest";
import { checkModelKey, createModelCaller, MODEL } from "./model";

const KEY = "sk-ant-test-not-real-0000";

interface Sent { url: string; headers: Headers; body: Record<string, unknown>; signal: AbortSignal | null | undefined }

function fakeFetch(answer: (sent: Sent) => Response | Promise<Response>) {
  const calls: Sent[] = [];
  const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const sent: Sent = { url: String(url), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)), signal: init?.signal };
    calls.push(sent);
    return answer(sent);
  });
  return { fetch, calls };
}

const message = (text: string) =>
  new Response(
    JSON.stringify({
      id: "msg_test",
      type: "message",
      role: "assistant",
      model: MODEL,
      content: [{ type: "text", text }],
      stop_reason: "end_turn",
      stop_sequence: null,
      usage: { input_tokens: 10, output_tokens: 5 },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );

afterEach(() => vi.restoreAllMocks());

test("sends the instructions and the text to claude-haiku-5-5 with max_tokens 1024, and returns the text", async () => {
  const { fetch, calls } = fakeFetch(() => message("Shaped."));
  const call = createModelCaller({ apiKey: KEY, baseURL: "https://model.example.test", fetch });
  expect(await call("SYSTEM", "USER")).toBe("Shaped.");
  expect(calls).toHaveLength(1);
  const [sent] = calls;
  expect(sent!.url).toBe("https://model.example.test/v1/messages");
  // The SDK sends the key as x-api-key or as a bearer token, depending on its version.
  expect([sent!.headers.get("x-api-key"), sent!.headers.get("authorization")]).toContain(sent!.headers.has("x-api-key") ? KEY : `Bearer ${KEY}`);
  expect(sent!.body).toMatchObject({ model: "claude-haiku-5-5", max_tokens: 1024, system: "SYSTEM", messages: [{ role: "user", content: "USER" }] });
});

test("an error answer is not retried, so one call stays within the time allowed", async () => {
  const { fetch, calls } = fakeFetch(() => new Response(JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "x" } }), { status: 529 }));
  const call = createModelCaller({ apiKey: KEY, baseURL: "https://model.example.test", fetch });
  await expect(call("S", "U")).rejects.toThrow();
  expect(calls).toHaveLength(1);
});

test("an answer with no text, or cut off, is an error", async () => {
  const empty = fakeFetch(() => message(""));
  await expect(createModelCaller({ apiKey: KEY, baseURL: "https://model.example.test", fetch: empty.fetch })("S", "U")).rejects.toThrow();
  const cut = fakeFetch(
    () =>
      new Response(
        JSON.stringify({ id: "m", type: "message", role: "assistant", model: MODEL, content: [{ type: "text", text: "Half" }], stop_reason: "max_tokens", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1024 } }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
  );
  await expect(createModelCaller({ apiKey: KEY, baseURL: "https://model.example.test", fetch: cut.fetch })("S", "U")).rejects.toThrow();
});

test("an abort signal cancels the request", async () => {
  const { fetch, calls } = fakeFetch(
    (sent) =>
      new Promise<Response>((_, reject) => {
        sent.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
      }),
  );
  const call = createModelCaller({ apiKey: KEY, baseURL: "https://model.example.test", fetch });
  const controller = new AbortController();
  const pending = call("S", "U", controller.signal);
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  controller.abort();
  await expect(pending).rejects.toThrow();
  expect(calls).toHaveLength(1);
});

test("another language's calls take their own token limit", async () => {
  const { fetch, calls } = fakeFetch(() => message("Hola."));
  const call = createModelCaller({ apiKey: KEY, baseURL: "https://model.example.test", fetch, maxTokens: 4096, timeoutMs: 8000 });
  expect(await call("S", "U")).toBe("Hola.");
  expect(calls[0]!.body).toMatchObject({ max_tokens: 4096 });
});

test("in a page, the caller asks for the provider's direct browser access; elsewhere it never does", async () => {
  const { fetch, calls } = fakeFetch(() => message("Shaped."));
  await createModelCaller({ apiKey: KEY, baseURL: "https://model.example.test", fetch, browser: true })("S", "U");
  expect(calls[0]!.headers.get("anthropic-dangerous-direct-browser-access")).toBe("true");
  await createModelCaller({ apiKey: KEY, baseURL: "https://model.example.test", fetch })("S", "U");
  expect(calls[1]!.headers.get("anthropic-dangerous-direct-browser-access")).toBeNull();
});

describe("checkModelKey", () => {
  const listing = () => Response.json({ data: [], has_more: false, first_id: null, last_id: null });
  const asked = (fn: ReturnType<typeof vi.fn>) => fn.mock.calls.map(([url, init]) => ({ url: String(url), method: (init as RequestInit | undefined)?.method ?? "GET" }));

  test("a key the provider takes is accepted, by the free list of models, never a message", async () => {
    const fetch = vi.fn(async () => listing());
    expect(await checkModelKey({ apiKey: KEY, baseURL: "https://model.example.test", fetch, browser: true })).toBe("accepted");
    expect(asked(fetch)).toEqual([{ url: "https://model.example.test/v1/models?limit=1", method: "GET" }]);
  });

  test("a key the provider refuses is refused; no answer is unreachable; neither carries the key", async () => {
    const refused = vi.fn(async () => Response.json({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }, { status: 401 }));
    expect(await checkModelKey({ apiKey: KEY, baseURL: "https://model.example.test", fetch: refused })).toBe("refused");
    const forbidden = vi.fn(async () => Response.json({ type: "error", error: { type: "permission_error", message: "no" } }, { status: 403 }));
    expect(await checkModelKey({ apiKey: KEY, baseURL: "https://model.example.test", fetch: forbidden })).toBe("refused");
    const down = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(await checkModelKey({ apiKey: KEY, baseURL: "https://model.example.test", fetch: down })).toBe("unreachable");
    const busy = vi.fn(async () => Response.json({ type: "error", error: { type: "overloaded_error", message: "busy" } }, { status: 529 }));
    expect(await checkModelKey({ apiKey: KEY, baseURL: "https://model.example.test", fetch: busy })).toBe("unreachable");
  });
});
