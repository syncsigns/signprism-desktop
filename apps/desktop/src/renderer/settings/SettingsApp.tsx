// The settings window: the sections on the left, the one chosen on the right. Solid navy, like the check panel; the
// context's colors show only on the contexts' tiles and cards. Every change is kept at once; one that could not be
// kept is put back, and the window says so.
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { strings } from "@signtype/core";
import { Icon } from "@signtype/core/ui";
import type { IconName } from "@signtype/core/ui";
import type { AccountStatus } from "../../main/connection";
import type { DesktopSettings } from "../../main/settingsStore";
import type { KeysStatus } from "../../preload/api";
import { sectionTitle, SECTIONS } from "../../shared/sections";
import type { Section } from "../../shared/sections";
import { saveChange } from "../panel/saveSettings";
import { Contexts } from "./Contexts";
import { General } from "./General";
import { InvitationSection } from "./InvitationSection";
import { Names } from "./Names";
import { OwnKeys } from "./OwnKeys";
import { Status } from "./parts";
import { Privacy } from "./Privacy";

const ICONS: Record<Section, IconName> = { general: "gear", contexts: "layers", names: "tag", invitation: "ticket", ownKeys: "key", privacy: "shield" };

export type Update = (change: Partial<DesktopSettings>) => void;

export interface SectionProps {
  settings: DesktopSettings;
  update: Update;
  keys: KeysStatus;
  account: AccountStatus;
  platform: string;
  titleId: string;
}

export function SettingsApp({ initial, section: first }: { initial: { settings: DesktopSettings; keys: KeysStatus; account: AccountStatus }; section: Section }) {
  const api = window.stt.settingsPage;
  const [settings, setSettings] = useState(initial.settings);
  const [keys, setKeys] = useState(initial.keys);
  const [account, setAccount] = useState(initial.account);
  const [section, setSection] = useState<Section>(first);
  const [notKept, setNotKept] = useState(false);
  const titleId = useId();
  const title = () => document.getElementById(titleId)?.focus();

  useEffect(() => api.onChanged(setSettings), [api]);
  useEffect(() => api.onKeys(setKeys), [api]);
  useEffect(() => api.onAccount(setAccount), [api]);
  // Asked for again at a section (the menu, the panel's gear): that section, with the keyboard at its title.
  const asked = useRef(false);
  useEffect(
    () =>
      api.onSection((s) => {
        asked.current = true;
        setSection(s);
      }),
    [api],
  );
  useEffect(() => {
    if (asked.current) title();
    asked.current = false;
  });

  const update = useCallback<Update>(
    (change) => {
      setNotKept(false);
      void saveChange(change, { set: setSettings, save: api.save, reload: api.load }).then((kept) => setNotKept(!kept));
    },
    [api],
  );

  // Up and down move between the sections, as in any list of them.
  const navKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = SECTIONS[(i + step + SECTIONS.length) % SECTIONS.length]!;
    setSection(next);
    document.querySelector<HTMLElement>(`[data-section-button="${next}"]`)?.focus();
  };

  const props: SectionProps = { settings, update, keys, account, platform: api.platform, titleId };
  return (
    <div className="st-root flex h-full">
      <nav aria-label={strings.settings.sectionsLabel} className="st-set-rule flex w-[200px] shrink-0 flex-col gap-0.5 border-r px-2.5 py-3.5">
        {SECTIONS.map((s, i) => (
          <button
            key={s}
            type="button"
            data-section-button={s}
            aria-current={s === section ? "page" : undefined}
            onClick={() => setSection(s)}
            onKeyDown={(e) => navKey(e, i)}
            className="st-set-nav flex min-h-[38px] items-center gap-2.5 px-3 text-left text-[0.875rem]"
          >
            <Icon name={ICONS[s]} />
            <span>{sectionTitle(s)}</span>
          </button>
        ))}
      </nav>
      <main className="flex min-w-0 flex-1 flex-col gap-5 overflow-y-auto px-6 py-[22px]" data-section={section} aria-labelledby={titleId}>
        {notKept ? (
          <div role="alert" className="st-well px-3.5 py-2.5">
            <Status icon="alert" tone="strong">
              {strings.settings.saveFailed}
            </Status>
          </div>
        ) : null}
        {section === "general" ? <General {...props} /> : null}
        {section === "contexts" ? <Contexts {...props} /> : null}
        {section === "names" ? <Names {...props} /> : null}
        {section === "invitation" ? <InvitationSection {...props} /> : null}
        {section === "ownKeys" ? <OwnKeys {...props} /> : null}
        {section === "privacy" ? <Privacy {...props} /> : null}
      </main>
    </div>
  );
}
