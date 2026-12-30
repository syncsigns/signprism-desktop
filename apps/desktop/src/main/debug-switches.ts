/** `--remote-debugging-port` and `--remote-debugging-pipe`, as Chromium reads them: any dash style, any case. */
const DEBUGGING_SWITCH = /^(?:--?|\/)remote-debugging-(?:port|pipe)(?:=|$)/i;

/**
 * A packaged app never runs with remote debugging: a debugger attached to the signed app would drive
 * its camera. There is no exception for a packaged build, however it is started.
 */
export function refusesDebugging(options: {
  packaged: boolean;
  argv: readonly string[];
  hasSwitch: (name: string) => boolean;
}): boolean {
  if (!options.packaged) return false;
  return (
    options.argv.some((arg) => DEBUGGING_SWITCH.test(arg)) ||
    options.hasSwitch("remote-debugging-port") ||
    options.hasSwitch("remote-debugging-pipe")
  );
}
