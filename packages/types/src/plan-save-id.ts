import { stableCanonicalJson } from "./canonical-layout-snapshot.js";
import type { PlanWithheldSection } from "./plan-envelope.js";

// ---------------------------------------------------------------------------
// The save id (T-926): one id for one attempt to save, worked out the same way
// in a browser and on the server, so a save sent twice is known as one.
//
// The id is name-based (version 5 of RFC 9562), the method the catalogue's ids
// were made by. That method hashes with SHA-1, which a browser offers only as
// a promise, and a save id is needed at once: so the hash is written out here.
// It names a save. It keeps nothing secret.
//
// Nothing here may change what it answers for inputs it has answered before:
// a save sent before the change would no longer be known as itself. The values
// in __tests__/plan-vectors/save-id.json hold it to that.
// ---------------------------------------------------------------------------

/** Made once from the catalogue's namespace 43033bd6-17fd-599e-b305-0bd60dec57f0 and the name "plan-save-id.v1", then written here as a literal. A test makes it again. */
export const PLAN_SAVE_ID_NAMESPACE: string = "133e2dbe-73c4-574c-a0f0-acb36d6d58a4";
export interface PlanSaveIdInput { readonly planId: string; readonly expectedRevision: number; readonly digest: string; readonly withheld: readonly PlanWithheldSection[] }

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
/** An id of version 4 or 5, in the layout of RFC 9562, in small letters. */
const SAVE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-([45])[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

/** A text as UTF-8. Half of a pair with no other half is written as the replacement character, as every standard encoder writes it. */
function utf8(text: string): number[] {
  const bytes: number[] = [];
  for (let index = 0; index < text.length; index += 1) {
    let point = text.charCodeAt(index);
    if (point >= 0xd800 && point <= 0xdbff) {
      const next = index + 1 < text.length ? text.charCodeAt(index + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        point = 0x10000 + ((point - 0xd800) << 10) + (next - 0xdc00);
        index += 1;
      } else {
        point = 0xfffd;
      }
    } else if (point >= 0xdc00 && point <= 0xdfff) {
      point = 0xfffd;
    }
    if (point <= 0x7f) bytes.push(point);
    else if (point <= 0x7ff) bytes.push(0xc0 | (point >> 6), 0x80 | (point & 0x3f));
    else if (point <= 0xffff) bytes.push(0xe0 | (point >> 12), 0x80 | ((point >> 6) & 0x3f), 0x80 | (point & 0x3f));
    else bytes.push(0xf0 | (point >> 18), 0x80 | ((point >> 12) & 0x3f), 0x80 | ((point >> 6) & 0x3f), 0x80 | (point & 0x3f));
  }
  return bytes;
}

const rotateLeft = (value: number, bits: number): number => (value << bits) | (value >>> (32 - bits));

/** SHA-1 (FIPS 180-4) of some bytes, as its five words. */
function sha1(bytes: readonly number[]): readonly [number, number, number, number, number] {
  const padded = new Uint8Array((Math.floor((bytes.length + 8) / 64) + 1) * 64);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(bytes.length / 0x20000000));
  view.setUint32(padded.length - 4, (bytes.length * 8) >>> 0);

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;
  const words = new Int32Array(80);
  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let index = 0; index < 16; index += 1) words[index] = view.getInt32(offset + index * 4);
    for (let index = 16; index < 80; index += 1) {
      words[index] = rotateLeft((words[index - 3] ?? 0) ^ (words[index - 8] ?? 0) ^ (words[index - 14] ?? 0) ^ (words[index - 16] ?? 0), 1);
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    for (let index = 0; index < 80; index += 1) {
      let mixed: number;
      let constant: number;
      if (index < 20) {
        mixed = (b & c) | (~b & d);
        constant = 0x5a827999;
      } else if (index < 40) {
        mixed = b ^ c ^ d;
        constant = 0x6ed9eba1;
      } else if (index < 60) {
        mixed = (b & c) | (b & d) | (c & d);
        constant = 0x8f1bbcdc;
      } else {
        mixed = b ^ c ^ d;
        constant = 0xca62c1d6;
      }
      const next = (rotateLeft(a, 5) + mixed + e + constant + (words[index] ?? 0)) | 0;
      e = d;
      d = c;
      c = rotateLeft(b, 30);
      b = a;
      a = next;
    }
    h0 = (h0 + a) | 0;
    h1 = (h1 + b) | 0;
    h2 = (h2 + c) | 0;
    h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0;
  }
  return [h0, h1, h2, h3, h4];
}

const hex = (word: number): string => (word >>> 0).toString(16).padStart(8, "0");

/**
 * The name-based (version 5) id of a name in a namespace, as RFC 9562 (5.5) gives it: the catalogue's method.
 * Pure and synchronous. Throws for a namespace that is not an id written in small letters.
 */
export function planNameBasedId(namespace: string, name: string): string {
  if (!ID.test(namespace)) throw new RangeError("planNameBasedId: the namespace is not an id");
  const bytes: number[] = [];
  const digits = namespace.replaceAll("-", "");
  for (let index = 0; index < 32; index += 2) bytes.push(Number.parseInt(digits.slice(index, index + 2), 16));
  for (const byte of utf8(name)) bytes.push(byte);
  const [first, second, third, fourth] = sha1(bytes);
  // The first sixteen bytes of the hash, with the version in the seventh and the variant in the ninth.
  const text = hex(first) + hex((second & 0xffff0fff) | 0x00005000) + hex((third & 0x3fffffff) | 0x80000000) + hex(fourth);
  return `${text.slice(0, 8)}-${text.slice(8, 12)}-${text.slice(12, 16)}-${text.slice(16, 20)}-${text.slice(20)}`;
}

/** What a save's id is the id of: the house canonical JSON of the four things that make it this save. */
function saveName(input: PlanSaveIdInput): string {
  const withheld = [...new Set(input.withheld)].sort();
  return stableCanonicalJson({ digest: input.digest, plan: input.planId.toLowerCase(), revision: input.expectedRevision, withheld });
}

/**
 * A name-based (version 5) id of the house canonical JSON of { digest, plan, revision, withheld }, withheld sorted and each name once.
 * Pure and synchronous, in a browser and on the server. The plan's id is read in small letters, as the documents write it.
 * Throws for a revision that is not a whole number a device counts exactly: such a number is written differently from one language to the next.
 */
export function planSaveId(input: PlanSaveIdInput): string {
  if (!Number.isSafeInteger(input.expectedRevision)) throw new RangeError("planSaveId: the revision is not a whole number");
  return planNameBasedId(PLAN_SAVE_ID_NAMESPACE, saveName(input));
}

/** "worked-out" for a version 5 id, "random" for version 4, null for anything else. An id is written in small letters. */
export function planSaveIdKind(id: string): "worked-out" | "random" | null {
  const version = SAVE_ID.exec(id)?.[1];
  if (version === "5") return "worked-out";
  return version === "4" ? "random" : null;
}

/**
 * The rule behind 400 DIGEST_MISMATCH for the id. A document that carries a note, from a copy read without notes, is saved
 * under a random id and no other: an id worked out from a note would let whoever holds the plan's link try notes until one
 * gives that id, and ask by it whether they were right. Every other save's id is planSaveId(input).
 */
export function planSaveIdStands(id: string, input: PlanSaveIdInput, documentCarriesNote: boolean): boolean {
  const hiddenNote = documentCarriesNote && input.withheld.includes("notes");
  if (hiddenNote) return planSaveIdKind(id) === "random";
  return Number.isSafeInteger(input.expectedRevision) && id === planSaveId(input);
}
