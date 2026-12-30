// Made-up recordings with the structure Chromium's MediaRecorder writes, for the recorder's tests. Only the parts
// that tell header from media are real; the rest is zeros.

function box(type: string, size: number): Uint8Array {
  const out = new Uint8Array(size);
  new DataView(out.buffer).setUint32(0, size);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  return out;
}

export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** An MP4's header: ftyp and moov, 731 bytes as Chromium hands it over. No picture. */
export const mp4Header = (): Uint8Array => concat(box("ftyp", 24), box("moov", 707));

/** A fragment of MP4 media, `size` bytes: moof, then mdat with the frames. */
export const mp4Media = (size: number): Uint8Array => concat(box("moof", 100), box("mdat", Math.max(size - 100, 9)));

/** An EBML size of 8 bytes; `null` writes "unknown", as Chromium does for the segment and its clusters. */
function ebmlSize(size: number | null): Uint8Array {
  const out = new Uint8Array(8);
  if (size === null) out.fill(0xff);
  else new DataView(out.buffer).setBigUint64(0, BigInt(size));
  out[0] = size === null ? 0x01 : out[0]! | 0x01;
  return out;
}

/** A WebM's header: EBML with DocType webm, and the start of the segment. No picture. */
export const webmHeader = (): Uint8Array =>
  concat(Uint8Array.of(0x1a, 0x45, 0xdf, 0xa3, 0x87, 0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d), Uint8Array.of(0x18, 0x53, 0x80, 0x67), ebmlSize(null));

/** A WebM cluster of `size` bytes, holding one SimpleBlock. */
export function webmCluster(size: number): Uint8Array {
  const block = Math.max(size - 26, 1);
  return concat(
    Uint8Array.of(0x1f, 0x43, 0xb6, 0x75), ebmlSize(null), // Cluster, unknown size
    Uint8Array.of(0xe7, 0x81, 0x00), // Timecode 0
    Uint8Array.of(0xa3), ebmlSize(block), new Uint8Array(block), // SimpleBlock
  );
}
