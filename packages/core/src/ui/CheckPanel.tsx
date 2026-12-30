// The check panel: navy, solid, the same for every context. The clip beside the English, doubtful parts marked, and one
// button per destination with the first as the default. The context shows only on its chip and on the main button.
import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { strings } from "../copy/strings";
import { namesFromEdit } from "../names/hint";
import { nameRuns, offeredOnly, readingFromEdit } from "../names/signs";
import { doubtfulIn, finalEnglish, joinEnglish, leadOf, readyFor, shapingTakes } from "../session/machine";
import type { Other, SessionEvent, SessionState } from "../session/machine";
import { isRtl, languageName } from "../shape/language";
import { rawEnglish } from "../shape/shape";
import type { ContextLook } from "../shape/presets";
import type { Destination, Span, Swap, Take } from "../types";
import { DESTINATION_ICON } from "./CameraPanel";
import type { ContextChoice } from "./contexts";
import { CameraOff, clock, colorOf, ContextTile, Kbd, NoTimeLeft, Note, PanelHeader } from "./parts";
import { DirectVoicemail, type DirectOptions } from "./DirectVoicemail";
import { QuestionCard } from "./QuestionCard";
import { type MixChoice, mixEmpty, MixStep, mixTooLong, mixWaiting, type SpokenChoice, spokenLength, spokenWaiting } from "./SpokenStep";
import { Button } from "./primitives/button";
import { Textarea } from "./primitives/textarea";
import { Icon } from "./theme/icons";

/**
 * The destination the main button sends to: the one picked on the camera panel, or the one asked about by a question,
 * if this panel offers it; else the first. It comes first in the row, takes the focus, and is what Enter does.
 */
export const mainDestination = leadOf;

export interface CheckPanelProps {
  state: SessionState;
  look: ContextLook;
  choices: ContextChoice[];
  chosenId: string;
  /** The context the app was found in, before any choice by hand. */
  guessedId: string;
  /** The app in front, or null in the browser: then there is no app to keep in a context. */
  appName: string | null;
  destinations: Destination[];
  send(e: SessionEvent): void;
  onChoose(id: string): void;
  onKeep(): void;
  /** The app was kept in the chosen context. */
  kept: boolean;
  /** Whether to offer to keep the app in a context chosen by hand; not when the page remembers each choice itself. */
  offerKeep?: boolean;
  /** There is time for another take: Sign again and Sign more are offered; without it, the reason in their place. */
  canSign?: boolean;
  /** Plays the English in ASL; the button shows only when given. */
  showInAsl?: (english: string) => void;
  /** The names list, so a name already on it is not offered again. */
  names?: string[];
  /**
   * Adds a name typed in while correcting to the list; with none, "Remember {word}?" never shows. `reading`: the words
   * the name was typed in place of, to be learned as what the person's sign came back as (My signs).
   */
  onRemember?: (name: string, reading?: string) => boolean | void | Promise<boolean>;
  /**
   * A name already on the list was typed in place of other words: they are learned for it (My signs), unasked. True
   * when they are new to its sign: only then is a line shown, so Forget can never take what the person kept before.
   */
  onLearn?: (meaning: string, reading: string) => boolean | void;
  /** "Put it back" on a change My signs made: counted against that sign's reading (not for an offer the person took). */
  onPutBack?: (meaning: string, reading: string) => void;
  /** "Forget it" on words learned unasked for a name already on the list: what that learn added is taken back. */
  onForget?: (meaning: string, reading: string) => void;
  /** Opens settings in their own window; the check stays as it is. With none, no gear. */
  onSettings?: () => void;
  /**
   * A message link's spoken version: its switch and voices, among the link's switches, when a voice is offered. While
   * its switch is on with no voice chosen, Message link waits.
   */
  voicemail?: DirectOptions;
  spoken?: SpokenChoice;
  /**
   * A message link's Video and Text switches (Message mix): shown under the destinations when Message link is among
   * them. With Video and Spoken version both off, Message link waits.
   */
  mix?: Omit<MixChoice, "spoken">;
}

/**
 * The English with its doubtful spans marked: a dotted underline, and words for screen readers. `asked`: the part a
 * question is about, marked the same way (it is the part to look at) with its own words; a doubtful span it overlaps
 * gives way to it.
 */
function Marked({ english, spans, asked }: { english: string; spans: Span[]; asked?: Span }) {
  const parts: ReactNode[] = [];
  const marks = [
    ...spans.filter((s) => !asked || s.end <= asked.start || s.start >= asked.end).map((span) => ({ span, label: strings.check.doubtLabel })),
    ...(asked ? [{ span: asked, label: strings.check.question.partLabel }] : []),
  ].sort((a, b) => a.span.start - b.span.start);
  let at = 0;
  for (const [i, { span, label }] of marks.entries()) {
    if (span.start < at) continue;
    parts.push(english.slice(at, span.start));
    parts.push(
      <mark key={i} className="st-doubt">
        {english.slice(span.start, span.end)}
        <span className="sr-only"> ({label})</span>
      </mark>,
    );
    at = span.end;
  }
  parts.push(english.slice(at));
  return <>{parts}</>;
}

/** The takes, played one after another, never mirrored. */
function Clip({ takes }: { takes: Take[] }) {
  const video = useRef<HTMLVideoElement>(null);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const take = takes[Math.min(index, takes.length - 1)];

  useEffect(() => {
    if (!take || typeof URL.createObjectURL !== "function") return;
    const made = URL.createObjectURL(take.blob);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [take]);

  useEffect(() => {
    if (playing) video.current?.play()?.catch(() => setPlaying(false));
  }, [playing, url]);

  const toggle = () => {
    if (playing) {
      video.current?.pause();
      setPlaying(false);
    } else {
      setPlaying(true);
      if (video.current?.ended) setIndex(0);
    }
  };
  const ended = () => {
    if (index + 1 < takes.length) setIndex(index + 1);
    else {
      setPlaying(false);
      setIndex(0);
    }
  };
  const total = takes.reduce((sum, t) => sum + t.durationMs, 0);

  return (
    <div className="relative h-[132px] w-[176px] shrink-0 overflow-hidden rounded-[14px] bg-black/30 ring-1 ring-inset ring-white/14">
      <video ref={video} src={url ?? undefined} aria-label={strings.check.clip} playsInline muted onEnded={ended} className="block h-full w-full object-cover" />
      <Button size="sm" onClick={toggle} className="st-scrim absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full pl-2.5 pr-3.5 shadow-lg">
        <Icon name={playing ? "pause" : "play"} />
        <span>{playing ? strings.check.pause : strings.check.play}</span>
      </Button>
      <span className="st-scrim absolute bottom-2 right-2 rounded-md px-1.5 py-0.5 text-[0.6875rem] font-semibold tabular-nums">{clock(total)}</span>
    </div>
  );
}

/** The cards a wrong guess is put right with. The chosen card alone is filled with its color. */
function ContextList({ choices, chosenId, onChoose, onClose }: { choices: ContextChoice[]; chosenId: string; onChoose(id: string): void; onClose(): void }) {
  const move = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      return onClose();
    }
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    (e.currentTarget.parentElement?.children[(i + step + choices.length) % choices.length] as HTMLElement | undefined)?.focus();
  };
  return (
    <div role="radiogroup" aria-label={strings.check.contexts} className="st-fade grid gap-2 sm:grid-cols-2">
      {choices.map((c, i) => (
        <button
          key={c.id}
          type="button"
          role="radio"
          aria-checked={c.id === chosenId}
          tabIndex={c.id === chosenId ? 0 : -1}
          onClick={() => onChoose(c.id)}
          onKeyDown={(e) => move(e, i)}
          style={colorOf(c)}
          className="st-card st-button flex min-h-[52px] items-center gap-3 px-3 text-left text-[0.9375rem] font-semibold"
        >
          <ContextTile look={c} size={32} />
          <span>{c.label}</span>
        </button>
      ))}
    </div>
  );
}

export function CheckPanel(props: CheckPanelProps) {
  const { state, look, destinations, send } = props;
  const titleId = useId();
  const editId = useId();
  const englishId = useId();
  const resultId = useId();
  // The lines that say why Message link waits (MixStep), which describe it while it does.
  const mixNoteId = useId();
  const chooseNoteId = useId();
  const mixId = useId();
  /**
   * The link's choices are put away until Message link is pressed: that press sends nothing and
   * opens them, a second puts them away, and the button under them makes the link. Each message starts with them away.
   */
  const [voicemailOpen, setVoicemailOpen] = useState(false);
  const voicemailButton = useRef<HTMLButtonElement>(null);
  const [mixOpen, setMixOpen] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const waitingLines = (d: Destination): string[] =>
    d === "video" && mixWaiting(mix) ? [...(mixEmpty(mix) || mixTooLong(mix) ? [mixNoteId] : []), ...(spokenWaiting(mix?.spoken) ? [chooseNoteId] : [])] : [];
  const [changedOpen, setChangedOpen] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  /**
   * Names typed in while correcting, not on the list, with the words they were typed in place of: offered one at a
   * time. And the last one remembered.
   */
  const [toRemember, setToRemember] = useState<{ word: string; reading: string | null }[]>([]);
  /** My signs: words learned unasked for names already on the list, each said once with a way to forget it. */
  const [learned, setLearned] = useState<{ meaning: string; reading: string }[]>([]);
  const [remembered, setRemembered] = useState<{ word: string; ok: boolean } | null>(null);
  const chip = useRef<HTMLButtonElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  const shaping = state.stage === "shaping";
  // A take whose recording failed but whose English came while signing has no clip; with none, no player shows.
  const clips = state.takes.map((t) => t.take).filter((t) => t.blob.size > 0);
  const raw = rawEnglish(state.takes.flatMap((t) => t.translation.phrases));
  const english = finalEnglish(state);
  const shaped = state.shaped;
  const prefix = state.prefix?.text ?? null;
  // While shaping, the English as translated shows at once, marked as not yet final; English the person edited before
  // Sign more stays as they left it, in front.
  const fresh = state.edited !== null ? null : shaping ? rawEnglish(shapingTakes(state).flatMap((t) => t.translation.phrases)) : (shaped?.english ?? "");
  const shown = fresh === null ? english : joinEnglish(prefix, fresh);
  const spans = !shaping && fresh !== null ? (shaped?.doubtful ?? []) : [];
  // What changed is offered only once shaping is done, and only when the English is not the translation as it came.
  const changed = !shaping && raw !== english;
  const lead = mainDestination(state, destinations);
  const ordered = lead ? [lead, ...destinations.filter((d) => d !== lead)] : destinations;

  const editing = draft !== null;
  // A question put away unanswered (Back, Escape): the focus goes back to the button that opened it, which is on the panel
  // again. Edit takes the focus itself (its box), and an answer leaves the panel.
  const openedBy = useRef<Destination | null>(null);
  const hadQuestion = useRef(false);
  useEffect(() => {
    if (state.question) {
      hadQuestion.current = true;
      openedBy.current = state.destination ?? openedBy.current;
      return;
    }
    if (!hadQuestion.current) return;
    hadQuestion.current = false;
    if (editing || state.stage !== "check" || !openedBy.current) return;
    editButton.current?.closest("[data-stage]")?.querySelector<HTMLElement>(`[data-destination="${openedBy.current}"]:not(:disabled)`)?.focus();
  }, [state.question, state.destination, state.stage, editing]);
  // The link's switches, under the destinations, when Message link is among them.
  const spokenShown = props.spoken !== undefined && props.spoken.voices.length > 0;
  const mix: MixChoice | undefined =
    destinations.includes("video") && (props.mix || spokenShown)
      ? {
          video: props.mix?.video ?? true,
          text: props.mix?.text ?? true,
          onVideo: props.mix?.onVideo ?? (() => {}),
          onText: props.mix?.onText ?? (() => {}),
          ...(spokenShown ? { spoken: props.spoken } : {}),
          length: spokenLength(english),
        }
      : undefined;
  useEffect(() => {
    if (editing) box.current?.focus();
  }, [editing]);
  // Opened: the first choice takes the focus, so the keyboard and a screen reader are where the press led.
  useEffect(() => {
    if (mixOpen) panel.current?.querySelector<HTMLElement>("[data-mix-step] [role=switch]")?.focus();
  }, [mixOpen]);

  const finishEdit = (keep: boolean) => {
    if (keep && draft !== null && draft !== shown) {
      send({ type: "edited", text: draft });
      if (props.onRemember) {
        const key = (n: string) => n.trim().toLocaleLowerCase();
        const known = new Set([...(props.names ?? []), ...toRemember.map((r) => r.word), ...(remembered ? [remembered.word] : [])].map(key));
        // A name of several words typed in place of others is offered whole; the single names namesFromEdit finds,
        // one by one.
        const runs = nameRuns(shown, draft).filter((n) => !known.has(key(n)));
        // A word of a name typed in, or of one already on the list ("Acme" of "Acme Tools"), is not a name of its own.
        const inRuns = new Set([...runs, ...(props.names ?? [])].flatMap((n) => n.split(/\s+/)).map(key));
        const found = [...runs, ...namesFromEdit(shown, draft).filter((n) => !known.has(key(n)) && !inRuns.has(key(n)))];
        if (found.length) setToRemember((list) => [...list, ...found.map((word) => ({ word, reading: readingFromEdit(shown, draft, word, props.names ?? []) }))]);
      }
      // A name already on the list, typed in place of other words: those words are what its sign came back as. Each
      // is said in one line, with a way to forget it.
      const kept: { meaning: string; reading: string }[] = [];
      for (const name of props.onLearn ? (props.names ?? []) : []) {
        const reading = readingFromEdit(shown, draft, name, props.names ?? []);
        if (!reading) continue;
        if (props.onLearn?.(name, reading) === true) kept.push({ meaning: name, reading });
      }
      if (kept.length) setLearned((list) => [...list, ...kept]);
    }
    setDraft(null);
    queueMicrotask(() => editButton.current?.focus());
  };
  const choose = (id: string) => {
    setListOpen(false);
    props.onChoose(id);
    chip.current?.focus();
  };

  const voicemail = props.voicemail && mix?.spoken && !state.question ? props.voicemail : undefined;
  if (voicemailOpen && voicemail && mix?.spoken) {
    return (
      <section ref={panel} style={colorOf(look)} className="st-panel st-base st-rise flex w-full max-w-[700px] flex-col gap-4 p-[18px]" data-direct-voicemail="">
        <DirectVoicemail english={english} choice={mix.spoken} actions={voicemail} close={() => {
          setVoicemailOpen(false);
          queueMicrotask(() => voicemailButton.current?.focus());
        }} />
      </section>
    );
  }

  return (
    <section ref={panel} aria-labelledby={titleId} className="st-panel st-base st-rise flex w-full max-w-[700px] flex-col gap-4 p-[18px]">
      <PanelHeader>
        <div className="ml-auto flex items-center gap-2">
          <CameraOff />
          {props.onSettings ? (
            <Button variant="quiet" size="sm" className="-my-[9px] size-11 shrink-0 p-0" aria-label={strings.check.settings} onClick={props.onSettings}>
              <Icon name="gear" />
            </Button>
          ) : null}
          {/*
            At the top right, where a panel is closed: it was alone on a row of its own, lower down.
            In a narrow panel (a phone, a narrow browser window) the header has no room for the word and the key: it
            is the cross alone there, still named for a screen reader. Nothing in the header is squeezed under 44 px.
            The gear and Cancel are 44 px tall and hang 9 px over the header's row above and below (into the panel's
            padding and the gap under the header), so the header stays as tall as the camera's state: with Cancel at
            its full height the website's panel grew 18 px, and at 360 by 640 Copy went out of view.
          */}
          <Button variant="quiet" className="-my-[9px] shrink-0 max-sm:size-11 max-sm:p-0 max-sm:[&>kbd]:hidden" onClick={() => send({ type: "cancel" })}>
            <Icon name="close" />
            {/* With the question open, this puts the question away and keeps the message: it is Back then. */}
            <span className="max-sm:sr-only">{state.question ? strings.check.question.back : strings.panel.cancel}</span>
            <Kbd>{strings.panel.esc}</Kbd>
          </Button>
        </div>
      </PanelHeader>
      <h2 id={titleId} tabIndex={-1} className="sr-only">
        {strings.check.title}
      </h2>

      <div className="st-well flex flex-col gap-3.5 p-3.5">
        <div className="flex flex-col gap-[18px] sm:flex-row">
          {clips.length ? <Clip takes={clips} /> : null}
          <div className="flex min-w-0 flex-1 flex-col gap-2.5">
            {/* In another language, which text goes out is said: the English is not it. */}
            {state.language !== "en" ? <h3 className="text-[0.78125rem] font-semibold text-white/84">{strings.check.other.yourEnglish}</h3> : null}
            {draft === null ? (
              <p id={englishId} className="m-0 text-[1.25rem] font-medium leading-normal tracking-[-0.01em]">
                {state.question ? (
                  <Marked english={english} spans={doubtfulIn(state)} asked={state.question.span} />
                ) : fresh === null ? (
                  english
                ) : (
                  <>{prefix ? `${prefix} ` : null}<Marked english={fresh} spans={spans} /></>
                )}
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                <label htmlFor={editId} className="sr-only">
                  {strings.check.editLabel}
                </label>
                <Textarea
                  id={editId}
                  dir="auto"
                  ref={box}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    // A key that belongs to an input method is the input method's.
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return e.stopPropagation();
                    if (e.key === "Escape") {
                      e.stopPropagation();
                      finishEdit(false);
                    }
                  }}
                />
                <Button size="sm" className="self-start" onClick={() => finishEdit(true)}>
                  <Icon name="check" />
                  <span>{strings.check.editDone}</span>
                </Button>
              </div>
            )}
            {shaping ? <Note icon="clock">{strings.check.shaping}</Note> : null}
            {!shaping && spans.length > 0 ? <Note>{clips.length > 0 ? strings.check.doubtNote : strings.check.doubtNoteNoClip}</Note> : null}
            {/* About how the English was tidied: gone once the person has written their own. */}
            {!shaping && fresh !== null && shaped?.markersLost ? <Note>{clips.length > 0 ? strings.check.markersLost : strings.check.markersLostNoClip}</Note> : null}
            {!shaping && fresh !== null && shaped?.keptAsTranslated ? <Note>{strings.check.keptAsTranslated}</Note> : null}
            {!shaping && fresh !== null && shaped?.untidied ? <Note>{strings.check.untidied}</Note> : null}
            {state.cut ? <Note icon="alert">{strings.cutShort[state.cut]}</Note> : null}
            {/* My signs: what was changed, and what is only offered; on the English as shaped, not on an edit. */}
            {!shaping && fresh !== null && shaped && (shaped.swaps?.length || shaped.offers?.length) ? (
              <MySigns
                swaps={shaped.swaps ?? []}
                offers={shaped.offers ?? []}
                onPutBack={(i, swap) => {
                  send({ type: "swapUndone", index: i });
                  // An offer the person took, put back, is their own choice reversed, not a misreading.
                  if (!swap.chosen) props.onPutBack?.(swap.meaning, swap.was);
                }}
                onTake={(i) => send({ type: "offerTaken", index: i })}
              />
            ) : null}
            {changedOpen && changed ? (
              <div className="st-fade rounded-[10px] bg-white/6 px-3 py-2.5 text-[0.8125rem] leading-normal text-white/84">
                <span className="font-semibold text-white">{strings.check.asTranslated}</span> {raw}
              </div>
            ) : null}
            {state.question && draft === null ? <QuestionCard question={state.question} destination={state.destination} english={english} canSign={props.canSign !== false} send={send} /> : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            ref={chip}
            type="button"
            data-chip
            aria-label={strings.check.chip(look.label)}
            aria-expanded={listOpen}
            onClick={() => setListOpen(!listOpen)}
            style={colorOf(look)}
            className="st-chip st-button flex min-h-11 items-center gap-2 py-0 pl-[5px] pr-3 text-[0.8125rem] font-semibold"
          >
            <ContextTile look={look} size={26} />
            <span>{look.label}</span>
            <Icon name="chevron" />
          </button>
          {changed ? (
            <Button variant="quiet" size="sm" aria-expanded={changedOpen} onClick={() => setChangedOpen(!changedOpen)}>
              <Icon name="eye" />
              <span>{changedOpen ? strings.check.hideChanged : strings.check.whatChanged}</span>
            </Button>
          ) : null}
        </div>

        {state.other && !shaping ? <OtherLanguage other={state.other} id={resultId} send={send} /> : null}

        {props.onRemember && (toRemember.length || remembered) ? (
          <RememberOffer
            word={toRemember[0]?.word ?? null}
            remembered={remembered}
            onRemember={(word) => {
              const reading = toRemember[0]?.reading ?? null;
              setToRemember((list) => list.slice(1));
              void Promise.resolve(reading ? props.onRemember?.(word, reading) : props.onRemember?.(word)).then(
                (kept) => setRemembered({ word, ok: kept !== false }),
                () => setRemembered({ word, ok: false }),
              );
            }}
          />
        ) : null}
        {learned.map((l, i) => (
          <div key={`learned-${i}-${l.meaning}-${l.reading}`} className="st-fade flex flex-wrap items-center gap-3 text-[0.8125rem]" data-learned="">
            <span>{offeredOnly(l.reading) ? strings.check.learnedOffer(l.reading, l.meaning) : strings.check.learned(l.reading, l.meaning)}</span>
            {props.onForget ? (
              <Button
                size="sm"
                aria-label={strings.check.forgetLabel(l.reading, l.meaning)}
                onClick={() => {
                  props.onForget?.(l.meaning, l.reading);
                  setLearned((list) => list.filter((x) => x !== l));
                }}
              >
                <Icon name="close" />
                <span>{strings.check.forget}</span>
              </Button>
            ) : null}
          </div>
        ))}
        {listOpen ? <ContextList choices={props.choices} chosenId={props.chosenId} onChoose={choose} onClose={() => { setListOpen(false); chip.current?.focus(); }} /> : null}
        {props.appName && props.offerKeep !== false && props.chosenId !== props.guessedId && !listOpen ? <KeepOffer {...props} appName={props.appName} /> : null}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {props.canSign === false ? (
          <NoTimeLeft />
        ) : (
          <>
            <Button onClick={() => send({ type: "signAgain" })}>
              <Icon name="again" />
              <span>{strings.check.signAgain}</span>
            </Button>
            <Button onClick={() => send({ type: "signMore" })}>
              <Icon name="plus" />
              <span>{strings.check.signMore}</span>
            </Button>
          </>
        )}
        <Button
          ref={editButton}
          onClick={() => {
            // The question is put away unanswered; its answers must not send the English as it was before the edit.
            if (state.question) send({ type: "questionClosed" });
            setDraft(shown);
          }}
          disabled={draft !== null}
        >
          <Icon name="edit" />
          <span>{strings.check.edit}</span>
        </Button>
        {props.showInAsl ? (
          <Button onClick={() => props.showInAsl?.(english)} disabled={shaping}>
            <Icon name="hand" />
            <span>{strings.check.showInAsl}</span>
          </Button>
        ) : null}
      </div>

      {/* While a question is open, its answers are the way on: where the message goes was chosen before it. */}
      {state.question ? null : (
        <div className="flex flex-wrap items-center gap-2">
          {ordered.map((d, i) => (
            <Button
              key={d}
              {...(i === 0 ? { "data-autofocus": true, style: colorOf(look) } : {})}
              aria-describedby={[...(i === 0 ? [state.other && d !== "video" ? resultId : englishId] : []), ...(d === "video" && mix ? [] : waitingLines(d))].join(" ") || undefined}
              {...(d === "video" && mix ? { "aria-expanded": mixOpen, "aria-controls": mixOpen ? mixId : undefined } : {})}
              variant={i === 0 ? "main" : "secondary"}
              size="lg"
              className="rounded-main"
              // Not yet made: disabled. Not asked for yet (Message link was the intent): a click makes it.
              // Message link with choices only opens them, so it never waits for them: the button under them does.
              disabled={shaping || draft !== null || (!readyFor(state, d) && state.other !== null) || (d === "video" && !mix && mixWaiting(mix))}
              data-destination={d}
              onClick={() => (d === "video" && mix ? setMixOpen((open) => !open) : send({ type: "destinationChosen", destination: d }))}
            >
              <Icon name={DESTINATION_ICON[d]} />
              <span>{strings.destinations[d].full}</span>
              {i === 0 ? <Kbd>{strings.panel.enter}</Kbd> : null}
            </Button>
          ))}
          {voicemail ? (
            <Button ref={voicemailButton} size="lg" className="rounded-main" disabled={shaping || editing || !english.trim()} onClick={() => setVoicemailOpen(true)}>
              <Icon name="phone" />
              <span>{strings.voicemail.destination}</span>
            </Button>
          ) : null}
        </div>
      )}
      {mix && mixOpen && !state.question ? (
        <MixStep
          id={mixId}
          mix={mix}
          cardStyle={colorOf(look)}
          noteId={mixNoteId}
          chooseId={chooseNoteId}
          make={{
            disabled: shaping || draft !== null || (!readyFor(state, "video") && state.other !== null) || mixWaiting(mix),
            describedBy: waitingLines("video").join(" ") || undefined,
            onMake: () => send({ type: "destinationChosen", destination: "video" }),
          }}
        />
      ) : null}
    </section>
  );
}

/**
 * Another language: what goes out, and a separate translation of it back into English, so a person who does not read
 * the language can see what the reader gets. Arabic and Hebrew run right to left. While it is made, a line says so;
 * when it failed, nothing goes, and Try again and Use the English are offered; when the English is too long for this,
 * only Use the English. `id` is on what the main button is described by in each case.
 */
function OtherLanguage({ other, id, send }: { other: Other; id: string; send(e: SessionEvent): void }) {
  const name = languageName(other.language);
  if (other.result === "making") {
    return (
      <div id={id} data-other="making" className="st-fade">
        <Note icon="clock">{strings.check.other.making(name)}</Note>
      </div>
    );
  }
  if (other.result === "failed") {
    return (
      <div id={id} data-other="failed" className="st-fade flex flex-col gap-2.5" role="alert">
        <Note icon="alert">{strings.check.other.failed(name)}</Note>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => send({ type: "languageRetry" })}>
            <Icon name="again" />
            <span>{strings.check.other.tryAgain}</span>
          </Button>
          <Button size="sm" onClick={() => send({ type: "languageChanged", language: "en" })}>
            <Icon name="globe" />
            <span>{strings.check.other.useEnglish}</span>
          </Button>
        </div>
      </div>
    );
  }
  if (other.result === "tooLong") {
    return (
      <div id={id} data-other="tooLong" className="st-fade flex flex-col gap-2.5" role="alert">
        <Note icon="alert">{strings.check.other.tooLong(name)}</Note>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => send({ type: "languageChanged", language: "en" })}>
            <Icon name="globe" />
            <span>{strings.check.other.useEnglish}</span>
          </Button>
        </div>
      </div>
    );
  }
  const { text, missing } = other.result;
  const back = other.back;
  return (
    <div data-other="made" className="st-fade grid gap-x-6 gap-y-3 border-t border-white/10 pt-3 sm:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-1.5">
        <h3 className="text-[0.78125rem] font-semibold text-white/84">{strings.check.other.message(name)}</h3>
        <p id={id} lang={other.language} dir={isRtl(other.language) ? "rtl" : "ltr"} data-result="" className="m-0 whitespace-pre-wrap text-[1.125rem] font-medium leading-normal">
          {text}
        </p>
        {missing.length ? <Note icon="alert">{strings.check.other.missing(name, missing.join(", "))}</Note> : null}
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        <h3 className="text-[0.78125rem] font-semibold text-white/84">{strings.check.other.back}</h3>
        {typeof back === "object" && back !== null ? (
          <>
            <p lang="en" data-back="" className="m-0 whitespace-pre-wrap text-[0.9375rem] leading-normal text-white/92">
              {back.text}
            </p>
            <p className="text-[0.75rem] leading-snug text-white/78">{strings.check.other.backLine}</p>
          </>
        ) : back === "failed" ? (
          <Note icon="alert">{strings.check.other.backFailed}</Note>
        ) : (
          <Note icon="clock">{strings.check.other.backMaking}</Note>
        )}
      </div>
    </div>
  );
}

/**
 * My signs: each change made, with what it was and "Put it back"; each change only offered, with one button. The
 * changed part is also marked in the English.
 */
function MySigns({ swaps, offers, onPutBack, onTake }: { swaps: Swap[]; offers: Swap[]; onPutBack(i: number, swap: Swap): void; onTake(i: number): void }) {
  return (
    <div className="st-fade flex flex-col gap-2" data-my-signs="">
      {swaps.map((swap, i) => (
        <div key={`swap-${i}-${swap.span.start}`} className="flex flex-wrap items-center gap-3 text-[0.8125rem]" data-swap="">
          <span>{strings.check.swapped(swap.was, swap.meaning)}</span>
          <Button size="sm" onClick={() => onPutBack(i, swap)}>
            <Icon name="undo" />
            <span>{strings.check.putBack}</span>
          </Button>
        </div>
      ))}
      {offers.map((offer, i) => (
        <div key={`offer-${i}-${offer.span.start}`} className="flex flex-wrap items-center gap-3 text-[0.8125rem]" data-offer="">
          <span>{strings.check.offer(offer.was, offer.meaning)}</span>
          <Button size="sm" onClick={() => onTake(i)}>
            <Icon name="check" />
            <span>{strings.check.offerYes}</span>
          </Button>
        </div>
      ))}
    </div>
  );
}

/** A name typed in while correcting: add it to the names list, so the next take spells it right? */
function RememberOffer({ word, remembered, onRemember }: { word: string | null; remembered: { word: string; ok: boolean } | null; onRemember(word: string): void }) {
  return (
    <div className="flex flex-col gap-2" data-remember="">
      {remembered ? (
        <Note icon={remembered.ok ? "info" : "alert"}>{remembered.ok ? strings.check.remembered(remembered.word) : strings.check.rememberFailed(remembered.word)}</Note>
      ) : null}
      {word ? (
        <div className="st-fade flex flex-wrap items-center gap-3 text-[0.8125rem]">
          <span>{strings.check.remember(word)}</span>
          <Button size="sm" onClick={() => onRemember(word)}>
            <Icon name="plus" />
            <span>{strings.check.rememberYes}</span>
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * After a context is chosen by hand: keep the app in it from now on? When that context has another style than the
 * app's own, the question is about the style ("Always use Prompt in Mail?"), and the answer moves the app into the
 * context that has it; otherwise it names the context.
 */
function KeepOffer({ appName, choices, chosenId, guessedId, kept, onKeep }: CheckPanelProps & { appName: string }) {
  const chosen = choices.find((c) => c.id === chosenId);
  const guessed = choices.find((c) => c.id === guessedId);
  const label = chosen?.label ?? "";
  const style = chosen && guessed && chosen.settings.style !== guessed.settings.style ? strings.styles[chosen.settings.style] : null;
  if (kept) return <Note icon="info">{style ? strings.check.alwaysDone(style, appName) : strings.check.kept(appName, label)}</Note>;
  return (
    <div className="st-fade flex flex-wrap items-center gap-3 text-[0.8125rem]">
      <span>{style ? strings.check.always(style, appName) : strings.check.keep(appName, label)}</span>
      <Button size="sm" onClick={onKeep}>
        <Icon name="check" />
        <span>{style ? strings.check.alwaysYes : strings.check.keepYes}</span>
      </Button>
    </div>
  );
}
