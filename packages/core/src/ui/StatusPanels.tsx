// The small navy panels between the others: before signing, while waiting, and when it is done.
import { useId, useState } from "react";
import { strings } from "../copy/strings";
import type { TakeCut } from "../session/machine";
import type { AudioFileActions, Destination, SpokenState } from "../types";
import { BasePanel, CameraOff, clock, Kbd, NoTimeLeft, Note, PanelHeader } from "./parts";
import { Button } from "./primitives/button";
import { Icon } from "./theme/icons";

/** Before a take, in a browser: there is no key to tap, so the panel has the button; with no time left, the reason. */
export function IdlePanel({ onSign }: { onSign: (() => void) | null }) {
  const titleId = useId();
  return (
    <BasePanel titleId={titleId}>
      <PanelHeader>
        <CameraOff />
      </PanelHeader>
      <h2 id={titleId} className="sr-only">
        {strings.app.name}
      </h2>
      {onSign ? (
        <Button data-autofocus variant="main" size="lg" className="st-app w-full" onClick={onSign}>
          <Icon name="hand" />
          <span>{strings.panel.sign}</span>
        </Button>
      ) : (
        <NoTimeLeft />
      )}
    </BasePanel>
  );
}

/**
 * Translating a recording takes about half a minute: the panel says so at once and shows the time passing, never a
 * bar that pretends to know how far along it is. Getting ready and sending are short: their words, and the way back
 * to the English while getting ready, or once sending is slow.
 */
export function WaitingPanel({ stage, destination, waitingMs, cut, slow = false, slowTake = false, onCancel, onBack }: {
  stage: "translating" | "preparing" | "sending";
  destination: Destination | null;
  waitingMs: number;
  cut: TakeCut;
  /** English usually forms while signing, and this take went by its recording: say this one is slow. */
  slowTake?: boolean;
  /** Sending has taken over 10 seconds: say so, and offer the way back to the English. */
  slow?: boolean;
  /** The way back to the English: shown while getting ready from the start, and while sending once it is slow. */
  onCancel(): void;
  onBack?(): void;
}) {
  const titleId = useId();
  const title = stage === "translating" ? strings.translating.title : stage === "preparing" ? strings.working.preparing : strings.working[destination ?? "type"];
  return (
    <BasePanel titleId={titleId}>
      <PanelHeader>
        <CameraOff />
      </PanelHeader>
      <div className="st-well flex flex-col gap-2.5 p-4">
        <div className="flex items-baseline justify-between gap-3">
          <h2 id={titleId} tabIndex={-1} className="text-[1.0625rem] font-semibold">
            {title}
          </h2>
          {stage === "translating" ? (
            <span role="img" aria-label={strings.panel.timeSoFar(Math.floor(waitingMs / 1000))} className="text-sm font-semibold tabular-nums">
              {clock(waitingMs)}
            </span>
          ) : null}
        </div>
        {stage === "translating" ? <Note icon="clock">{slowTake ? strings.translating.oneLine : strings.translating.line}</Note> : null}
        {cut ? <Note icon="alert">{strings.cutShort[cut]}</Note> : null}
        {/* Not for a phone's share sheet: while it is open the person may still be choosing in it. The way back stays. */}
        {slow && destination !== "share" ? <Note icon="clock">{strings.working.slow}</Note> : null}
      </div>
      {/* A phone has no Escape key: the way back is a button too. */}
      {(stage === "preparing" || slow) && onBack ? (
        <Button data-autofocus className="self-start" onClick={onBack}>
          <Icon name="edit" />
          <span>{strings.errors.back}</span>
          <Kbd>{strings.panel.esc}</Kbd>
        </Button>
      ) : null}
      {stage === "translating" ? (
        <Button className="self-start" onClick={onCancel}>
          <Icon name="close" />
          <span>{strings.panel.cancel}</span>
          <Kbd>{strings.panel.esc}</Kbd>
        </Button>
      ) : null}
    </BasePanel>
  );
}

/** Done: a tick that draws itself, and what was done; a clipboard when the English was left there instead. With no time left, the reason where Sign was. */
/**
 * What the done panel says: what was done, or, when it could not be typed, that it is on the clipboard. A message
 * link's link is a link there, not English. A message link is a video message only with its video (`video`).
 */
export function doneWords(destination: Destination, o: { onClipboard?: boolean; firstKept?: boolean; firstRemoved?: boolean; video?: boolean }): string {
  if (o.firstRemoved) return strings.done.firstRemoved;
  if (o.firstKept) return strings.done.firstKept;
  if (o.onClipboard) return destination === "video" ? strings.done.linkClipboard : strings.done.clipboard;
  if (destination === "video" && o.video === false) return strings.done.link;
  return strings.done[destination];
}

export function DonePanel({ destination, onClipboard = false, firstKept = false, firstRemoved = false, spoken = null, video = true, audio = null, cut, onSign, onClose }: {
  destination: Destination;
  /** The English could not be typed and is on the clipboard: said instead of what was done. */
  onClipboard?: boolean;
  /** Type it after Check could not undo the first text: the first is still there, the new English on the clipboard. */
  firstKept?: boolean;
  /** Type it after Check took the first text out, then could not paste: the new English is on the clipboard. */
  firstRemoved?: boolean;
  /** A message link's spoken version, when one was asked for: made, or why not. */
  spoken?: SpokenState | null;
  /** A message link with its video (Message mix): a video message. False: a link without video. */
  video?: boolean;
  /** Its spoken version's file, once made: Save audio file, and Share where given. */
  audio?: AudioFileActions | null;
  cut: TakeCut;
  onSign: (() => void) | null;
  onClose(): void;
}) {
  const titleId = useId();
  return (
    <BasePanel titleId={titleId}>
      {/* The buttons move under the words when the two do not fit side by side: the words never wrap a word a line. */}
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-3">
        <div className="flex min-w-[13rem] flex-1 items-center gap-3.5">
          {onClipboard || firstKept || firstRemoved ? (
            // Nothing was typed: a clipboard, in a neutral color, not the tick.
            <svg aria-hidden="true" width="36" height="36" viewBox="0 0 36 36" className="st-clipboard-mark shrink-0">
              <circle cx="18" cy="18" r="18" />
              <path
                d="M14.5 11.5h-1a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-11a2 2 0 0 0-2-2h-1M15.5 9.5h5a1 1 0 0 1 1 1v1.5a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1v-1.5a1 1 0 0 1 1-1z"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          ) : (
            <svg aria-hidden="true" width="36" height="36" viewBox="0 0 36 36" className="st-done-mark shrink-0">
              <circle cx="18" cy="18" r="18" />
              <path d="M11 18.5l4.6 4.6L25 13.6" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          )}
          <h2 id={titleId} tabIndex={-1} className="text-[1.0625rem] font-semibold">
            {doneWords(destination, { onClipboard, firstKept, firstRemoved, video })}
          </h2>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Button variant="quiet" onClick={onClose}>
            <Icon name="close" />
            <span>{strings.panel.close}</span>
          </Button>
          {/* Focus goes to the title, not here: a second Enter after sending must not open the camera again. */}
          {onSign ? (
            <Button variant="main" className="st-app" onClick={onSign}>
              <Icon name="hand" />
              <span>{strings.panel.sign}</span>
            </Button>
          ) : null}
        </div>
      </div>
      {onSign ? null : <NoTimeLeft />}
      {spoken ? (
        <div className="st-well flex flex-col gap-2.5 px-4 py-3" data-spoken={spoken}>
          <Note icon={spoken === "added" || spoken === "making" ? "info" : "alert"}>{(video ? strings.spoken.done : strings.spoken.doneAlone)[spoken]}</Note>
          {spoken === "added" && audio ? <AudioFile audio={audio} /> : null}
        </div>
      ) : null}
      {cut ? (
        <div className="st-well px-4 py-3">
          <Note icon="alert">{strings.cutShort[cut]}</Note>
        </div>
      ) : null}
    </BasePanel>
  );
}

/**
 * The spoken version's file, for the signer (Message mix): Save audio file (a link that downloads it, or a save dialog)
 * and, where given (a Mac), Share audio file. What became of a press is said under them; a dialog closed says nothing.
 */
export function AudioFile({ audio, small = false }: { audio: AudioFileActions; small?: boolean }) {
  const [said, setSaid] = useState<string | null>(null);
  const size = small ? "sm" : "md";
  return (
    <div className="flex flex-col gap-2" data-audio-file="">
      <div className="flex flex-wrap items-center gap-2">
        {audio.href ? (
          <Button asChild size={size}>
            <a href={audio.href} download>
              <Icon name="save" />
              <span>{strings.mix.save}</span>
            </a>
          </Button>
        ) : audio.save ? (
          <Button
            size={size}
            onClick={() => {
              setSaid(null);
              void audio.save!().then(
                (r) => setSaid(r === "saved" ? strings.mix.saved : r === "failed" ? strings.mix.notSaved : null),
                () => setSaid(strings.mix.notSaved),
              );
            }}
          >
            <Icon name="save" />
            <span>{strings.mix.save}</span>
          </Button>
        ) : null}
        {audio.share ? (
          <Button
            size={size}
            onClick={() => {
              setSaid(null);
              void audio.share!().then(
                (r) => setSaid(r === "failed" ? strings.mix.notShared : null),
                () => setSaid(strings.mix.notShared),
              );
            }}
          >
            <Icon name="share" />
            <span>{strings.mix.share}</span>
          </Button>
        ) : null}
      </div>
      <p role="status" className="text-[0.8125rem] text-white/88 empty:hidden">
        {said ?? ""}
      </p>
    </div>
  );
}
