// "Delete my data from this computer", in Settings on both systems (a Mac has no uninstaller to ask). Deletes this
// app's own data and nothing else: the invitation and own keys (secrets.json), the history (history.bin), the
// contexts, names and settings (settings.json), the video clips of signs added by signing them (my-signs/, also from the
// folder an earlier version used, if one was left there: dataFolder.ts), and what the pages kept in the browser's
// storage. Then the app starts
// again, as at a first run. Every store writes synchronously and is stopped before the deletes, so nothing in memory
// can write the old data back, even while the restart waits (four seconds at most) for the person's clipboard to
// come back after a paste. When something cannot be deleted, writing stays stopped
// (the stores' canWrite) and what is left is said. The invitation itself is not ended: the server knows nothing of
// this, and a new code from the invitation's "Use the desktop app" page brings it back.
import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { CLIPS_FOLDER } from "./mySignClips";
import { QUIT_RESTORE_MS } from "./typeAtCursor";

export type ForgetPart = "secrets" | "history" | "settings" | "mySigns" | "browser";

/** Each part's files, by the start of their names (the settings' temporary file carries the process id). */
export const FORGET_FILES: Record<Exclude<ForgetPart, "browser" | "mySigns">, string[]> = {
  secrets: ["secrets.json"],
  history: ["history.bin"],
  settings: ["settings.json"],
};

export interface ForgetDeps {
  /** This app's data folder (app.getPath("userData")). */
  folder: string;
  /**
   * The folder an earlier version kept its data in, when one is left beside the app's own (dataFolder.ts, moveOldData
   * "kept"): only the video clips of added signs are deleted from it. None in the e2e run, which never touches the
   * folders of the app installed on the computer.
   */
  oldFolder?: string;
  /** Stops every store writing, for the rest of this run. */
  stopWriting(): void;
  /** Clears what the pages kept in the browser's storage, and its cache. */
  clearBrowser(): Promise<void>;
  /**
   * Resolves once the person's clipboard is back after a paste (typer.settled()): the restart ends this run. Waited
   * for as a Quit waits, QUIT_RESTORE_MS at most; past that the English may stay on the clipboard.
   */
  clipboardBack(): Promise<void>;
  /** Starts the app again (a fresh process), ending this one. */
  restart(): void;
  /** A video of this run is on its way: the restart would stop it, as a quit would. */
  sending?(): boolean;
  /**
   * Asked first while one is (final desktop review M6), as a quit asks: true for Delete anyway, false for Keep
   * sending. A question that cannot be shown deletes nothing.
   */
  askWhileSending?(): Promise<boolean>;
  remove?: (path: string) => void;
  list?: (folder: string) => string[];
}

/** What the delete came to: done (and the app starts again), something left, or nothing done to keep a video sending. */
export type ForgetResult = { ok: true } | { ok: false; left: ForgetPart[] } | { ok: false; kept: "sending" };

export async function forgetData(d: ForgetDeps): Promise<ForgetResult> {
  if (d.sending?.() && !(await (d.askWhileSending?.() ?? Promise.resolve(false)).catch(() => false))) return { ok: false, kept: "sending" };
  const remove = d.remove ?? ((path: string) => rmSync(path, { force: true }));
  const list = d.list ?? ((folder: string) => readdirSync(folder));
  d.stopWriting();
  let browserCleared = true;
  try {
    await d.clearBrowser();
  } catch {
    browserCleared = false;
  }
  // A missing directory is empty. For any other read error we cannot verify deletion.
  const filesOf = (part: keyof typeof FORGET_FILES) => {
    try {
      return list(d.folder).filter((name) => FORGET_FILES[part].some((start) => name === start || name.startsWith(`${start}.`)));
    } catch (error) {
      return (error as NodeJS.ErrnoException)?.code === "ENOENT" ? [] : null;
    }
  };
  const parts = Object.keys(FORGET_FILES) as (keyof typeof FORGET_FILES)[];
  for (const part of parts) {
    for (const name of filesOf(part) ?? []) {
      try {
        remove(join(d.folder, name));
      } catch {
        // Said below, by what is still there.
      }
    }
  }
  // The video clips of added signs: a folder, in the app's own data folder and in an old one left behind.
  const clipFolders = [d.folder, ...(d.oldFolder ? [d.oldFolder] : [])].map((f) => join(f, CLIPS_FOLDER));
  const there = (path: string) => {
    try {
      list(path);
      return true;
    } catch (error) {
      return (error as NodeJS.ErrnoException)?.code !== "ENOENT";
    }
  };
  const clipsHeld = () => clipFolders.filter(there);
  const removeFolder = d.remove ?? ((path: string) => rmSync(path, { recursive: true, force: true }));
  for (const f of clipsHeld()) {
    try {
      removeFolder(f);
    } catch {
      // Said below, by what is still there.
    }
  }
  const left: ForgetPart[] = parts.filter((part) => filesOf(part)?.length !== 0);
  if (clipsHeld().length > 0) left.push("mySigns");
  if (!browserCleared) left.push("browser");
  if (left.length > 0) return { ok: false, left };
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([d.clipboardBack().catch(() => {}), new Promise<void>((resolve) => (timer = setTimeout(resolve, QUIT_RESTORE_MS)))]);
  clearTimeout(timer);
  d.restart();
  return { ok: true };
}

/**
 * The arguments the start after the delete is given (Electron passes the first itself): this run's, less any link to
 * the app. A copy first started by an invitation link would otherwise ask again for a code already used.
 */
export function restartArgs(argv: string[], scheme: string): string[] {
  const link = `${scheme.toLowerCase()}:`;
  return argv.slice(1).filter((arg) => !arg.toLowerCase().startsWith(link));
}
