// Leaving a video message's spoken version as a voicemail: "Leave it as a voicemail" opens a card with the
// number it goes to, the English it carries, a switch to add the signer's videophone number with the line that adds
// (shown word for word), a first line that it is sent to an outside voicemail service, a line that it cannot be taken
// back, and Send. Nothing is sent before Send is pressed, and one press sends once. After it, the card shows what the
// service answered (sent to it, delivered, or not delivered and its reason) and which caller was asked for. The
// videophone number and its switch are the page's to remember, on this device only (onVideophone).
import { useEffect, useId, useRef, useState } from "react";
import { SpokenStep, spokenLength, type SpokenChoice } from "./SpokenStep";
import { strings } from "../copy/strings";
import type { Videophone, VoicemailRefusal, VoicemailSent, VoicemailStatus } from "../types";
import { formatPhone, normalizePhone, reasonSentence, videophoneLine } from "../voicemail/videophone";
import { Note } from "./parts";
import { Button } from "./primitives/button";
import { Icon } from "./theme/icons";

export interface VoicemailCardProps {
  /** The message's English: what its spoken version reads out. */
  english: string;
  /** Sends it: the numbers only. Never throws. */
  leave(input: { phone: string; videophone: string | null }): Promise<VoicemailSent>;
  /** How the voicemail sent went; null when it could not be asked. Never throws. */
  status(voicemailId: string): Promise<VoicemailStatus | null>;
  videophone: Videophone;
  onVideophone(v: Videophone): void;
  /** Open at first (pictures and tests); closed, only the button that opens it shows. */
  startOpen?: boolean;
  /** In review the signer chooses a voice here. Saved messages already have one. */
  direct?: { choice: SpokenChoice; preparing: boolean; close(): void };
  /** How often to ask how it went while it is on its way. */
  askEveryMs?: number;
}

const t = strings.voicemail;
/** How often it asks how it went: the server asks the voicemail service no more often than this. */
const ASK_EVERY_MS = 10_000;
/** Asked this many times at most (20 minutes), then the card stops asking. */
const MOST_ASKS = 120;

type Sent = Extract<VoicemailSent, { ok: true }>;

/** Why Send cannot be pressed, or null when it can. */
export function voicemailBlocked(phone: string, videophone: Videophone): keyof typeof strings.voicemail.blocked | null {
  const to = normalizePhone(phone);
  if (!to) return "phone";
  if (!videophone.on) return null;
  const vp = normalizePhone(videophone.number);
  if (!vp) return "videophone";
  return vp === to ? "same" : null;
}

export function VoicemailCard(props: VoicemailCardProps) {
  const id = useId();
  const [open, setOpen] = useState(props.startOpen === true);
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<VoicemailRefusal | null>(null);
  const [sent, setSent] = useState<Sent | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const pressed = useRef(false);

  const vp = props.videophone;
  const vpNumber = vp.on ? normalizePhone(vp.number) : null;
  const blocked = voicemailBlocked(phone, vp);
  const [choosing, setChoosing] = useState(() => !!props.direct && !props.direct.choice.voiceId);
  const voiceButton = useRef<HTMLButtonElement>(null);
  const voiceList = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (choosing) voiceList.current?.querySelector<HTMLElement>('[role=radio][tabindex="0"]')?.focus();
  }, [choosing]);
  const choice = props.direct?.choice;
  const limit = choice?.longest;
  const tooLong = limit !== undefined && spokenLength(props.english) > limit;
  const waiting = tooLong || (choice !== undefined && (!choice.voiceId || !choice.voices.includes(choice.voiceId)));
  /** Sent, being sent, or perhaps sent: the numbers stay as they went. */
  const locked = sent !== null || busy || refused === "unknown";

  // While it is on its way: ask how it went, every few seconds, until it is final. The latest `status` is used, so a
  // page that draws the card again does not start the wait over.
  const statusNow = useRef(props.status);
  statusNow.current = props.status;
  const sentId = sent?.id ?? null;
  const sending = sent?.status === "sending";
  useEffect(() => {
    if (!sentId || !sending) return;
    let gone = false;
    let asks = 0;
    let timer: ReturnType<typeof setTimeout>;
    const ask = () => {
      timer = setTimeout(async () => {
        const now = await statusNow.current(sentId).catch(() => null);
        if (gone) return;
        if (now && now.status !== "sending") return setSent((s) => (s ? { ...s, ...now } : s));
        if (++asks < MOST_ASKS) ask();
      }, props.askEveryMs ?? ASK_EVERY_MS);
    };
    ask();
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [sentId, sending, props.askEveryMs]);

  useEffect(() => {
    if (open) title.current?.focus();
  }, [open]);

  if (!open) {
    return (
      <Button ref={opener} className="w-fit self-start" onClick={() => setOpen(true)} data-voicemail-open="">
        <Icon name="phone" />
        <span>{t.open}</span>
      </Button>
    );
  }

  const send = async () => {
    // One press sends once: the button is off from the first, and a second press finds this set.
    if (waiting || blocked || pressed.current) return;
    pressed.current = true;
    setBusy(true);
    setRefused(null);
    const answer = await props.leave({ phone, videophone: vp.on ? vp.number : null }).catch(() => ({ ok: false, why: "unknown" } as const));
    setBusy(false);
    if (answer.ok) return setSent(answer);
    setRefused(answer.why);
    // Refused before anything was sent: the signer can change the numbers and press again. Otherwise it may have gone.
    pressed.current = answer.why === "unknown";
  };

  const close = () => {
    if (props.direct) return props.direct.close();
    setOpen(false);
    queueMicrotask(() => opener.current?.focus());
  };

  return (
    <section
      aria-labelledby={`${id}-title`}
      className={`st-fade flex flex-col gap-3.5 ${choice ? "" : "border-t border-white/15 pt-3"}`}
      data-voicemail=""
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !props.direct) return;
        event.preventDefault();
        event.stopPropagation();
        if (!busy) close();
      }}
    >
      <div className="flex flex-col gap-1">
        <h3 id={`${id}-title`} ref={title} tabIndex={-1} className="text-[0.9375rem] font-semibold">
          {t.title}
        </h3>
        <p className="text-[0.8125rem] leading-normal text-white/80">{t.intro}</p>
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-phone`} className="text-[0.8125rem] font-semibold">
          {t.phone}
        </label>
        <input
          id={`${id}-phone`}
          type="tel"
          inputMode="tel"
          autoComplete="off"
          aria-describedby={`${id}-phone-hint`}
          disabled={locked}
          className="st-field min-h-11 w-full max-w-[20rem] rounded-[10px] px-3 text-[0.9375rem] tabular-nums"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
        />
        <p id={`${id}-phone-hint`} className="text-[0.75rem] leading-snug text-white/75">
          {t.phoneHint}
        </p>
      </div>

      <div className="flex flex-col gap-1">
        <h4 className="text-[0.78125rem] font-semibold text-white/84">{t.english}</h4>
        <p className="m-0 text-[0.9375rem] leading-normal" data-voicemail-english="">
          {props.english}
        </p>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex flex-col gap-1">
          <button
            type="button"
            role="switch"
            aria-checked={vp.on}
            aria-describedby={`${id}-vp-line`}
            disabled={locked}
            onClick={() => props.onVideophone({ ...vp, on: !vp.on })}
            className="st-button flex min-h-11 items-center justify-between gap-4 rounded-[10px] py-1 text-left text-[0.9375rem] font-semibold"
          >
            <span>{t.videophone.add}</span>
            <span aria-hidden="true" className="st-switch" />
          </button>
          <p id={`${id}-vp-line`} className="text-[0.8125rem] leading-normal text-white/80">
            {t.videophone.addLine}
          </p>
        </div>
        {vp.on ? (
          <div className="st-fade flex flex-col gap-2">
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${id}-vp`} className="text-[0.8125rem] font-semibold">
                {t.videophone.field}
              </label>
              <input
                id={`${id}-vp`}
                type="tel"
                inputMode="tel"
                autoComplete="off"
                disabled={locked}
                className="st-field min-h-11 w-full max-w-[20rem] rounded-[10px] px-3 text-[0.9375rem] tabular-nums"
                value={vp.number}
                onChange={(e) => props.onVideophone({ ...vp, number: e.target.value })}
              />
            </div>
            {vpNumber ? (
              <div className="flex flex-col gap-1" data-voicemail-line="">
                <h4 className="text-[0.78125rem] font-semibold text-white/84">{t.videophone.added}</h4>
                <p className="m-0 text-[0.9375rem] leading-normal">
                  <Unbroken text={videophoneLine(vpNumber).shown} keep={formatPhone(vpNumber)} />
                </p>
                <p className="mt-0.5 text-[0.75rem] leading-snug text-white/75">{t.videophone.twice}</p>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {choice ? (
        <>
          {choice.voiceId && (!choosing || locked) ? (
            <div className="st-well flex flex-wrap items-center justify-between gap-2 p-3">
              <div className="min-w-[130px] flex-1">
                <p className="text-sm font-semibold">{strings.spoken.voices[choice.voiceId].label}</p>
                <p className="text-[0.8125rem] leading-snug text-white/80">{strings.spoken.voices[choice.voiceId].description}</p>
              </div>
              {locked ? null : (
                <Button ref={voiceButton} onClick={() => setChoosing(true)}>
                  <Icon name="edit" />
                  <span>{strings.spoken.change}</span>
                </Button>
              )}
            </div>
          ) : (
            <div ref={voiceList} className="flex flex-col gap-2">
              <SpokenStep choice={choice} voiceOnly />
              {choice.voiceId ? (
                <Button onClick={() => {
                  setChoosing(false);
                  queueMicrotask(() => voiceButton.current?.focus());
                }}>{strings.spoken.keep}</Button>
              ) : null}
            </div>
          )}
          {tooLong ? <Note icon="info">{strings.mix.tooLong(limit)}</Note> : null}
          <p className="text-[0.8125rem] leading-normal text-white/80">{t.saved}</p>
        </>
      ) : null}
      <p className="text-[0.78125rem] leading-snug text-white/75">{t.outside}</p>

      {sent ? (
        <div role="status" className="flex flex-col gap-1.5" data-voicemail-state={sent.status}>
          <Note icon={sent.status === "failed" ? "alert" : sent.status === "sending" ? "clock" : "info"}>
            {sent.status === "failed" ? `${t.state.failed} ${reasonSentence(sent.reason)}` : t.state[sent.status]}
          </Note>
          <p className="text-[0.8125rem] leading-snug text-white/84" data-voicemail-caller={sent.callerId}>
            {sent.callerId === "videophone" && vpNumber ? (
              <Unbroken text={t.callerId.videophone(formatPhone(vpNumber))} keep={formatPhone(vpNumber)} />
            ) : sent.callerId === "refused" ? (
              t.callerId.refused
            ) : (
              t.callerId.account
            )}
          </p>
        </div>
      ) : refused ? (
        <div role="alert" data-voicemail-refused={refused}>
          <Note icon="alert">{choice && refused === "not_ready" ? t.readyLater : t.refused[refused]}</Note>
        </div>
      ) : null}

      {blocked && !sent && refused !== "unknown" ? (
        <p id={`${id}-blocked`} className="text-[0.8125rem] leading-snug text-white/84" data-voicemail-blocked={blocked}>
          {t.blocked[blocked]}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {sent || refused === "unknown" ? null : (
          <Button variant={choice ? "main" : "secondary"} className="font-bold" disabled={blocked !== null || busy || waiting} aria-describedby={blocked ? `${id}-blocked` : undefined} onClick={() => void send()}>
            <Icon name="phone" />
            <span>{busy ? (props.direct?.preparing ? t.preparing : t.sending) : t.send}</span>
          </Button>
        )}
        <Button variant="quiet" disabled={busy && !!props.direct} onClick={close}>
          <Icon name="close" />
          <span>{t.close}</span>
        </Button>
      </div>
    </section>
  );
}

/** `text` with `keep` (a phone number) never broken across lines. */
function Unbroken({ text, keep }: { text: string; keep: string }) {
  const at = text.indexOf(keep);
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <span className="whitespace-nowrap">{keep}</span>
      {text.slice(at + keep.length)}
    </>
  );
}
