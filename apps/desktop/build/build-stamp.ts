import { execFileSync } from "node:child_process";

const readGit = (args: string) =>
  execFileSync("git", args.split(" "), { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 3000 });

/** A source archive can be built without Git. A working copy carries its revision and a mark for local changes. */
export function buildStamp({ version, git = readGit, now = new Date() }: { version: string; git?: (args: string) => string; now?: Date }): { version: string; at: string; commit?: string } {
  const stamp = { version, at: now.toISOString() };
  try {
    const revision = git("rev-parse --short HEAD").trim();
    if (!/^[0-9a-f]{7,64}$/i.test(revision)) return stamp;
    return { ...stamp, commit: revision + (git("status --porcelain").trim() ? "+" : "") };
  } catch {
    return stamp;
  }
}
