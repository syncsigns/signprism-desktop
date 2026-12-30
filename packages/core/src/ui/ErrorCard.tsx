// What went wrong, in words, and a way to go on. Never a blank panel.
import { useId } from "react";
import { strings } from "../copy/strings";
import type { SessionErrorCode, SessionEvent, TakeCut } from "../session/machine";
import { BasePanel, CameraOff, Kbd, NoTimeLeft, Note, PanelHeader } from "./parts";
import { useOnPhone } from "./phone";
import { Button } from "./primitives/button";
import { Icon } from "./theme/icons";

/** Codes where the way on is to sign, or open the camera, again. */
const SIGN_AGAIN: SessionErrorCode[] = ["unreadable", "timeout", "take_stalled", "take_empty", "take_too_large", "take_too_long", "recorder_failed"];
const CAMERA: SessionErrorCode[] = ["camera_refused", "camera_missing", "camera_busy", "camera_lost"];

export function ErrorCard({ code, canRetry, canGoBack, canSign = true, handCopy, send, onSettings }: {
  code: SessionErrorCode;
  /** Copy was refused: this English shows in a box, to select and copy by hand. */
  handCopy?: string;
  canRetry: boolean;
  canGoBack: boolean;
  /** There is time for another take; without it nothing here opens the camera, and the panel says why. */
  canSign?: boolean;
  send(e: SessionEvent): void;
  /** Opens settings at the keys: the way on from a key not accepted. */
  onSettings?: () => void;
}) {
  const titleId = useId();
  const bodyId = useId();
  // Refused for time while some is left: that take was longer than what is left, and a shorter one can go.
  const overTime = code === "allowance_spent" && canSign;
  const refusedCopy = code === "send_failed" && handCopy !== undefined;
  const codeWords = strings.errors.codes[code];
  // On a phone, a refusal that names Email draft and Post names Copy alone (strings.errors.onPhone).
  const onPhone = strings.errors.onPhone as Partial<Record<SessionErrorCode, string>>;
  const phoneBody = useOnPhone() ? onPhone[code] : undefined;
  const words = overTime ? strings.errors.overTime : refusedCopy ? strings.errors.copyRefused : phoneBody ? { ...codeWords, body: phoneBody } : codeWords;
  const signs = SIGN_AGAIN.includes(code) || CAMERA.includes(code) || overTime;
  const actions: { label: string; icon: "again" | "camera" | "edit" | "gear"; event: SessionEvent | "settings" }[] = [];
  if (code === "bad_key" && onSettings) actions.push({ label: strings.errors.openSettings, icon: "gear", event: "settings" });
  if (canSign && (SIGN_AGAIN.includes(code) || overTime)) actions.push({ label: strings.check.signAgain, icon: "again", event: { type: "signAgain" } });
  if (canSign && CAMERA.includes(code)) actions.push({ label: strings.errors.tryAgain, icon: "camera", event: { type: "signAgain" } });
  if (canRetry) actions.push({ label: code === "timeout" ? strings.errors.sendAgain : strings.errors.tryAgain, icon: "again", event: { type: "retry" } });
  // After Sign again or Sign more, the English already made is one step away. That is then the way out, and what
  // Escape does, so there is no separate Close.
  if (canGoBack) actions.push({ label: strings.errors.back, icon: "edit", event: { type: "back" } });
  return (
    <BasePanel titleId={titleId}>
      <PanelHeader>
        <CameraOff />
      </PanelHeader>
      <div className="st-well flex gap-3 p-4">
        <span className="mt-0.5">
          <Icon name="alert" size={18} />
        </span>
        <div className="flex flex-col gap-1.5">
          <h2 id={titleId} tabIndex={-1} className="text-[1.0625rem] font-semibold">
            {words.title}
          </h2>
          <p id={bodyId} className="text-[0.9375rem] leading-relaxed text-white/92">{words.body}</p>
        </div>
      </div>
      {refusedCopy ? (
        <textarea
          readOnly
          aria-label={strings.errors.copyRefused.label}
          value={handCopy}
          onFocus={(e) => e.currentTarget.select()}
          className="st-well min-h-24 w-full resize-y px-4 py-3 text-[0.9375rem] leading-relaxed text-white"
        />
      ) : null}
      {signs && !canSign ? <NoTimeLeft /> : null}
      <div className="flex flex-wrap items-center gap-2">
        {actions.map((a, i) => (
          <Button
            key={a.label}
            {...(i === 0 ? { "data-autofocus": true, "aria-describedby": bodyId } : {})}
            variant={i === 0 ? "main" : "secondary"}
            size="lg"
            className={i === 0 ? "st-app" : "rounded-main"}
            onClick={() => (a.event === "settings" ? onSettings?.() : send(a.event))}
          >
            <Icon name={a.icon} />
            <span>{a.label}</span>
            {a.event !== "settings" && a.event.type === "back" ? <Kbd>{strings.panel.esc}</Kbd> : null}
          </Button>
        ))}
        {canGoBack ? null : (
          <Button variant="quiet" className="ml-auto" {...(actions.length === 0 ? { "data-autofocus": true, "aria-describedby": bodyId } : {})} onClick={() => send({ type: "cancel" })}>
            <Icon name="close" />
            <span>{strings.panel.close}</span>
            <Kbd>{strings.panel.esc}</Kbd>
          </Button>
        )}
      </div>
    </BasePanel>
  );
}

/**
 * A take ended while a working tracker had seen no hands. Nothing was sent: from hands at rest, translation makes up
 * English. The recording is kept, so Send it anyway sends it as a normal take.
 */
export function NoHandsCard({ cut, canSign = true, send }: { cut: TakeCut; canSign?: boolean; send(e: SessionEvent): void }) {
  const titleId = useId();
  const bodyId = useId();
  return (
    <BasePanel titleId={titleId}>
      <PanelHeader>
        <CameraOff />
      </PanelHeader>
      <div className="st-well flex gap-3 p-4">
        <span className="mt-0.5">
          <Icon name="hand" size={18} />
        </span>
        <div className="flex flex-col gap-1.5">
          <h2 id={titleId} tabIndex={-1} className="text-[1.0625rem] font-semibold">
            {strings.noHands.title}
          </h2>
          <div id={bodyId} className="flex flex-col gap-1.5">
            <p className="text-[0.9375rem] leading-relaxed text-white/92">{strings.noHands.body}</p>
            {/* When the camera stopped, say so; advice about light would be beside the point. */}
            {cut ? <Note icon="alert">{strings.cutShort[cut]}</Note> : <Note icon="info">{strings.noHands.help}</Note>}
          </div>
        </div>
      </div>
      {canSign ? null : <NoTimeLeft />}
      <div className="flex flex-wrap items-center gap-2">
        {canSign ? (
          <Button data-autofocus aria-describedby={bodyId} variant="main" size="lg" className="st-app" onClick={() => send({ type: "signAgain" })}>
            <Icon name="again" />
            <span>{strings.check.signAgain}</span>
          </Button>
        ) : null}
        <Button size="lg" className="rounded-main" {...(canSign ? {} : { "data-autofocus": true, "aria-describedby": bodyId })} onClick={() => send({ type: "sendAnyway" })}>
          <Icon name="check" />
          <span>{strings.noHands.sendAnyway}</span>
        </Button>
        <Button variant="quiet" className="ml-auto" onClick={() => send({ type: "cancel" })}>
          <Icon name="close" />
          <span>{strings.panel.close}</span>
          <Kbd>{strings.panel.esc}</Kbd>
        </Button>
      </div>
    </BasePanel>
  );
}
