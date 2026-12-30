// The invitation's video messages, in the Invitation section: the ones made in this run first, with their videos on
// the way, then the others our server lists. Each has its link, Copy link, Open the link, and Delete this link, which
// asks first and works even after the invitation has ended. The main process holds the links: this page names a link
// by its id only. Our server is asked at each open, and every so often while a video is being prepared there; a video
// moving along is told by the main process and asks our server nothing. A row whose spoken version is made offers Leave
// it as a voicemail, where our server offers voicemails; the videophone number is kept in the settings.
// Each row says what its link has (Message mix); one without video has no video line, and one whose spoken version is
// made offers Save audio file, and on a Mac Share audio file (linkAudio.ts).
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { partsOfLink, strings, type Videophone } from "@signtype/core";
import { Icon, VoicemailCard } from "@signtype/core/ui";
import type { VideoLinkView } from "../../main/videoLinks";
import { Ask, Group, SECONDARY, Status } from "./parts";
import { leaveVoicemail } from "./voicemail";

const t = strings.video;
const s = strings.settings.invitation;
/** A small text button with its icon beside it, as the history's. */
const SMALL = "st-button st-quiet inline-flex min-h-9 items-center gap-1.5 rounded-[9px] px-2.5 text-[0.8125rem] font-semibold text-white/92";
/** While a video is being prepared at the video host, the list is asked for again this often (our server allows 240 an hour). */
const PREPARING_MS = 20_000;

type List = { items: VideoLinkView[]; loaded: boolean };

/** "Dec 17, 3:00 PM" in the reader's own time. */
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** What a link's video is doing: on its way from here, or as our server last said. A link without text never says its English is on its page. */
function stateLine(item: VideoLinkView): string {
  const up = item.upload;
  const noText = item.text === false;
  if (up?.status === "sending") return t.sending(up.percent);
  if (up?.status === "retrying") return t.retrying;
  if (up?.status === "failed") return noText ? t.failedNoText : t.failed;
  if (up?.status === "done" && item.state === "waiting") return t.sent;
  return { ...t.state, ...(noText ? t.stateNoText : {}) }[item.state];
}

export function VideoMessages({ videophone, onVideophone }: { videophone: Videophone; onVideophone(v: Videophone): void }) {
  const api = window.stt.settingsPage;
  const [list, setList] = useState<List | null>(null);
  /** What the last delete did, said under the list once its row has gone. */
  const [said, setSaid] = useState<string | null>(null);
  const load = useCallback(
    (fresh: boolean) =>
      api.videoLinks(fresh).then(
        (l) => setList(l),
        () => setList((l) => ({ items: l?.items ?? [], loaded: false })),
      ),
    [api],
  );
  useEffect(() => {
    void load(true);
    return api.onVideoLinks((fresh) => void load(fresh));
  }, [api, load]);
  // A video being prepared at the host: our server is asked again every so often, while this window shows.
  const preparing = list?.items.some((i) => i.state === "waiting" && (i.upload === null || i.upload.status === "done")) ?? false;
  useEffect(() => {
    if (!preparing) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load(true);
    }, PREPARING_MS);
    return () => clearInterval(timer);
  }, [preparing, load]);

  return (
    <Group title={t.listTitle} line={s.videosLine}>
      <div className="flex flex-col gap-3" data-video-links={list === null ? "loading" : list.loaded ? "loaded" : "not-loaded"}>
        {list === null ? <Status>{s.videosLoading}</Status> : null}
        {list?.loaded === false ? (
          <div className="flex flex-col gap-2">
            <Status icon="alert">{s.videosNotLoaded}</Status>
            <button type="button" className={`${SECONDARY} w-fit`} onClick={() => void load(true)}>
              <Icon name="again" />
              <span>{strings.errors.tryAgain}</span>
            </button>
          </div>
        ) : null}
        {list?.loaded && list.items.length === 0 && !said ? <p className="text-[0.84375rem] text-white/78">{s.videosNone}</p> : null}
        {list && list.items.length > 0 ? (
          <ul aria-label={t.listTitle} className="flex flex-col gap-2">
            {list.items.map((item) => (
              <Row key={item.id} item={item} onGone={(words) => setSaid(words)} videophone={videophone} onVideophone={onVideophone} />
            ))}
          </ul>
        ) : null}
        <Status icon="check" tone="strong">
          {said}
        </Status>
      </div>
    </Group>
  );
}

function Row({ item, onGone, videophone, onVideophone }: { item: VideoLinkView; onGone(words: string): void; videophone: Videophone; onVideophone(v: Videophone): void }) {
  const api = window.stt.settingsPage;
  const startId = useId();
  const [step, setStep] = useState<"idle" | "confirm" | "deleting" | "failed">("idle");
  const [copied, setCopied] = useState<boolean | null>(null);
  const [fileSaid, setFileSaid] = useState<string | null>(null);
  const video = item.video !== false;
  const parts = partsOfLink(item);
  const audioFile = (action: "save" | "share") => {
    setFileSaid(null);
    setCopied(null);
    const done = action === "save" ? api.videoLinkAudio(item.id, "save") : api.videoLinkAudio(item.id, "share");
    void done.then(
      (r) => setFileSaid(r === "saved" ? strings.mix.saved : r === "failed" ? (action === "save" ? strings.mix.notSaved : strings.mix.notShared) : null),
      () => setFileSaid(action === "save" ? strings.mix.notSaved : strings.mix.notShared),
    );
  };
  const deleteButton = useRef<HTMLButtonElement>(null);
  const kept = useRef(false);
  // Keep it gives the keyboard back to Delete this link.
  useEffect(() => {
    if (step === "idle" && kept.current) {
      kept.current = false;
      deleteButton.current?.focus();
    }
  }, [step]);
  const remove = async () => {
    setStep("deleting");
    const result = await api.videoLinkRemove(item.id).catch(() => "failed" as const);
    if (result === "failed") return setStep("failed");
    onGone(result === "deleted" ? (video ? t.deleted : t.deletedNoVideo) : video ? t.deletedPending : t.deletedPendingNoVideo);
  };
  const up = item.upload;
  return (
    <li className="flex flex-col gap-2 rounded-[12px] bg-white/5 px-3.5 py-3" data-video-link={item.id}>
      <div className="flex flex-col gap-0.5">
        <p id={startId} lang="en" className="break-words text-[0.90625rem] font-medium leading-normal">
          {item.start}
        </p>
        <p className="text-[0.78125rem] text-white/70">{t.made(when(item.createdAt))}</p>
      </div>
      {parts.length ? (
        <p className="text-[0.8125rem] leading-snug text-white/84" data-parts={parts.join(" ")}>
          {strings.mix.parts(parts.map((p) => strings.mix.names[p]))}
        </p>
      ) : null}
      {video ? (
        <p className="text-[0.8125rem] leading-snug text-white/92" data-video-state="">
          {stateLine(item)}
        </p>
      ) : null}
      {item.spoken ? (
        <p className="flex items-center gap-1.5 text-[0.8125rem] leading-snug text-white/92" data-spoken-state={item.spoken}>
          <Icon name={item.spoken === "added" ? "check" : item.spoken === "making" ? "wave" : "alert"} size={16} />
          <span>{strings.spoken.state[item.spoken]}</span>
        </p>
      ) : null}
      {up && (up.status === "sending" || up.status === "retrying") ? (
        <div
          role="progressbar"
          aria-label={t.sending(up.percent)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={up.percent}
          className="h-1.5 w-full overflow-hidden rounded-full bg-white/12"
        >
          <div className="h-full rounded-full bg-white/80 transition-[width] duration-300" style={{ width: `${up.percent}%` }} />
        </div>
      ) : null}
      <input
        readOnly
        value={item.url}
        aria-label={video ? t.link : t.linkNoVideo}
        aria-describedby={startId}
        onFocus={(e) => e.currentTarget.select()}
        className="st-set-field min-h-9 w-full min-w-0 px-3 text-[0.8125rem]"
      />
      <div className="flex flex-wrap items-center gap-1">
        {up?.status === "failed" ? (
          <button type="button" className={SECONDARY} aria-describedby={startId} onClick={() => void api.videoLinkRetry(item.id)}>
            <Icon name="again" />
            <span>{t.sendAgain}</span>
          </button>
        ) : null}
        {item.canAddSpoken ? (
          <button type="button" className={SECONDARY} aria-describedby={startId} onClick={() => void api.videoLinkSpoken(item.id)}>
            <Icon name="wave" />
            <span>{strings.spoken.state.retry}</span>
          </button>
        ) : null}
        <button type="button" className={SMALL} aria-describedby={startId} onClick={() => {
            setFileSaid(null);
            void api.videoLinkCopy(item.id).then(setCopied, () => setCopied(false));
          }}>
          <Icon name="copy" size={16} />
          <span>{t.copy}</span>
        </button>
        <button type="button" className={SMALL} aria-describedby={startId} onClick={() => void api.videoLinkOpen(item.id)}>
          <Icon name="link" size={16} />
          <span>{t.open}</span>
        </button>
        {item.canSave ? (
          <button type="button" className={SMALL} aria-describedby={startId} onClick={() => audioFile("save")}>
            <Icon name="save" size={16} />
            <span>{strings.mix.save}</span>
          </button>
        ) : null}
        {item.canSave && window.stt.linkAudio.canShare ? (
          <button type="button" className={SMALL} aria-describedby={startId} onClick={() => audioFile("share")}>
            <Icon name="share" size={16} />
            <span>{strings.mix.share}</span>
          </button>
        ) : null}
        {step === "confirm" ? null : (
          <button
            ref={deleteButton}
            type="button"
            className={SMALL}
            aria-describedby={startId}
            disabled={step === "deleting"}
            onClick={() => setStep("confirm")}
          >
            <Icon name="trash" size={16} />
            <span>{step === "deleting" ? t.deleting : t.delete}</span>
          </button>
        )}
        <span role="status" className="px-2 text-[0.78125rem] font-semibold text-white/88 empty:hidden">
          {fileSaid ?? (copied === true ? t.copied : copied === false ? t.notCopied : "")}
        </span>
      </div>
      {step === "confirm" ? (
        <Ask
          question={video ? t.confirm : t.confirmNoVideo}
          yes={t.confirmYes}
          no={t.keep}
          onNo={() => {
            kept.current = true;
            setStep("idle");
          }}
          onYes={() => void remove()}
        />
      ) : null}
      {step === "failed" ? (
        <p role="alert" className="text-[0.78125rem] font-semibold text-white/92">
          {t.deleteFailed}
        </p>
      ) : null}
      {/* A voicemail of its spoken version: only where the main process says it can work (videoLinks.ts). */}
      {item.canVoicemail && item.english ? (
        <VoicemailCard
          english={item.english}
          leave={(input) => leaveVoicemail((request) => api.videoLinkVoicemail(request), item.id, input)}
          status={(voicemailId) => api.videoLinkVoicemailStatus(item.id, voicemailId).catch(() => null)}
          videophone={videophone}
          onVideophone={onVideophone}
        />
      ) : null}
    </li>
  );
}
