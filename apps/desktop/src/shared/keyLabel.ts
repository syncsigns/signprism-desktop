// A key setting ("RightOption", "Alt+Shift+S") as words for the person: the tap keys by name, Alt as Option on a Mac.
import { strings } from "@signtype/core";

const NAMED: Record<string, string> = {
  RightOption: strings.keys.RightOption,
  RightControl: strings.keys.RightControl,
  RightCommand: strings.keys.RightCommand,
  RightShift: strings.keys.RightShift,
};

/** On Windows, the keys a Mac names Option and Command. */
const WINDOWS: Record<string, string> = { RightOption: strings.keys.winRightAlt, RightCommand: strings.keys.winRightWindows, Super: strings.keys.winSuper };

export function keyLabel(setting: string, platform: string): string {
  return setting
    .split("+")
    .map((part) => (platform === "win32" ? WINDOWS[part] : undefined) ?? NAMED[part] ?? (part === "Alt" && platform === "darwin" ? strings.keys.macAlt : part))
    .join("+");
}
