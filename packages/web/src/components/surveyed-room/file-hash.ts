// ---------------------------------------------------------------------------
// A file's SHA-256, where this page can work one out; and what is told of a
// file that is not the recorded one
//
// A surveyed room's record lists every file's size and SHA-256. The reader
// holds what it fetches to both: the reliefs and the things' meshes as the
// room loads (use-surveyed-room.ts), the pictures as each arrives
// (photo-loader.ts). A file a browser kept from another build of the set is
// then refused, and never paired with this record.
//
// SubtleCrypto exists only in a secure context (https, or localhost). A
// development server reached by another name over plain http has none, and a
// file is then held to its size alone. Production is served over https.
//
// A refusal is the reader working, and it is also a fault somewhere else: the
// file served is not the one the record was published with. The planner
// draws the room without it (a picture) or plain (a relief, a mesh) and says
// so in its caption, which tells nobody who could mend it. So each refusal is
// also reported (reportRefusedFile), once per address per page. A relief or a
// mesh that fails stops the rest of its room's load, so of two wrong files in
// one load only the first to be refused is reported.
// ---------------------------------------------------------------------------

import { reportFailure } from "../../observability/failure-reports.js";

/** This page's SubtleCrypto, which only a secure context is given. */
function subtleCrypto(): SubtleCrypto | undefined {
  return (globalThis as { readonly crypto?: { readonly subtle?: SubtleCrypto } }).crypto?.subtle;
}

/** Whether this page can work a SHA-256 out: a caller that would have to read a file's bytes for it asks first. */
export function canHash(): boolean {
  return subtleCrypto() !== undefined;
}

/** A file's SHA-256 in lower-case hex, or null where this page cannot work one out: it has no SubtleCrypto. */
export async function sha256Hex(bytes: ArrayBuffer): Promise<string | null> {
  const subtle = subtleCrypto();
  if (subtle === undefined) return null;
  const digest = new Uint8Array(await subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** A file that was served for a surveyed room and is not the one the room's record lists. */
export interface RefusedFile {
  /** The file's name in its record. */
  readonly file: string;
  /** The address it was asked at, which says the folder and the revision asked for. */
  readonly url: string;
  /** Which of the two it is not: the size the record lists, or the SHA-256. */
  readonly reason: "size" | "hash";
  /** What the served file has: its size in bytes, or its SHA-256. */
  readonly found: number | string;
  /** What the record lists in its place. */
  readonly listed: number | string;
}

/**
 * Reports a refused file (observability/failure-reports.ts), once per address per page: its name, which of the
 * two it failed, both values, and the address asked. All of it is the published set's own; nothing of the
 * person at the page. The address tells a page that still lists an older revision (a tab left open across a
 * deploy, sent a newer file) from a fault of the deploy itself.
 *
 * Only a refusal is reported. A file that could not be fetched is not one (on a phone that is the network, and
 * it would bury these), and neither is one the server answers with an error status.
 */
export function reportRefusedFile(refused: RefusedFile): void {
  const { file, url, reason, found, listed } = refused;
  reportFailure("survey-file-refused", { file, reason, found, listed, asked: url }, url);
}
