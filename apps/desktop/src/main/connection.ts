// How the app translates now, and the backend for it, in the main process: with an invitation (our server, by the
// invitation's token), on the person's own keys (straight to Sign-Speak, and to the model provider when they gave a
// model key; without one the clean-up goes through the invitation if there is one, else there is none), the saved example
// (only in an app run from source that asks for it, and in the e2e run), or none yet (the panel asks for a code).
// A packaged app never uses the saved example: with neither an invitation nor keys, it says what is needed.
import { createHostedBackend } from "@signtype/core";
import type { Allowance, Correction, LeftOut, Put, VideoMessage } from "@signtype/core";
import { createOwnKeysBackend } from "@signtype/core/direct";
import { claimInvitation } from "@signtype/core/hosted";
import type { ClaimRefusal } from "@signtype/core/hosted";
import { createBackendHost } from "./backendHost";
import type { BackendHost, BackendReply } from "./backendHost";
import { claimCodeFrom } from "./deepLink";
import type { SecretName, Secrets } from "./secrets";
import { listMessages } from "./videoLinks";
import type { VideoAccess } from "./videoLinks";

export type ModeKind = "invitation" | "ownKeys" | "replay" | "none";

/** An invitation our server refused ("ended"), or one with no time left ("spent"). */
export type Ended = "ended" | "spent";

/** Why a claim did not go through: the server's reasons, a code that is not one, a different invitation in use, or no safe place to keep it. */
export type ClaimWhy = ClaimRefusal | "format" | "inUse" | "storage";
export type ClaimResult = { ok: true } | { ok: false; why: ClaimWhy };

/** The saved example: in the e2e run as it asks, or in an app run from source with SIGNTYPE_REPLAY=1. Never packaged. */
export function replayAllowed(o: { packaged: boolean; e2e: { replay: boolean } | null; env: NodeJS.ProcessEnv }): boolean {
  if (o.packaged) return false;
  if (o.e2e) return o.e2e.replay;
  return o.env.SIGNTYPE_REPLAY === "1";
}

/**
 * `has`: a value is stored and can be read now. One that cannot be read (a keychain still locked) counts as none.
 * Own keys need only the Sign-Speak key: the model key is optional. `done`: the stored invitation is known,
 * in this run, to be used up or refused; it then never stands in the way of a Sign-Speak key.
 */
export function chooseMode(o: { replay: boolean; chosen: "invitation" | "ownKeys"; has(name: SecretName): boolean; done?: Ended | null }): ModeKind {
  if (o.replay) return "replay";
  const keys = o.has("signSpeakKey");
  const invitation = o.has("invitationToken");
  if (o.chosen === "ownKeys" && keys) return "ownKeys";
  if (invitation && !(o.done && keys)) return "invitation";
  return keys ? "ownKeys" : "none";
}

export interface ConnectionDeps {
  secrets: Secrets;
  settings: { load(): { mode: "invitation" | "ownKeys"; hostedUrl: string }; save(change: { mode: "invitation" | "ownKeys" }): void };
  /** The saved example instead of any real translation (an app run from source that asks for it, or the e2e run). */
  replay: boolean;
  /** For tests: every request goes here. */
  fetch?: typeof fetch;
  /** Whether the person turned on sending corrections (Privacy); without it none goes. */
  mayCorrect?: () => boolean;
  /**
   * False after a delete of the person's data that left something: nothing is saved until the app starts again
   * (forgetData.ts). A claim is then refused before it uses up a code it could not keep, and a key is not taken.
   */
  canSave?: () => boolean;
  /** How a video message's clip goes to the video host from this process (videoPut.ts). */
  put?: Put;
  /** Clear invitation-specific local data before notifying pages of the replacement. */
  onInvitationChanged?(): void;
  /** A video message made with the invitation, its clips on their way (videoLinks.ts). */
  onVideoMade?: (made: VideoMessage, english: string, leftOut?: LeftOut) => void;
}

/** How many corrections already sent are remembered, so none goes twice in a run. */
const CORRECTIONS_REMEMBERED = 200;

/** What a new invitation would take the place of, for the question a link asks first. */
export type Replacing = "invitation" | "ownKeys" | null;

export type OwnKeyName = "signSpeakKey" | "modelKey";
/** What became of a key given in settings: kept, removed, not a key, or no safe place to keep it. Never the key. */
export type KeySaved = "saved" | "removed" | "refused" | "storage";

/** What settings and the menu show about who pays: never a token or a key, only whether each is there. */
export interface AccountStatus {
  mode: ModeKind;
  /** The way the person chose, when both are there. */
  chosen: "invitation" | "ownKeys";
  /** An invitation is stored and can be read. */
  invitation: boolean;
  ended: Ended | null;
  /** The invitation's seconds left, as our server last answered in this run; null before any answer. */
  remainingSeconds: number | null;
  keys: Record<OwnKeyName, boolean>;
}

/** Longer than any key Sign-Speak or the model provider gives. */
const MAX_KEY = 512;

/** A key as pasted: trimmed, and refused when blank, too long, or with a space or a control character inside. */
export function cleanKey(value: string): string | null {
  const key = value.trim();
  if (!key || key.length > MAX_KEY || /\s/.test(key) || [...key].some((ch) => ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f)) return null;
  return key;
}

export interface Connection {
  mode(): ModeKind;
  /** Looks at the stored values again, at each open: a keychain locked at login may since have opened. */
  recheck(): void;
  /**
   * What a new code would replace: an invitation in use, or own keys in use. An invitation our server refused, or
   * whose time is used up, is replaced with no question; so is one that cannot be read.
   */
  replacing(): Replacing;
  /** The invitation in use has ended or is used up, as our server last said in this run; null when good or unknown. */
  ended(): Ended | null;
  /** A Sign-Speak key is saved and can be read: an invitation used up or refused then gives way to it. */
  keyReady(): boolean;
  /**
   * Our server has refused the stored invitation in this run (revoked or unknown), in whichever way it is in use. One only
   * used up is not refused: it still opens what an invitation opens that costs no seconds (the signed clips).
   */
  invitationRefused(): boolean;
  /** Whether a backend has a call open or a request under way: Quit waits only then. */
  busy(): boolean;
  /** The backend for the page now; null with the saved example (the page has its own) and with none. */
  host(): BackendHost | null;
  /**
   * Swaps a claim code for the invitation's token and keeps it, in place of any stored before, read or not.
   * `replace`: the person agreed to replace what `replacing()` names.
   */
  claim(code: string, replace: boolean): Promise<ClaimResult>;
  /** Called after the mode or its backend changed. */
  onChange(fn: () => void): () => void;
  /** Makes the mode and its backend again, from what is stored now. */
  refresh(): void;
  /** Keeps (or with null removes) one of the person's own keys, and makes the mode again. */
  saveKey(name: OwnKeyName, value: string | null): KeySaved;
  /** Uses the invitation or the person's own keys from now on; false when that way is not there. */
  useMode(mode: "invitation" | "ownKeys"): boolean;
  status(): AccountStatus;
  /** Called when the allowance's last known answer changes (the menu's line, settings). */
  onStatus(fn: () => void): () => void;
  /** Asks our server what the invitation has left, in the background; never while it is known to have ended. */
  readAllowance(): Promise<void>;
  /** Hangs up every live call any backend of this run still has open. */
  hangUpAll(): Promise<void>;
  /**
   * Whether the calls of the backend the last change of mode left were all hung up, answered as done: false when any
   * hang-up failed. Until then it waits. True when nothing was left open, or no change has left a backend.
   */
  released(): Promise<boolean>;
  /** Everything started has finished, on every backend of this run. */
  settled(): Promise<void>;
  /**
   * The video messages of the invitation on this computer, by its token, whichever way the app translates now (links
   * made with it can be deleted after a switch to own keys, or after it has ended); null with no invitation.
   */
  videoMessages(): VideoAccess | null;
}

/** Requests that may change the invitation's seconds, or hold them for a while: after one, the time left is read again. */
const SECONDS = new Set(["translate", "openLive", "markLive", "liveCall"]);
/** While something is open, the read again waits, looking this often, this many times (then the next request starts it again). */
const REREAD_EVERY_MS = 250;
const REREAD_TRIES = 40;

/** Our server's answers that say the invitation can no longer translate: refused (revoked, or not known), or used up. */
const ENDED: Partial<Record<string, Ended>> = { invitation_needed: "ended", allowance_spent: "spent" };

export function createConnection(d: ConnectionDeps): Connection {
  const listeners = new Set<() => void>();
  /** Every host made in this run: a host replaced still finishes what it started. */
  const hosts: BackendHost[] = [];
  let current: { mode: ModeKind; host: BackendHost | null } | null = null;
  /**
   * The invitation in use was refused ("ended") or is used up ("spent"), as our server last said. Each answer sets it
   * both ways: an allowance with time left, or a take's English, clears it. Cleared too when the mode is made again.
   */
  let ended: Ended | null = null;
  /** The invitation's seconds left, as last answered in this run. */
  let remaining: number | null = null;
  /**
   * The stored invitation is known to be used up or refused, as our server said in this run. Unlike `ended`, it lasts
   * when the mode is made again: with a Sign-Speak key saved, the key then translates (chooseMode). A new invitation, or
   * the person choosing the invitation again, clears it.
   */
  let done: Ended | null = null;
  const statusListeners = new Set<() => void>();
  const tellStatus = () => {
    for (const fn of statusListeners) fn();
  };

  const readable = (k: SecretName) => d.secrets.has(k) && d.secrets.get(k) !== null;
  const chosenMode = () => chooseMode({ replay: d.replay, chosen: d.settings.load().mode, has: readable, done });

  /**
   * The hosted backend, watching for answers that end the invitation, and keeping its time left as our server says it
   * with nothing of this invitation's open.
   */
  const invitationHost = (host: BackendHost): BackendHost => {
    /** Requests other than reads of the time left under way on this host, and every start and end of one. */
    let taking = 0;
    let takeSteps = 0;
    /**
     * Something that may change the seconds (a clip, a live call, a hang-up) ran since the time left was last read
     * quietly: once nothing is open it is read again, here, so the next clip's cap is not one from before.
     */
    let stale = false;
    let rereading: ReturnType<typeof setTimeout> | undefined;
    const quietNow = () => taking === 0 && !host.liveOpen() && !host.releasing();
    const reread = (tries = 0) => {
      if (rereading !== undefined) return;
      rereading = setTimeout(() => {
        rereading = undefined;
        // Not against an invitation refused or used up: it has nothing more to say until the person acts.
        if (!stale || current?.host !== self || ended) return;
        if (quietNow()) void self.handle("allowance", []).catch(() => {});
        else if (tries < REREAD_TRIES) reread(tries + 1);
      }, tries === 0 ? 0 : REREAD_EVERY_MS);
    };
    const self: BackendHost = {
      ...host,
      async hangUpAll() {
        // Only a call it hangs up changes what our server holds: the page going idle with none open reads nothing.
        const held = host.liveOpen() || host.releasing();
        try {
          return await host.hangUpAll();
        } finally {
          if (held) {
            stale = true;
            reread();
          }
        }
      },
      async handle(method, args) {
        // A read of the time left is short by what a live grant holds (our server reserves a clip's seconds until it
        // settles, and lets them go as its call is hung up). So only a read made with nothing of this invitation's open,
        // from its start to its answer (no clip's request, no live call, no hang-up waiting for its answer), says what
        // is left: that alone sets the time left kept here and the caps taken from it, and a 0 from it is used up. Our
        // server's own refusal always counts.
        const read = method === "allowance";
        const quietAtStart = read && quietNow();
        const seen = takeSteps;
        if (!read) {
          taking++;
          takeSteps++;
        }
        let reply: BackendReply;
        try {
          reply = await host.handle(method, args);
        } finally {
          if (!read) {
            taking--;
            takeSteps++;
          }
        }
        if (!read && SECONDS.has(method)) stale = true;
        let quiet = false;
        if (current?.host === self) {
          const before = { ended, remaining };
          if (!reply.ok) ended = ENDED[reply.code] ?? ended;
          else if (read) {
            const left = (reply.value as { remainingSeconds?: unknown }).remainingSeconds;
            quiet = quietAtStart && takeSteps === seen && quietNow();
            // Time left, from any read: not used up. No limit at all is not a matter of what is open.
            if (typeof left !== "number" || left > 0) ended = null;
            if (typeof left !== "number") remaining = null;
            else if (quiet) {
              remaining = left;
              if (left <= 0) ended = "spent";
            }
            if (quiet || typeof left !== "number") stale = false;
          } else if (method === "translate") ended = null;
          if (before.ended !== ended || before.remaining !== remaining) tellStatus();
          // Used up or refused, with a Sign-Speak key saved: the key takes over. After this answer has gone back, so the
          // page hears the answer first and the change after it.
          done = ended;
          if (ended && readable("signSpeakKey")) {
            setTimeout(() => {
              if (current?.host === self && chosenMode() !== current.mode) renew();
            }, 0);
          }
        }
        // A read that failed is not tried again from here; one answered while something was open is.
        if (stale && (!read || (reply.ok && !quiet))) reread();
        return reply;
      },
    };
    return self;
  };
  let wrapped: BackendHost | null = null;
  /**
   * Corrections go only on own keys, while the person has them on, and once for a segment and its text (Check then
   * Type it, or Send again, would repeat one). With an invitation none goes, whatever the stored setting: our server
   * does not pass them on until Sign-Speak says whether feedback costs credit. Memory only.
   */
  const corrected = new Set<string>();
  const mayCorrect = (c: Correction): boolean => {
    if (!d.mayCorrect?.()) return false;
    const key = `${c.segmentId}\n${c.correction}`;
    if (corrected.has(key)) return false;
    corrected.add(key);
    for (const k of corrected) if (corrected.size > CORRECTIONS_REMEMBERED) corrected.delete(k);
    return true;
  };

  let invitationGeneration = 0;
  const make = (): { mode: ModeKind; host: BackendHost | null } => {
    const generation = invitationGeneration;
    const onVideoMade: ConnectionDeps["onVideoMade"] = d.onVideoMade && ((...args) => {
      if (generation !== invitationGeneration) {
        args[0].uploads?.cancel();
        throw new Error("invitation changed");
      }
      d.onVideoMade!(...args);
    });
    const settings = d.settings.load();
    const mode = chosenMode();
    if (mode === "invitation") {
      const token = d.secrets.get("invitationToken");
      if (!token) return { mode: "none", host: null };
      wrapped = invitationHost(
        createBackendHost({
          backend: createHostedBackend({ baseUrl: settings.hostedUrl, token, fetch: d.fetch, put: d.put }),
          mayCorrect: () => false,
          // With no one to hand them to, video messages are not offered (the e2e run's saved example, tests).
          onVideoMade,
        }),
      );
      return { mode, host: wrapped };
    }
    if (mode === "ownKeys") {
      const signSpeakKey = d.secrets.get("signSpeakKey");
      if (!signSpeakKey) return { mode: "none", host: null };
      // Sign-Speak always on the person's key, from this process: our server is never asked for a take or a live
      // session. The invitation, when there is one, tidies the English if there is no model key, and makes video
      // messages; its seconds are not counted down, so one used up still does both. One our server refused does neither.
      const modelKey = readable("modelKey") ? d.secrets.get("modelKey") : null;
      const token = done !== "ended" && readable("invitationToken") ? d.secrets.get("invitationToken") : null;
      const invitation = token ? createHostedBackend({ baseUrl: settings.hostedUrl, token, fetch: d.fetch, put: d.put }) : null;
      return {
        mode,
        host: createBackendHost({
          backend: createOwnKeysBackend({ signSpeakKey, modelKey, invitation, fetch: d.fetch }),
          mayCorrect,
          ...(invitation ? { onVideoMade } : {}),
        }),
      };
    }
    return { mode, host: null };
  };
  const now = () => {
    if (!current) {
      ended = null;
      remaining = null;
      current = make();
      if (current.host) hosts.push(current.host);
    }
    return current;
  };
  /** On the key only because the invitation chosen is used up or refused: a new code then replaces that one, unasked. */
  const standingIn = () => now().mode === "ownKeys" && done !== null && d.settings.load().mode === "invitation" && readable("invitationToken");
  const replacing = (): Replacing => {
    const { mode } = now();
    if (mode === "ownKeys") return standingIn() ? null : "ownKeys";
    return mode === "invitation" && ended === null ? "invitation" : null;
  };
  /** The last change of mode's hang-up of the backend it left (see released). */
  let releasing: Promise<boolean> = Promise.resolve(true);
  const renew = () => {
    const old = current?.host;
    current = null;
    const next = now();
    // The old backend's live calls end with it.
    releasing = old && old !== next.host ? old.hangUpAll().catch(() => false) : Promise.resolve(true);
    for (const fn of listeners) fn();
  };

  /**
   * After a key or the way to translate was saved: made again only when the way in use changes, or a key it uses does.
   * A key saved while the invitation is in use hangs up nothing and keeps what is known of the invitation.
   */
  const renewIfChanged = () => {
    if (!current || chosenMode() !== current.mode || current.mode === "ownKeys") renew();
    else tellStatus();
  };

  const status = (): AccountStatus => {
    const { mode } = now();
    return {
      mode,
      chosen: d.settings.load().mode,
      invitation: readable("invitationToken"),
      ended: mode === "invitation" ? ended : null,
      remainingSeconds: mode === "invitation" ? remaining : null,
      keys: { signSpeakKey: d.secrets.has("signSpeakKey"), modelKey: d.secrets.has("modelKey") },
    };
  };

  return {
    mode: () => now().mode,
    refresh: renew,
    status,
    saveKey(name, value) {
      const key = value === null ? null : cleanKey(value);
      if (value !== null && key === null) return "refused";
      if (d.canSave && !d.canSave()) return "storage";
      try {
        d.secrets.set(name, key);
      } catch {
        return "storage";
      }
      renewIfChanged();
      return key === null ? "removed" : "saved";
    },
    useMode(mode) {
      const there = mode === "ownKeys" ? readable("signSpeakKey") : readable("invitationToken");
      if (!there) return false;
      // Choosing the invitation again asks our server again: if it is still used up, the key takes over again.
      if (mode === "invitation") done = null;
      d.settings.save({ mode });
      renewIfChanged();
      return true;
    },
    onStatus(fn) {
      statusListeners.add(fn);
      return () => void statusListeners.delete(fn);
    },
    async readAllowance() {
      const { mode, host } = now();
      if (mode !== "invitation" || !host || ended === "ended") return;
      await host.handle("allowance", []);
    },
    host: () => now().host,
    recheck() {
      if (current && chosenMode() !== current.mode) renew();
    },
    replacing,
    ended: () => (now().mode === "invitation" ? ended : null),
    keyReady: () => readable("signSpeakKey"),
    invitationRefused: () => done === "ended" || ended === "ended",
    busy: () => hosts.some((h) => h.busy()),
    async claim(typed, replace) {
      const code = claimCodeFrom(typed);
      if (!code) return { ok: false, why: "format" };
      if (replacing() !== null && !replace) return { ok: false, why: "inUse" };
      if (d.canSave && !d.canSave()) return { ok: false, why: "storage" };
      // A Sign-Speak key that was the way to translate stays so: the invitation then tidies the English and makes video
      // messages. That is the saved choice, or the only way there (no invitation before this one). Read from what is
      // stored, not from what can be read now: a keychain still locked must not turn a saved choice off. On the key only
      // because the invitation chosen ran out, the new invitation is the person's choice again.
      const keepKeys = d.secrets.has("signSpeakKey") && (d.settings.load().mode === "ownKeys" || !d.secrets.has("invitationToken"));
      const claimed = await claimInvitation({ baseUrl: d.settings.load().hostedUrl, fetch: d.fetch }, code);
      if (!claimed.ok) return claimed;
      try {
        d.secrets.set("invitationToken", claimed.token);
      } catch {
        return { ok: false, why: "storage" };
      }
      done = null;
      invitationGeneration++;
      d.onInvitationChanged?.();
      d.settings.save({ mode: keepKeys ? "ownKeys" : "invitation" });
      renew();
      return { ok: true };
    },
    onChange(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    async hangUpAll() {
      await Promise.all(hosts.map((h) => h.hangUpAll()));
    },
    released: () => releasing,
    async settled() {
      await Promise.all(hosts.map((h) => h.settled()));
    },
    videoMessages() {
      const token = readable("invitationToken") ? d.secrets.get("invitationToken") : null;
      if (!token) return null;
      const baseUrl = d.settings.load().hostedUrl;
      const doFetch = d.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
      // The invitation's allowance, asked once for what is asked at the same time (whether voicemails are offered, and
      // the voices), and afresh after.
      let asking: Promise<Allowance> | null = null;
      const allowance = () =>
        (asking ??= createHostedBackend({ baseUrl, token, fetch: d.fetch })
          .allowance()
          .finally(() => (asking = null)));
      return {
        list: () => listMessages(doFetch, baseUrl, token),
        remove: (id) => createHostedBackend({ baseUrl, token, fetch: d.fetch }).deleteVideoMessage(id),
        addSpoken: (id, voiceId) => createHostedBackend({ baseUrl, token, fetch: d.fetch }).addSpokenVersion!(id, voiceId),
        // The voices the panel offers, from the same allowance (watchBackend.ts).
        voices: () => allowance().then((a) => (a.videoMessages === true ? (a.spokenVoices ?? []) : [])),
        // Voicemails of a spoken version: offered as our server's allowance for the invitation says (an ended
        // one is refused, and so not offered); the numbers go to our server only, with the token.
        voicemail: {
          offered: () => allowance().then((a) => a.voicemail === true, () => false),
          leave: (id, input) => createHostedBackend({ baseUrl, token, fetch: d.fetch }).leaveVoicemail!(id, input),
          status: (id, voicemailId) => createHostedBackend({ baseUrl, token, fetch: d.fetch }).voicemailStatus!(id, voicemailId),
        },
      };
    },
  };
}
