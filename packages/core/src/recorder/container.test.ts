import { expect, test } from "vitest";
import { concat, mp4Header, mp4Media, webmCluster, webmHeader } from "../../test/fixtures/containers";
import { holdsMedia } from "./container";

test("an MP4 with only its header holds no media; with a fragment it does", () => {
  expect(holdsMedia(mp4Header(), "mp4")).toBe(false);
  expect(holdsMedia(concat(mp4Header(), mp4Media(5000)), "mp4")).toBe(true);
});

test("an MP4 cut off inside the mdat's own header holds no media", () => {
  const whole = concat(mp4Header(), mp4Media(5000));
  expect(holdsMedia(whole.subarray(0, 731 + 100 + 8), "mp4")).toBe(false);
  expect(holdsMedia(whole.subarray(0, 731 + 100 + 9), "mp4")).toBe(true);
});

test("a WebM with only its header holds no media; with a cluster holding a block it does", () => {
  expect(holdsMedia(webmHeader(), "webm")).toBe(false);
  expect(holdsMedia(concat(webmHeader(), webmCluster(2000)), "webm")).toBe(true);
});

test("a WebM cluster with no block yet holds no media", () => {
  const cluster = webmCluster(2000);
  expect(holdsMedia(concat(webmHeader(), cluster.subarray(0, 15)), "webm")).toBe(false);
});

test("nothing, or bytes of the other kind, hold no media", () => {
  expect(holdsMedia(new Uint8Array(), "mp4")).toBe(false);
  expect(holdsMedia(new Uint8Array(), "webm")).toBe(false);
  expect(holdsMedia(new Uint8Array(4000), "mp4")).toBe(false);
  expect(holdsMedia(concat(webmHeader(), webmCluster(2000)), "mp4")).toBe(false);
  expect(holdsMedia(concat(mp4Header(), mp4Media(5000)), "webm")).toBe(false);
});
