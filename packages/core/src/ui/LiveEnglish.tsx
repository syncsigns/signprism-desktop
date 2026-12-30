// English while you sign: one well under the person's image. The space for three lines is kept from the start, so
// nothing moves when the English arrives; the newest line is at the bottom. Words still forming are a little dimmer
// and settle to full white when they stop changing; a word that changes cross-fades in place. With reduced motion,
// words simply appear. Screen readers and braille displays get the words from one polite region, at most once a
// second; the words drawn are hidden from them, so nothing is read twice.
import { useEffect, useRef, useState } from "react";
import { strings } from "../copy/strings";
import type { LiveText } from "../live/events";
import { MOTION } from "./theme/motion";

/** How often the words are given to a screen reader, at most. */
export const LIVE_ANNOUNCE_MS = 1000;

const REDUCE = "(prefers-reduced-motion: reduce)";
const wordsOf = (text: string) => text.split(/\s+/).filter((w) => w !== "");

/** Whether the system asks for reduced motion, kept current. */
function useReducedMotion(): boolean {
  const ask = () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(REDUCE).matches;
  const [reduced, setReduced] = useState(ask);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const list = window.matchMedia(REDUCE);
    const changed = () => setReduced(list.matches);
    list.addEventListener?.("change", changed);
    return () => list.removeEventListener?.("change", changed);
  }, []);
  return reduced;
}

/** `value`, changed at most once every LIVE_ANNOUNCE_MS; the latest is always given in the end. */
function useAtMostEverySecond(value: string): string {
  const [given, setGiven] = useState(value);
  const last = useRef(0);
  useEffect(() => {
    if (value === given) return;
    const wait = Math.max(0, last.current + LIVE_ANNOUNCE_MS - Date.now());
    const timer = setTimeout(() => {
      last.current = Date.now();
      setGiven(value);
    }, wait);
    return () => clearTimeout(timer);
  }, [value, given]);
  return given;
}

/** One word. When it changes, the old word fades out where it was as the new one fades in. */
function Word({ text, forming, motion }: { text: string; forming: boolean; motion: boolean }) {
  const [leaving, setLeaving] = useState<string | null>(null);
  const shown = useRef(text);
  useEffect(() => {
    if (shown.current === text) return;
    const old = shown.current;
    shown.current = text;
    if (!motion) return setLeaving(null);
    setLeaving(old);
    const timer = setTimeout(() => setLeaving(null), MOTION.fadeMs);
    return () => clearTimeout(timer);
  }, [text, motion]);
  return (
    <span data-word data-forming={forming ? "" : undefined} className={`st-live-word inline-grid ${motion ? "st-live-motion" : ""}`}>
      {leaving !== null ? (
        <span data-leaving className="st-live-out col-start-1 row-start-1">
          {leaving}
        </span>
      ) : null}
      <span key={text} className={`col-start-1 row-start-1 ${leaving !== null ? "st-live-in" : ""}`}>
        {text}
      </span>
    </span>
  );
}

export function LiveEnglish({ text, off }: {
  text: LiveText;
  /** Live English stopped for this take: no words, and the English will come once the take is done. */
  off: boolean;
}) {
  const motion = !useReducedMotion();
  const settled = off ? [] : wordsOf(text.settled);
  const forming = off ? [] : wordsOf(text.forming);
  const all = [...settled.map((w) => ({ w, forming: false })), ...forming.map((w) => ({ w, forming: true }))];
  const announced = useAtMostEverySecond(all.map((x) => x.w).join(" "));
  const hint = off ? strings.camera.liveOff : all.length === 0 ? strings.camera.liveHint : null;

  return (
    <section data-live aria-label={strings.camera.formingLabel} className="st-well st-live flex flex-col gap-1 px-3.5 pb-2 pt-2.5">
      <div data-live-lines className="st-live-lines flex flex-col justify-end overflow-hidden text-[1.25rem] font-medium leading-[1.4] tracking-[-0.01em]">
        {hint ? <p className="text-[0.8125rem] font-normal leading-snug tracking-normal text-white/84">{hint}</p> : null}
        <p aria-hidden="true" data-live-words>
          {all.map((x, i) => (
            <span key={i}>
              {i > 0 ? " " : null}
              <Word text={x.w} forming={x.forming} motion={motion} />
            </span>
          ))}
        </p>
      </div>
      {/* Its space is kept while nothing is forming, so the well changes height only with a new line of English. */}
      <span aria-hidden="true" className={`text-xs leading-4 text-white/84 ${forming.length ? "" : "invisible"}`}>
        {strings.camera.forming}
      </span>
      <p aria-live="polite" className="sr-only">
        {announced}
      </p>
    </section>
  );
}
