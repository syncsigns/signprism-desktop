// The note's page: core's AfterNote, shown when the app says, its height told to the app so the window fits it.
import { StrictMode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { strings } from "@signtype/core";
import { AfterNote } from "@signtype/core/ui";
import "@signtype/core/tokens.css";
import "./note.css";
import type { NoteInfo } from "../../main/noteController";

document.title = strings.app.name;

/** The same note, with only its link's spoken version changed. */
const onlySpoken = (a: NoteInfo, b: NoteInfo) => a.spoken !== b.spoken && JSON.stringify({ ...a, spoken: null }) === JSON.stringify({ ...b, spoken: null });

function NotePage() {
  const [shown, setShown] = useState<{ info: NoteInfo; n: number } | null>(null);
  // Each note is drawn fresh, so it rises in again; a change to the one showing (Undo gone, undone, its link's spoken
  // version made) is drawn in place.
  useEffect(
    () =>
      window.stt.note.onShow((info) =>
        setShown((prev) => ({
          info,
          n: prev && prev.info.appName === info.appName && (info.undone || !info.canUndo || onlySpoken(prev.info, info)) ? prev.n : (prev?.n ?? 0) + 1,
        })),
      ),
    [],
  );
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const tell = () => {
      const height = Math.ceil(el.getBoundingClientRect().height);
      if (height > 0) window.stt.note.size(height);
    };
    tell();
    const observer = new ResizeObserver(tell);
    observer.observe(el);
    return () => observer.disconnect();
  }, [shown?.n]);
  if (!shown) return null;
  return (
    <div ref={box} id="note" key={shown.n}>
      <AfterNote
        {...shown.info}
        onUndo={() => window.stt.note.undo()}
        onCheck={() => window.stt.note.check()}
        onOffer={() => window.stt.note.offer()}
        onHover={(inside) => window.stt.note.hover(inside)}
        // Offered by the note once the link's spoken version is made (Message mix); main finds the link it shows.
        audio={{ save: () => window.stt.note.saveAudio(), ...(window.stt.note.canShare ? { share: () => window.stt.note.shareAudio() } : {}) }}
      />
    </div>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("The page has no #root");
createRoot(root).render(
  <StrictMode>
    <NotePage />
  </StrictMode>,
);
