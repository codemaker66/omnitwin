// ---------------------------------------------------------------------------
// One photograph of a surveyed room: fetched, held to its record, decoded
//
// A room's photographs, and the pictures its things wear, are published beside
// its record, which lists every file's size. The record's revision and the
// sizes of the reliefs and the meshes are held when the room loads
// (use-surveyed-room.ts). A picture is held here, before it is decoded.
//
// Why it matters: a set's files change in place when the set is built again,
// and every file is asked for under the registry's revision. A page that still
// lists the older revision (a tab left open across a deploy) can hold the
// older record and an older mesh in its cache and be sent the newer picture,
// whose texture pages may lie elsewhere: the mesh would be drawn in the wrong
// colours. A picture that is not the size its record lists is therefore
// refused, as one that could not be fetched is: its surface, or its thing,
// stays in the plain tone, and the planner says so until the page is loaded
// again.
//
// It decodes as three's ImageBitmapLoader does, which it stands in for (that
// loader hands the bytes it fetches to nobody): the body as a blob, through
// createImageBitmap, off the main thread, with the caller's options and no
// colour space conversion.
// ---------------------------------------------------------------------------

/** A photograph to fetch: where it is, and what its record says of it. */
export interface PhotographRequest {
  /** The file's name in its record. */
  readonly file: string;
  readonly url: string;
  /** The size the record lists for the file, in bytes; null where it lists none. */
  readonly bytes: number | null;
}

export class PhotographLoader {
  private readonly options: ImageBitmapOptions;
  private controller = new AbortController();

  /** `options`: how every photograph is decoded (its orientation, its alpha). */
  constructor(options: ImageBitmapOptions) {
    this.options = options;
  }

  /**
   * Fetches one photograph, holds it to its listed size and decodes it. One of
   * the two callbacks runs, later: `onLoad` with the decoded image, or
   * `onError` where it could not be fetched, is not the size its record lists,
   * could not be decoded, or was stopped by `abort`.
   */
  load(request: PhotographRequest, onLoad: (bitmap: ImageBitmap) => void, onError: (error: unknown) => void): void {
    void this.fetched(request, this.controller.signal).then(onLoad, onError);
  }

  private async fetched(request: PhotographRequest, signal: AbortSignal): Promise<ImageBitmap> {
    const response = await fetch(request.url, { credentials: "same-origin", signal });
    if (!response.ok) throw new Error(`${request.file}: HTTP ${String(response.status)} from ${request.url}`);
    const blob = await response.blob();
    if (request.bytes !== null && blob.size !== request.bytes) {
      throw new Error(
        `${request.file} is ${String(blob.size)} bytes but the record lists ${String(request.bytes)}: it is not the picture this record was published with`,
      );
    }
    return createImageBitmap(blob, { ...this.options, colorSpaceConversion: "none" });
  }

  /** Stops every request still in flight (each ends in its `onError`). A load asked for afterwards is a new request. */
  abort(): void {
    this.controller.abort();
    this.controller = new AbortController();
  }
}
