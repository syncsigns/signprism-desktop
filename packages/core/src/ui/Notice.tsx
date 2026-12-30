// Shown once, before the first recording: where the video goes. One button.
import { useId } from "react";
import { strings } from "../copy/strings";
import { FixedClip } from "./FixedClip";
import { BasePanel, Kbd, PanelHeader } from "./parts";
import { Button } from "./primitives/button";
import { Icon } from "./theme/icons";

export function Notice({ onAccept, onCancel }: { onAccept(): void; onCancel(): void }) {
  const titleId = useId();
  const bodyId = useId();
  return (
    <BasePanel titleId={titleId}>
      <PanelHeader />
      <div className="st-well flex flex-col gap-2.5 p-4">
        <h2 id={titleId} tabIndex={-1} className="text-[1.0625rem] font-semibold">
          {strings.notice.title}
        </h2>
        {/* The signed clip joins the words when its file is found; the words alone are the notice until then. */}
        <FixedClip id="notice">
          <p id={bodyId} className="text-[0.9375rem] leading-relaxed text-white/92">
            {strings.notice.body}
          </p>
        </FixedClip>
      </div>
      <div className="flex items-center justify-between gap-2.5">
        <Button variant="quiet" onClick={onCancel}>
          <Icon name="close" />
          <span>{strings.panel.cancel}</span>
          <Kbd>{strings.panel.esc}</Kbd>
        </Button>
        <Button data-autofocus aria-describedby={bodyId} variant="main" size="lg" className="st-app" onClick={onAccept}>
          <Icon name="check" />
          <span>{strings.notice.accept}</span>
        </Button>
      </div>
    </BasePanel>
  );
}
