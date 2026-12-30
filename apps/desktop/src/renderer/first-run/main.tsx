// The first run's page: FirstRun, with the app's answer on whether it may type, kept up to date by the app.
import { StrictMode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { strings } from "@signtype/core";
import type { AfterSigning } from "@signtype/core";
import { ClipSourceProvider } from "@signtype/core/ui";
import "@signtype/core/tokens.css";
import "./first-run.css";
import type { ModeKind } from "../../main/connection";
import type { FirstRunStatus } from "../../preload/api";
import { clipSource } from "../clipSource";
import { FirstRun } from "../panel/FirstRun";

document.title = strings.firstRun.title;

function FirstRunPage({ initial }: { initial: FirstRunStatus }) {
  const [status, setStatus] = useState(initial);
  useEffect(() => window.stt.firstRun.onStatus(setStatus), []);
  const [mode, setMode] = useState<ModeKind | null>(null);
  // The answer kept so far: "Type right away" until the person chooses, and what they chose if they open this again.
  const [after, setAfter] = useState<AfterSigning>("type");
  useEffect(() => void window.stt.firstRun.after().then(setAfter, () => {}), []);
  useEffect(() => {
    void window.stt.firstRun.connection().then((c) => setMode(c.mode));
    return window.stt.firstRun.onConnection((c) => setMode(c.mode));
  }, []);
  // The window is exactly the panel: the height it wants, its words and its buttons in full, is measured and told to
  // the app, which gives it as much as the screen has (on a short one the words scroll).
  // Told once the answer on the connection is in (it decides whether the code box shows) and the app's font has
  // loaded (the words wrap by it), and then only when it changes.
  const [fonts, setFonts] = useState(false);
  useEffect(() => void document.fonts.ready.then(() => setFonts(true)), []);
  const box = useRef<HTMLDivElement>(null);
  const told = useRef(0);
  const known = mode !== null && fonts;
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !known) return;
    const section = el.querySelector("section");
    const parts = [el.querySelector("[data-fr-words]"), el.querySelector("[data-fr-buttons]")];
    // The panel's own border, top and bottom, counts too: without it the words would scroll by a pixel or two.
    const border = () => (section ? section.offsetHeight - section.clientHeight : 0);
    const wanted = () =>
      parts.every((p) => p) ? parts.reduce((sum, p) => sum + p!.getBoundingClientRect().height, 0) + border() : el.getBoundingClientRect().height;
    const tell = () => {
      const height = Math.ceil(wanted());
      if (height === told.current) return;
      told.current = height;
      window.stt.firstRun.size(height);
    };
    tell();
    const observer = new ResizeObserver(tell);
    observer.observe(el);
    for (const p of parts) if (p) observer.observe(p);
    return () => observer.disconnect();
  }, [known]);
  return (
    <div ref={box} id="first-run">
      <ClipSourceProvider source={clipSource}>
        <FirstRun
          status={status}
          mode={mode}
          after={after}
          onAfter={(a) => window.stt.firstRun.setAfter(a).catch(() => false)}
          claim={window.stt.firstRun.claim}
          onOpen={() => window.stt.firstRun.open()}
          onDone={() => window.stt.firstRun.done()}
          onChooseKey={() => window.stt.firstRun.chooseKey()}
        />
      </ClipSourceProvider>
    </div>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("The page has no #root");
void window.stt.firstRun.status().then((status) => {
  createRoot(root).render(
    <StrictMode>
      <FirstRunPage initial={status} />
    </StrictMode>,
  );
});
