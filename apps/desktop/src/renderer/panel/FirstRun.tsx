// The first run, in two steps, so that each fits the window the screen gives without scrolling. Step 1: the welcome; on
// a Mac, the Accessibility permission, walked in three steps beside a drawing of the setting (a short signed clip can
// sit beside each step) and seen by itself (the app looks every second, and whenever the window comes back to
// the front); how to sign; and, when the app has neither an invitation nor its own keys yet, the box for an invitation's
// code. Its main button goes on (on a Mac still waiting, the main button opens the settings and Next sits beside it).
// Step 2: the one question, what should happen after signing, each answer with its own short signed clip beside its
// words (until a person's files are up, the words stand alone), a way back, and Done. The choice is kept the moment it
// is made, so closing at either step leaves the app usable. Solid navy, like the check panel.
import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { strings } from "@signtype/core";
import type { AfterSigning, ClipId } from "@signtype/core";
import { AppMark, FixedClip, Icon } from "@signtype/core/ui";
import type { ModeKind } from "../../main/connection";
import type { FirstRunStatus } from "../../preload/api";
import { keyLabel } from "../../shared/keyLabel";
import { CodeBox } from "./Invitation";
import type { Claim } from "./Invitation";

export interface FirstRunProps {
  status: FirstRunStatus;
  /** Opens the Accessibility settings. */
  onOpen(): void;
  onDone(): void;
  /** For a keyboard without the sign key: settings, at the sign key. Without it, the line is not shown. */
  onChooseKey?(): void;
  /** How the app translates now: the code box shows while there is neither an invitation nor keys. */
  mode?: ModeKind | null;
  claim?: Claim;
  /** What happens after signing across app groups; "Type right away" until the person chooses. */
  after?: AfterSigning;
  /** The person chose. Resolves false when the choice could not be kept: the card then shows what is kept. */
  onAfter?(after: AfterSigning): Promise<boolean> | boolean;
}

/** The setting, drawn: a settings window's row for the app, its switch turning on. Words beside it say the same. */
function PermissionDrawing({ on }: { on: boolean }) {
  return (
    <div aria-hidden="true" className="st-fr-drawing st-well flex flex-col gap-2 p-3" data-on={on || undefined}>
      <div className="flex gap-1.5">
        <span className="st-fr-dot" />
        <span className="st-fr-dot" />
        <span className="st-fr-dot" />
      </div>
      <div className="flex gap-3">
        <div className="flex w-16 flex-col gap-1.5 pt-1">
          <span className="st-fr-line w-12" />
          <span className="st-fr-line w-10" />
          <span className="st-fr-line st-fr-line-on w-14" />
          <span className="st-fr-line w-9" />
        </div>
        <div className="flex flex-1 flex-col gap-2">
          <span className="st-fr-line w-24" />
          <div className="st-fr-row flex items-center gap-2 px-2 py-1.5">
            <AppMark />
            <span className="flex-1 text-[0.75rem] font-semibold">{strings.app.name}</span>
            <span className="st-fr-switch">
              <span className="st-fr-knob" />
            </span>
          </div>
          <span className="st-fr-line w-28 opacity-60" />
        </div>
      </div>
    </div>
  );
}

/** One numbered step; with a `clip`, a person's short signing of it joins it once that file is up. */
function Step({ n, clip, children }: { n: number; clip?: ClipId; children: string }) {
  const words = (
    <div className="flex items-start gap-2.5 text-[0.875rem] leading-snug">
      <span aria-hidden="true" className="st-fr-num grid size-6 shrink-0 place-items-center text-[0.75rem] font-bold">
        {n}
      </span>
      <span className="pt-0.5">{children}</span>
    </div>
  );
  return <li>{clip ? <FixedClip id={clip}>{words}</FixedClip> : words}</li>;
}

const AFTER: { value: AfterSigning; clip: ClipId }[] = [
  { value: "type", clip: "after-type" },
  { value: "checkWhenUnsure", clip: "after-unsure" },
  { value: "check", clip: "after-check" },
];

/**
 * The one question, on the second step, whose heading is the question itself (`headingId`). A radio group: a tap or an arrow chooses (and keeps the choice at once, so closing the window
 * midway still leaves the answer given), the focus stays on the chosen card. Selected is shown by a tick and a ring,
 * never by color alone.
 */
function AfterQuestion({ headingId, after, onAfter }: { headingId: string; after: AfterSigning; onAfter?: FirstRunProps["onAfter"] }) {
  const [chosen, setChosen] = useState(after);
  const [failed, setFailed] = useState(false);
  const group = useRef<HTMLDivElement>(null);
  // The kept value arrives after the first draw: until the person chooses, what is kept is what shows.
  const touched = useRef(false);
  useEffect(() => {
    if (!touched.current) setChosen(after);
  }, [after]);

  const choose = (value: AfterSigning) => {
    if (value === chosen) return;
    touched.current = true;
    const before = chosen;
    setChosen(value);
    setFailed(false);
    void Promise.resolve(onAfter?.(value)).then(
      (ok) => {
        if (ok === false) {
          setChosen(before);
          setFailed(true);
        }
      },
      () => {
        setChosen(before);
        setFailed(true);
      },
    );
  };
  const move = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    e.stopPropagation();
    const next = (i + step + AFTER.length) % AFTER.length;
    choose(AFTER[next]!.value);
    (group.current?.querySelectorAll<HTMLElement>("[role=radio]")[next])?.focus();
  };
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2.5" data-first-run-after="">
      <div ref={group} role="radiogroup" aria-labelledby={headingId} className="flex flex-col gap-2">
        {AFTER.map(({ value, clip }, i) => (
          <FixedClip key={value} id={clip}>
            <button
              type="button"
              role="radio"
              aria-checked={value === chosen}
              tabIndex={value === chosen ? 0 : -1}
              onClick={() => choose(value)}
              onKeyDown={(e) => move(e, i)}
              className="st-fr-choice flex min-h-14 w-full items-start gap-3 px-3.5 py-2.5 text-left"
            >
              <span aria-hidden="true" className="st-fr-radio mt-0.5 grid size-5 shrink-0 place-items-center">
                {value === chosen ? <Icon name="check" size={14} /> : null}
              </span>
              <span className="flex flex-col gap-1">
                <span className="text-[0.9375rem] font-semibold">{strings.settings.contexts.afterChoices[value]}</span>
                <span className="text-[0.8125rem] leading-snug text-white/84">{strings.firstRun.after[value]}</span>
              </span>
            </button>
          </FixedClip>
        ))}
      </div>
      <p className="text-[0.8125rem] leading-snug text-white/78">{strings.firstRun.after.note}</p>
      {failed ? (
        <p role="alert" className="text-[0.8125rem] font-semibold">
          {strings.firstRun.after.notSaved}
        </p>
      ) : null}
    </section>
  );
}

/** The buttons of the two steps. */
const MAIN = "st-button st-main st-app inline-flex min-h-12 items-center gap-2 rounded-main px-4 text-[0.9375rem] font-bold";
const QUIET = "st-button st-quiet inline-flex min-h-11 items-center gap-2 rounded-[10px] px-3 text-sm font-semibold text-white/92";
const SECOND = "st-button st-secondary inline-flex min-h-11 items-center gap-2 rounded-[10px] px-3 text-sm font-semibold";

/** How long the words' scrollbar is held back after a step changes: the window is told its new height and follows. */
const SETTLE_MS = 350;

/**
 * Two steps. The first: the welcome, the permission (a Mac's), how to sign, the box for an invitation's code while one is
 * needed, and the way to another key. The second, which the first run ends with: the one question, what should happen
 * after signing. Closing the window at either step leaves "Type right away" in force unless the person chose.
 */
export function FirstRun({ status, onOpen, onDone, onChooseKey, mode = null, claim, after = "type", onAfter }: FirstRunProps) {
  const titleId = useId();
  const stepId = useId();
  const mac = status.platform === "darwin";
  const asks = mac && !status.canType;
  const key = keyLabel(status.signKey, status.platform);
  /** One key tapped alone (not a combination, as the fallback is): a keyboard may not have it. */
  const loneKey = status.signKey !== "" && !status.signKey.includes("+");
  const [step, setStep] = useState<1 | 2>(1);
  // What is kept, as far as this window knows: the question is drawn again on each visit to the second step, from this
  // (what the page loaded, and then every choice that was kept; a choice that could not be kept never gets in).
  const [kept, setKept] = useState(after);
  useEffect(() => setKept(after), [after]);
  const keep = async (choice: AfterSigning) => {
    const ok = await onAfter?.(choice);
    if (ok !== false) setKept(choice);
    return ok ?? true;
  };
  /** The code box shows from the start while it is needed, and stays (saying it is done) once a code is in. */
  const [codeAsked, setCodeAsked] = useState(false);
  const [claimed, setClaimed] = useState(false);
  useEffect(() => {
    if (mode === "none") setCodeAsked(true);
  }, [mode]);
  // In the same drawing as the answer that asks for it: the window's height is measured once, with the box in.
  const showCode = codeAsked || mode === "none";

  // The window opens with the keyboard on its main button; after that, a new step takes the focus to its own heading,
  // so a screen reader says where the person is (the heading, and "Step 2 of 2" with it).
  const heading = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const first = useRef(true);
  const [settling, setSettling] = useState(false);
  useEffect(() => {
    if (first.current) return void document.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    // The Mac was allowed (or not any more) while the window was open: the main button is then another element, and
    // the one that had the keyboard is gone, which leaves it on nothing. The new main button takes it then; a person
    // who had moved it elsewhere (into the code box, say) keeps it there, and the second step's heading is left alone.
    if (step !== 1) return;
    const now = document.activeElement;
    if (!now || now === document.body) document.querySelector<HTMLElement>("[data-autofocus]")?.focus();
  }, [asks]);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    heading.current?.focus();
    if (body.current) body.current.scrollTop = 0;
    const t = setTimeout(() => setSettling(false), SETTLE_MS);
    return () => clearTimeout(t);
  }, [step]);

  // The words' scrollbar waits while the window is told the new height and takes it: no flash of one between. It is
  // held back in the same render that shows the step, so not even one frame draws it.
  const go = (to: 1 | 2) => {
    setSettling(true);
    setStep(to);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") onDone();
  };

  return (
    // No taller than its window: on a short screen the words scroll, and the buttons below them stay in view.
    <section aria-labelledby={titleId} className="st-root st-panel st-base flex max-h-screen w-full flex-col" onKeyDown={onKeyDown} data-first-run-step={step}>
      <div ref={body} data-fr-body="" className={`min-h-0 flex-1 ${settling ? "overflow-y-hidden" : "overflow-y-auto"}`}>
        {/* 8 px less on the right: the scrollbar's room (first-run.css). */}
        <div data-fr-words="" className="flex flex-col gap-4 pb-1 pl-6 pr-4 pt-6">
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
            <div className="flex items-center gap-2.5">
              <AppMark />
              <h1 ref={heading} id={titleId} tabIndex={-1} aria-describedby={stepId} className="text-[1.25rem] font-semibold tracking-[-0.01em]">
                {step === 1 ? strings.firstRun.title : strings.firstRun.after.heading}
              </h1>
            </div>
            <p id={stepId} data-first-run-which="" className="shrink-0 pt-1.5 text-[0.8125rem] text-white/78 max-[420px]:pl-[2.125rem] max-[420px]:pt-0">
              {strings.firstRun.stepOf(step, 2)}
            </p>
          </div>

          {step === 1 ? (
            <>
              <p className="text-[0.9375rem] leading-snug text-white/92">{strings.firstRun.intro}</p>

              {mac ? (
                <section aria-labelledby={`${titleId}-perm`} className="flex flex-col gap-3">
                  <h2 id={`${titleId}-perm`} className="text-[1rem] font-semibold">
                    {strings.firstRun.permission.heading}
                  </h2>
                  {asks ? <p className="text-[0.875rem] leading-snug text-white/84">{strings.firstRun.permission.why}</p> : null}
                  <div className="flex items-start gap-3">
                    <PermissionDrawing on={!asks} />
                    {asks ? (
                      <ol className="flex flex-1 flex-col gap-2.5">
                        <Step n={1}>{strings.firstRun.permission.step1}</Step>
                        <Step n={2}>{strings.firstRun.permission.step2}</Step>
                        <Step n={3}>{strings.firstRun.permission.step3}</Step>
                      </ol>
                    ) : null}
                  </div>
                  <div role="status" className="st-well flex items-center gap-2 px-3.5 py-2.5 text-[0.8125rem]">
                    <Icon name={asks ? "clock" : "check"} />
                    <span>{asks ? strings.firstRun.permission.waiting : strings.firstRun.permission.granted}</span>
                  </div>
                </section>
              ) : null}

              <section aria-labelledby={`${titleId}-how`} className="flex flex-col gap-3">
                <h2 id={`${titleId}-how`} className="text-[1rem] font-semibold">
                  {strings.firstRun.how.heading}
                </h2>
                <ol className="flex flex-col gap-2.5">
                  <Step n={1} clip="how-1">{strings.firstRun.how.step1}</Step>
                  <Step n={2} clip="how-2">{strings.firstRun.how.step2(key)}</Step>
                  <Step n={3} clip="how-3">{strings.firstRun.how.step3(key)}</Step>
                </ol>
                {loneKey && onChooseKey ? (
                  <div className="st-well flex flex-wrap items-center justify-between gap-x-2 gap-y-0 px-3 py-1 text-[0.875rem]">
                    <span>{strings.firstRun.how.noKey(key)}</span>
                    <button type="button" className={QUIET} onClick={onChooseKey}>
                      <Icon name="key" />
                      <span>{strings.firstRun.how.chooseKey}</span>
                    </button>
                  </div>
                ) : null}
              </section>

              {showCode && claim ? (
                <section aria-labelledby={`${titleId}-code`} className="flex flex-col gap-3" data-first-run-code="">
                  <h2 id={`${titleId}-code`} className="text-[1rem] font-semibold">
                    {strings.invitation.firstRun.heading}
                  </h2>
                  {claimed ? (
                    <div role="status" className="st-well flex items-center gap-2 px-3.5 py-2.5 text-[0.8125rem]">
                      <Icon name="check" />
                      <span>{strings.invitation.added}</span>
                    </div>
                  ) : (
                    <>
                      <p className="text-[0.875rem] leading-snug text-white/84">{strings.invitation.firstRun.body}</p>
                      <CodeBox claim={claim} onClaimed={() => setClaimed(true)} />
                    </>
                  )}
                </section>
              ) : null}
            </>
          ) : (
            <AfterQuestion headingId={titleId} after={kept} onAfter={keep} />
          )}
        </div>
      </div>

      <div data-fr-buttons="" className="flex flex-wrap items-center justify-end gap-2 p-6 pt-4">
        {step === 1 ? (
          asks ? (
            <>
              <button type="button" className={QUIET} onClick={onDone}>
                <Icon name="close" />
                <span>{strings.firstRun.later}</span>
              </button>
              {/* Allowing typing happens in the system's own window; the second step needs no permission, so it can be read meanwhile. */}
              <button type="button" className={SECOND} onClick={() => go(2)}>
                <span>{strings.firstRun.next}</span>
                <Icon name="next" />
              </button>
              <button type="button" data-autofocus className={MAIN} onClick={onOpen}>
                <Icon name="post" />
                <span>{strings.firstRun.permission.open}</span>
              </button>
            </>
          ) : (
            <button type="button" data-autofocus className={MAIN} onClick={() => go(2)}>
              <span>{strings.firstRun.next}</span>
              <Icon name="next" />
            </button>
          )
        ) : (
          <>
            <button type="button" className={QUIET} onClick={() => go(1)}>
              <Icon name="back" />
              <span>{strings.firstRun.back}</span>
            </button>
            <button type="button" className={MAIN} onClick={onDone}>
              <Icon name="check" />
              <span>{strings.firstRun.done}</span>
            </button>
          </>
        )}
      </div>
    </section>
  );
}
