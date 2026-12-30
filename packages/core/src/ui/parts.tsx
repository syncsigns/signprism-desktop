// Small pieces the panels share.
import type { ReactNode } from "react";
import { strings } from "../copy/strings";
import type { ContextLook } from "../shape/presets";
import { AppMark } from "./theme/AppMark";
import { Icon } from "./theme/icons";
import { useOnPhone } from "./phone";
import { lookVars } from "./theme/look";

/** 7000 → "0:07". */
export function clock(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** The app's mark and name, with something on the right: the context chip, or whether the camera is on. */
export function PanelHeader({ children }: { children?: ReactNode }) {
  return (
    <div data-panel-header="" className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <div className="flex items-center gap-2">
        <AppMark />
        <span className="text-sm font-semibold tracking-[-0.01em]">{strings.app.name}</span>
      </div>
      {children}
    </div>
  );
}

export function CameraOff() {
  return (
    <div className="st-pill flex items-center gap-[7px] px-2.5 py-[5px] text-xs font-medium text-white/84">
      <span aria-hidden="true" className="st-dot-off size-2" />
      <span>{strings.panel.cameraOff}</span>
    </div>
  );
}

/** A context's icon on a tile of its own color. */
export function ContextTile({ look, size = 24 }: { look: Pick<ContextLook, "icon">; size?: 24 | 26 | 32 }) {
  const box = size === 24 ? "size-6" : size === 26 ? "size-[26px]" : "size-8 rounded-[9px]";
  return (
    <span aria-hidden="true" className={`st-tile grid shrink-0 place-items-center ${box}`}>
      <Icon name={look.icon} size={size === 32 ? 18 : 14} />
    </span>
  );
}

/** The context's color, set on the one element that draws with it. */
export const colorOf = (look: Pick<ContextLook, "color">) => lookVars(look.color);

/**
 * A key's name, as on the keyboard. Hidden from screen readers: the words beside it say what it does. Not drawn on a
 * phone (PhoneProvider), which has no keyboard to press it on.
 */
export function Kbd({ children }: { children: ReactNode }) {
  if (useOnPhone()) return null;
  return (
    <kbd aria-hidden="true" className="st-kbd px-[7px] py-0.5 font-sans text-xs font-semibold text-white/92">
      {children}
    </kbd>
  );
}

/** A line under the English or a status: an icon, then words. */
export function Note({ icon = "info", children }: { icon?: "info" | "alert" | "clock"; children: ReactNode }) {
  return (
    <p className="flex items-start gap-2 text-[0.8125rem] leading-snug text-white">
      <span className="mt-px">
        <Icon name={icon} />
      </span>
      <span>{children}</span>
    </p>
  );
}

/** Where Sign, Sign again and Sign more were, when too little time is left for a take. On a well: it is small text. */
export function NoTimeLeft({ className = "" }: { className?: string }) {
  return (
    <div className={`st-well px-3.5 py-2.5 ${className}`}>
      <Note icon="clock">{strings.panel.noTimeLeft}</Note>
    </div>
  );
}

/** A navy panel: solid, the same for every context. */
export function BasePanel({ titleId, narrow = true, children }: { titleId: string; narrow?: boolean; children: ReactNode }) {
  return (
    <section aria-labelledby={titleId} className={`st-panel st-base st-rise flex w-full flex-col gap-4 p-[18px] ${narrow ? "max-w-[440px]" : "max-w-[700px]"}`}>
      {children}
    </section>
  );
}
