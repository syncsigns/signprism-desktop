// The panels, one at a time, as the session moves. The same component runs in the desktop app's window and in the
// browser version; the page around it supplies the backend, what happens on send, and the hand tracker.
import { useEffect, useImperativeHandle, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode, Ref } from "react";
import { strings } from "../copy/strings";
import { finalEnglish, mayType, readyFor, reduceSession, sentText } from "../session/machine";
import type { SessionEvent, SessionState, Stage } from "../session/machine";
import { useSession } from "../session/useSession";
import type { SendOutcome, SessionDevices, SessionView } from "../session/useSession";
import type { ContextLook } from "../shape/presets";
import type { AudioFileActions, Backend, Context, ContextSettings, Destination, Language, LeftOut, MySign } from "../types";
import { CameraPanel } from "./CameraPanel";
import { createVideoLinker } from "../destinations/videoLinks";
import type { VoicemailActions } from "./DirectVoicemail";
import { CheckPanel, mainDestination } from "./CheckPanel";
import { offeredVoices, type VoiceId } from "../spoken/voices";
import { leftOutOf, type MixChoice, mixWaiting, type SpokenChoice, spokenLength, spokenVoice } from "./SpokenStep";
import { choiceFor, contextChoices } from "./contexts";
import { ErrorCard, NoHandsCard } from "./ErrorCard";
import { Notice } from "./Notice";
import { DonePanel, doneWords, IdlePanel, WaitingPanel } from "./StatusPanels";

export interface ComposerSettings {
  /** Names and unusual words, passed to translation as its hint. */
  names: string[];
  /** The person's own signs, learned from their corrections (My signs), for shaping. None when not given. */
  signs?: MySign[];
  noticeSeen: boolean;
  /** The person's contexts, in order. The app in front picks one; the chip can pick another. */
  contexts: Context[];
  /** The settings for an app that no context lists. */
  fallback: ContextSettings;
  onNoticeSeen(): void;
  /** The person chose to keep the app in this context from now on. */
  onContextChosen(appName: string | null, contextId: string): void;
  /**
   * The person chose another context on the chip. A page that remembers each choice from this (the browser version)
   * needs no offer to keep the app there, so the offer does not show when this is given.
   */
  onContextChanged?(contextId: string): void;
  /**
   * The person chose to add a name they typed in while correcting; with none, no name is offered. False (or a promise
   * of false) when it could not be added.
   */
  onRemember?(name: string, reading?: string): boolean | void | Promise<boolean>;
  /**
   * My signs: a name already on the list was typed in place of `reading` while correcting, so its sign came back as
   * that; the page keeps it with learn(). With none, nothing is learned for names already on the list.
   */
  onLearn?(meaning: string, reading: string): boolean | void;
  /** My signs: the person put back a change from `reading` to `meaning`; the page counts it with putBack(). */
  onPutBack?(meaning: string, reading: string): void;
  /** My signs: words learned unasked, forgotten from the check panel's line about them. */
  onForget?(meaning: string, reading: string): void;
  /** Opens the app's settings (the check panel's gear; a key not accepted opens them at the keys). None: no gear. */
  onSettings?(section?: "ownKeys"): void;
  /** The languages used lately, newest first: the camera panel's picker lists them first. */
  recentLanguages?: Language[];
  /** A language was chosen on the camera panel (for that clip only): it is now the one used last. */
  onLanguageUsed?(code: Language): void;
  /**
   * A video message's spoken version: the voices offered for this invitation (our server's word), and the one the
   * person chose last, which the page remembers (onVoice). None offered, or none given: no spoken version.
   */
  voicemail?: VoicemailActions;
  spoken?: { voices: readonly string[]; voiceId: string | null; onVoice(id: VoiceId): void; longest?: number };
}

/**
 * What goes with a send besides the English: the voice for a message link's spoken version, when one was asked for,
 * and what the link leaves out (Message mix), named only when left out: with neither named, it is today's video message.
 */
export interface SendExtra extends LeftOut {
  voiceId: VoiceId | null;
}

/**
 * Adding a sign (AddSign.tsx): each video clip goes as any other, but its English is not shaped, nothing is ever sent
 * on, and the check stage shows the words to choose from in place of the check panel.
 */
export interface ComposerTeach {
  /** The camera panel's chip: the sign being added. */
  look: ContextLook;
  /** The camera panel's line after its first words: what happens after the video clip. */
  then: string;
  /** What the check stage shows: the English that came back, for the person to choose words from. */
  chooser(s: SessionState): ReactNode;
}

export interface ComposerHandle {
  /** What the key does: open, start, or end the take. */
  tap(): void;
  /** What Escape does, for a page that hears Escape outside the panel (the desktop app's global key). */
  cancel(): void;
  /** The check panel on a message already sent (as onSend was given it), from idle or done: the note's Check. */
  review(state: SessionState): void;
  /**
   * Sends once more, through the backend in place now, a recording refused for the invitation's time or access (the
   * desktop app, when the person's own key has taken over): held in translating (holdRefused), or on its error card.
   * Nothing happens when none is held.
   */
  resend(): void;
  /**
   * The camera panel is open and waiting for the hands, nothing signed: its take is let go, and true. Once the hands
   * have risen (by the session's own state, ahead of any stage reported), or at any other stage, nothing happens, and false.
   */
  letGoIfWaiting(): boolean;
  /** Adding a sign: from the check stage straight to the camera for the next video clip (nothing of the last one kept). */
  nextClip(): void;
  /** The session's own stage now, ahead of the one last reported through onStageChange. */
  stage(): Stage;
  /**
   * The take being recorded may run to the 30-second limit from its start, whatever cap it started with: its
   * recording goes to a person's own key, where no invitation's seconds count (the desktop app, as the key takes over).
   */
  liftCap(): void;
}

export interface ComposerProps {
  backend: Backend;
  /** The first is the default, on Enter, and where a take goes unless the person picks another before signing. */
  destinations: Destination[];
  /**
   * Resolves `{ onClipboard: true }` when the English was left on the clipboard instead: the done panel says so. For a
   * video message, `extra.voiceId` is the voice its spoken version is to be made in, or null for none.
   */
  onSend(d: Destination, english: string, s: SessionState, extra: SendExtra): Promise<SendOutcome>;
  /** The app in front when the key was tapped; null in the browser. */
  context?: { appName: string | null };
  settings: ComposerSettings;
  /** The camera, recorder and hand tracker; the real ones by default. */
  devices?: Partial<SessionDevices>;
  /** Plays the English in ASL; the check panel's button shows only when this is given. */
  showInAsl?: (english: string) => void;
  /** "off" when the window has no material behind it: the camera panel is then drawn solid. */
  glass?: "on" | "off";
  /**
   * The browser page in a short, wide window (a phone held sideways): the camera image goes beside the timer and Done,
   * so that all of them are in view. The desktop app leaves it off and keeps its layout.
   */
  cameraBeside?: boolean;
  /** For the desktop app, which shows and hides its windows by stage. */
  onStageChange?(stage: Stage): void;
  /**
   * When the camera panel stays up after Done while a take's English is finished (true), and when it gives way
   * (false): the stage is then past signing, and a page that sizes itself by stage keeps the camera panel's size.
   */
  onFinishing?(finishing: boolean): void;
  /**
   * The time left for takes, in ms, when there is a limit: each take's cap, never over 30 seconds. Under 3 seconds
   * there is no signing: Sign, Sign again and Sign more are not offered, and the panel says why where they were.
   */
  maxTakeMs?: number;
  /**
   * A recording refused for the invitation's time or access stays on the translating panel, held, with no error shown,
   * until it is sent once more (resend) or HOLD_REFUSED_MS pass: the desktop app, while a person's own key is saved.
   */
  holdRefused?: boolean;
  /** Whether a refused recording is held now (holdRefused): told as it changes. */
  onRefusalHeld?(held: boolean): void;
  /**
   * The English may go to the check panel whatever the context's setting (the desktop app while it does not yet know
   * whether our server is in practice): the camera panel then promises neither typing nor the check.
   */
  mayCheck?: boolean;
  /**
   * Runs inside the click or key press that sends on from the check panel (a destination picked, an answer to the one
   * question, Try again), before anything waits: for what a browser allows only there (Safari's clipboard, and opening
   * the mail app). `english` is what will be sent. `start.ready`: the message goes this moment, with this English and
   * this `subject`: no question comes first, and nothing is waited for. When it is not ready (a question is about to
   * show, or the model's answer is not in yet), what is started must not depend on English the question may change;
   * a later click, on an answer, runs this again with `ready` true.
   */
  beforeSend?(d: Destination, english: string, start: { subject: string | null; ready: boolean }): void;
  /**
   * When to ask the model ahead (a subject, perhaps one question) for an email, a post or a video message: "lead", the
   * default, when the destination the panel leads with asks; "offered" whenever one that asks is offered (the browser
   * version: the answer must be in before the click that may open the mail app). Type and Copy never ask.
   */
  prepareAhead?: "lead" | "offered";
  /**
   * False where the camera panel's window never takes the keyboard (the desktop app): what is typed would reach the
   * app the message is for, so the camera panel offers nothing to type into. True by default.
   */
  cameraTakesKeyboard?: boolean;
  /** Adding a sign: see ComposerTeach. None for every other use. */
  teach?: ComposerTeach;
  ref?: Ref<ComposerHandle>;
}

/**
 * What the one live region says when the stage changes. Nothing else is announced: the timer would chatter. The
 * English forming while signing has its own region (LiveEnglish).
 */
export function announcement(s: SessionState, view: Pick<SessionView, "finishing" | "slowTake">, video = true): string {
  if (view.finishing) return `${strings.camera.finishing}. ${strings.camera.finishingLine}`;
  const wait = view.slowTake ? strings.translating.oneLine : strings.translating.line;
  switch (s.stage) {
    case "notice": return strings.notice.title;
    case "camera": return `${strings.panel.cameraOn}. ${strings.camera.ready}.`;
    case "signing": return strings.camera.signing;
    case "noHands": return `${strings.noHands.title}. ${strings.noHands.body}`;
    case "translating": return `${strings.translating.title}. ${wait}`;
    case "shaping": return mayType(s) ? `${strings.translating.title}. ${wait}` : strings.check.shaping;
    case "check": return s.question ? `${strings.check.title}. ${s.question.text}` : strings.check.title;
    case "preparing": return strings.working.preparing;
    // A phone's share sheet is never said to be slow: the person may still be choosing in it (StatusPanels.tsx).
    case "sending": return s.slow && s.destination !== "share" ? `${strings.working[s.destination ?? "type"]}. ${strings.working.slow}` : strings.working[s.destination ?? "type"];
    case "done": return doneWords(s.destination ?? "type", { ...s, video });
    case "error": return s.error ? strings.errors.codes[s.error.code].title : "";
    case "idle": return "";
  }
}

const TYPING_TARGETS = new Set(["TEXTAREA", "INPUT", "SELECT"]);
/** The check panel's two stages: the same panel, shaping or ready. */
const SHAPING = new Set<Stage>(["shaping", "check"]);

export function Composer({ ref, backend, destinations, onSend, context, settings, devices, showInAsl, glass, onStageChange, onFinishing, maxTakeMs, holdRefused, onRefusalHeld, beforeSend, prepareAhead, cameraBeside, mayCheck, cameraTakesKeyboard = true, teach }: ComposerProps) {
  const appName = context?.appName ?? null;
  const choices = contextChoices(settings.contexts, settings.fallback);
  const guessedId = choiceFor(appName, settings.contexts);
  const guessed = choices.find((c) => c.id === guessedId)!;
  const [chosenId, setChosenId] = useState(guessedId);
  const [kept, setKept] = useState(false);
  const chosen = choices.find((c) => c.id === chosenId) ?? guessed;

  // The spoken version: its switch is off for each new message; the voice is the page's to remember.
  const [voicemailLink] = useState(createVideoLinker);
  const [spokenOn, setSpokenOn] = useState(false);
  const voices = offeredVoices(settings.spoken?.voices as string[] | undefined);
  const rememberedVoice = settings.spoken?.voiceId;
  const spoken: SpokenChoice | undefined = settings.spoken
    ? {
        voices,
        voiceId: voices.find((v) => v === rememberedVoice) ?? null,
        on: spokenOn,
        onToggle: setSpokenOn,
        onVoice: (id) => settings.spoken?.onVoice(id),
        ...(settings.spoken.longest !== undefined ? { longest: settings.spoken.longest } : {}),
      }
    : undefined;
  // The message link's Video and Text: on for each new message (Message mix).
  const [mixVideo, setMixVideo] = useState(true);
  const [mixText, setMixText] = useState(true);
  const mixParts = { video: mixVideo, text: mixText, onVideo: setMixVideo, onText: setMixText };
  const mix: MixChoice = { ...mixParts, ...(spoken ? { spoken } : {}) };
  // Read when the send starts, so a Try again goes with the same choice.
  const spokenNow = useRef(spoken);
  spokenNow.current = spoken;
  const mixNow = useRef(mix);
  mixNow.current = mix;
  /** The done panel's spoken version file (Save audio file, Share), as the page gave it with the send. */
  const [doneAudio, setDoneAudio] = useState<AudioFileActions | null>(null);

  const session = useSession({
    backend,
    names: settings.names,
    signs: settings.signs,
    initialPreset: guessed.settings.style,
    noticeSeen: settings.noticeSeen,
    after: guessed.settings.after,
    language: guessed.settings.language,
    intent: destinations[0] ?? "type",
    // Adding a sign sends nothing on: no destination is offered, and none is ever sent to.
    onSend: (d, english, s) =>
      teach
        ? Promise.reject(new Error("adding a sign sends nothing"))
        : onSend(d, english, s, d === "video" ? { voiceId: spokenVoice(spokenNow.current), ...leftOutOf(mixNow.current) } : { voiceId: null }).then((out) => {
            setDoneAudio(out?.audioFile ?? null);
            return out;
          }),
    onNoticeSeen: settings.onNoticeSeen,
    devices,
    maxTakeMs,
    holdRefused,
    destinations,
    prepareAhead,
    shaping: !teach,
  });
  const { state, send, tap, letGoIfWaiting, liftCap, view } = session;
  // With the English's length, so a link too long for its spoken version alone waits here as on the panel.
  mixNow.current = { ...mix, length: spokenLength(finalEnglish(state)) };
  const stageNow = useRef(state.stage);
  stageNow.current = state.stage;
  const held = state.stage === "translating" && state.pending?.refused !== undefined;
  useEffect(() => {
    onRefusalHeld?.(held);
  }, [held, onRefusalHeld]);
  const { canSign } = view;

  // Time found spent before anything was signed: the notice or the camera panel waiting for the hands closes. Once
  // the hands have risen the take goes on, with the cap it started with.
  useEffect(() => {
    if (!canSign && (state.stage === "notice" || state.stage === "camera")) send({ type: "cancel" });
  }, [canSign, state.stage, send]);

  useImperativeHandle(
    ref,
    () => ({
      tap,
      cancel: () => send({ type: "cancel" }),
      review: (state) => send({ type: "review", state }),
      resend: () => send({ type: "resend" }),
      letGoIfWaiting,
      nextClip: () => send({ type: "nextClip" }),
      stage: () => stageNow.current,
      liftCap,
    }),
    [tap, send, letGoIfWaiting, liftCap],
  );

  // Each session starts from the app's own context.
  const stage = state.stage;
  const previous = useRef<Stage>(stage);
  const root = useRef<HTMLDivElement>(null);
  const quiet = stage === "shaping" && mayType(state);
  useEffect(() => {
    const before = previous.current;
    previous.current = stage;
    if (before === stage) return;
    if (before === "idle" || before === "done" || before === "notice") {
      setChosenId(guessedId);
      setKept(false);
      setSpokenOn(false);
      setMixVideo(true);
      setMixText(true);
    }
    if (before === "done") setDoneAudio(null);
    onStageChange?.(stage);
    // The translating panel stays up while English that may be typed is shaped: focus stays where it is.
    if (before === "translating" && quiet) return;
    // Move focus into the new panel, unless the person is already working inside the same panel: the hands rising on
    // the camera panel, or the check panel shaping again after a change of context.
    const panel = root.current;
    if (!panel) return;
    const active = document.activeElement;
    const samePanel = (before === "camera" && stage === "signing") || (SHAPING.has(before) && SHAPING.has(stage));
    const working = active instanceof HTMLElement && panel.contains(active) && active.tabIndex >= 0 && !(active as HTMLButtonElement).disabled;
    if (samePanel && working) return;
    const target = panel.querySelector<HTMLElement>("[data-autofocus]:not(:disabled)") ?? panel.querySelector<HTMLElement>("h2[tabindex]");
    // Never to the body: if the panel has nothing to focus yet, its root holds the focus.
    (target ?? panel).focus();
  }, [stage, quiet, guessedId, onStageChange]);


  const finishing = view.finishing;
  const toldFinishing = useRef(false);
  useEffect(() => {
    if (toldFinishing.current === finishing) return;
    toldFinishing.current = finishing;
    onFinishing?.(finishing);
  }, [finishing, onFinishing]);

  // The way back takes the focus when a slow send offers it.
  const slowSend = state.stage === "sending" && state.slow;
  useEffect(() => {
    if (slowSend) root.current?.querySelector<HTMLElement>("[data-autofocus]:not(:disabled)")?.focus();
  }, [slowSend]);

  /**
   * What a click on the check panel does as the session will do it: a destination picked, an answer to the question,
   * Try again. beforeSend runs first, in the same click or key press, with the English as it will go and whether it goes
   * this moment (the machine says: the stage the click leads to is sending).
   */
  const start = (e: SessionEvent) => {
    let d: Destination | null = null;
    if (state.stage === "check" && e.type === "destinationChosen" && readyFor(state, e.destination)) d = e.destination;
    else if (state.stage === "check" && (e.type === "answered" || e.type === "fine")) d = state.destination;
    else if (state.stage === "error" && e.type === "retry" && state.error?.retry?.type === "destinationChosen") d = state.error.retry.destination;
    if (!d) return;
    const next = reduceSession(state, e);
    const ready = next.stage === "sending" && next.destination === d;
    // An answer that does not send now (another language made again first) starts nothing.
    if (!ready && e.type !== "destinationChosen" && e.type !== "retry") return;
    beforeSend?.(d, sentText(ready ? next : state, d), { subject: ready ? next.subject : null, ready });
  };

  const checkSend = (e: SessionEvent) => {
    // Only what can go: another language that is still being made, or that failed, goes nowhere, and nor does the English.
    // A message link waits while its spoken version is asked for with no voice chosen, or while it has neither the
    // video nor a spoken version.
    if (e.type === "destinationChosen" && e.destination === "video" && state.stage === "check" && mixWaiting(mixNow.current)) return;
    start(e);
    send(e);
  };

  /** The error card's events: Try again on a failed send runs beforeSend in its own click, as the first try did. */
  const errorSend = (e: SessionEvent) => {
    start(e);
    send(e);
  };

  const chooseContext = (id: string) => {
    setChosenId(id);
    setKept(false);
    if (id !== chosenId) settings.onContextChanged?.(id);
    const picked = choices.find((c) => c.id === id)?.settings;
    if (picked && picked.style !== state.preset) send({ type: "presetChanged", preset: picked.style });
    // The context's language comes with it: the English is made again in that one.
    if (picked && picked.language !== state.language) send({ type: "languageChanged", language: picked.language });
  };

  /**
   * Enter anywhere in the panel that is not a button. On the done panel it does nothing, so a second Enter after
   * sending never opens the camera again; on the check panel nothing while shaping or while the edit box is open.
   */
  const primary = () => {
    if (stage === "idle" || stage === "camera" || stage === "signing") tap();
    else if (stage === "notice") send({ type: "noticeAccepted" });
    // Adding a sign: the words are chosen on the chooser's own buttons; Enter elsewhere does nothing.
    else if (stage === "check" && teach) return;
    else if (stage === "check") {
      const lead = mainDestination(state, destinations);
      const drafting = root.current?.querySelector("textarea") !== null;
      // While a question is open, nothing goes until it is answered: Enter is only ever the button it is on.
      if (!lead || drafting || state.question || root.current?.querySelector("[data-direct-voicemail]")) return;
      // Message link with its choices still put away: Enter opens them, as a press on the button does, and sends nothing.
      const opener = lead === "video" ? root.current?.querySelector<HTMLElement>('[data-destination="video"][aria-expanded="false"]:not(:disabled)') : null;
      if (opener) opener.click();
      else checkSend({ type: "destinationChosen", destination: lead });
    } else if (stage === "error" || stage === "noHands") root.current?.querySelector<HTMLElement>("[data-autofocus]")?.click();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    // Keys that belong to an input method, and a held key's repeats, do nothing to the panel.
    if (e.nativeEvent.isComposing || e.keyCode === 229 || e.repeat) return;
    if (e.key === "Escape") {
      e.preventDefault();
      send({ type: "cancel" });
    } else if (e.key === "Enter" && !TYPING_TARGETS.has(target.tagName)) {
      // One path for Enter: on a button it is that button, anywhere else in the panel the main action.
      e.preventDefault();
      if (target.tagName === "BUTTON") target.click();
      else primary();
    }
  };

  const cameraPanel = (panelStage: "camera" | "signing") => (
    <CameraPanel
      look={teach?.look ?? guessed}
      thenText={teach?.then}
      stage={panelStage}
      intent={state.intent}
      after={state.after}
      preset={state.preset}
      destinations={destinations}
      view={view}
      glass={glass}
      beside={cameraBeside}
      mayCheck={mayCheck}
      onTap={tap}
      onCancel={() => send({ type: "cancel" })}
      onIntent={(d) => send({ type: "destinationChosen", destination: d })}
      language={state.language}
      recentLanguages={settings.recentLanguages}
      takesKeyboard={cameraTakesKeyboard}
      // Adding a sign: the words that came back are in English, chosen as they are.
      onLanguage={
        teach
          ? undefined
          : (code) => {
              send({ type: "languageChanged", language: code });
              settings.onLanguageUsed?.(code);
            }
      }
    />
  );

  let panel: ReactNode = null;
  switch (stage) {
    case "idle":
      panel = <IdlePanel onSign={canSign ? tap : null} />;
      break;
    case "notice":
      panel = <Notice onAccept={() => send({ type: "noticeAccepted" })} onCancel={() => send({ type: "cancel" })} />;
      break;
    case "camera":
    case "signing":
      panel = cameraPanel(stage);
      break;
    case "shaping":
    case "check":
      // The live English is being shaped to be typed: the camera panel stays, the English where it was.
      if (view.finishing) {
        panel = cameraPanel("signing");
        break;
      }
      // Adding a sign: the words to choose from, once the English is in (it is not shaped, so it is there at once).
      if (teach) {
        panel = stage === "check" ? teach.chooser(state) : <WaitingPanel stage="translating" destination={null} waitingMs={view.waitingMs} cut={state.cut} slowTake={view.slowTake} onCancel={() => send({ type: "cancel" })} />;
        break;
      }
      if (quiet) {
        panel = <WaitingPanel stage="translating" destination={null} waitingMs={view.waitingMs} cut={state.cut} slowTake={view.slowTake} onCancel={() => send({ type: "cancel" })} />;
        break;
      }
      panel = (
        <CheckPanel
          state={state}
          look={chosen}
          choices={choices}
          chosenId={chosen.id}
          guessedId={guessedId}
          appName={appName}
          destinations={destinations}
          send={checkSend}
          onChoose={chooseContext}
          onKeep={() => {
            settings.onContextChosen(appName, chosen.id);
            setKept(true);
          }}
          kept={kept}
          offerKeep={!settings.onContextChanged}
          canSign={canSign}
          showInAsl={showInAsl}
          names={settings.names}
          onRemember={settings.onRemember}
          onLearn={settings.onLearn}
          onPutBack={settings.onPutBack}
          onForget={settings.onForget}
          onSettings={settings.onSettings ? () => settings.onSettings?.() : undefined}
          voicemail={settings.voicemail && {
            ...settings.voicemail,
            prepare: (voiceId) => voicemailLink(backend, state, finalEnglish(state), voiceId, { video: false, text: false }),
          }}
          spoken={spoken}
          mix={mixParts}
        />
      );
      break;
    case "translating":
    case "preparing":
    case "sending":
      // A live take's English is being finished: the camera panel stays, the English where it was.
      if (view.finishing) {
        panel = cameraPanel("signing");
        break;
      }
      panel = (
        <WaitingPanel
          stage={stage}
          slowTake={view.slowTake}
          destination={state.destination}
          waitingMs={view.waitingMs}
          cut={state.cut}
          slow={state.slow}
          onCancel={() => send({ type: "cancel" })}
          onBack={() => send({ type: "back" })}
        />
      );
      break;
    case "done":
      panel = (
        <DonePanel
          destination={state.destination ?? "type"}
          onClipboard={state.onClipboard}
          firstKept={state.firstKept}
          firstRemoved={state.firstRemoved}
          spoken={state.spoken}
          video={state.destination !== "video" || mixVideo}
          audio={doneAudio}
          cut={state.cut}
          onSign={canSign ? tap : null}
          onClose={() => send({ type: "cancel" })}
        />
      );
      break;
    case "noHands":
      panel = <NoHandsCard cut={state.cut} canSign={canSign} send={send} />;
      break;
    case "error":
      panel = state.error ? (
        <ErrorCard
          code={state.error.code}
          canRetry={state.error.retry !== null}
          canGoBack={state.before !== null || state.error.fromCheck === true}
          canSign={canSign}
          handCopy={state.destination === "copy" ? sentText(state, "copy") : undefined}
          send={errorSend}
          onSettings={settings.onSettings ? () => settings.onSettings?.("ownKeys") : undefined}
        />
      ) : null;
      break;
  }

  return (
    <div ref={root} tabIndex={-1} className="st-root outline-none" data-stage={stage} onKeyDown={onKeyDown}>
      <div role="status" aria-live="polite" className="sr-only">
        {announcement(state, view, mixVideo)}
      </div>
      {panel}
    </div>
  );
}
