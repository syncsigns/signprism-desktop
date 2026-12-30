// The note's window: made once, hidden between notes, never focused. What it does is in noteController.ts.
import { BrowserWindow, screen } from "electron";
import { createNoteController, noteOptions } from "./noteController";
import type { NoteController } from "./noteController";

export function createNoteWindow(d: { preload: string; url: string; platform: NodeJS.Platform }): NoteController & { window: BrowserWindow } {
  const win = new BrowserWindow(noteOptions(d.preload, d.platform));
  const note = createNoteController(
    {
      isDestroyed: () => win.isDestroyed(),
      isVisible: () => win.isVisible(),
      showInactive: () => win.showInactive(),
      hide: () => win.hide(),
      setBounds: (bounds) => win.setBounds(bounds),
      send: (channel, ...args) => win.webContents.send(channel, ...args),
    },
    { workArea: () => screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea },
  );
  // A close (it has no frame, but a system may still ask) only hides it; a crashed page is loaded again.
  win.on("close", (event) => {
    if (!quitting) {
      event.preventDefault();
      note.hide();
    }
  });
  win.webContents.on("render-process-gone", () => {
    note.hide();
    void win.loadURL(d.url).catch(() => {});
  });
  void win.loadURL(d.url).catch(() => {});
  return Object.assign(note, { window: win });
}

let quitting = false;
/** The app is quitting: the note's window may close. */
export function noteQuitting() {
  quitting = true;
}
