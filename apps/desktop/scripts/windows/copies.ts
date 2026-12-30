// Which SignPrism.exe processes are copies of the app (a main process), from one look at them all. Electron's helpers
// carry --type= on their command line. A process whose command line could not be read (empty: Windows gives none for
// one being made or ending) and whose parent is a SignPrism process, one in the same look or one the check itself
// started, is that process's own, not a copy: Windows run 50951774424 (2026-12-21) counted 7124, a child of the second
// copy 7904 that had just quit, as a second main, gone 1.7 s later. Any other process without --type= is a copy.

export interface AppProcess {
  pid: number;
  parent: number;
  /** Its command line; empty when it could not be read. */
  line: string;
}

/** The pids of the copies of the app, in the look's order. `ours`: SignPrism processes the check started itself. */
export function mainCopies(look: readonly AppProcess[], o: { ours?: readonly number[] } = {}): number[] {
  const signPrism = new Set([...look.map((p) => p.pid), ...(o.ours ?? [])]);
  return look.filter((p) => !p.line.includes("--type=") && !(p.line.trim() === "" && signPrism.has(p.parent))).map((p) => p.pid);
}
