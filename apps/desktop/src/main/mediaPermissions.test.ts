import { describe, expect, test } from "vitest";
import { allowsCheck, allowsRequest } from "./mediaPermissions";

const ours = (url: string) => url.startsWith("app://panel/");
const page = "app://panel/panel/index.html";

describe("allowsRequest", () => {
  test("the app's own page may have the camera", () => {
    expect(allowsRequest("media", { mediaTypes: ["video"], requestingUrl: page }, ours)).toBe(true);
  });

  test("never the microphone, not even with the camera", () => {
    expect(allowsRequest("media", { mediaTypes: ["audio"], requestingUrl: page }, ours)).toBe(false);
    expect(allowsRequest("media", { mediaTypes: ["video", "audio"], requestingUrl: page }, ours)).toBe(false);
    expect(allowsRequest("media", { mediaTypes: [], requestingUrl: page }, ours)).toBe(false);
    expect(allowsRequest("media", { requestingUrl: page }, ours)).toBe(false);
  });

  test("no other page, and nothing else at all", () => {
    expect(allowsRequest("media", { mediaTypes: ["video"], requestingUrl: "https://example.com/" }, ours)).toBe(false);
    for (const permission of ["geolocation", "notifications", "clipboard-read", "display-capture", "midi", "openExternal"]) {
      expect(allowsRequest(permission, { requestingUrl: page }, ours), permission).toBe(false);
    }
  });
});

describe("allowsCheck", () => {
  test("only a camera check from the app's own page", () => {
    expect(allowsCheck("media", { mediaType: "video", requestingUrl: page }, ours)).toBe(true);
    expect(allowsCheck("media", { mediaType: "audio", requestingUrl: page }, ours)).toBe(false);
    expect(allowsCheck("media", { mediaType: "unknown", requestingUrl: page }, ours)).toBe(false);
    expect(allowsCheck("media", { mediaType: "video", requestingUrl: "https://example.com/" }, ours)).toBe(false);
    expect(allowsCheck("notifications", { requestingUrl: page }, ours)).toBe(false);
  });
});
