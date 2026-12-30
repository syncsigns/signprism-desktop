// The worker that encodes the delay line's held frames as JPEG. Chromium's canvas toBlob, and an OffscreenCanvas's
// convertToBlob on the page, wait for the page to be idle: on our hosted page, busy with a recorder and a main thread
// in use, they stalled up to 2.4 s (fix round 1). In a worker, convertToBlob does not wait.
//
// It is plain JavaScript, for an app to serve from its own origin (a page's worker-src 'self' allows it; a blob: or
// data: worker would need the policy loosened). The page sends { id: 0 } and is told { id: 0, ready } once the worker
// has made one small JPEG of its own (an OffscreenCanvas that exists but cannot encode is not ready); then
// { id, bitmap, quality } for each picture (the ImageBitmap transferred), and gets { id, blob } back. When a picture
// could not be encoded, blob is null and the picture comes back with it, still open, so the page can encode it
// itself. Answers carry their ids: a slow one holds up no other.

export const FRAME_ENCODER_SOURCE = `"use strict";
let canvas = null;
let context = null;
self.onmessage = (event) => {
  const data = event.data || {};
  const id = data.id;
  if (id === 0) {
    let probe;
    try {
      const test = new OffscreenCanvas(16, 16);
      const testContext = test.getContext("2d");
      testContext.fillStyle = "#808080";
      testContext.fillRect(0, 0, 16, 16);
      probe = test.convertToBlob({ type: "image/jpeg", quality: 0.85 });
    } catch (error) {
      probe = Promise.resolve(null);
    }
    const isJpeg = (blob) => Boolean(blob) && blob.type === "image/jpeg" && blob.size > 0;
    probe.then((blob) => self.postMessage({ id: 0, ready: isJpeg(blob) }), () => self.postMessage({ id: 0, ready: false }));
    return;
  }
  const bitmap = data.bitmap;
  // The picture is kept open until its JPEG is made: if that fails, it goes back to the page.
  const failed = () => {
    if (bitmap && typeof bitmap.close === "function") self.postMessage({ id, blob: null, bitmap }, [bitmap]);
    else self.postMessage({ id, blob: null });
  };
  let encoded;
  try {
    if (!canvas || canvas.width !== bitmap.width || canvas.height !== bitmap.height) {
      canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      context = canvas.getContext("2d");
    }
    context.drawImage(bitmap, 0, 0);
    encoded = canvas.convertToBlob({ type: "image/jpeg", quality: data.quality });
  } catch (error) {
    encoded = Promise.reject(error);
  }
  encoded.then(
    (blob) => {
      if (!blob) return failed();
      bitmap.close();
      self.postMessage({ id, blob });
    },
    failed,
  );
};
`;
