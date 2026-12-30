// Small pieces the settings window's sections share: a section's heading, a group with its own heading, a switch, a
// line that says what happened, and the field and button classes. Every word comes from core's strings.
import { useId } from "react";
import type { ReactNode } from "react";
import { Icon } from "@signtype/core/ui";
import type { IconName } from "@signtype/core/ui";

export const FIELD = "st-set-field min-h-10 px-3 text-[0.875rem]";
export const MAIN = "st-button st-main st-app inline-flex min-h-10 items-center gap-2 rounded-[11px] px-4 text-[0.875rem] font-bold";
export const SECONDARY = "st-button st-secondary inline-flex min-h-10 items-center gap-2 rounded-[11px] px-3.5 text-[0.875rem] font-semibold";
export const QUIET = "st-button st-quiet inline-flex min-h-10 items-center gap-2 rounded-[10px] px-3 text-[0.875rem] font-semibold text-white/92";
export const ICON_BUTTON = "st-button st-quiet grid size-9 shrink-0 place-items-center rounded-[9px] text-white/92";

/** A section's title and the line under it. The title takes the focus when the window is asked for at a section. */
export function SectionHead({ id, title, intro, children }: { id: string; title: string; intro: string; children?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="flex max-w-[60ch] flex-col gap-1.5">
        <h1 id={id} tabIndex={-1} className="text-[1.25rem] font-semibold tracking-[-0.01em] outline-none">
          {title}
        </h1>
        <p className="text-[0.84375rem] leading-normal text-white/84">{intro}</p>
      </div>
      {children}
    </div>
  );
}

/** A group of settings on a well, with a heading of its own. */
export function Group({ title, line, children, aside }: { title: string; line?: string; children?: ReactNode; aside?: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="st-well flex flex-col gap-3 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 id={id} className="text-[0.9375rem] font-semibold">
            {title}
          </h2>
          {line ? <p className="text-[0.8125rem] leading-normal text-white/78">{line}</p> : null}
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** The badge for the way of translating in use now. */
export function InUse({ children }: { children: string }) {
  return (
    <span className="st-set-badge inline-flex shrink-0 items-center gap-1.5 px-2.5 py-1 text-[0.78125rem] font-semibold" data-in-use="">
      <Icon name="check" size={14} />
      {children}
    </span>
  );
}

/** An on and off setting: the words are the switch's name, and the line under them says what it does. */
export function Switch({ label, line, on, onChange }: { label: string; line?: string; on: boolean; onChange(on: boolean): void }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-describedby={line ? id : undefined}
        onClick={() => onChange(!on)}
        className="st-button flex items-center justify-between gap-4 rounded-[10px] py-1 text-left text-[0.9375rem] font-semibold"
      >
        <span>{label}</span>
        <span aria-hidden="true" className="st-switch" />
      </button>
      {line ? (
        <p id={id} className="max-w-[62ch] text-[0.8125rem] leading-normal text-white/78">
          {line}
        </p>
      ) : null}
    </div>
  );
}

/** What happened, where a screen reader hears it; empty takes no room. */
export function Status({ icon = "info", children, tone = "plain" }: { icon?: IconName; children?: ReactNode; tone?: "plain" | "strong" }) {
  return (
    <p role="status" className={`flex items-start gap-2 text-[0.8125rem] leading-snug empty:hidden ${tone === "strong" ? "font-semibold text-white" : "text-white/92"}`}>
      {children ? (
        <>
          <span className="mt-px">
            <Icon name={icon} />
          </span>
          <span>{children}</span>
        </>
      ) : null}
    </p>
  );
}

/** A question asked in place, with its two answers; the safe one has the keyboard. */
export function Ask({ question, yes, no, onYes, onNo }: { question: string; yes: string; no: string; onYes(): void; onNo(): void }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="st-fade flex flex-col gap-3 rounded-[12px] bg-white/6 px-3.5 py-3">
      <p id={id} className="text-[0.875rem] font-semibold">
        {question}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={SECONDARY} autoFocus onClick={onNo}>
          <span>{no}</span>
        </button>
        <button type="button" className={QUIET} onClick={onYes}>
          <Icon name="trash" />
          <span>{yes}</span>
        </button>
      </div>
    </div>
  );
}
