// Whether a recording's bytes hold any picture, or only a header. Read from the file's own structure: a recording
// cut short can be large and hold no frame, and a small one can hold several.

/** MP4: an mdat box with at least one byte in it, among the top-level boxes. */
function mp4HoldsMedia(b: Uint8Array): boolean {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let at = 0;
  while (at + 8 <= b.length) {
    let size = view.getUint32(at);
    let header = 8;
    if (size === 1) {
      if (at + 16 > b.length) return false;
      size = Number(view.getBigUint64(at + 8));
      header = 16;
    } else if (size === 0) {
      size = b.length - at; // to the end of the file
    }
    const type = String.fromCharCode(b[at + 4]!, b[at + 5]!, b[at + 6]!, b[at + 7]!);
    if (type === "mdat") return size > header && b.length > at + header;
    if (size < header) return false;
    at += size;
  }
  return false;
}

/** An EBML variable-length number at `at`: its length in bytes and its value (null for "unknown"). */
function vint(b: Uint8Array, at: number): { length: number; value: number | null } | null {
  const first = b[at];
  if (first === undefined || first === 0) return null;
  const length = Math.clz32(first) - 23; // leading zeros within the byte, plus one
  if (at + length > b.length) return null;
  let value = first & (0xff >> length);
  let allOnes = value === 0xff >> length;
  for (let i = 1; i < length; i++) {
    value = value * 256 + b[at + i]!;
    if (b[at + i] !== 0xff) allOnes = false;
  }
  return { length, value: allOnes ? null : value };
}

const CLUSTER = [0x1f, 0x43, 0xb6, 0x75];
const SIMPLE_BLOCK = 0xa3;
const BLOCK_GROUP = 0xa0;

/** WebM: a Cluster with a SimpleBlock or BlockGroup in it that has at least one byte. */
function webmHoldsMedia(b: Uint8Array): boolean {
  if (b[0] !== 0x1a || b[1] !== 0x45 || b[2] !== 0xdf || b[3] !== 0xa3) return false;
  for (let at = 4; at + 4 <= b.length; at++) {
    if (b[at] !== CLUSTER[0] || b[at + 1] !== CLUSTER[1] || b[at + 2] !== CLUSTER[2] || b[at + 3] !== CLUSTER[3]) continue;
    const clusterSize = vint(b, at + 4);
    if (!clusterSize) return false;
    let child = at + 4 + clusterSize.length;
    while (child < b.length) {
      const id = b[child]!;
      const idLength = Math.clz32(id) - 23;
      if (idLength < 1 || idLength > 4) break;
      const size = vint(b, child + idLength);
      if (!size || size.value === null) break;
      const body = child + idLength + size.length;
      if ((id === SIMPLE_BLOCK || id === BLOCK_GROUP) && size.value > 0 && b.length > body) return true;
      child = body + size.value;
    }
  }
  return false;
}

export function holdsMedia(bytes: Uint8Array, extension: "mp4" | "webm"): boolean {
  return extension === "mp4" ? mp4HoldsMedia(bytes) : webmHoldsMedia(bytes);
}
