// The only file that knows the field names in Sign-Speak's responses.
import { BackendError } from "../errors";
import type { Phrase } from "../types";

export interface Recognized { phrases: Phrase[]; raw: string; confidence: number | null; inputSeconds: number }

export type JobStatus = "queued" | "in_progress" | "completed" | "failed" | "canceled";
export interface JobEnvelope { id: string; status: JobStatus; errorCode: string | null }

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const finite = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const STATUSES: readonly string[] = ["queued", "in_progress", "completed", "failed", "canceled"];
const upstream = (what: string) => new BackendError("upstream", `Sign-Speak sent ${what} that could not be read.`);

/** The stable error code in an error body, or null. Only a short lowercase token is passed on. */
export function parseErrorCode(json: unknown): string | null {
  const code = isObject(json) && isObject(json.error) ? json.error.code : null;
  return typeof code === "string" && /^[a-z_]{1,64}$/.test(code) ? code : null;
}

/** Which job this is and where it stands. */
export function parseJob(json: unknown): JobEnvelope {
  if (!isObject(json) || typeof json.id !== "string" || json.id === "" || typeof json.status !== "string" || !STATUSES.includes(json.status)) {
    throw upstream("a job");
  }
  return { id: json.id, status: json.status as JobStatus, errorCode: parseErrorCode(json) };
}

export function parseTranslation(json: unknown): Recognized {
  if (!isObject(json) || !(Array.isArray(json.segments) || typeof json.text === "string")) throw upstream("a translation");
  const phrases: Phrase[] = [];
  for (const s of Array.isArray(json.segments) ? json.segments : []) {
    if (!isObject(s)) continue;
    const start = finite(s.start);
    const end = finite(s.end);
    if (typeof s.id !== "string" || typeof s.text !== "string" || start === null || end === null) continue;
    const text = s.text.trim();
    if (text !== "") phrases.push({ id: s.id, text, startMs: Math.round(start * 1000), endMs: Math.round(end * 1000) });
  }
  const jobText = typeof json.text === "string" ? json.text.trim() : "";
  const confidence = finite(json.confidence);
  return {
    phrases,
    raw: phrases.length > 0 ? phrases.map((p) => p.text).join(" ") : jobText,
    confidence: confidence !== null && confidence >= 0 && confidence <= 1 ? confidence : null,
    inputSeconds: isObject(json.usage) ? (finite(json.usage.input_seconds) ?? 0) : 0,
  };
}

/** Where the finished avatar video can be downloaded from, and the seconds billed. */
export function parseGeneration(json: unknown): { outputUrl: string | null; inputSeconds: number } {
  if (!isObject(json)) throw upstream("a generation");
  return {
    outputUrl: isObject(json.output) && typeof json.output.url === "string" ? json.output.url : null,
    inputSeconds: isObject(json.usage) ? (finite(json.usage.input_seconds) ?? 0) : 0,
  };
}

export interface Usage {
  inputSeconds: number;
  credits: number;
  /** Credits by API key id, from rows grouped by key; empty when they were not. */
  byKey: Record<string, number>;
}

export function parseUsage(json: unknown): Usage {
  if (!isObject(json) || !Array.isArray(json.data)) throw upstream("a usage report");
  let inputSeconds = 0;
  let credits = 0;
  const byKey: Record<string, number> = {};
  for (const row of json.data) {
    // Credits are what the spending stop is checked against, so a row whose credits cannot be read is never zero.
    const rowCredits = isObject(row) ? finite(row.credits) : null;
    if (!isObject(row) || rowCredits === null) throw upstream("a usage row");
    // Sign Activity Detection minutes are their own line: they cost credits but are not recognition seconds.
    if (row.line !== "sign_activity_detection") inputSeconds += finite(row.input_seconds) ?? 0;
    credits += rowCredits;
    if (typeof row.api_key === "string") byKey[row.api_key] = (byKey[row.api_key] ?? 0) + rowCredits;
  }
  return { inputSeconds, credits, byKey };
}

/** A STUN or TURN server for the browser's peer connection. Only these three fields are ever passed on. */
export interface IceServer { urls: string[]; username?: string; credential?: string }

const VISIBLE = /^[\x21-\x7e]{1,512}$/;
const ICE_URL = /^(?:stun|turn|turns):[\x21-\x7e]{1,512}$/;
const MAX_ICE_SERVERS = 8;

/** The ICE servers in a minted client secret: unusable entries are dropped, and nothing but urls, username and credential is kept. */
function iceServersOf(list: unknown): IceServer[] {
  const servers: IceServer[] = [];
  for (const entry of Array.isArray(list) ? list : []) {
    if (!isObject(entry) || servers.length === MAX_ICE_SERVERS) continue;
    const urls = (Array.isArray(entry.urls) ? entry.urls : [entry.urls]).filter((u): u is string => typeof u === "string" && ICE_URL.test(u));
    if (urls.length === 0) continue;
    const server: IceServer = { urls };
    if (typeof entry.username === "string" && VISIBLE.test(entry.username)) server.username = entry.username;
    if (typeof entry.credential === "string" && VISIBLE.test(entry.credential)) server.credential = entry.credential;
    servers.push(server);
  }
  return servers;
}

/** A minted client secret: its value and the ICE servers for the browser. */
export function parseClientSecret(json: unknown): { value: string; iceServers: IceServer[] } {
  const value = isObject(json) && isObject(json.client_secret) ? json.client_secret.value : null;
  if (typeof value !== "string" || !VISIBLE.test(value)) throw upstream("a client secret");
  return { value, iceServers: iceServersOf(isObject(json) ? json.ice_servers : null) };
}
