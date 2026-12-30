import { useEffect, useRef, useState } from "react";
import type { VideoMessage, VoicemailSent, VoicemailStatus } from "../types";
import type { VoiceId } from "../spoken/voices";
import type { SpokenChoice } from "./SpokenStep";
import { VoicemailCard, type VoicemailCardProps } from "./VoicemailCard";

export interface VoicemailActions extends Pick<VoicemailCardProps, "videophone" | "onVideophone"> {
  leave(id: string, input: { phone: string; videophone: string | null }): Promise<VoicemailSent>;
  status(id: string, voicemailId: string): Promise<VoicemailStatus | null>;
  onMade?(message: VideoMessage, english: string): void;
}

export interface DirectOptions extends VoicemailActions {
  prepare(voiceId: VoiceId): Promise<VideoMessage>;
}

/** Only the card's Send starts work. The numbers never go to the link or the voice provider. */
export function DirectVoicemail({ english, actions, choice, close }: {
  english: string;
  actions: DirectOptions;
  choice: SpokenChoice;
  close(): void;
}) {
  const [preparing, setPreparing] = useState(false);
  const message = useRef<string | null>(null);
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  return (
    <VoicemailCard
      startOpen
      direct={{ choice, close, preparing }}
      english={english}
      videophone={actions.videophone}
      onVideophone={actions.onVideophone}
      leave={async (numbers) => {
        if (!choice.voiceId) return { ok: false, why: "not_ready" };
        let made: VideoMessage;
        try {
          setPreparing(true);
          made = await actions.prepare(choice.voiceId);
          actions.onMade?.(made, english);
          const outcome = await made.spoken;
          if (outcome !== "added") return { ok: false, why: outcome === "spent" ? "spent" : "not_ready" };
        } catch {
          return { ok: false, why: "failed" };
        } finally {
          setPreparing(false);
        }
        // The signer may have left this panel or changed invitation during preparation.
        if (!active.current) return { ok: false, why: "failed" };
        message.current = made.id;
        return actions.leave(made.id, numbers);
      }}
      status={(id) => message.current ? actions.status(message.current, id) : Promise.resolve(null)}
    />
  );
}
