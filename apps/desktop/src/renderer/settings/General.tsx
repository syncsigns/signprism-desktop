// General: the sign key, set by pressing it. Change waits for the new key, shows what it got, and Cancel (or Escape)
// stops waiting. While it waits, the app's own sign key does nothing. A key another app holds says so, and the old one
// stays. While the sign key cannot be seen (no permission yet on a Mac, or the app's way of seeing keys not working),
// this says so, with what to do and what works until then, and on a Mac offers the first run's permission step; it
// goes by itself once the key can be seen again.
// The unavailable Sign this to me shortcut is hidden.
import { buildInfo } from "../../shared/buildStamp";
import { useEffect, useRef, useState } from "react";
import { strings } from "@signtype/core";
import { Icon } from "@signtype/core/ui";
import { createKeyCapture } from "../../shared/keyCapture";
import type { PressedKey } from "../../shared/keyCapture";
import { keyLabel } from "../../shared/keyLabel";
import { seeingWords } from "../../shared/seeingWords";
import { signKeyLine } from "../../shared/signKeyLine";
import type { Told } from "../../shared/signKeyLine";
import { Group, MAIN, QUIET, SECONDARY, SectionHead, Status } from "./parts";
import type { SectionProps } from "./SettingsApp";


export function General({ settings, keys, platform, titleId }: SectionProps) {
  const api = window.stt.settingsPage;
  const g = strings.settings.general;
  const [waiting, setWaiting] = useState(false);
  const [told, setTold] = useState<Told>(null);
  const changeButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const mac = platform === "darwin";

  const stop = (focus = true) => {
    setWaiting(false);
    api.capturing(false);
    if (focus) queueMicrotask(() => changeButton.current?.focus());
  };
  const start = () => {
    setTold(null);
    setWaiting(true);
    api.capturing(true);
  };

  useEffect(() => {
    if (!waiting) return;
    cancelButton.current?.focus();
    const capture = createKeyCapture(platform as NodeJS.Platform);
    const pressed = (e: globalThis.KeyboardEvent): PressedKey => ({ code: e.code, altKey: e.altKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey });
    const decide = (result: ReturnType<typeof capture.up>) => {
      if (!result) return;
      if (!result.ok) {
        if (result.why === "notOffered") setTold({ ok: false, why: "notOffered" });
        return stop();
      }
      void api.setSignKey(result.setting).then(
        (r) => setTold(r.ok ? { ok: true, key: result.setting } : { ok: false, why: r.why }),
        () => setTold({ ok: false, why: "invalid" }),
      );
      stop();
    };
    // Every key goes to the capture while it waits, Tab and Enter included: the keyboard reaches Cancel by Escape.
    const down = (e: globalThis.KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      decide(capture.down(pressed(e)));
    };
    const up = (e: globalThis.KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      decide(capture.up(pressed(e)));
    };
    // The window loses the keyboard: waiting stops, so the sign key works again.
    const blur = () => stop(false);
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", blur);
    };
    // stop and api are the same for the life of the window.
  }, [waiting, platform]);
  // Leaving the section while it waits stops the wait.
  useEffect(() => () => api.capturing(false), [api]);

  const label = (setting: string) => keyLabel(setting, platform);
  const fallback = keys.using === "fallback";
  const notice = seeingWords(keys.seeing ?? { kind: "ok" }, platform, "settings", fallback && keys.sign ? label(keys.keys.sign) : null);

  return (
    <>
      <SectionHead id={titleId} title={strings.settings.sections.general} intro={g.intro} />
      <Group title={g.signKey} line={g.signKeyLine}>
        <div className="flex flex-wrap items-center gap-3">
          <span
            className={`st-set-key inline-flex min-h-11 min-w-[9rem] items-center justify-center px-4 text-[1rem] font-semibold ${waiting ? "st-set-listening" : ""}`}
            data-sign-key={settings.signKey}
            aria-live="polite"
          >
            {waiting ? g.waiting : label(settings.signKey)}
          </span>
          {waiting ? (
            <button ref={cancelButton} type="button" className={QUIET} onClick={() => stop()}>
              <Icon name="close" />
              <span>{g.cancel}</span>
            </button>
          ) : (
            <button ref={changeButton} type="button" className={SECONDARY} onClick={start} aria-label={g.changeLabel}>
              <Icon name="edit" />
              <span>{g.change}</span>
            </button>
          )}
        </div>
        {waiting ? <p className="text-[0.8125rem] leading-normal text-white/84">{mac ? g.waitingLine : g.waitingLineWindows}</p> : null}
        <Status icon={told?.ok ? "check" : "alert"} tone="strong">
          {signKeyLine({ told, held: keys.sign, fileKey: settings.signKey, waiting, label })}
        </Status>
      </Group>

      {notice ? (
        <div className="st-well flex flex-col gap-3 p-4" data-seeing={keys.seeing?.kind === "down" ? keys.seeing.why : undefined} {...(fallback ? { "data-fallback": "" } : {})}>
          <Status icon="alert" tone="strong">{notice.title}</Status>
          {notice.lines.map((line) => (
            <p key={line} className="text-[0.8125rem] leading-normal text-white/84">
              {line}
            </p>
          ))}
          {notice.accessibility ? (
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" className={MAIN} onClick={() => api.openAccessibility()}>
                <Icon name="post" />
                <span>{strings.firstRun.permission.open}</span>
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
      {buildInfo.length ? (
        <div className="text-[0.8125rem] leading-normal text-white/75" data-build="">
          {buildInfo.map((line) => <p key={line}>{line}</p>)}
        </div>
      ) : null}
    </>
  );
}
