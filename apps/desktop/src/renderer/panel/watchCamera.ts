// The camera's real state, for the tray's line and icon: on when a stream opens, off when every one of its tracks
// has stopped (the panel stops them when it closes) or ended on its own (unplugged, taken by the system).
export function watchedCamera(open: () => Promise<MediaStream>, tell: (on: boolean) => void): () => Promise<MediaStream> {
  return async () => {
    const stream = await open();
    const tracks = stream.getTracks();
    let told = false;
    const check = () => {
      if (told || !tracks.every((t) => t.readyState === "ended")) return;
      told = true;
      tell(false);
    };
    for (const t of tracks) {
      const stop = t.stop.bind(t);
      t.stop = () => {
        stop();
        check();
      };
      t.addEventListener("ended", check);
    }
    tell(true);
    return stream;
  };
}
