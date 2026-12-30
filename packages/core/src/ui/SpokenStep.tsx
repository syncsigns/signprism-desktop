// A message link's parts, on the check panel (Message mix), shown once Message link is pressed and before any link is
// made: three switches, Video, Text and Spoken version, and under them the button that makes the link. Video and Text are on for each new message; Spoken version is off. With Spoken version on, the voices offered,
// each as its label and its line, grouped Woman, Man, Either. The signer picks by the lines alone: nothing here plays a
// sound. The voice is the page's to remember (onVoice). With Video and Spoken version both off, Message link waits, and
// a line says why: text alone goes by Copy, Email draft or Post. With no voice offered there is no Spoken version, so the
// video is the message and only Text is a switch.
import { useId } from "react";
import type { CSSProperties, KeyboardEvent } from "react";
import { strings } from "../copy/strings";
import { voiceGroups, type VoiceId } from "../spoken/voices";
import type { LeftOut } from "../types";
import { Note } from "./parts";
import { Button } from "./primitives/button";
import { Icon } from "./theme/icons";

export interface SpokenChoice {
  /** The voices offered, in the step's order (offeredVoices); with none, the step does not show. */
  voices: VoiceId[];
  /** The voice chosen, if it is one of those offered. */
  voiceId: VoiceId | null;
  on: boolean;
  onToggle(on: boolean): void;
  onVoice(id: VoiceId): void;
  /** The most characters one spoken version may be, as our server says; not known from an older one. */
  longest?: number;
}

/** The switch is on and no voice is chosen: Message link waits for one. */
export const spokenWaiting = (c: SpokenChoice | undefined) => c !== undefined && c.voices.length > 0 && c.on && c.voiceId === null;

/** The voice a message's spoken version is made in: only with the switch on and a voice offered and chosen. */
export const spokenVoice = (c: SpokenChoice | undefined): VoiceId | null => (c?.on && c.voiceId && c.voices.includes(c.voiceId) ? c.voiceId : null);

/** The message link's Video and Text switches, with the spoken version's choice when one is offered. */
export interface MixChoice {
  video: boolean;
  text: boolean;
  onVideo(on: boolean): void;
  onText(on: boolean): void;
  spoken?: SpokenChoice;
  /** The English's length in characters, as the server counts them, when known. */
  length?: number;
}

/** A spoken version can be part of the link: a voice is offered. */
const spokenOffered = (m: MixChoice) => m.spoken !== undefined && m.spoken.voices.length > 0;

/** Video and Spoken version are both off: Message link waits, with its line. Never with no voice offered. */
export const mixEmpty = (m: MixChoice | undefined) => m !== undefined && spokenOffered(m) && !m.video && !m.spoken!.on;

/**
 * Video off and Spoken version on, with English longer than a spoken version may be: without the video the spoken
 * version is the message, and none could be made, so Message link waits, with its line.
 */
export const mixTooLong = (m: MixChoice | undefined) =>
  m !== undefined && spokenOffered(m) && !m.video && m.spoken!.on && m.spoken!.longest !== undefined && m.length !== undefined && m.length > m.spoken!.longest;

/** Message link cannot go yet: nothing but text in it, a spoken version with no voice chosen, or one too long to make. */
export const mixWaiting = (m: MixChoice | undefined) => mixEmpty(m) || spokenWaiting(m?.spoken) || mixTooLong(m);

/** The English's length as our server counts it (code points, trimmed). */
export const spokenLength = (english: string) => [...english.trim()].length;

/**
 * What the link leaves out, as sent (types.ts, LeftOut): named only when off, so the switches as they start send
 * exactly today's video message. With no voice offered the video cannot be left out.
 */
export function leftOutOf(m: MixChoice | undefined): LeftOut {
  if (!m) return {};
  return { ...(!m.video && spokenOffered(m) ? { video: false as const } : {}), ...(!m.text ? { text: false as const } : {}) };
}

/** One switch, with its line under it. */
function SwitchRow({ label, line, on, onChange, name }: { label: string; line: string; on: boolean; onChange(on: boolean): void; name: string }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-describedby={`${id}-line`}
        data-mix={name}
        onClick={() => onChange(!on)}
        className="st-button flex min-h-11 items-center justify-between gap-4 rounded-[10px] py-1 text-left text-[0.9375rem] font-semibold"
      >
        <span>{label}</span>
        <span aria-hidden="true" className="st-switch" />
      </button>
      <p id={`${id}-line`} className="text-[0.8125rem] leading-normal text-white/80">
        {line}
      </p>
    </div>
  );
}

/** The button under the choices that makes the link: whether it waits, and the lines that say why. */
export interface MixMake {
  disabled: boolean;
  describedBy?: string;
  onMake(): void;
}

/**
 * The message link's switches, the voices under Spoken version once it is on, and last the button that makes the link.
 * `noteId` and `chooseId` name the lines that say why the link waits, so that button can be described by them.
 */
export function MixStep({ mix, cardStyle, noteId, chooseId, id, make }: { mix: MixChoice; cardStyle?: CSSProperties; noteId?: string; chooseId?: string; id?: string; make?: MixMake }) {
  const headingId = useId();
  const offered = spokenOffered(mix);
  return (
    <div id={id} role="group" aria-labelledby={headingId} className="st-well st-fade flex flex-col gap-2.5 p-3.5" data-mix-step="">
      <h3 id={headingId} className="text-[0.78125rem] font-semibold uppercase tracking-[0.08em] text-white/75">
        {strings.mix.heading}
      </h3>
      {offered ? <SwitchRow name="video" label={strings.mix.video} line={strings.mix.videoLine} on={mix.video} onChange={mix.onVideo} /> : null}
      <SwitchRow name="text" label={strings.mix.text} line={strings.mix.textLine} on={mix.text} onChange={mix.onText} />
      {offered ? <SpokenStep choice={mix.spoken!} cardStyle={cardStyle} bare chooseId={chooseId} /> : null}
      {mixEmpty(mix) ? (
        <div id={noteId} data-mix-waiting="">
          <Note icon="info">{strings.mix.waiting}</Note>
        </div>
      ) : mixTooLong(mix) ? (
        <div id={noteId} data-mix-waiting="too-long">
          <Note icon="info">{strings.mix.tooLong(mix.spoken!.longest!)}</Note>
        </div>
      ) : null}
      {make ? (
        <Button variant="main" size="lg" className="rounded-main self-start" style={cardStyle} disabled={make.disabled} aria-describedby={make.describedBy} data-mix-make="" onClick={make.onMake}>
          <Icon name="video" />
          <span>{strings.mix.make}</span>
        </Button>
      ) : null}
    </div>
  );
}

export function SpokenStep({ choice, cardStyle, bare = false, chooseId, voiceOnly = false }: { voiceOnly?: boolean; choice: SpokenChoice; cardStyle?: CSSProperties; bare?: boolean; chooseId?: string }) {
  const id = useId();
  const t = strings.spoken;
  const groups = voiceGroups(choice.voices);
  // The one radio in the tab order: the chosen voice, or the first.
  const tabStop = choice.voiceId ?? choice.voices[0];
  const move = (e: KeyboardEvent<HTMLButtonElement>) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const radios = Array.from(e.currentTarget.closest("[role=radiogroup]")?.querySelectorAll<HTMLButtonElement>("[role=radio]") ?? []);
    const next = radios[(radios.indexOf(e.currentTarget) + step + radios.length) % radios.length];
    next?.focus();
    next?.click();
  };
  return (
    <div className={bare ? "flex flex-col gap-3" : "st-well flex flex-col gap-3 p-3.5"} data-spoken-step="">
      {voiceOnly ? null : <div className="flex flex-col gap-1">
        <button
          type="button"
          role="switch"
          aria-checked={choice.on}
          aria-describedby={`${id}-line`}
          onClick={() => choice.onToggle(!choice.on)}
          className="st-button flex min-h-11 items-center justify-between gap-4 rounded-[10px] py-1 text-left text-[0.9375rem] font-semibold"
        >
          <span>{t.add}</span>
          <span aria-hidden="true" className="st-switch" />
        </button>
        <p id={`${id}-line`} className="text-[0.8125rem] leading-normal text-white/80">
          {t.addLine}
        </p>
      </div>}
      {choice.on || voiceOnly ? (
        <div className="st-fade flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h3 id={`${id}-question`} className="text-[0.9375rem] font-semibold">
              {t.question}
            </h3>
            <p className="text-[0.8125rem] leading-normal text-white/80">{t.questionLine}</p>
          </div>
          <div role="radiogroup" aria-labelledby={`${id}-question`} className="flex flex-col gap-3">
            {groups.map(({ group, voices }) => (
              <div key={group} className="flex flex-col gap-2">
                <h4 className="text-[0.75rem] font-semibold uppercase tracking-[0.08em] text-white/75">{t.groups[group]}</h4>
                <div className="grid gap-2 sm:grid-cols-2">
                  {voices.map((v) => {
                    const chosen = v === choice.voiceId;
                    return (
                      <button
                        key={v}
                        type="button"
                        role="radio"
                        aria-checked={chosen}
                        aria-labelledby={`${id}-${v}-label`}
                        aria-describedby={`${id}-${v}`}
                        tabIndex={v === tabStop ? 0 : -1}
                        data-voice={v}
                        onClick={() => choice.onVoice(v)}
                        onKeyDown={move}
                        style={cardStyle}
                        className="st-card st-button flex min-h-[52px] items-start gap-2.5 px-3 py-2.5 text-left"
                      >
                        <span aria-hidden="true" className={`mt-0.5 shrink-0 ${chosen ? "" : "opacity-0"}`}>
                          <Icon name="check" />
                        </span>
                        <span className="flex min-w-0 flex-col gap-0.5">
                          <span id={`${id}-${v}-label`} className="text-[0.875rem] font-semibold">
                            {strings.spoken.voices[v].label}
                          </span>
                          <span id={`${id}-${v}`} className="text-[0.8125rem] leading-snug text-white/84">
                            {strings.spoken.voices[v].description}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
          {choice.voiceId === null ? (
            <div id={chooseId}>
              <Note icon="info">{voiceOnly ? t.chooseForVoicemail : t.choose}</Note>
            </div>
          ) : null}
          {voiceOnly ? null : <p className="text-[0.78125rem] leading-snug text-white/75">{t.where}</p>}
        </div>
      ) : null}
    </div>
  );
}
