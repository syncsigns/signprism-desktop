// The app in front when the sign key is tapped: its context picks the style, and it is the target for typing. Read with
// get-windows' own binaries, used directly: on a Mac its small helper program (run with both of its permission prompts
// off, so it never asks for anything: the window's title and a browser's address are not read), and on Windows its
// addon. Neither is bundled into the app's code; the packaged app carries them as extra resources (builder-config.ts).

export interface Frontmost { name: string; pid: number; bundleId?: string; windowId?: number }

/** The Mac helper's switches: no accessibility prompt, no screen recording prompt. */
export const MAC_ARGS = ["--no-accessibility-permission", "--no-screen-recording-permission"] as const;
/** The longest the Mac helper may take before the answer counts as none. */
export const MAC_TIMEOUT_MS = 1500;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

function fromResult(result: unknown, platform: "mac" | "windows"): Frontmost | null {
  if (!isRecord(result) || !isRecord(result.owner)) return null;
  const { owner } = result;
  const pid = owner.processId;
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return null;
  let name = typeof owner.name === "string" ? owner.name.trim() : "";
  // A Windows program with no description is named by its file.
  if (!name && platform === "windows" && typeof owner.path === "string") name = owner.path.split(/[\\/]/).pop()!.replace(/\.exe$/i, "");
  if (!name) return null;
  const found: Frontmost = { name, pid };
  if (platform === "mac" && typeof owner.bundleId === "string" && owner.bundleId) found.bundleId = owner.bundleId;
  if (typeof result.id === "number") found.windowId = result.id;
  return found;
}

/** The Mac helper's output: one window as JSON, or `null`. */
export function fromMacOutput(stdout: string): Frontmost | null {
  try {
    return fromResult(JSON.parse(stdout), "mac");
  } catch {
    return null;
  }
}

/** The Windows addon's answer for the active window. */
export function fromWindowsResult(result: unknown): Frontmost | null {
  return fromResult(result, "windows");
}

export interface FrontmostDeps {
  platform: NodeJS.Platform;
  /** This app's main process: a window of its own is never the app in front. */
  selfPid: number;
  /** Runs the Mac helper with these switches and gives what it prints. */
  run(args: readonly string[]): Promise<string>;
  /** The Windows addon, or null when it is not there. */
  loadAddon(): { getActiveWindow(): unknown } | null;
}

/**
 * Whether a window of this app's own is in front, on Windows (the check panel, settings, the tray's menu): then Windows
 * lets this app hand the front on, and nobody else has it. False when it cannot be told; never asked on a Mac.
 */
export function createOursInFront(deps: FrontmostDeps): () => Promise<boolean> {
  return async () => {
    if (deps.platform !== "win32") return false;
    try {
      const result = deps.loadAddon()?.getActiveWindow();
      return isRecord(result) && isRecord(result.owner) && result.owner.processId === deps.selfPid;
    } catch {
      return false;
    }
  };
}

/** Makes getFrontmost(): the app in front, or null when it cannot be told or it is this app. Never throws. */
export function createFrontmost(deps: FrontmostDeps): () => Promise<Frontmost | null> {
  const read = async (): Promise<Frontmost | null> => {
    if (deps.platform === "darwin") return fromMacOutput(await deps.run(MAC_ARGS));
    if (deps.platform === "win32") return fromWindowsResult(deps.loadAddon()?.getActiveWindow());
    return null;
  };
  return async () => {
    try {
      const found = await read();
      return found && found.pid !== deps.selfPid ? found : null;
    } catch {
      return null;
    }
  };
}
