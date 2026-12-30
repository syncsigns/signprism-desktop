// What the page may ask Chromium for: the camera, for the app's own page, and nothing else. Never the microphone, not
// even beside the camera. The same rule answers a request and a check, so they never disagree.

export function allowsRequest(
  permission: string,
  details: { mediaTypes?: readonly string[]; requestingUrl?: string },
  isOurs: (url: string) => boolean,
): boolean {
  if (permission !== "media" || !isOurs(details.requestingUrl ?? "")) return false;
  const types = details.mediaTypes ?? [];
  return types.length > 0 && types.every((t) => t === "video");
}

export function allowsCheck(
  permission: string,
  details: { mediaType?: string; requestingUrl?: string },
  isOurs: (url: string) => boolean,
): boolean {
  return permission === "media" && details.mediaType === "video" && isOurs(details.requestingUrl ?? "");
}
