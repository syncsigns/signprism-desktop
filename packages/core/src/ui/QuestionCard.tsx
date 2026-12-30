// The one question the clean-up model may ask before an email, a post or a video message goes out. It comes after the
// signer has chosen where the message goes, and it never goes by itself: a choice, a part signed again, or "It is fine
// as it is" is the only way on. A choice never takes the place of the signer's own words without being tapped.
import { useEffect, useId, useRef } from "react";
import type { KeyboardEvent } from "react";
import { strings } from "../copy/strings";
import type { SessionEvent } from "../session/machine";
import type { Destination, Question } from "../types";
import { Kbd } from "./parts";
import { Button } from "./primitives/button";
import { Icon } from "./theme/icons";

/**
 * A key is not taken for an answer in the first moment after the card comes up: the Enter (or Space) that opened it may
 * still be down, repeating, or pressed twice. A key press that began before the card was up, or repeats, never answers.
 * A click with the pointer always does: it cannot be an echo of a key.
 */
export const QUIET_MS = 400;

export interface QuestionCardProps {
  question: Question;
  /** Where the message goes once the question is settled; the card says so, as the destinations' buttons are not shown. */
  destination: Destination | null;
  /** The English the question's span is in. */
  english: string;
  /** There is time for another clip: "Sign that part again" is offered; without it, only the other answers are. */
  canSign: boolean;
  send(e: SessionEvent): void;
}

/**
 * The question, its 1 to 3 choices (each also on the key of its number), and the two answers that are always there. The
 * first choice takes the focus when the card comes up (`data-autofocus`), and Enter on a button is that button.
 */
export function QuestionCard({ question, destination, english, canSign, send }: QuestionCardProps) {
  const textId = useId();
  const first = useRef<HTMLButtonElement>(null);
  const shownAt = useRef(Date.now());
  /** Keys that went down inside the card, after the quiet moment: only their release may finish a press (Space). */
  const down = useRef(new Set<string>());
  // The card has come up (on a click, or after the wait): the first choice takes the focus, so the keys work at once. The
  // button that was clicked is gone from the panel, and the focus would otherwise fall to the page.
  useEffect(() => {
    first.current?.focus();
  }, []);
  const part = english.slice(question.span.start, question.span.end).trim();

  // Which keys may act, before the buttons and the digit handler see them. Held keys (repeats) never act, nor any key in
  // the first moment: their default (a button's click on Enter, on Space's release) is stopped here.
  const guardDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const acts = e.key === "Enter" || e.key === " " || /^[1-9]$/.test(e.key);
    if (!acts) return;
    if (e.repeat || Date.now() - shownAt.current < QUIET_MS) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    down.current.add(e.key);
  };
  const guardUp = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== " " && e.key !== "Enter") return;
    // A release with no press of its own in the card: the press began before the card was up.
    if (!down.current.has(e.key)) e.preventDefault();
    down.current.delete(e.key);
  };

  // A number picks its choice, but only with the focus in the card: elsewhere (the edit box) it is a digit like any other.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229 || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const choice = /^[1-9]$/.test(e.key) ? Number(e.key) - 1 : -1;
    if (choice < 0 || choice >= question.choices.length) return;
    e.preventDefault();
    send({ type: "answered", choice });
  };

  return (
    <div role="group" aria-labelledby={textId} data-question="" className="st-fade flex flex-col gap-3 rounded-[14px] bg-white/6 p-3.5 ring-1 ring-inset ring-white/14" onKeyDownCapture={guardDown} onKeyUpCapture={guardUp} onKeyDown={onKeyDown}>
      <div className="flex flex-col gap-1">
        {part ? <p className="m-0 text-[0.78125rem] font-semibold text-white/84">{strings.check.question.about(part)}</p> : null}
        <p id={textId} className="m-0 text-[1.0625rem] font-semibold leading-snug">
          {question.text}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {question.choices.map((c, i) => (
          <Button key={`${i}-${c.replacement}`} {...(i === 0 ? { ref: first, "data-autofocus": true } : {})} onClick={() => send({ type: "answered", choice: i })}>
            <Icon name="check" />
            <span className="whitespace-normal break-words text-left [overflow-wrap:anywhere]">{c.replacement}</span>
            <Kbd>{String(i + 1)}</Kbd>
          </Button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2 border-t border-white/10 pt-3">
        {canSign ? (
          <Button onClick={() => send({ type: "signPart" })}>
            <Icon name="again" />
            <span>{strings.check.question.signPart}</span>
          </Button>
        ) : null}
        <Button onClick={() => send({ type: "fine" })}>
          <Icon name="hand" />
          <span>{strings.check.question.fine}</span>
        </Button>
      </div>
      {destination === "email" || destination === "post" || destination === "video" ? (
        <p className="m-0 text-[0.78125rem] leading-snug text-white/84">{strings.check.question.then[destination]}</p>
      ) : null}
    </div>
  );
}
