// -----------------------------------------------------------------------------
// pano-bytes — one request for one picture, however many ask for it.
//
// Three parts of the walk want the same files: the stage that shows a view,
// the prefetch that fetches it ahead, and the queue that decodes neighbours
// ahead on a computer. Visitors often step to a view whose picture is still
// coming, and a second request beside the first would send the same megabyte
// twice, while stopping the first would throw away what is already here. So
// whoever wants a picture holds its request, and the request is stopped when
// the last holder lets go.
// -----------------------------------------------------------------------------

export interface HeldPano {
  /** The file's bytes, or null when it did not come. Never rejects. */
  readonly bytes: Promise<Blob | null>;
  /** Give the picture up. Stops the request if nobody else holds it. */
  readonly letGo: () => void;
}

interface PanoRequest {
  readonly bytes: Promise<Blob | null>;
  readonly controller: AbortController;
  holders: number;
}

const requests = new Map<string, PanoRequest>();

async function read(url: string, signal: AbortSignal): Promise<Blob | null> {
  try {
    const response = await fetch(url, { signal });
    return response.ok ? await response.blob() : null;
  } catch {
    return null;
  }
}

function forget(url: string, request: PanoRequest): void {
  if (requests.get(url) === request) requests.delete(url);
}

/**
 * Forget what has been asked for this picture, so that the next one who wants
 * it sends a new request: for somebody who presses "Retry view". What came may
 * be no picture at all (a hotel's sign-in page answers 200 too), and a request
 * that hangs would hold up a new one that joined it. Whoever holds the old
 * request keeps it until they let go, and then it stops.
 */
export function renewPano(url: string): void {
  requests.delete(url);
}

/** Has somebody asked for this picture who has not let go of it yet? */
export function isPanoHeld(url: string): boolean {
  return requests.has(url);
}

/** Ask for a picture, or join the request that is already there for it. */
export function holdPano(url: string): HeldPano {
  const known = requests.get(url);
  const controller = known?.controller ?? new AbortController();
  const request = known ?? { bytes: read(url, controller.signal), controller, holders: 0 };
  if (known === undefined) {
    requests.set(url, request);
    // A picture that did not come is asked for afresh by whoever wants it next.
    void request.bytes.then((bytes) => {
      if (bytes === null) forget(url, request);
    });
  }
  request.holders += 1;
  let holding = true;
  return {
    bytes: request.bytes,
    letGo: () => {
      if (!holding) return;
      holding = false;
      request.holders -= 1;
      if (request.holders > 0) return;
      forget(url, request);
      request.controller.abort();
    },
  };
}
