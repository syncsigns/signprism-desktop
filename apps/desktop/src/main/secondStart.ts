// The app started again while it runs (Windows hands the second copy's arguments here; a Mac does when it is opened
// from Finder or Spotlight). An invitation's link shows the link's question; anything else opens settings, which on
// Windows, where tray icons often sit hidden in the overflow, is the way back to the app.
import { deepLinkFromArgv } from "./deepLink";

export function secondStart(argv: readonly string[], scheme: string, to: { link(url: string): void; settings(): void }): void {
  const link = deepLinkFromArgv(argv);
  if (link) to.link(`${scheme}://claim?code=${link.code}`);
  else to.settings();
}
