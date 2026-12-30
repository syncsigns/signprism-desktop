import Anthropic from "@anthropic-ai/sdk";
import { SHAPE_TIMEOUT_MS } from "./shape";

// The model call behind shaping, for the server and for a person's own key: in Node (the Next.js server,
// and Electron's main process), and in the browser version's page for a person who gave their own key there.
// Our server's key never reaches a page; a person's own key in a page is theirs, kept in that tab and sent only here.

export const MODEL = "claude-haiku-5-5";
const MAX_TOKENS = 1024;

export type ModelCaller = (system: string, user: string, signal?: AbortSignal) => Promise<string>;

export interface ModelCallerOptions {
  apiKey: string;
  /** For tests and proxies; otherwise ANTHROPIC_BASE_URL or the provider's own address. */
  baseURL?: string;
  fetch?: typeof globalThis.fetch;
  /** The longest answer, in tokens: shaping's 1,024 by default (another language takes LANGUAGE_MAX_TOKENS). */
  maxTokens?: number;
  /** How long one call may take: shaping's SHAPE_TIMEOUT_MS by default (another language takes LANGUAGE_TIMEOUT_MS). */
  timeoutMs?: number;
  /**
   * In a page, with a person's own key: the provider refuses a page unless it asks for direct browser access, by the
   * SDK's `dangerouslyAllowBrowser` (the `anthropic-dangerous-direct-browser-access` header). Never on our server.
   */
  browser?: boolean;
}

/**
 * A function that sends the instructions and the text to the model and returns its answer. It never retries, and
 * gives up when its caller does (`timeoutMs`, shaping's SHAPE_TIMEOUT_MS by default), so one call never outlives it;
 * `signal` cancels it sooner. An answer with no text, or one cut off at the token limit, is an error.
 */
function clientFor(opts: ModelCallerOptions): Anthropic {
  return new Anthropic({
    apiKey: opts.apiKey,
    baseURL: opts.baseURL,
    fetch: opts.fetch,
    maxRetries: 0,
    timeout: opts.timeoutMs ?? SHAPE_TIMEOUT_MS,
    ...(opts.browser ? { dangerouslyAllowBrowser: true } : {}),
  });
}

/** What a check of a person's own key found: taken, refused by the provider, or no answer to tell. Never the key. */
export type KeyCheck = "accepted" | "refused" | "unreachable";

/**
 * Checks a person's own model key before it is kept, by the provider's list of models: free, and no message is sent.
 * A 401 or 403 is "refused"; anything else that is not an answer ("unreachable") leaves the key unjudged.
 */
export async function checkModelKey(opts: Omit<ModelCallerOptions, "maxTokens">): Promise<KeyCheck> {
  try {
    await clientFor({ ...opts, timeoutMs: opts.timeoutMs ?? 10_000 }).models.list({ limit: 1 });
    return "accepted";
  } catch (e) {
    const status = (e as { status?: unknown } | null)?.status;
    return status === 401 || status === 403 ? "refused" : "unreachable";
  }
}

export function createModelCaller(opts: ModelCallerOptions): ModelCaller {
  const client = clientFor(opts);
  return async (system, user, signal) => {
    const response = await client.messages.create(
      {
        model: MODEL,
        max_tokens: opts.maxTokens ?? MAX_TOKENS,
        // A short rewrite needs no reasoning, and thinking would cost most of the 3 seconds.
        thinking: { type: "disabled" },
        output_config: { effort: "low" },
        system,
        messages: [{ role: "user", content: user }],
      },
      { signal },
    );
    if (response.stop_reason !== "end_turn") throw new Error(`The model stopped with ${response.stop_reason}.`);
    const text = response.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
    if (!text.trim()) throw new Error("The model answered with no text.");
    return text;
  };
}
