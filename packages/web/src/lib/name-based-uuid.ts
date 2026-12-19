// ---------------------------------------------------------------------------
// A name-based UUID (RFC 9562, section 5.5, version 5): the SHA-1 of a
// namespace UUID followed by a name in UTF-8, its first sixteen bytes, with
// the version and variant set. The same namespace and name give the same UUID
// in every browser and every build, at once and without a request: the API's
// stock import makes the catalogue's ids so (packages/api import-venue-stock
// deterministicUuid), and the cases hold both to the same values.
//
// SHA-1 is used here for spread, not secrecy: anyone who knows the namespace
// and the name can make the UUID, and that is the point of it.
// ---------------------------------------------------------------------------

/** SHA-1 (FIPS 180-4) of these bytes: twenty bytes. */
function sha1(message: Uint8Array): Uint8Array {
  const blocks = Math.ceil((message.length + 9) / 64);
  const padded = new Uint8Array(blocks * 64);
  padded.set(message);
  padded[message.length] = 0x80;
  const view = new DataView(padded.buffer);
  const bits = message.length * 8;
  view.setUint32(padded.length - 8, Math.floor(bits / 0x1_0000_0000));
  view.setUint32(padded.length - 4, bits >>> 0);
  const state = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
  const words = new Uint32Array(80);
  for (let block = 0; block < padded.length; block += 64) {
    for (let t = 0; t < 16; t += 1) words[t] = view.getUint32(block + t * 4);
    for (let t = 16; t < 80; t += 1) {
      const mixed = (words[t - 3] ?? 0) ^ (words[t - 8] ?? 0) ^ (words[t - 14] ?? 0) ^ (words[t - 16] ?? 0);
      words[t] = (mixed << 1) | (mixed >>> 31);
    }
    let [a, b, c, d, e] = state as [number, number, number, number, number];
    for (let t = 0; t < 80; t += 1) {
      const f = t < 20 ? (b & c) | (~b & d) : t < 40 ? b ^ c ^ d : t < 60 ? (b & c) | (b & d) | (c & d) : b ^ c ^ d;
      const k = t < 20 ? 0x5a827999 : t < 40 ? 0x6ed9eba1 : t < 60 ? 0x8f1bbcdc : 0xca62c1d6;
      const next = (((a << 5) | (a >>> 27)) + f + e + k + (words[t] ?? 0)) >>> 0;
      e = d;
      d = c;
      c = ((b << 30) | (b >>> 2)) >>> 0;
      b = a;
      a = next;
    }
    state[0] = ((state[0] ?? 0) + a) >>> 0;
    state[1] = ((state[1] ?? 0) + b) >>> 0;
    state[2] = ((state[2] ?? 0) + c) >>> 0;
    state[3] = ((state[3] ?? 0) + d) >>> 0;
    state[4] = ((state[4] ?? 0) + e) >>> 0;
  }
  const digest = new Uint8Array(20);
  const out = new DataView(digest.buffer);
  state.forEach((word, index) => { out.setUint32(index * 4, word); });
  return digest;
}

/** The version 5 UUID of this name in this namespace, in small letters. */
export function nameBasedUuid(namespace: string, name: string): string {
  const space = namespace.replaceAll("-", "").toLowerCase();
  const named = new TextEncoder().encode(name);
  const input = new Uint8Array(16 + named.length);
  for (let index = 0; index < 16; index += 1) input[index] = Number.parseInt(space.slice(index * 2, index * 2 + 2), 16);
  input.set(named, 16);
  const bytes = sha1(input).slice(0, 16);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x50;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)].join("-");
}
