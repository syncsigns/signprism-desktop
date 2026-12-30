// What the desktop app shows before it can translate: the box for an invitation's code (on the panel when the sign
// key is tapped, and in the first run; and when the invitation in use was refused or its time is used up, where a new
// code replaces it), and the question a link to an invitation asks before anything is claimed.
// The code goes to the main process, which claims it at our server and keeps the token; the page never sees it.
import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { strings } from "@signtype/core";
import { AppMark, Icon } from "@signtype/core/ui";
import type { ClaimResult, ClaimWhy } from "../../main/connection";

const MAIN = "st-button st-main st-app inline-flex min-h-12 items-center gap-2 rounded-main px-[18px] text-[0.9375rem] font-bold";
const QUIET = "st-button st-quiet inline-flex min-h-11 items-center gap-2 rounded-[10px] px-3.5 text-sm font-semibold text-white/92";

export type Claim = (code: string, replace: boolean) => Promise<ClaimResult>;

/** The words for a refusal. */
export const refusalText = (why: ClaimWhy) => strings.invitation.refused[why];

/** The code box: a field, its button, and what happened, said where a screen reader hears it. */
/**
 * `replace`: the code takes the place of the invitation in use, with no question (the box opened because that
 * invitation ended, or in settings, where the box says so beside it).
 */
export function CodeBox({ claim, onClaimed, autoFocus = false, replace = false }: { claim: Claim; onClaimed(): void; autoFocus?: boolean; replace?: boolean }) {
  const id = useId();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<ClaimWhy | null>(null);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (autoFocus) field.current?.focus();
  }, [autoFocus]);

  // After a refusal the field has the keyboard again (once it is no longer disabled), to correct the code.
  useEffect(() => {
    if (refused) field.current?.focus();
  }, [refused]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setRefused(null);
    void claim(code, replace).then(
      (r) => {
        setBusy(false);
        if (r.ok) onClaimed();
        else setRefused(r.why);
      },
      () => {
        setBusy(false);
        setRefused("upstream");
      },
    );
  };

  return (
    <form className="flex flex-col gap-2" onSubmit={submit} data-code-box="">
      <label htmlFor={`${id}-code`} className="text-[0.8125rem] font-semibold text-white/92">
        {strings.invitation.label}
      </label>
      <div className="flex gap-2">
        <input
          ref={field}
          id={`${id}-code`}
          className="st-well min-h-12 min-w-0 flex-1 px-3.5 text-[1.0625rem] font-semibold uppercase tracking-[0.08em] text-white placeholder:text-white/40"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder={strings.invitation.example}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={20}
          aria-invalid={refused ? true : undefined}
          aria-describedby={refused ? `${id}-why` : undefined}
          disabled={busy}
        />
        <button type="submit" className={MAIN} disabled={busy || code.trim() === ""}>
          <Icon name={busy ? "clock" : "check"} />
          <span>{busy ? strings.invitation.checking : strings.invitation.use}</span>
        </button>
      </div>
      <p id={`${id}-why`} role="status" className="min-h-[1.25em] text-[0.8125rem] font-semibold leading-snug text-white" data-refused={refused ?? undefined}>
        {refused ? refusalText(refused) : ""}
      </p>
    </form>
  );
}

export type InvitationView =
  | { kind: "ask"; why?: "ended" | "spent" }
  /** A tap on an invitation known to have ended: shown at once while our server is asked again. */
  | { kind: "checking" }
  | { kind: "link"; code: string; replacing: "invitation" | "ownKeys" | null }
  | { kind: "added" };

/** The title and line over the code box: none yet, an invitation that has ended, or one whose time is used up. */
const askText = (why: "ended" | "spent" | undefined) =>
  why === "ended" ? strings.invitation.ended : why === "spent" ? strings.invitation.spent : { title: strings.invitation.title, body: strings.invitation.body };

/**
 * The panel before the app can translate. "ask": the code box. "link": a link asked for an invitation, and nothing is
 * claimed until the person says yes (and agrees to replace one in use). "added": it is in; Sign now opens the camera.
 */
export function InvitationPanel({ view, claim, onClaimed, onSign, onClose, onOwnKey }: {
  view: InvitationView;
  claim: Claim;
  onClaimed(): void;
  onSign(): void;
  onClose(): void;
  /**
   * With no Sign-Speak key saved: the box says a key works too, and this opens Settings at Your own keys, whether there
   * is no invitation yet (someone who built the app with their own key meets this box first) or the one in use is used
   * up or ended. (With a key saved, the key takes over and this box does not show.)
   */
  onOwnKey?: () => void;
}) {
  const titleId = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<ClaimWhy | null>(null);
  useEffect(() => {
    setRefused(null);
    // The panel takes the keyboard: the code box's field (it focuses itself), its main button, or its title.
    if (view.kind === "ask") return;
    if (view.kind === "checking") return title.current?.focus();
    const first = document.querySelector<HTMLElement>("#panel [data-autofocus]");
    (first ?? title.current)?.focus();
  }, [view]);

  // Escape closes it, wherever the keyboard is on the page.
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") close.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
  const yes = () => {
    if (view.kind !== "link" || busy) return;
    setBusy(true);
    void claim(view.code, view.replacing !== null).then(
      (r) => {
        setBusy(false);
        if (r.ok) onClaimed();
        else setRefused(r.why);
      },
      () => {
        setBusy(false);
        setRefused("upstream");
      },
    );
  };

  return (
    <section
      aria-labelledby={titleId}
      className="st-root st-panel st-base st-rise flex w-full flex-col gap-4 p-[18px]"
      data-invitation={view.kind}
      data-why={view.kind === "ask" ? view.why : undefined}
    >
      <div className="flex items-center gap-2.5">
        <AppMark />
        <h2 ref={title} id={titleId} tabIndex={-1} className="text-[1.125rem] font-semibold tracking-[-0.01em]">
          {view.kind === "ask"
            ? askText(view.why).title
            : view.kind === "link"
              ? strings.invitation.link.title
              : view.kind === "checking"
                ? strings.invitation.checkingTitle
                : strings.invitation.added}
        </h2>
      </div>

      {view.kind === "ask" ? (
        <>
          <p className="text-[0.875rem] leading-snug text-white/92">{askText(view.why).body}</p>
          <CodeBox claim={claim} onClaimed={onClaimed} autoFocus replace={view.why !== undefined} />
          {onOwnKey ? (
            <div className="st-well flex flex-wrap items-center justify-between gap-2 px-4 py-3" data-own-key-instead="">
              <p className="text-[0.875rem] leading-snug">{strings.ownKeys.instead.line}</p>
              <button type="button" className={QUIET} onClick={onOwnKey}>
                <Icon name="key" />
                <span>{strings.ownKeys.instead.open}</span>
              </button>
            </div>
          ) : null}
        </>
      ) : null}

      {view.kind === "checking" ? (
        <p role="status" className="flex items-center gap-2 text-[0.875rem] leading-snug text-white/92">
          <Icon name="clock" />
          <span>{strings.invitation.checkingLine}</span>
        </p>
      ) : null}

      {view.kind === "link" ? (
        <div className="st-well flex flex-col gap-1.5 px-4 py-3 text-[0.875rem] leading-snug">
          <p>{strings.invitation.link.body}</p>
          <p className="whitespace-nowrap text-[1.0625rem] font-semibold tracking-[0.08em]" data-code="">
            {view.code}
          </p>
          {view.replacing ? (
            <p className="font-semibold">{view.replacing === "ownKeys" ? strings.invitation.link.replacesKeys : strings.invitation.link.replaces}</p>
          ) : null}
          <p role="status" className="text-[0.8125rem] font-semibold empty:hidden" data-refused={refused ?? undefined}>
            {refused ? refusalText(refused) : ""}
          </p>
        </div>
      ) : null}

      {view.kind === "added" ? <p className="text-[0.875rem] leading-snug text-white/92">{strings.invitation.addedLine}</p> : null}

      <div className="flex items-center justify-end gap-2">
        {/* With an invitation in use, the keyboard starts on the safe choice: a stray Enter keeps the one in use. */}
        <button type="button" className={QUIET} onClick={onClose} data-autofocus={view.kind === "link" && view.replacing === "invitation" ? "" : undefined}>
          <Icon name="close" />
          <span>{view.kind === "link" ? strings.invitation.link.no : view.kind === "checking" ? strings.panel.cancel : strings.invitation.close}</span>
        </button>
        {view.kind === "link" ? (
          <button type="button" data-autofocus={view.replacing === "invitation" ? undefined : ""} className={MAIN} onClick={yes} disabled={busy}>
            <Icon name={busy ? "clock" : "check"} />
            <span>{busy ? strings.invitation.checking : view.replacing === "invitation" ? strings.invitation.link.replace : strings.invitation.link.yes}</span>
          </button>
        ) : null}
        {view.kind === "added" ? (
          <button type="button" data-autofocus className={MAIN} onClick={onSign}>
            <Icon name="hand" />
            <span>{strings.invitation.sign}</span>
          </button>
        ) : null}
      </div>
    </section>
  );
}

/** The note that our server is in practice: every take gets the same saved English, not the person's own. */
export function PracticeNote() {
  return (
    <p className="st-root st-practice flex items-center gap-2 rounded-[12px] px-3 py-2 text-[0.78125rem] font-semibold leading-snug" data-practice="">
      <Icon name="info" />
      <span>{strings.invitation.practice}</span>
    </p>
  );
}
