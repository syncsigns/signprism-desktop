// The camera panel: glass in the context's color, the person's own image, and one button that starts and ends the take.
import { useEffect, useId, useLayoutEffect, useRef } from "react";
import type { KeyboardEvent } from "react";
import { strings } from "../copy/strings";
import type { SessionView } from "../session/useSession";
import type { ContextLook } from "../shape/presets";
import { languageName } from "../shape/language";
import type { AfterSigning, Destination, Language, Preset } from "../types";
import { LanguagePicker } from "./LanguagePicker";
import { LiveEnglish } from "./LiveEnglish";
import { clock, colorOf, ContextTile, Kbd, PanelHeader } from "./parts";
import { Button } from "./primitives/button";
import { Icon } from "./theme/icons";
import type { IconName } from "./theme/icons";

export const DESTINATION_ICON: Record<Destination, IconName> = { type: "type", copy: "copy", email: "mail", post: "post", share: "share", video: "video" };

export interface CameraPanelProps {
  look: ContextLook;
  stage: "camera" | "signing";
  intent: Destination;
  after: AfterSigning;
  preset: Preset;
  destinations: Destination[];
  view: SessionView;
  onTap(): void;
  onCancel(): void;
  onIntent(d: Destination): void;
  /** "off" draws the fill solid, for a window with no material behind it. */
  glass?: "on" | "off";
  /** A short, wide window (a phone held sideways): the image beside the timer and Done, so all are in view. */
  beside?: boolean;
  /** The English may go to the check whatever the setting: the line promises neither typing nor the check. */
  mayCheck?: boolean;
  /**
   * What this video clip goes out in. Shown when it is not English, and with English too once another language was
   * used lately; a change here is for this clip only. With Video message chosen, a line says video stays in English.
   */
  language?: Language;
  recentLanguages?: readonly Language[];
  onLanguage?(code: Language): void;
  /** False where the panel cannot take the keyboard (the desktop): the language list has no search box. */
  takesKeyboard?: boolean;
  /** What happens after the clip, in place of the line from the after-signing setting (adding a sign). */
  thenText?: string;
}

function thenLine({ intent, after, preset, mayCheck, thenText }: Pick<CameraPanelProps, "intent" | "after" | "preset" | "mayCheck" | "thenText">): string {
  if (thenText) return thenText;
  if (intent !== "type" || after === "check") return strings.camera.then.check;
  if (mayCheck) return strings.camera.then.either;
  return after === "type" ? strings.camera.then.type[preset] : strings.camera.then.checkWhenUnsure;
}

/** The small row that chooses where this take goes: one tab stop, arrows move the choice. Fixed once the take is done. */
function Destinations({ destinations, intent, onIntent, fixed = false }: Pick<CameraPanelProps, "destinations" | "intent" | "onIntent"> & { fixed?: boolean }) {
  // None offered (adding a sign): no row at all.
  if (destinations.length === 0) return null;
  const move = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = destinations[(i + step + destinations.length) % destinations.length]!;
    onIntent(next);
    (e.currentTarget.parentElement?.children[destinations.indexOf(next)] as HTMLElement | undefined)?.focus();
  };
  return (
    <div role="radiogroup" aria-label={strings.destinations.label} className="st-pill grid gap-1 p-1" style={{ gridTemplateColumns: `repeat(${destinations.length}, minmax(0, 1fr))` }}>
      {destinations.map((d, i) => (
        <button
          key={d}
          type="button"
          role="radio"
          aria-checked={d === intent}
          aria-label={strings.destinations[d].full}
          tabIndex={d === intent ? 0 : -1}
          disabled={fixed}
          onClick={() => onIntent(d)}
          onKeyDown={(e) => move(e, i)}
          // The drawn segment is 36 px, inside its 44 px pill: the hit area reaches the pill's edges (its own 4 px padding; offsets count from inside the 1 px border),
          // so the look is as drawn and a press anywhere in the pill's height lands on the segment.
          className="st-segment st-button relative flex min-h-9 items-center justify-center gap-1.5 px-2 text-[0.78125rem] font-semibold after:absolute after:inset-x-0 after:-inset-y-[5px] after:content-['']"
        >
          <Icon name={DESTINATION_ICON[d]} size={14} />
          <span>{strings.destinations[d].short}</span>
        </button>
      ))}
    </div>
  );
}

/** The camera's last picture is kept at most this wide: it is dimmed and shown at the panel's size, not studied. */
const STILL_WIDTH = 640;

export function CameraPanel(props: CameraPanelProps) {
  const { look, stage, view, glass = "on", beside = false } = props;
  // The take is done and its English is being finished: the camera is off, and the panel stays as it was.
  const finishing = view.finishing;
  const titleId = useId();
  const { videoRef, stream } = view;

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.srcObject = stream;
    if (stream) video.play?.()?.catch(() => {});
  }, [videoRef, stream]);

  // At Done the camera stops, but its last picture stays in its place, dimmed, while the English is finished: drawn
  // from the video before the finishing panel is painted, held only in this canvas, and gone with the panel.
  const still = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = still.current;
    const video = videoRef.current;
    if (!finishing || !canvas || !video || !video.videoWidth || !video.videoHeight) return;
    const scale = Math.min(1, STILL_WIDTH / video.videoWidth);
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    try {
      canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
      canvas.setAttribute("data-held", "");
    } catch {
      // No picture to keep: the dark camera shows, as before.
    }
    return () => {
      canvas.removeAttribute("data-held");
      canvas.width = 0;
      canvas.height = 0;
    };
  }, [finishing, videoRef]);

  // The main button is off until the recording starts; then it takes focus, unless the signer has moved to a control
  // in the panel themselves (by a key or a pointer). Focus the window put there, on a control or the title, gives way:
  // a Mac window that gains its material while it has the keyboard focuses its first control by itself.
  const panel = useRef<HTMLElement>(null);
  const done = useRef<HTMLButtonElement>(null);
  const moved = useRef(false);
  useEffect(() => {
    const inPanel = panel.current?.contains(document.activeElement) ?? false;
    if (view.recording && !(moved.current && inPanel)) done.current?.focus();
  }, [view.recording]);

  const signing = stage === "signing";
  const seconds = Math.floor(view.signingMs / 1000);
  /** What this take can hold, in whole seconds: 26.97 s of room shows as 0:27. */
  const total = Math.round(view.totalMs / 1000);
  const line = finishing
    ? strings.camera.finishingLine
    : view.handsHint && !signing
      ? strings.camera.noHands
      : `${signing ? strings.camera.tapWhenDone : strings.camera.readyLine} ${thenLine(props)}`;

  const header = (
    <PanelHeader>
      <div data-chip className="st-chip flex items-center gap-2 py-1 pl-1 pr-3 text-[0.8125rem] font-semibold">
        <ContextTile look={look} />
        <span>{look.label}</span>
      </div>
    </PanelHeader>
  );

  const live = view.live ? <LiveEnglish text={view.live.text} off={view.live.off} /> : null;

  const language = props.language ?? "en";
  const usedOthers = (props.recentLanguages ?? []).some((l) => l !== "en");
  const languageRow = !props.onLanguage || (language === "en" && !usedOthers) ? null : props.intent === "video" ? (
    language !== "en" ? (
      <p data-video-english="" className="flex min-h-8 items-center gap-1.5 px-1 text-[0.78125rem] font-semibold text-white/84">
        <Icon name="globe" size={14} />
        <span>{strings.camera.videoEnglish}</span>
      </p>
    ) : null
  ) : (
    <LanguagePicker
      variant="chip"
      value={language}
      recent={props.recentLanguages ?? []}
      onChange={props.onLanguage}
      text={strings.camera.language(languageName(language))}
      label={strings.camera.languageLabel(languageName(language))}
      disabled={finishing}
      search={props.takesKeyboard !== false}
    />
  );

  // 232 px tall unless the page sets --st-camera-h: a short window shortens the image, so Done stays in view. Beside
  // the controls it takes their height, less the English's place under it when there is one.
  const cameraSize = beside ? (live ? "h-full" : "h-full min-h-[140px]") : "h-[var(--st-camera-h,232px)]";
  const camera = (
    <div data-off={finishing ? "" : undefined} className={`st-camera relative overflow-hidden ${cameraSize}`}>
      <video ref={videoRef} aria-hidden="true" muted playsInline autoPlay className="st-mirror block h-full w-full object-cover" />
      {finishing ? <canvas ref={still} data-still aria-hidden="true" className="st-still st-mirror absolute inset-0 block h-full w-full object-cover" /> : null}
      <div className="st-scrim absolute left-3 top-3 flex items-center gap-[7px] px-[11px] py-1.5 text-xs font-semibold">
        <span aria-hidden="true" className={finishing ? "st-dot-off size-2" : "st-dot size-2"} />
        <span>{finishing ? strings.panel.cameraOff : strings.panel.cameraOn}</span>
      </div>
    </div>
  );

  const timer = (
    <div className={`st-well flex flex-col ${beside ? "gap-2 p-3" : "gap-3 p-3.5"}`}>
      <div className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-3">
          <h2 id={titleId} tabIndex={-1} className="text-[0.9375rem] font-semibold">
            {finishing ? strings.camera.finishing : signing ? strings.camera.signing : strings.camera.ready}
          </h2>
          <span aria-hidden="true" className="text-sm tabular-nums text-white/84">
            <span className="font-semibold text-white">{clock(view.signingMs)}</span> / {clock(total * 1000)}
          </span>
        </div>
        <div role="img" aria-label={strings.panel.timeUsed(seconds, total)} className="st-bar h-1.5 overflow-hidden">
          <div className="st-bar-fill h-full" style={{ transform: `scaleX(${view.totalMs > 0 ? view.signingMs / view.totalMs : 1})` }} />
        </div>
      </div>
      <p className="text-[0.8125rem] leading-snug text-white/84">{line}</p>
    </div>
  );

  const buttons = (
    <div className="flex gap-2.5">
      <Button size="lg" className="rounded-main" onClick={props.onCancel}>
        <Icon name="close" />
        <span>{strings.panel.cancel}</span>
        <Kbd>{strings.panel.esc}</Kbd>
      </Button>
      <Button ref={done} data-autofocus={finishing ? undefined : ""} variant="main" size="lg" className="flex-1" onClick={props.onTap} disabled={!view.recording || view.ending}>
        <Icon name="check" />
        <span>{view.ending ? strings.camera.finishing : strings.camera.done}</span>
      </Button>
    </div>
  );

  return (
    <section
      ref={panel}
      aria-labelledby={titleId}
      data-glass={glass}
      data-layout={beside ? "beside" : "stacked"}
      data-hands={view.hands}
      onKeyDownCapture={() => void (moved.current = true)}
      onPointerDownCapture={() => void (moved.current = true)}
      style={colorOf(look)}
      className={`st-panel st-glass st-rise flex w-full flex-col ${beside ? "max-w-[720px] gap-2.5 p-3" : "max-w-[380px] gap-3.5 p-4"}`}
    >
      {header}
      {beside ? (
        // A short, wide window (a phone held sideways): the image on the left, the timer and Done beside it.
        <div data-columns className="grid grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] gap-3">
          {/* With English under the image, the column takes the controls' height and the image gives up the room: a
              short window keeps the English and Done in view. */}
          <div className={`flex min-w-0 flex-col gap-2.5 ${live ? "relative min-h-[200px]" : ""}`}>
            <div className={live ? "absolute inset-0 flex flex-col gap-2.5" : "contents"}>
              <div className="min-h-0 flex-1">{camera}</div>
              {live}
            </div>
          </div>
          <div className="flex min-w-0 flex-col gap-2.5">
            {timer}
            <Destinations {...props} fixed={finishing} />
            {languageRow}
            {buttons}
          </div>
        </div>
      ) : (
        <>
          {camera}
          {live}
          {timer}
          <Destinations {...props} fixed={finishing} />
          {languageRow}
          {buttons}
        </>
      )}
    </section>
  );
}
