// Invitation: whether one is in use and what it has left (as our server last answered), its video messages, and the
// code box. A new code takes the place of the invitation on this computer, and the box says so. One way of
// translating is in use at a time: with own keys in use, one press goes back to the invitation.
import { useState } from "react";
import { strings } from "@signtype/core";
import { clock, Icon } from "@signtype/core/ui";
import { CodeBox } from "../panel/Invitation";
import { Group, InUse, SECONDARY, SectionHead, Status } from "./parts";
import type { SectionProps } from "./SettingsApp";
import { VideoMessages } from "./VideoMessages";

const t = strings.settings.invitation;

export function InvitationSection({ account, titleId, settings, update }: SectionProps) {
  const api = window.stt.settingsPage;
  const [added, setAdded] = useState(false);
  const inUse = account.mode === "invitation";
  const stateLine = !account.invitation
    ? t.none
    : account.ended === "ended"
      ? strings.invitation.ended.title
      : account.ended === "spent"
        ? strings.invitation.spent.title
        : account.remainingSeconds !== null
          ? t.left(clock(account.remainingSeconds * 1000))
          : t.leftUnknown;
  const replacing = account.invitation || account.mode === "ownKeys";
  return (
    <>
      <SectionHead id={titleId} title={strings.settings.sections.invitation} intro={t.intro} />
      <Group title={strings.settings.sections.invitation} line={inUse ? t.pays : undefined} aside={inUse ? <InUse>{strings.settings.inUse}</InUse> : null}>
        <p className="text-[0.9375rem] font-semibold" data-invitation-state="">
          {stateLine}
        </p>
        {account.invitation && !inUse ? (
          <button type="button" className={`${SECONDARY} w-fit`} onClick={() => void api.useMode("invitation")}>
            <Icon name="ticket" />
            <span>{t.use}</span>
          </button>
        ) : null}
      </Group>
      {/* With an invitation on this computer, whichever way the app translates now: its links can always be deleted. */}
      {account.invitation ? <VideoMessages videophone={settings.videophone} onVideophone={(videophone) => update({ videophone })} /> : null}
      <Group title={t.code} line={account.mode === "ownKeys" ? strings.invitation.link.replacesKeys : replacing ? t.replaces : undefined}>
        <CodeBox claim={api.claim} replace={replacing} onClaimed={() => setAdded(true)} />
        <Status icon="check" tone="strong">
          {added ? strings.invitation.added : null}
        </Status>
      </Group>
    </>
  );
}
