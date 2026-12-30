// Where the desktop app's signed clips come from: the main process asks our site (with the invitation's token and no key or cookie) and
// hands the file over. A page of the app may not reach any site itself.
import type { ClipSource } from "@signtype/core";

export const clipSource: ClipSource = async (id) => {
  try {
    const file = await window.stt.clip(id);
    return file ? new Blob([file], { type: "video/mp4" }) : null;
  } catch {
    return null;
  }
};
