// Add a sign by signing it (My signs on desktop). The person typed what their sign means in
// settings; here they sign it in three short sentences. Each video clip goes as any other does: the same camera, live
// engine and notice, sent once, with no hint (the names list is left out, as a live session takes none). Its English
// is not shaped. After each one the person chooses the words that came back for their sign, or "It is missing", and
// each run of words chosen is learned at once (onLearn), as a correction is. Nothing is typed, copied or sent on.
import { useEffect, useId, useImperativeHandle, useRef, useState } from "react";
import type { KeyboardEvent, Ref } from "react";
import { strings } from "../copy/strings";
import { sameReading as same } from "../names/signs";
import { findReading, guessReading, readingsOf, refusedReading, TEACH_CLIPS, wordsIn, wordsOf } from "../names/teach";
import type { SessionState, Stage } from "../session/machine";
import { MIN_SIGNING_MS, takeCap } from "../session/useSession";
import type { SessionDevices } from "../session/useSession";
import { PALETTE } from "../shape/presets";
import type { ContextLook } from "../shape/presets";
import type { Backend, Span, Take } from "../types";
import { Composer } from "./Composer";
import type { ComposerHandle, ComposerSettings } from "./Composer";
import { BasePanel, CameraOff, Kbd, Note, NoTimeLeft, PanelHeader } from "./parts";
import { Button } from "./primitives/button";
import { QUIET_MS } from "./QuestionCard";
import { Icon } from "./theme/icons";

const t = strings.addSign;

export interface AddSignProps {
  /** What the sign means, as the person typed it (it is on their names list). */
  meaning: string;
  /** The names list: a reading may not hold another name on it. */
  names: string[];
  backend: Backend;
  devices?: Partial<SessionDevices>;
  /** The time left for video clips, as for any other clip: under MIN_SIGNING_MS teaching stops, and says so. */
  maxTakeMs?: number;
  glass?: "on" | "off";
  context?: { appName: string | null };
  noticeSeen: boolean;
  onNoticeSeen(): void;
  /** The app's line about signing time for the way the person is connected (an invitation's time, or own keys). */
  timeLine: string | null;
  /** What the sign already came back as (its readings in My signs): guessed first, wherever they stand. */
  learned?: string[];
  /** A run of words chosen for the sign: learned now. */
  onLearn(reading: string): void;
  /** A video clip whose English came back, once for each: the desktop app keeps it on this computer. */
  onClip?(take: Take): void;
  /** Teaching is over: Close, Escape, or the panel closed at any stage. What was learned is kept. */
  onClose(): void;
  onStageChange?(stage: Stage): void;
  onFinishing?(finishing: boolean): void;
  /** False where the camera panel never takes the keyboard (the desktop app). */
  cameraTakesKeyboard?: boolean;
  ref?: Ref<ComposerHandle>;
}

/** One video clip's English, and what was chosen from it: no readings is "It is missing". */
interface Answer {
  english: string;
  readings: string[];
}


/** The clip's settings: shaped not at all, always to the chooser, in English, with no names sent as a hint. */
const TEACH_SETTINGS = { style: "exact", after: "check", language: "en" } as const;

export function AddSign(props: AddSignProps) {
  const { meaning, names, ref } = props;
  const [phase, setPhase] = useState<"intro" | "clip" | "end">("intro");
  const phaseNow = useRef(phase);
  phaseNow.current = phase;
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [ending, setEnding] = useState<"done" | "time">("done");
  const [innerStage, setInnerStage] = useState<Stage>("idle");
  const inner = useRef<ComposerHandle>(null);
  const canSign = takeCap(props.maxTakeMs) >= MIN_SIGNING_MS;
  const canSignNow = useRef(canSign);
  canSignNow.current = canSign;
  /** The video clips already given to onClip, by id: once each, whatever React draws twice. */
  const given = useRef(new Set<string>());
  const onCloseNow = useRef(props.onClose);
  onCloseNow.current = props.onClose;

  const finish = (why: "done" | "time") => {
    setEnding(why);
    setPhase("end");
    phaseNow.current = "end";
    inner.current?.cancel();
  };
  const start = () => {
    if (!canSignNow.current || phaseNow.current !== "intro") return;
    setPhase("clip");
    phaseNow.current = "clip";
    inner.current?.tap();
  };

  useImperativeHandle(
    ref,
    () => ({
      // The sign key: before the first clip it starts; during a clip it is Done; at the end it closes.
      tap: () => {
        if (phaseNow.current === "intro") start();
        else if (phaseNow.current === "clip") inner.current?.tap();
        else onCloseNow.current();
      },
      cancel: () => {
        if (phaseNow.current === "clip") inner.current?.cancel();
        else onCloseNow.current();
      },
      review: () => {},
      resend: () => inner.current?.resend(),
      letGoIfWaiting: () => inner.current?.letGoIfWaiting() ?? false,
      nextClip: () => {},
      stage: () => (phaseNow.current === "clip" ? (inner.current?.stage() ?? "idle") : "notice"),
      liftCap: () => inner.current?.liftCap(),
    }),
    [],
  );

  // What the panel shows, for the window: the panels before and after the clips are solid and take the keyboard, as
  // the notice does.
  const shown: Stage = phase === "clip" && innerStage !== "idle" ? innerStage : "notice";
  const { onStageChange } = props;
  useEffect(() => {
    onStageChange?.(shown);
  }, [shown, onStageChange]);

  const innerStageChange = (stage: Stage) => {
    setInnerStage(stage);
    // The clip's panel closed (Escape, Cancel, an error closed): teaching is over, with what was learned kept; with no
    // time left for a clip, the end says so.
    if (stage !== "idle" || phaseNow.current !== "clip") return;
    if (!canSignNow.current) finish("time");
    else onCloseNow.current();
  };

  const chosen = (english: string, readings: string[]) => {
    for (const r of readings) props.onLearn(r);
    const next = [...answers, { english, readings }];
    setAnswers(next);
    if (next.length >= TEACH_CLIPS) return finish("done");
    if (!canSignNow.current) return finish("time");
    inner.current?.nextClip();
  };

  const look: ContextLook = { label: meaning, color: PALETTE[1], icon: "star" };
  const settings: ComposerSettings = {
    names: [],
    signs: [],
    noticeSeen: props.noticeSeen,
    contexts: [],
    fallback: TEACH_SETTINGS,
    onNoticeSeen: props.onNoticeSeen,
    onContextChosen: () => {},
  };

  const chooser = (s: SessionState) => {
    const last = s.takes.at(-1);
    const english = s.shaped?.english ?? last?.translation.raw ?? "";
    const earlier = answers.map((a) => a.english);
    // Words this sign came back as before, here or in My signs, are guessed first, wherever they stand; else the words
    // this sentence shares with the earlier ones. Only a guess: nothing is learned until the person goes on with it.
    const known = [...answers.flatMap((a) => a.readings), ...(props.learned ?? [])];
    const guess = known.map((r) => findReading(english, r)).find((x) => x !== null) ?? guessReading(english, earlier);
    return (
      <WordChooser
        key={last?.take.id ?? "none"}
        n={answers.length + 1}
        english={english}
        guess={guess}
        meaning={meaning}
        names={names}
        practice={last?.translation.practice === true}
        onShown={() => {
          if (!last || given.current.has(last.take.id)) return;
          given.current.add(last.take.id);
          props.onClip?.(last.take);
        }}
        onDone={(readings) => chosen(english, readings)}
        onClose={() => inner.current?.cancel()}
      />
    );
  };

  return (
    <>
      {phase === "intro" ? <Intro meaning={meaning} timeLine={props.timeLine} canSign={canSign} onStart={start} onClose={props.onClose} /> : null}
      {phase === "end" ? <End meaning={meaning} answers={answers} ending={ending} onClose={props.onClose} /> : null}
      <div hidden={phase !== "clip"}>
        <Composer
          ref={inner}
          backend={props.backend}
          destinations={[]}
          onSend={() => Promise.reject(new Error("adding a sign sends nothing"))}
          context={props.context}
          settings={settings}
          devices={props.devices}
          glass={props.glass}
          maxTakeMs={props.maxTakeMs}
          onStageChange={innerStageChange}
          onFinishing={props.onFinishing}
          cameraTakesKeyboard={props.cameraTakesKeyboard}
          teach={{ look, then: t.then, chooser }}
        />
      </div>
    </>
  );
}

/** Keys on the panel: Enter anywhere that is not a button starts; Escape closes (Composer has its own for the clips). */
function panelKeys(onEnter: (() => void) | null, onClose: () => void) {
  return (e: KeyboardEvent<HTMLElement>) => {
    if (e.nativeEvent.isComposing || e.repeat) return;
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "Enter" && (e.target as HTMLElement).tagName !== "BUTTON" && onEnter) {
      e.preventDefault();
      onEnter();
    }
  };
}

/** Before the first video clip: what happens, the signing time, and where the clips are kept. */
function Intro({ meaning, timeLine, canSign, onStart, onClose }: { meaning: string; timeLine: string | null; canSign: boolean; onStart(): void; onClose(): void }) {
  const titleId = useId();
  const start = useRef<HTMLButtonElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    (start.current ?? title.current)?.focus();
  }, []);
  return (
    <div data-stage="notice" data-add-sign="intro" onKeyDown={panelKeys(canSign ? onStart : null, onClose)}>
      <BasePanel titleId={titleId}>
        <PanelHeader>
          <CameraOff />
        </PanelHeader>
        <div className="st-well flex flex-col gap-2.5 p-4">
          <h2 ref={title} id={titleId} tabIndex={-1} className="text-[1.0625rem] font-semibold [overflow-wrap:anywhere]">
            {t.title(meaning)}
          </h2>
          <p className="text-[0.9375rem] leading-relaxed text-white/92">{t.steps}</p>
          {timeLine ? <Note icon="clock">{timeLine}</Note> : null}
          <Note icon="info">{t.kept}</Note>
        </div>
        {canSign ? null : <NoTimeLeft />}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <Button variant="quiet" onClick={onClose}>
            <Icon name="close" />
            <span>{strings.panel.close}</span>
            <Kbd>{strings.panel.esc}</Kbd>
          </Button>
          {canSign ? (
            <Button ref={start} data-autofocus variant="main" size="lg" className="st-app" onClick={onStart}>
              <Icon name="hand" />
              <span>{t.start}</span>
            </Button>
          ) : null}
        </div>
      </BasePanel>
    </div>
  );
}

/**
 * After a video clip: the English that came back, a button for each word, and "It is missing". The app's guess is
 * chosen to begin with. The keyboard alone works: Tab to a word, Space or Enter to choose it or not, then the main
 * button. As on the question card, a key in the first moment after the panel comes up, or a held key's repeats, does
 * nothing (the key that ended the clip may still be down).
 */
function WordChooser({ n, english, guess, meaning, names, practice, onShown, onDone, onClose }: {
  n: number;
  english: string;
  guess: Span | null;
  meaning: string;
  names: string[];
  practice: boolean;
  onShown(): void;
  onDone(readings: string[]): void;
  onClose(): void;
}) {
  const titleId = useId();
  const words = wordsOf(english);
  const [picked, setPicked] = useState<Set<number>>(() => new Set(wordsIn(words, guess)));
  const [missing, setMissing] = useState(false);
  const shownAt = useRef(Date.now());
  const down = useRef(new Set<string>());
  useEffect(() => {
    // Once, as the clip's chooser comes up (AddSign keeps each clip once, whatever React draws twice).
    onShown();
  }, []);

  const readings = readingsOf(english, words, picked);
  const refused = readings.some((r) => refusedReading(r, meaning, names));
  const ready = missing || (readings.length > 0 && !refused);
  const last = n >= TEACH_CLIPS;
  const guessed = guess !== null && picked.size > 0;

  const toggle = (i: number) => {
    setMissing(false);
    setPicked((p) => {
      const next = new Set(p);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });
  };
  const chooseMissing = () => {
    setMissing((m) => !m);
    setPicked(new Set());
  };

  const guardDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    if (e.repeat || Date.now() - shownAt.current < QUIET_MS) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    down.current.add(e.key);
  };
  const guardUp = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== " " && e.key !== "Enter") return;
    if (!down.current.has(e.key)) e.preventDefault();
    down.current.delete(e.key);
  };

  // Where the keyboard starts: on the main button when the app guessed, so one press goes on; otherwise on the first word.
  const autofocusWord = !guessed && words.length > 0 && !practice ? 0 : -1;
  return (
    <div data-add-sign="choose" onKeyDownCapture={guardDown} onKeyUpCapture={guardUp}>
      <BasePanel titleId={titleId} narrow={false}>
        <PanelHeader>
          <span className="st-pill px-2.5 py-[5px] text-xs font-semibold text-white/92">{t.clipOf(n, TEACH_CLIPS)}</span>
        </PanelHeader>
        <div className="st-well flex flex-col gap-3 p-4">
          <h2 id={titleId} tabIndex={-1} className="text-[1.0625rem] font-semibold">
            {t.choose}
          </h2>
          {practice ? (
            <Note icon="alert">{t.practice}</Note>
          ) : words.length === 0 ? (
            <Note icon="info">{t.nothing}</Note>
          ) : (
            <>
              <div role="group" aria-label={t.words} data-words="" className="flex flex-wrap gap-2">
                {words.map((w, i) => (
                  <button
                    key={`${i}-${w.start}`}
                    type="button"
                    aria-pressed={picked.has(i)}
                    data-word=""
                    {...(i === autofocusWord ? { "data-autofocus": true } : {})}
                    onClick={() => toggle(i)}
                    className="st-word st-button inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-[10px] px-3 text-[0.9375rem] font-medium [overflow-wrap:anywhere]"
                  >
                    {picked.has(i) ? <Icon name="check" size={14} /> : null}
                    <span>{w.text}</span>
                  </button>
                ))}
              </div>
              <Note icon="info">{guessed ? t.guessed : t.noGuess}</Note>
              {refused ? <Note icon="alert">{t.refused}</Note> : null}
            </>
          )}
          {missing ? <Note icon="info">{t.missingChosen}</Note> : null}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <Button variant="quiet" onClick={onClose}>
            <Icon name="close" />
            <span>{strings.panel.close}</span>
            <Kbd>{strings.panel.esc}</Kbd>
          </Button>
          {practice ? null : (
            <div className="ml-auto flex flex-wrap items-center gap-2.5">
              <Button aria-pressed={missing} data-missing="" {...(words.length === 0 ? { "data-autofocus": true } : {})} onClick={chooseMissing}>
                {missing ? <Icon name="check" /> : <Icon name="close" />}
                <span>{t.missing}</span>
              </Button>
              <Button {...(guessed ? { "data-autofocus": true } : {})} data-main="" variant="main" size="lg" className="st-app" disabled={!ready} onClick={() => onDone(missing ? [] : readings)}>
                <Icon name={last ? "check" : "next"} />
                <span>{last ? t.finish : t.next}</span>
              </Button>
            </div>
          )}
        </div>
      </BasePanel>
    </div>
  );
}

/** After the last video clip, or when the time ran out: what was learned, or that the sign is kept as a name only. */
function End({ meaning, answers, ending, onClose }: { meaning: string; answers: Answer[]; ending: "done" | "time"; onClose(): void }) {
  const titleId = useId();
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => close.current?.focus(), []);
  const learned: string[] = [];
  for (const r of answers.flatMap((a) => a.readings)) if (!same(r, meaning) && !learned.some((x) => same(x, r))) learned.push(r);
  // The clips whose chosen words were the meaning itself: the sign came back right there, and nothing was to be learned.
  const right = answers.filter((a) => a.readings.some((r) => same(r, meaning))).length;
  const title = ending === "time" ? t.stoppedTitle : learned.length ? t.learnedTitle(meaning) : right ? t.rightTitle(meaning) : t.cannotTitle;
  return (
    <div data-stage="notice" data-add-sign={learned.length ? "learned" : right ? "right" : "none"} onKeyDown={panelKeys(onClose, onClose)}>
      <BasePanel titleId={titleId}>
        <PanelHeader>
          <CameraOff />
        </PanelHeader>
        <div className="st-well flex flex-col gap-2.5 p-4">
          <h2 id={titleId} tabIndex={-1} className="text-[1.0625rem] font-semibold [overflow-wrap:anywhere]">
            {title}
          </h2>
          {ending === "time" && learned.length ? <p className="text-[0.9375rem] leading-relaxed text-white/92">{t.soFar}</p> : null}
          {learned.length ? (
            <>
              <p className="text-[0.78125rem] font-semibold text-white/84">{strings.settings.signs.readings}</p>
              <ul className="flex flex-wrap gap-1.5" data-learned="">
                {learned.map((r) => (
                  <li key={r} className="rounded-full bg-white/8 px-3 py-1 text-[0.875rem] ring-1 ring-inset ring-white/14 [overflow-wrap:anywhere]">
                    {r}
                  </li>
                ))}
              </ul>
              <p className="text-[0.9375rem] leading-relaxed text-white/92">{t.learnedLine(meaning)}</p>
            </>
          ) : null}
          {right ? <p className="text-[0.9375rem] leading-relaxed text-white/92">{t.rightIn(right, meaning)}</p> : null}
          {learned.length ? null : <p className="text-[0.9375rem] leading-relaxed text-white/92">{t.nameOnly(meaning)}</p>}
        </div>
        <div className="flex justify-end">
          <Button ref={close} data-autofocus variant="main" size="lg" className="st-app" onClick={onClose}>
            <Icon name="check" />
            <span>{strings.panel.close}</span>
          </Button>
        </div>
      </BasePanel>
    </div>
  );
}
