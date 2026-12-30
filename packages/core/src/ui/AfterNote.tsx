// The small note after a take is typed: where it went, the style used, whether any part was unsure, and Undo and
// Check. The desktop app shows it in a window that never takes the keyboard, for a few seconds; the pointer over it
// keeps it open. Navy and solid, like the check panel. Nothing in it takes the focus: the keyboard stays with the app
// the English went to, and the tray menu has Undo and Check for the keyboard and screen readers. A word typed as it
// came that may be one of the person's own signs (My signs) is offered as one button; it takes the place of the typed
// text, as Type it from Check does, so it shows only while Undo is possible, and never in another language. A message
// link's spoken version, once made, is offered as a file (Save audio file, and Share on a Mac) on a row of its own;
// for the keyboard, the same is on the link's row in settings.
import { useId, useState } from "react";
import { strings } from "../copy/strings";
import { languageName } from "../shape/language";
import type { AudioFileActions, Language, Preset, SpokenState } from "../types";
import { Button } from "./primitives/button";
import { AudioFile } from "./StatusPanels";
import { Icon } from "./theme/icons";

export interface AfterNoteProps {
  /** The app the English was typed into; null when its name is not known. */
  appName: string | null;
  style: Preset;
  /** What it was typed in, when not English: the note names it. */
  language?: Language;
  /** How many parts shaping marked as unsure. */
  unsure: number;
  /** Some parts may be wrong, with none marked (the markers were lost, or the take was kept as translated). */
  mayBeWrong: boolean;
  /** Undo is offered only while it can still be done: the same app in front, no key since, under a minute. */
  canUndo: boolean;
  /** The typing was undone. */
  undone: boolean;
  /** An Undo was asked for and nothing was sent: the app typed into is not answering (or, with keysUnseen, that). */
  notUndone?: boolean;
  /**
   * No Undo, because the app could not see every key since the paste: one line says so, with the undo key the person
   * can press instead (keyLabel's words: "Command+Z").
   */
  keysUnseen?: { undoKey: string } | null;
  /** What was typed is a video message's link, not English: no style to name. */
  link?: boolean;
  /** The link's spoken version, when one was asked for: being made, then how it went. */
  spoken?: SpokenState | null;
  /**
   * The link's spoken version as a file (Message mix): Save audio file, and on a Mac Share audio file, offered once it
   * is made. The note itself never takes the keyboard, but Save opens a save dialog, which does: on a Mac the app is
   * brought to the front for it at that press, and the keyboard stays with the app after the dialog closes.
   */
  audio?: AudioFileActions | null;
  onUndo(): void;
  onCheck(): void;
  /** The pointer came over the note (true) or left it (false). */
  onHover?(inside: boolean): void;
  /** My signs: the first change only offered for what was typed; none when null or not given. */
  offer?: { meaning: string; was: string } | null;
  /** The offer taken: the typed text is replaced with the change made. */
  onOffer?(): void;
  /**
   * The offer changed nothing: "kept", what was typed is as it was; "removed", it was undone and the change could not
   * be pasted, so it is on the clipboard; "removedNotKept", the same, but it could not be put on the clipboard either.
   */
  notChanged?: "kept" | "removed" | "removedNotKept";
}

export function AfterNote({ appName, style, language = "en", unsure, mayBeWrong, canUndo, undone, notUndone = false, keysUnseen = null, link = false, spoken = null, audio = null, onUndo, onCheck, onHover, offer, onOffer, notChanged }: AfterNoteProps) {
  const titleId = useId();
  // One click is one undo: the button turns off at the first, so a double-click never undoes twice. The same for the
  // offer, which undoes the text to replace it.
  const [undoAsked, setUndoAsked] = useState(false);
  // A video message's link is never offered a change of signs: it is not English.
  const showOffer = offer && onOffer && !link && language === "en" && canUndo && !undone && !notUndone && !notChanged;
  const typed = link ? (appName ? strings.note.linkTypedInto(appName) : strings.note.linkTyped) : appName ? strings.note.typedInto(appName) : strings.note.typed;
  const title = undone
    ? strings.note.undone
    : notUndone
      ? strings.note.notUndone
      : notChanged === "kept"
        ? strings.note.notChanged
        : notChanged === "removed" || notChanged === "removedNotKept"
          ? strings.note.notTypedAgain
          : typed;
  const doubt = unsure > 0 ? strings.note.unsure(unsure) : mayBeWrong ? strings.note.mayBeWrong : null;
  // Not undone because keys could not be seen: that line alone says why, never that the app is not answering.
  const detail = notUndone
    ? keysUnseen
      ? null
      : strings.note.notAnswering(appName)
    : notChanged === "removed"
      ? strings.done.firstRemoved
      : notChanged === "removedNotKept"
        ? strings.note.removedNotKept
        : notChanged === "kept" && offer
          ? strings.note.notChangedDetail(offer.was)
          : link
            ? strings.note.linkDetail
            : language === "en" ? strings.note.detail(strings.styles[style], doubt) : strings.note.detailIn(strings.styles[style], languageName(language), doubt);
  return (
    <section
      aria-labelledby={titleId}
      className="st-panel st-base st-rise flex w-full max-w-[440px] flex-wrap items-center gap-x-3.5 gap-y-2.5 px-[18px] py-4"
      onMouseEnter={() => onHover?.(true)}
      onMouseLeave={() => onHover?.(false)}
    >
      {/* Not undone: nothing changed, so a neutral mark, not the done color (as the done panel's clipboard mark). */}
      <svg aria-hidden="true" width="36" height="36" viewBox="0 0 36 36" className={`${notUndone || notChanged ? "st-clipboard-mark" : "st-done-mark"} shrink-0`}>
        <circle cx="18" cy="18" r="18" />
        {undone ? (
          <path d="M12 18a6 6 0 1 0 1.9-4.4M12 12.5v3.6h3.6" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        ) : notUndone || notChanged ? (
          <path d="M18 11v8.5M18 24.5v.5" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
        ) : (
          <path d="M11 18.5l4.6 4.6L25 13.6" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        )}
      </svg>
      <div role="status" className="flex min-w-0 flex-1 flex-col gap-0.5">
        <h2 id={titleId} className="text-[0.9375rem] font-semibold leading-snug">
          {title}
        </h2>
        {undone || detail === null ? null : <p className="text-[0.8125rem] leading-snug text-white/84">{detail}</p>}
        {keysUnseen && !undone ? (
          <>
            <p className="text-[0.8125rem] leading-snug text-white/84" data-keys-unseen="why">
              {strings.note.keysUnseen.why}
            </p>
            <p className="text-[0.8125rem] leading-snug text-white/84" data-keys-unseen="how">
              {strings.note.keysUnseen.how(keysUnseen.undoKey)}
            </p>
          </>
        ) : null}
        {link && spoken && !undone ? (
          <p className="text-[0.8125rem] leading-snug text-white/84" data-spoken-state={spoken}>
            {strings.spoken.state[spoken]}
          </p>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {canUndo && !undone && !notUndone ? (
          <Button
            size="md"
            disabled={undoAsked}
            onClick={() => {
              if (undoAsked) return;
              setUndoAsked(true);
              onUndo();
            }}
          >
            <Icon name="undo" />
            <span>{strings.note.undo}</span>
          </Button>
        ) : null}
        <Button size="md" onClick={onCheck}>
          <Icon name="eye" />
          <span>{strings.note.check}</span>
        </Button>
      </div>
      {/* The spoken version's file has a row of its own too, once it is made, for the link typed (Message mix). */}
      {link && spoken === "added" && audio && !undone ? (
        <div className="flex min-w-0 basis-full pl-[50px]">
          <AudioFile audio={audio} />
        </div>
      ) : null}
      {/* The offer has a row of its own, under the text, so a long name never pushes the buttons out of the note. */}
      {showOffer ? (
        <div className="flex min-w-0 basis-full pl-[50px]">
          <Button
            size="md"
            className="min-w-0 max-w-full"
            title={strings.note.offerLabel(offer.was, offer.meaning)}
            disabled={undoAsked}
            onClick={() => {
              if (undoAsked) return;
              setUndoAsked(true);
              onOffer();
            }}
          >
            <Icon name="check" />
            <span className="truncate">{strings.note.offerLabel(offer.was, offer.meaning)}</span>
          </Button>
        </div>
      ) : null}
    </section>
  );
}
