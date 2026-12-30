// A settings change from the panel: shown at once, then written by the app. A write that fails is not left on screen as
// if it were kept, and the caller is told: the settings come back from the file, or, if that cannot be read either, the change is undone.

type Set<S> = (next: S | ((s: S) => S)) => void;

export async function saveChange<S extends object>(
  change: Partial<S>,
  io: { set: Set<S>; save(change: Partial<S>): Promise<S>; reload(): Promise<S> },
): Promise<boolean> {
  let before: Partial<S> = {};
  io.set((s) => {
    before = Object.fromEntries(Object.keys(change).map((k) => [k, s[k as keyof S]])) as Partial<S>;
    return { ...s, ...change };
  });
  try {
    io.set(await io.save(change));
    return true;
  } catch {
    try {
      io.set(await io.reload());
    } catch {
      io.set((s) => ({ ...s, ...before }));
    }
    return false;
  }
}
