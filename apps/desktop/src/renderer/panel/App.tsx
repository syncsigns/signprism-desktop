// The panel's page: core's Composer, driven by the app's keys. The sign key opens the panel on the app in front, or
// ends the take when it is up; Escape held by the app cancels. The page tells the app its stage and its size, and the
// window follows (main/panel.ts).
//
// The backend is the main process's (ipcBackend.ts): with an invitation or the person's own keys, every request goes
// there, and the page never holds a token or a key. With neither, the sign key opens the box for an invitation's code.
// The saved example runs here only when the main process says so (an app run from source that asks, or the e2e run).
//
// With an invitation, the panel reads what it has left at each open. Until it knows whether our server is in practice
// it claims neither way: no English while signing, and no practice note; a take's English marked as practice gets
// the note and goes to the check, never typed by itself. An invitation refused or used up shows the code box.
//
// My signs: what the person's own signs came back as is learned here from their corrections, and kept in the settings
// file with the names. The note's offer asks this page to send the take again with the offer taken. A sign is also
// added by signing it (core's AddSign, in place of the Composer while it lasts): its words chosen are learned the same
// way, and its video clips go to main only to be kept on this computer, encrypted. Nothing is typed, copied or sent.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { correctionFor, createLiveSession, finalEnglish, openCamera, usedLanguage, withOfferTaken } from "@signtype/core";
import type { Backend, ContextSettings, Destination, LeftOut, SessionState, Stage, Take, VoiceId } from "@signtype/core";
import { createReplayBackend } from "@signtype/core/replay";
import { AddSign, Composer, oneTracker } from "@signtype/core/ui";
import type { ComposerHandle, ComposerSettings, SendOutcome, SessionDevices } from "@signtype/core/ui";
import type { ModeKind } from "../../main/connection";
import type { DesktopSettings } from "../../main/settingsStore";
import type { PanelInfo, SendMeta } from "../../preload/api";
import { invitationLine } from "../../shared/invitationLine";
import { keepAppIn } from "../../shared/keepAppIn";
import { cameraLayout, panelWidth } from "../../shared/panelSize";
import { takeNumbers } from "../../shared/takeNumbers";
import { InvitationPanel, PracticeNote } from "./Invitation";
import type { InvitationView } from "./Invitation";
import { createIpcBackend } from "./ipcBackend";
import { leaveVoicemail } from "../settings/voicemail";
import { createVideoLinker } from "./videoLink";
import { watchBackend } from "./watchBackend";
import { clipCap } from "./takeCap";
import type { Ended } from "./watchBackend";
import { REPLAY, REPLAY_DELAY } from "./replay";
import { createMySigns } from "./mySigns";
import { saveChange } from "./saveSettings";
import { watchedCamera } from "./watchCamera";

/** Typing at the cursor, an email draft, a new post; and a video message, with an invitation whose server makes them. */
const DESTINATIONS: Destination[] = ["type", "email", "post"];
const WITH_VIDEO: Destination[] = [...DESTINATIONS, "video"];

/** The live session's frame encoder, a worker served from the app's own files (electron.vite.config.ts). */
const ENCODER_URL = "/frame-encoder.js";

/**
 * The hand tracker, from the app's own files (electron.vite.config.ts copies them from core's assets/mediapipe), on
 * the graphics card unless the graphics are drawn in software. One for the page, kept, and made while the page is
 * idle after it loads, so the first take does not wait for it: with it, live starts when the hands rise, and a
 * take with no hands in it shows "no hands" and sends nothing.
 */
const HANDS_BASE = "/hands";
const handTracker = oneTracker(async () => {
  const { createHandTracker } = await import("@signtype/core/hands");
  return createHandTracker({ wasmBaseUrl: HANDS_BASE, modelUrl: `${HANDS_BASE}/hand_landmarker.task` });
});

/** The backend for a mode: the main process's, the saved example, or none yet. */
function backendFor(mode: ModeKind | null): Backend | null {
  if (mode === "replay") return createReplayBackend(REPLAY, { delayMs: REPLAY_DELAY });
  if (mode === "invitation" || mode === "ownKeys") return createIpcBackend(window.stt.backend);
  return null;
}

/** How long a tap waits for the server's answer when the invitation was known to have ended. */
const ENDED_RECHECK_MS = 1000;

/** The stages that hold English: an invitation that ends then waits for the next open. */
const HOLDS_ENGLISH = new Set<Stage>(["shaping", "check", "preparing", "sending", "done"]);

/** How many sent takes the page keeps for Check. */
const KEEP_SENT = 8;

export function App({ info, initial }: { info: PanelInfo; initial: DesktopSettings }) {
  const [settings, setSettings] = useState(initial);
  // Changed in the settings window: the panel takes the new names and contexts at once.
  useEffect(() => window.stt.onSettings(setSettings), []);
  const [context, setContext] = useState<{ appName: string | null }>({ appName: null });
  const [asked, setAsked] = useState(0);
  const [stage, setStage] = useState<Stage>("idle");
  const [finishing, setFinishing] = useState(false);
  const handle = useRef<ComposerHandle>(null);
  /**
   * The takes sent lately, as they were, by number: the note's Check names one, and the check panel opens on that one,
   * whatever was sent since (a take left on the clipboard is sent too, but never typed).
   */
  const sent = useRef(new Map<number, SessionState>());
  /** Numbers that never repeat across reloads of this page. */
  const [nextId] = useState(() => takeNumbers(Date.now()));
  /** The take the check panel shows again: Type it from there replaces it. */
  const reviewing = useRef<number | null>(null);
  /** The next tap opens the panel (the sign key or the tray's Sign), not the end of a take: the allowance is read then. */
  const opening = useRef(false);
  /**
   * A tap is waiting on the server's answer (ENDED_RECHECK_MS at most), with the panel saying so: another tap meanwhile
   * changes nothing. Cancel forgets it, so the answer then opens nothing.
   */
  const rechecking = useRef<object | null>(null);
  const [tapDrawn, setTapDrawn] = useState(0);
  const [review, setReview] = useState<{ state: SessionState; n: number } | null>(null);
  const [mode, setMode] = useState<ModeKind | null>(null);
  /** Counts the main process's changes: a new invitation in the same mode is a new one. */
  const generationNow = useRef(0);
  const [generation, setGeneration] = useState(0);
  /** What the main process knows, in this run, of the invitation's end: then its token is not sent at load. */
  const endedInMain = useRef<Ended | null>(null);
  /**
   * The invitation's seconds left as the main process knows them: from a read made with nothing of this invitation's
   * open, never one made during a clip (short by what our server holds for it). Each clip's cap comes from this.
   */
  const timeLeftInMain = useRef<number | null>(null);
  /**
   * A Sign-Speak key is saved: an invitation used up or refused gives way to it in the main process, so the panel shows
   * no box for that. Without one, the box offers the key.
   */
  const [keyReady, setKeyReady] = useState(false);
  const keyReadyNow = useRef(false);
  keyReadyNow.current = keyReady;
  /** The mode the panel last drew: a move from the invitation to the key is told apart from a first load. */
  const modeBefore = useRef<ModeKind | null>(null);
  /**
   * The key took over while a take was being translated: when the invitation's refusal holds its recording (or, with
   * no key known at the refusal, shows it on the error card), that same recording goes once more, on the key. Never the
   * camera.
   */
  const resendOnKey = useRef(false);
  /**
   * A recording refused by the invitation is held on the translating panel (Composer's holdRefused, while a key is
   * saved): no error card shows, and the window never takes the keyboard from the app the English goes to.
   */
  const [heldRefusal, setHeldRefusal] = useState(false);
  /** Our server refused this invitation, as an answer said (never a read): a clip from now on goes on the key. */
  const [serverRefused, setServerRefused] = useState(false);
  useEffect(() => {
    let current = true;
    void window.stt.connection().then((c) => {
      if (!current) return;
      endedInMain.current = c.ended;
      timeLeftInMain.current = c.timeLeft;
      setKeyReady(c.keyReady);
      setMode(c.mode);
    });
    const off = window.stt.onConnection((c) => {
      endedInMain.current = c.ended;
      timeLeftInMain.current = c.timeLeft;
      setKeyReady(c.keyReady);
      setMode(c.mode);
      setGeneration(++generationNow.current);
    });
    return () => {
      current = false;
      off();
    };
  }, []);
  /** Our server in practice, as last told: null until known. Own keys never are. */
  const [practice, setPractice] = useState<boolean | null>(null);
  /**
   * Our server makes video messages now, as the allowance last said. Never on own keys (no video host) and never in
   * practice (the English is a sample, not the person's signing): the check panel then has no Video message.
   */
  const [voicemailOn, setVoicemailOn] = useState(false);
  const [videoOn, setVideoOn] = useState(false);
  /** The voices a video message's spoken version may be in, as the allowance last said: usually none. */
  const [spokenVoices, setSpokenVoices] = useState<string[]>([]);
  /** The most characters one may be, as the allowance last said; null when not said. */
  const [spokenLongest, setSpokenLongest] = useState<number | null>(null);
  const [linkFor] = useState(createVideoLinker);
  /** The seconds the invitation has left, as last read; null without a limit or before it is read. */
  const [remaining, setRemaining] = useState<number | null>(null);
  /**
   * The invitation in use was refused, or its time is used up, as last answered: at the person's tap the code box shows
   * in place of the camera. Every answer sets it both ways. Never opens anything by itself.
   */
  const [ended, setEnded] = useState<Ended | null>(null);
  /** The same, at once: a tap waiting on an answer reads it before the page renders again. */
  const endedNow = useRef<Ended | null>(null);
  const tellEnded = useCallback((e: Ended | null) => {
    endedNow.current = e;
    setEnded(e);
  }, []);
  const backend = useMemo(() => {
    const b = backendFor(mode);
    if (!b || mode !== "invitation") return b;
    // An answer that comes back after the panel moved to the key (a request the invitation had under way) says nothing of it.
    const ifInvitation =
      <T,>(fn: (v: T) => void) =>
      (v: T) => {
        if (modeNow.current === "invitation" && generationNow.current === generation) fn(v);
      };
    return watchBackend(b, {
      practice: ifInvitation(setPractice),
      ended: ifInvitation((why: Ended | null) => {
        if (why === null) setServerRefused(false);
        tellEnded(why);
      }),
      refused: ifInvitation(() => setServerRefused(true)),
      videoMessages: ifInvitation(setVideoOn),
      voicemail: ifInvitation(setVoicemailOn),
      spokenVoices: ifInvitation(setSpokenVoices),
      spokenLongest: ifInvitation(setSpokenLongest),
    });
  }, [mode, generation, tellEnded]);
  const modeNow = useRef(mode);
  modeNow.current = mode;
  // The time left and the end, the way to translate the same: a clip's cap and the code box follow them.
  useEffect(
    () =>
      window.stt.onTimeLeft((t) => {
        timeLeftInMain.current = t.timeLeft;
        endedInMain.current = t.ended;
        if (modeNow.current !== "invitation") return;
        setRemaining(t.timeLeft);
        tellEnded(t.ended);
      }),
    [tellEnded],
  );
  const backendNow = useRef(backend);
  backendNow.current = backend;
  /** Reads the invitation's allowance again (at each open); what it says reaches the panel through the watch. */
  const readAllowance = useCallback(
    () => (modeNow.current === "invitation" ? backendNow.current?.allowance().then(() => {}, () => {}) : undefined) ?? Promise.resolve(),
    [],
  );
  useEffect(() => {
    setPractice(mode === "ownKeys" ? false : null);
    setVideoOn(false);
    setVoicemailOn(false);
    setSpokenVoices([]);
    setRemaining(mode === "invitation" ? timeLeftInMain.current : null);
    setServerRefused(false);
    // Known in the main process to have ended: kept, and the dead token is sent again only at the person's tap.
    tellEnded(mode === "invitation" ? endedInMain.current : null);
    if (mode === "ownKeys") {
      // The key took over: a box about the invitation's end has nothing more to say.
      setInvite((v) => (v?.kind === "ask" && v.why ? null : v));
      if (modeBefore.current === "invitation") {
        // A take just starting (the camera open, no hands yet, nothing signed): let go, and opened again on the key, by
        // the same tap. Once the hands have risen (by the session's own state, which the stage told here may lag), the
        // take goes on: its recording goes to the key after Done.
        // Its recording goes to the key, where no invitation's seconds count: it may run to the 30-second limit, but only
        // once the live call it had on our server's grant is hung up, answered as done. If that hang-up failed, the
        // call may still be streaming on our credit, and the clip keeps its cap.
        if (handle.current?.letGoIfWaiting()) setTapDrawn((n) => n + 1);
        else {
          void window.stt.released().then(
            (ok) => { if (ok && modeNow.current === "ownKeys") handle.current?.liftCap(); },
            () => {},
          );
        }
        // A take after Done: if the invitation refuses it, its recording goes once more, on the key.
        const at = handle.current?.stage();
        if (at === "translating" || at === "error") resendOnKey.current = true;
      }
    }
    if (mode !== "ownKeys") resendOnKey.current = false;
    modeBefore.current = mode;
    if (mode === "invitation" && !endedInMain.current) backend?.allowance().catch(() => {});
    // On own keys with an invitation too, video messages are still made through the invitation: the allowance says
    // whether it makes them now. Its seconds are never shown: they are not counted down on the person's key.
    let gone = false;
    if (mode === "ownKeys") {
      backend?.allowance().then(
        (a) => {
          if (gone) return;
          setVoicemailOn(a.videoMessages === true && a.voicemail === true && !a.practice);
          setVideoOn(a.videoMessages === true);
          setSpokenVoices(a.videoMessages === true ? (a.spokenVoices ?? []) : []);
          setSpokenLongest(a.spokenLongest ?? null);
        },
        () => {},
      );
    }
    return () => {
      gone = true;
    };
  }, [mode, backend, generation, tellEnded]);
  /**
   * English while signing: with a real backend known not to be in practice (a practice server has no live sessions;
   * while unknown, the take is a recording, and nothing is said either way).
   */
  const live = info.live && (mode === "ownKeys" || (mode === "invitation" && practice === false));
  const devices = useMemo<Partial<SessionDevices>>(
    () => ({
      handTracker,
      createLive: live ? (o) => createLiveSession({ ...o, encoderUrl: ENCODER_URL }) : null,
      // The real camera, told to the tray as it opens and closes.
      openCamera: watchedCamera(openCamera, (on) => window.stt.camera(on)),
    }),
    [live],
  );
  // The tracker is made once the page is idle, as soon as the app can translate (an invitation or own keys), so the
  // first tap does not wait for it. With neither, or with the saved example, it is not made ahead.
  const translates = mode === "invitation" || mode === "ownKeys";
  useEffect(() => {
    if (!translates) return;
    const id = window.requestIdleCallback(() => void handTracker().catch(() => {}), { timeout: 3000 });
    return () => window.cancelIdleCallback(id);
  }, [translates]);
  /** The invitation's panel, in place of the Composer: the code box, a link's question, or the invitation just added. */
  const [invite, setInvite] = useState<InvitationView | null>(null);
  const stageNow = useRef(stage);
  stageNow.current = stage;

  // The sign key: a new context when it opens the panel, then a tap once the panel has it.
  useEffect(
    () =>
      window.stt.onSign((next) => {
        if (next) {
          setContext(next);
          reviewing.current = null;
          opening.current = true;
        }
        setAsked((n) => n + 1);
      }),
    [],
  );
  useEffect(() => {
    if (asked === 0) return;
    const opens = opening.current;
    opening.current = false;
    // With neither an invitation nor keys, the sign key opens the code box; while it shows, a tap changes nothing.
    if (modeNow.current === "none") return setInvite((v) => v ?? { kind: "ask" });
    if (modeNow.current === null || rechecking.current) return;
    if (modeNow.current !== "invitation" || !opens) return handle.current?.tap();
    // An open with an invitation: what it has left is read again, once. Known to have ended, the answer is waited for,
    // a second at most: time added or the invitation good again opens the camera; otherwise the code box, saying why
    // (with the last known state if the server cannot be reached).
    // With a Sign-Speak key saved, the invitation's end never stands in the way: the camera opens at once, and the main
    // process moves to the key if our server refuses the invitation.
    if (!endedNow.current || keyReadyNow.current) {
      handle.current?.tap();
      void readAllowance();
      return;
    }
    // The panel shows at once, saying it is asking.
    const wait = {};
    rechecking.current = wait;
    setInvite((v) => v ?? { kind: "checking" });
    void Promise.race([readAllowance(), new Promise((r) => setTimeout(r, ENDED_RECHECK_MS))]).then(() => {
      if (rechecking.current !== wait) return;
      rechecking.current = null;
      const why = endedNow.current;
      if (why) return setInvite((v) => (v?.kind === "checking" ? { kind: "ask", why } : v));
      setInvite((v) => (v?.kind === "checking" ? null : v));
      // Tapped once the answer is drawn: the time it added is the take's cap.
      setTapDrawn((n) => n + 1);
    });
  }, [asked, readAllowance]);
  useEffect(() => {
    if (tapDrawn > 0) handle.current?.tap();
  }, [tapDrawn]);
  // The invitation's refusal of a take, after the key took over: the recording held goes once, on the key, straight
  // from the translating panel (held there with a key saved; on the error card if the refusal came before the key was
  // known). With none held, the panel shows that it could not translate and waits for the person.
  useEffect(() => {
    if (!resendOnKey.current || mode !== "ownKeys") return;
    if (heldRefusal || stage === "error") {
      resendOnKey.current = false;
      handle.current?.resend();
      return;
    }
    if (stage !== "translating") resendOnKey.current = false;
  }, [stage, mode, heldRefusal]);
  // Told during a take the person started that the invitation has ended: unless the panel holds English (which stays,
  // to be sent or copied), the take goes and the code box shows in its place. While idle it is only remembered.
  useEffect(() => {
    if (!ended || stageNow.current === "idle" || HOLDS_ENGLISH.has(stageNow.current)) return;
    // With a key saved, the panel's own reads decide nothing (a live grant holding the seconds reads as 0): the main
    // process moves to the key on our server's refusal, and the take is handled then.
    if (keyReadyNow.current) return;
    handle.current?.cancel();
    setInvite((v) => (v?.kind === "link" ? v : { kind: "ask", why: ended }));
  }, [ended]);
  // The box shows because the invitation had ended, and a late answer says it is good after all: the box says so, and
  // offers Sign.
  useEffect(() => {
    if (ended === null) setInvite((v) => (v?.kind === "ask" && v.why ? { kind: "added" } : v));
  }, [ended]);
  const inviteNow = useRef(invite);
  inviteNow.current = invite;
  /** The invitation's panel closes; a wait on the server's answer is forgotten with it. */
  const closeInvite = useCallback(() => {
    rechecking.current = null;
    setInvite(null);
  }, []);
  useEffect(
    () =>
      window.stt.onCancel(() => {
        if (inviteNow.current) closeInvite();
        else handle.current?.cancel();
      }),
    [closeInvite],
  );
  // A link asked for an invitation: the panel asks first (the main process sends it only while the panel is idle).
  useEffect(() => window.stt.onClaimLink((link) => setInvite({ kind: "link", code: link.code, replacing: link.replacing })), []);
  // Check on the note: the last message, at the check, in the app it was typed into.
  useEffect(
    () =>
      window.stt.onReview(({ appName, id }) => {
        const state = sent.current.get(id);
        if (!state) return;
        setContext({ appName });
        reviewing.current = id;
        setReview((prev) => ({ state, n: (prev?.n ?? 0) + 1 }));
      }),
    [],
  );
  useEffect(() => {
    if (review) handle.current?.review(review.state);
  }, [review]);
  const mySigns = useMemo(
    () =>
      createMySigns({
        update: (change) => void saveChange(change, { set: setSettings, save: window.stt.saveSettings, reload: window.stt.settings }),
        keep: (change) => saveChange(change, { set: setSettings, save: window.stt.saveSettings, reload: window.stt.settings }),
      }),
    [],
  );
  /** The send as this render has it, for the note's offer, which comes from outside React. */
  const sendTakeNow = useRef<((d: Destination, english: string, s: SessionState, replaces: number | null) => Promise<SendOutcome>) | null>(null);
  // The note's offer (My signs): the take as it was sent, with its first offer taken, typed in place of the first text.
  // Main asks only while the panel is down; a page that has since lost that take, or is past idle, sends nothing.
  useEffect(
    () =>
      window.stt.onTakeOffer((id) => {
        const state = sent.current.get(id);
        const next = state ? withOfferTaken(state, 0) : null;
        // Gone from this page, or busy: main shows the note again, saying nothing was changed.
        if (!next || (stageNow.current !== "idle" && stageNow.current !== "done") || !sendTakeNow.current) return window.stt.offerLost(id);
        void sendTakeNow.current("type", finalEnglish(next), next, id).catch(() => {});
      }),
    [],
  );

  /**
   * The sign being added by signing it (My signs), when main asked: the panel teaches it in place of the Composer until
   * it closes. Main asks only while the panel is down, and only with an invitation or own keys.
   */
  const [teach, setTeach] = useState<{ signId: string; meaning: string; n: number } | null>(null);
  useEffect(
    () =>
      window.stt.onTeachSign((sign) => {
        setTeach((t) => ({ ...sign, n: (t?.n ?? 0) + 1 }));
        // What the invitation has left is read again, as at each open: its line shows before the first clip.
        void readAllowance();
      }),
    [readAllowance],
  );
  const endTeach = useCallback(() => {
    setTeach(null);
    setFinishing(false);
    setStage("idle");
  }, []);
  /** A video clip of the sign being taught, to main to keep on this computer (encrypted there). Never sent anywhere. */
  const keepClip = (signId: string, take: Take) => {
    if (!take.blob.size) return;
    void take.blob
      .arrayBuffer()
      .then((bytes) => window.stt.keepSignClip(signId, new Uint8Array(bytes), take.mimeType))
      .catch(() => {});
  };
  // The line about signing time, as the app shows it for the way the person is connected (the tray's line).
  const timeLine = mode === "invitation" || mode === "ownKeys" ? invitationLine({ mode, invitation: true, ended, remainingSeconds: remaining }) : null;

  // A change shows at once; if the app cannot write it, the settings on screen go back to what is kept.
  const update = useCallback((change: Partial<DesktopSettings>) => {
    void saveChange(change, { set: setSettings, save: window.stt.saveSettings, reload: window.stt.settings });
  }, []);

  // Known to be practice: every context checks first, so the camera panel says the English goes to the check, as it
  // will (the session never types a sample by itself, known or not).
  const checked = (c: ContextSettings): ContextSettings => (practice === true ? { ...c, after: "check" } : c);
  // What later My signs changes build on: the names and signs as this render has them (mySigns.ts).
  mySigns.seen(settings.names, settings.signs);
  const composerSettings: ComposerSettings = {
    names: settings.names,
    signs: settings.signs,
    noticeSeen: settings.noticeSeen,
    contexts: practice === true ? settings.contexts.map((c) => ({ ...c, settings: checked(c.settings) })) : settings.contexts,
    fallback: checked(settings.fallback),
    onNoticeSeen: () => update({ noticeSeen: true }),
    onContextChosen: (appName, id) => update({ contexts: keepAppIn(settings.contexts, appName, id) }),
    // A name typed in while correcting, added to the list with the words it replaced; a name already on the list,
    // typed in place of other words; a change put back; words learned unasked, forgotten (mySigns.ts).
    onRemember: mySigns.onRemember,
    onLearn: mySigns.onLearn,
    onPutBack: mySigns.onPutBack,
    onForget: mySigns.onForget,
    // Settings opens in its own window; the panel and its check stay as they are.
    onSettings: (section) => window.stt.openSettings(section),
    recentLanguages: settings.recentLanguages,
    onLanguageUsed: (code) => update({ recentLanguages: usedLanguage(settings.recentLanguages, code) }),
    // A video message's spoken version: the voices offered, and the one last chosen, kept in settings.
    voicemail: voicemailOn && !ended && practice === false ? {
      videophone: settings.videophone,
      onVideophone: (videophone) => update({ videophone }),
      leave: (id, input) => leaveVoicemail((request) => window.stt.settingsPage.videoLinkVoicemail(request), id, input),
      status: (id, voicemailId) => window.stt.settingsPage.videoLinkVoicemailStatus(id, voicemailId).catch(() => null),
    } : undefined,
    spoken: spokenVoices.length
      ? { voices: spokenVoices, voiceId: settings.voiceId, onVoice: (voiceId) => update({ voiceId }), ...(spokenLongest !== null ? { longest: spokenLongest } : {}) }
      : undefined,
  };

  /** A take sent to main: typed, drafted or posted. `replaces`: the take it takes the place of (Type it after Check, the note's offer). */
  const sendTake = (d: Destination, english: string, s: SessionState, replaces: number | null, voiceId: VoiceId | null = null, leftOut: LeftOut = {}): Promise<SendOutcome> => {
    const id = nextId();
    sent.current.set(id, s);
    // A few are enough: Check opens only the last one typed.
    for (const old of sent.current.keys()) if (sent.current.size > KEEP_SENT) sent.current.delete(old);
    // A correction, on own keys only, when the person turned them on and edited a take whose English came as one
    // segment: after the English has gone, and a failure is silent (correction.ts in core). Main checks again,
    // and sends one at most for a segment and its text.
    const correction = mode === "ownKeys" && settings.feedbackOptIn ? correctionFor(s) : null;
    const page = backend;
    // My signs: the first change only offered, for the note to offer; on English typed as shaped, never edited.
    const offer = d === "type" && !s.other && s.edited === null ? (s.shaped?.offers?.[0] ?? null) : null;
    const meta: SendMeta = {
      id,
      replaces,
      ...(offer ? { offer: { meaning: offer.meaning, was: offer.was } } : {}),
      style: s.preset,
      unsure: s.shaped?.doubtful.length ?? 0,
      // Kept as translated is not a doubt; markers lost is: some parts may be wrong, none marked. So is anything
      // the check did not find in another language.
      mayBeWrong: s.shaped?.markersLost === true || (d !== "video" && typeof s.other?.result === "object" && s.other.result.missing.length > 0),
      // The note names another language; a video message is always in English.
      language: d !== "video" && s.other ? s.other.language : "en",
      subject: s.subject,
      // A practice sample is never kept in the history.
      practice: practice === true || s.takes.some((t) => t.translation.practice === true),
    };
    // A video message is made first (its clips go from the main process), then its link is typed as English is. The
    // send is done then: a spoken version is made apart (main follows it, the note and the list say how it went), and
    // the done panel, while it is up, says so too. It never holds the panel or the next tap.
    const sending =
      d === "video" && page
        ? linkFor(page, s, english, voiceId, leftOut).then(async ({ url, spoken }) => {
            const out = await window.stt.send(d, url, meta);
            // Once made, its file can be saved, and on a Mac shared, from the done panel (main finds the link by its
            // address, for a link made in this run only).
            const audioFile = { save: () => window.stt.linkAudio.save(url), ...(window.stt.linkAudio.canShare ? { share: () => window.stt.linkAudio.share(url) } : {}) };
            return spoken ? { ...(out ?? {}), spoken, audioFile } : out;
          })
        : window.stt.send(d, english, meta);
    if (correction && page?.feedback) void sending.then(() => page.feedback?.(correction)).catch(() => {});
    return sending;
  };
  sendTakeNow.current = sendTake;

  // The invitation's panel shows as the notice does: solid, with the keyboard.
  const shownStage: Stage = invite ? "notice" : stage;
  const shownFinishing = invite ? false : finishing;
  // The window is exactly the panel: the page is laid out at the stage's width, and its height is measured.
  const width = panelWidth(shownStage, shownFinishing);
  const layout = cameraLayout(window.screen.availHeight, live);
  const panel = useRef<HTMLDivElement>(null);
  // The first report tells main the page hears the sign key, so it is held until the mode is known: a tap given
  // before then found nothing to open, and the panel stayed down (seen after a crashed page was loaded again).
  const modeKnown = mode !== null;
  useLayoutEffect(() => {
    const el = panel.current;
    if (!el || !modeKnown) return;
    const report = () => {
      const height = Math.ceil(el.getBoundingClientRect().height);
      if (height > 0) window.stt.report({ stage: shownStage, finishing: shownFinishing, width, height });
    };
    report();
    const observer = new ResizeObserver(report);
    observer.observe(el);
    return () => observer.disconnect();
  }, [shownStage, shownFinishing, width, modeKnown]);

  useEffect(() => {
    document.documentElement.toggleAttribute("data-short", layout.short);
  }, [layout.short]);

  const style = { width, "--st-camera-h": `${layout.cameraPx}px`, "--st-window-radius": `${info.radius}px` } as CSSProperties;
  return (
    <div ref={panel} id="panel" data-glass={info.glass} data-mode={mode ?? undefined} style={style}>
      {practice === true && !invite && stage !== "idle" ? <PracticeNote /> : null}
      {invite ? (
        <InvitationPanel
          view={invite}
          claim={window.stt.claim}
          onClaimed={() => setInvite({ kind: "added" })}
          onSign={() => {
            setInvite(null);
            setAsked((n) => n + 1);
          }}
          onClose={closeInvite}
          onOwnKey={
            keyReady
              ? undefined
              : () => {
                  closeInvite();
                  window.stt.openSettings("ownKeys");
                }
          }
        />
      ) : null}
      {!backend ? <div aria-hidden="true" data-stage="idle" className="h-px" /> : null}
      {backend && teach ? (
        <div hidden={invite !== null}>
          <AddSign
            key={teach.n}
            ref={handle}
            meaning={teach.meaning}
            names={settings.names}
            backend={backend}
            devices={devices}
            maxTakeMs={clipCap({ remaining, keyReady, refused: serverRefused })}
            glass={info.glass}
            context={context}
            noticeSeen={settings.noticeSeen}
            onNoticeSeen={() => update({ noticeSeen: true })}
            timeLine={timeLine}
            learned={settings.signs.find((x) => x.id === teach.signId)?.readings.map((r) => r.text)}
            onLearn={(reading) => void mySigns.onLearn(teach.meaning, reading)}
            onClip={(take) => keepClip(teach.signId, take)}
            onClose={endTeach}
            onStageChange={setStage}
            onFinishing={setFinishing}
            cameraTakesKeyboard={false}
          />
        </div>
      ) : null}
      {backend && !teach ? (
      <div hidden={invite !== null}>
      <Composer
        ref={handle}
        // The window never takes the keyboard while the camera is on (panelController): nothing there to type into.
        cameraTakesKeyboard={false}
        backend={backend}
        devices={devices}
        // The invitation's seconds, as read with nothing open, cap a clip as it starts; lifted only once our server
        // refused the invitation with a key saved (takeCap.ts).
        maxTakeMs={clipCap({ remaining, keyReady, refused: serverRefused })}
        // With a key saved, a recording the invitation refuses is held for the key: no error card, no keyboard taken.
        holdRefused={keyReady}
        onRefusalHeld={setHeldRefusal}
        mayCheck={mode === "invitation" && practice === null}
        destinations={videoOn && (mode === "ownKeys" || (mode === "invitation" && practice === false)) ? WITH_VIDEO : DESTINATIONS}
        onSend={(d, english, s, extra) => sendTake(d, english, s, reviewing.current, extra.voiceId, { ...(extra.video === false ? { video: false } : {}), ...(extra.text === false ? { text: false } : {}) })}
        context={context}
        settings={composerSettings}
        glass={info.glass}
        onStageChange={setStage}
        onFinishing={setFinishing}
      />
      </div>
      ) : null}
    </div>
  );
}
