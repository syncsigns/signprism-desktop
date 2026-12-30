// Optional signed clips accompany the notice and setup. The service provides them at /api/clips/{id}
// to people with a valid invitation. All text remains available without the clips.
//  - until the file is found and fits, the text is alone, with no box, no frame and no space kept for the clip, so a
//    clip that is not there changes nothing on the page;
//  - a file that cannot be played takes its place back out, so a broken video is never drawn;
//  - the clip is silent signing: muted, with no controls of the browser's (which would carry a volume) and no sound
//    ever. Only one clip plays at a time in a window: starting one pauses the others, so a page with seven is never a
//    wall of motion. Of all the clips in a window, only the first to come into view plays by itself, once (a notice
//    with its one clip does the same); the others wait on their first frame until the person plays them. With less
//    motion asked for by the system, none plays by itself. Its own small button plays, pauses and plays it again.
import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { strings } from "../copy/strings";
import type { ClipId, ClipSource } from "../clips";
import { Button } from "./primitives/button";
import { Icon } from "./theme/icons";

const ClipSourceContext = createContext<ClipSource | null>(null);

/** Gives the clips below it a place to come from. With none, every `FixedClip` shows its text alone. */
export function ClipSourceProvider({ source, children }: { source: ClipSource | null; children: ReactNode }) {
  return <ClipSourceContext.Provider value={source}>{children}</ClipSourceContext.Provider>;
}

const REDUCED = "(prefers-reduced-motion: reduce)";

/** Whether the system asks for less motion, kept up to date. */
function useReducedMotion(): boolean {
  const query = () => (typeof matchMedia === "function" ? matchMedia(REDUCED) : null);
  const [reduced, setReduced] = useState(() => query()?.matches ?? false);
  useEffect(() => {
    const list = query();
    if (!list) return;
    const change = () => setReduced(list.matches);
    list.addEventListener?.("change", change);
    return () => list.removeEventListener?.("change", change);
  }, []);
  return reduced;
}

type Mode = "playing" | "paused" | "ended";

/** Every clip showing in this window: starting one pauses the others that are playing. */
interface Player {
  /** Pauses this clip if it is playing or its play has been asked for; does nothing to one that is waiting or has ended. */
  pauseIfPlaying(): void;
}
const players = new Set<Player>();
const startedBy = (self: Player) => {
  for (const other of players) if (other !== self) other.pauseIfPlaying();
};

/** The one clip in this window allowed to play by itself, once it is in view; null while none has. Let go when it leaves. */
let autoplayer: object | null = null;

interface Wanting {
  /** The picture, to tell which comes first on the page. */
  frame: HTMLElement | null;
  mine: object;
  go(): void;
}
const wanting = new Set<Wanting>();
let choosing: ReturnType<typeof setTimeout> | null = null;
/** How long clips that come into view together wait, so that the first on the page is the one chosen, not the first loaded. */
const CHOOSE_MS = 120;

/** A clip in view asks for the turn to play by itself. Of those asking within a moment of each other, the first on the page gets it. */
function askForTurn(want: Wanting) {
  if (autoplayer) return;
  wanting.add(want);
  if (choosing) return;
  choosing = setTimeout(() => {
    choosing = null;
    const asked = [...wanting].sort((a, b) => (a.frame && b.frame ? (a.frame.compareDocumentPosition(b.frame) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1) : 0));
    wanting.clear();
    const first = asked[0];
    if (autoplayer || !first) return;
    autoplayer = first.mine;
    first.go();
  }, CHOOSE_MS);
}

function Playing({ id, url, reduced, onBroken }: { id: ClipId; url: string; reduced: boolean; onBroken(): void }) {
  const frame = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [mode, setMode] = useState<Mode>("paused");
  const modeNow = useRef<Mode>(mode);
  modeNow.current = mode;
  const what = strings.clip.what[id];
  const selfPlayer = useRef<Player | null>(null);
  /** The play asked for and not yet begun, if any: one paused before it begins stays paused. */
  const asked = useRef<object | null>(null);

  // Known to the other clips of this window while it shows, so that they can pause it.
  useEffect(() => {
    const self: Player = {
      pauseIfPlaying: () => {
        if (modeNow.current !== "playing" && asked.current === null) return;
        asked.current = null;
        video.current?.pause();
        setMode("paused");
      },
    };
    selfPlayer.current = self;
    players.add(self);
    return () => void players.delete(self);
  }, []);

  const start = () => {
    const v = video.current;
    if (!v) return;
    if (selfPlayer.current) startedBy(selfPlayer.current);
    const mine = {};
    asked.current = mine;
    const settled = (to: Mode) => {
      // Paused (or asked again) before this play began: the newer word stands.
      if (asked.current !== mine) return;
      asked.current = null;
      setMode(to);
    };
    void v.play()?.then(() => settled("playing"), () => settled("paused"));
  };

  // By itself, once, when it is in view and the person has not asked for less motion, and only if no other clip in this
  // window has taken that turn: a clip scrolled out of sight plays when it comes in, not before. A refusal leaves it
  // paused with its button.
  useEffect(() => {
    if (reduced) return;
    const mine = {};
    const want: Wanting = { frame: frame.current, mine, go: start };
    const turn = () => askForTurn(want);
    let watch: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== "function" || !frame.current) turn();
    else {
      watch = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          watch?.disconnect();
          turn();
        }
      }, { threshold: 0.6 });
      watch.observe(frame.current);
    }
    return () => {
      watch?.disconnect();
      wanting.delete(want);
      if (autoplayer === mine) autoplayer = null;
    };
  }, [reduced, url]);

  const press = () => {
    const v = video.current;
    if (!v) return;
    if (mode === "playing") {
      asked.current = null;
      v.pause();
      setMode("paused");
    } else {
      if (mode === "ended") v.currentTime = 0;
      start();
    }
  };
  const label = mode === "playing" ? strings.clip.pauseLabel(what) : mode === "ended" ? strings.clip.replayLabel(what) : strings.clip.playLabel(what);
  const icon = mode === "playing" ? "pause" : mode === "ended" ? "again" : "play";

  return (
    <figure data-clip={id} className="m-0 flex shrink-0 items-end gap-2">
      <div ref={frame} className="aspect-video w-40 overflow-hidden rounded-[12px] bg-black/30 ring-1 ring-inset ring-white/14">
        {/* The signing is for the eyes: the words beside it say the same, so a screen reader gets them from there. */}
        <video
          ref={video}
          src={url}
          aria-hidden="true"
          tabIndex={-1}
          muted
          playsInline
          preload="auto"
          onEnded={() => setMode("ended")}
          onError={onBroken}
          className="block h-full w-full object-cover"
        />
      </div>
      {/* Beside the picture's lower corner, never on it: a button over the signing would cover the hands. Small, and still
          44 by 44; its name says what it does and which clip. */}
      <Button size="md" aria-label={label} title={label} onClick={press} className="size-11 shrink-0 px-0">
        <Icon name={icon} />
      </Button>
    </figure>
  );
}

/**
 * `children`: the fixed text, which is always shown, whole, in the same place. The clip joins it beside the text when
 * there is room (under it when there is not) once it is found.
 */
export function FixedClip({ id, children, className = "" }: { id: ClipId; children: ReactNode; className?: string }) {
  const source = useContext(ClipSourceContext);
  const reduced = useReducedMotion();
  const [url, setUrl] = useState<string | null>(null);
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    setUrl(null);
    setBroken(false);
    if (!source || typeof URL.createObjectURL !== "function") return;
    let live = true;
    let made: string | null = null;
    source(id).then(
      (blob) => {
        if (!live || !blob) return;
        made = URL.createObjectURL(blob);
        setUrl(made);
      },
      () => {},
    );
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [source, id]);

  return (
    <div className={`flex flex-wrap items-start gap-x-4 gap-y-2.5 ${className}`}>
      <div className="min-w-0 flex-1 basis-[10rem]">{children}</div>
      {url && !broken ? <Playing id={id} url={url} reduced={reduced} onBroken={() => setBroken(true)} /> : null}
    </div>
  );
}
