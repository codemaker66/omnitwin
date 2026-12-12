// ---------------------------------------------------------------------------
// One photograph of a surveyed room: fetched, held to its record, decoded
//
// A room's photographs, and the pictures its things wear, are published beside
// its record, which lists every file's size and SHA-256. The record's revision,
// and the reliefs and the meshes by their size and their SHA-256, are held when
// the room loads (use-surveyed-room.ts). A picture is held here, before it is
// decoded: to its size, and then to its SHA-256.
//
// Why it matters: a set's files change in place when the set is built again,
// and every file is asked for under the registry's revision. A page that still
// lists the older revision (a tab left open across a deploy) can hold the
// older record and an older mesh in its cache and be sent the newer picture,
// whose texture pages may lie elsewhere: the mesh would be drawn in the wrong
// colours. A picture that is not the one its record lists is therefore
// refused, as one that could not be fetched is: its surface, or its thing,
// stays in the plain tone, and the planner says so until the page is loaded
// again. A refusal is also reported, once per picture's address per page
// (file-hash.ts): the planner's words reach only the person at the page, and
// the fault is a deploy's or a cache's.
//
// The size is always held. The SHA-256 is held wherever the page can work one
// out (file-hash.ts): SubtleCrypto exists only in a secure context (https, or
// localhost), so a development server reached by another name over plain http
// holds a picture to its size alone. Production is served over https.
//
// It decodes as three's ImageBitmapLoader does, which it stands in for (that
// loader hands the bytes it fetches to nobody): the body as a blob, through
// createImageBitmap, off the main thread, with the caller's options and no
// colour space conversion.
// ---------------------------------------------------------------------------

import { canHash, reportRefusedFile, sha256Hex } from "./file-hash.js";

/** A photograph to fetch: where it is, and what its record says of it. */
export interface PhotographRequest {
  /** The file's name in its record. */
  readonly file: string;
  readonly url: string;
  /** The size the record lists for the file, in bytes; null where it lists none. */
  readonly bytes: number | null;
  /** The SHA-256 the record lists for the file, in lower-case hex; null where it lists none. */
  readonly sha256: string | null;
}

export class PhotographLoader {
  private readonly options: ImageBitmapOptions;
  private controller = new AbortController();

  /** `options`: how every photograph is decoded (its orientation, its alpha). */
  constructor(options: ImageBitmapOptions) {
    this.options = options;
  }

  /**
   * Fetches one photograph, holds it to its listed size and SHA-256, and
   * decodes it. One of the two callbacks runs, later: `onLoad` with the
   * decoded image, or `onError` where it could not be fetched, is not the
   * file its record lists, could not be decoded, or was stopped by `abort`.
   */
  load(request: PhotographRequest, onLoad: (bitmap: ImageBitmap) => void, onError: (error: unknown) => void): void {
    void this.fetched(request, this.controller.signal).then(onLoad, onError);
  }

  private async fetched(request: PhotographRequest, signal: AbortSignal): Promise<ImageBitmap> {
    const response = await fetch(request.url, { credentials: "same-origin", signal });
    if (!response.ok) throw new Error(`${request.file}: HTTP ${String(response.status)} from ${request.url}`);
    const blob = await response.blob();
    // A load that was stopped ends in the stop, whatever its bytes are: it is neither refused nor reported.
    const stopped = (): void => {
      if (signal.aborted) throw new DOMException(`${request.file}: the load was stopped`, "AbortError");
    };
    stopped();
    if (request.bytes !== null && blob.size !== request.bytes) {
      reportRefusedFile({ file: request.file, url: request.url, reason: "size", found: blob.size, listed: request.bytes });
      throw new Error(
        `${request.file} is ${String(blob.size)} bytes but the record lists ${String(request.bytes)}: it is not the picture this record was published with`,
      );
    }
    // The bytes are read out of the blob only where a hash can be made of them.
    if (request.sha256 !== null && canHash()) {
      const found = await sha256Hex(await blob.arrayBuffer());
      // Nothing stops a hash once it is being worked out: a load stopped meanwhile ends here, before the hash is looked at.
      stopped();
      if (found !== null && found !== request.sha256) {
        reportRefusedFile({ file: request.file, url: request.url, reason: "hash", found, listed: request.sha256 });
        throw new Error(
          `${request.file} has the SHA-256 ${found} but the record lists ${request.sha256}: it is not the picture this record was published with`,
        );
      }
    }
    return createImageBitmap(blob, { ...this.options, colorSpaceConversion: "none" });
  }

  /** Stops every request still in flight (each ends in its `onError`). A load asked for afterwards is a new request. */
  abort(): void {
    this.controller.abort();
    this.controller = new AbortController();
  }
}
