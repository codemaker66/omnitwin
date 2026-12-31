// -----------------------------------------------------------------------------
// neighbour-warm — the pre-residency QUEUE POLICY, extracted from TwinViewer's
// NeighborWarmer so both the cap and the deadline gate are testable with no
// browser, no rAF and no GPU.
//
// WHY THIS EXISTS. The warmer used to walk the RAW nav-graph adjacency and
// fire `warmEquirectBase` for every neighbour inside one `requestIdleCallback`.
// Three facts made that expensive. A 4096-wide equirect is 2:1, so the base
// tier is a 4096x2048 RGBA texture (~33.5 MB) and the warm callback pushes it
// to the GPU with a SYNCHRONOUS `renderer.initTexture`. The adjacency is
// unbounded — measured on the shipped Trades Hall bundle (149 nodes, 349
// edges) every node has at least four neighbours and the busiest has eight.
// And `requestIdleCallback` defers only the START of the loop: the uploads
// themselves run in promise continuations, long after the idle window closed,
// with no deadline left to check.
//
// MEASURED, on this worktree's dev server in headless Chromium (ANGLE/GL
// software path), six arrivals of degree 4-8, main-thread stalls sampled by a
// 4 ms interval:
//   warmer ON  — mean 318 ms of >50 ms stall per arrival, worst single block
//                309 ms at the degree-8 node (scan_086); every stall attributed
//                by long-animation-frame to useEquirectTexture.ts.
//   warmer OFF — zero stalls over 50 ms across the same six arrivals.
// Those blocks are one task each, not N: the continuations all drained in a
// single microtask checkpoint, so eight uploads landed back to back.
//
// AFTER this module, same harness, same machine, same six arrivals: mean 20 ms
// of >50 ms stall per arrival, worst single block 59 ms, and 0 ms at the
// degree-8 node. Sampling again at a 20 ms threshold — fine enough to resolve
// one upload — separates the cap from the slicing: budget 3 gives 3.8-4.7
// upload-sized blocks and 181-229 ms of total stall per arrival, while the same
// build with the budget temporarily raised to 8 gives 18.8 blocks and 940 ms.
// All of it on a software-GL path; real-GPU upload cost is NOT verified here.
//
// THE POLICY.
//
// Ordering is nearest-first by EUCLIDEAN distance from the node underfoot.
// Nav-graph distance cannot rank these at all — every candidate is exactly one
// edge away, so nav distance is 1 for all of them; the only nav quantity that
// discriminates is the edge length, which for a straight hop IS the Euclidean
// separation. Nearest-first also matches what the travel picker already
// prefers: `pickTravelTarget` scores `align + 0.15 / dist`, a deliberate
// nearness bonus so "travel takes the *next* step, not a leap". The nearest
// neighbours are therefore the likeliest next hop, and they are the ones worth
// spending the budget on.
//
// The cap is a hard per-arrival budget. At 33.5 MB a base, warming a degree-8
// node uncapped commits ~268 MB of GPU residency and ~300 ms of upload on one
// arrival; NEIGHBOUR_WARM_BUDGET holds that to ~101 MB.
//
// One upload per slice was still one ~33.5 MB call per slice: on the PR GPU
// gate (WSL2, Mesa D3D12) a 136-165 ms block each, at the hop test's 150 ms
// budget. Since 8 October the upload is a bounded STEP (texture-residency.ts:
// at most 8 MiB, then a GPU fence), so a slice blocks for one step, not one
// texture, and a base becomes resident over several slices.
//
// WHAT IS PRESERVED. `isEquirectBaseWarm` keys off registry residency, so
// every id the queue ACQUIRES still lets a hop start on the sharp base instead
// of holding at the 512 preview. Release handles are collected as they are
// acquired and freed on dispose, including an acquire that lands after the
// queue was disposed.
// -----------------------------------------------------------------------------

/**
 * How many neighbour bases one arrival may pre-warm.
 *
 * Three. The shipped Trades Hall nav graph has a median degree of 4 and a
 * maximum of 8, so three covers the median node's nearest three of four while
 * holding neighbour residency to 3 x 33.5 MB ~= 101 MB instead of up to
 * ~268 MB, and per-arrival upload work to three slices instead of eight in one
 * task. It is a judgement call bounded by those two measured quantities, not a
 * measured optimum.
 */
export const NEIGHBOUR_WARM_BUDGET = 3;

/**
 * Idle time an upload must have left before the runner dares start one.
 *
 * A 4096x2048 upload measured ~38 ms on the software-GL path used for the
 * numbers above (309 ms / 8 uploads at scan_086), and browsers hand out idle
 * slices of up to 50 ms. There is no honest threshold that guarantees the
 * upload finishes inside the slice on unknown hardware, so this is the smaller
 * question the gate can actually answer: is this slice a genuine idle window,
 * or the ragged tail of one? 12 ms — under a 60 Hz frame budget — refuses the
 * tail and waits for the next real window.
 */
export const NEIGHBOUR_WARM_SLICE_MS = 12;

/**
 * How long an upload step waits for a slice that can afford it before it goes
 * anyway. A page that draws every frame, as the opening's camera move does for
 * about four seconds, would otherwise never pre-warm, and the hop would start
 * on the 512 preview. It is the idle callback's own timeout, for a page with no
 * idle time at all, and the queue's clock, for one whose every slice is short:
 * a refused slice asks for a new callback, and that callback's timeout starts
 * from nothing.
 *
 * What it bounds: one step of at most 8 MiB per period, never a run of them. A
 * base is four such steps, so it is resident about a second after its decode.
 * What it costs: during the opening about one frame of 28 ms per base on an RTX
 * 4090 at 150 Hz; a slower card can drop a frame for every step. Must stay well
 * above NEIGHBOUR_WARM_SLICE_MS or the escape becomes the rule.
 */
export const NEIGHBOUR_WARM_TIMEOUT_MS = 250;

/**
 * How long a disposed queue keeps its textures before releasing them.
 *
 * The queue is disposed when the visitor sets off, and the node they walk to
 * needs the base the queue prepared for it when they arrive. A hop holds its
 * arriving node at the preview unless that base is already on the GPU, and
 * takes the base at the settle; releasing at once let the registry dispose a
 * base still mid-upload, and the settle fetched it again (traced on the PR GPU
 * gate, 8 October: one extra base per room hop, over the hop's byte budget).
 * Three seconds covers a hop and its settle, on a slow computer only just; the
 * cost is at most one arrival's budget (~101 MB) of extra residency for that long.
 */
export const NEIGHBOUR_WARM_RELEASE_GRACE_MS = 3000;

/** One neighbour, with its position in the viewer's world frame (metres). */
export interface WarmCandidate {
  readonly id: string;
  readonly position: readonly [number, number, number];
}

/** The parts of `IdleDeadline` this module needs — so tests can hand one in. */
export interface IdleDeadlineLike {
  readonly didTimeout: boolean;
  readonly timeRemaining: () => number;
}

/** A texture held in the shared registry, plus the handle that frees the ref. */
export interface WarmAcquisition<T> {
  readonly texture: T;
  readonly release: () => void;
}

export interface NeighbourWarmQueueOptions<T> {
  /** Already planned and capped — see {@link planNeighbourWarm}. */
  readonly ids: readonly string[];
  /** Decode + registry-acquire one base. Resolves null when the load failed. */
  readonly acquire: (id: string) => Promise<WarmAcquisition<T> | null>;
  /** One bounded, synchronous step of the GPU upload; true once the texture
   *  is resident. Handed the deadline of a slice that passed
   *  {@link canUploadInSlice}, so it can stop early, or a timed-out one when it
   *  has waited NEIGHBOUR_WARM_TIMEOUT_MS for such a slice. */
  readonly upload: (texture: T, deadline: IdleDeadlineLike) => boolean;
  readonly requestSlice: (run: (deadline: IdleDeadlineLike) => void) => number;
  readonly cancelSlice: (handle: number) => void;
  /** How dispose hands back the textures it held — at once by default; the
   *  viewer defers them by NEIGHBOUR_WARM_RELEASE_GRACE_MS. */
  readonly releaseOnDispose?: (releases: readonly (() => void)[]) => void;
  /** Milliseconds on a clock that only runs forward — performance.now by default. */
  readonly now?: () => number;
}

/**
 * Which neighbours to pre-warm, nearest-first, capped at `budget`.
 *
 * Candidates with a non-finite pose are dropped (they would poison the sort
 * with NaN); duplicate ids are collapsed; exact distance ties fall back to id
 * order so the queue is stable across re-renders of the same arrival.
 */
export function planNeighbourWarm(
  origin: readonly [number, number, number],
  candidates: readonly WarmCandidate[],
  budget: number = NEIGHBOUR_WARM_BUDGET,
): readonly string[] {
  if (budget <= 0) {
    return [];
  }
  const seen = new Set<string>();
  const ranked: { id: string; distance: number }[] = [];
  for (const candidate of candidates) {
    if (seen.has(candidate.id)) {
      continue;
    }
    const dx = candidate.position[0] - origin[0];
    const dy = candidate.position[1] - origin[1];
    const dz = candidate.position[2] - origin[2];
    const distance = Math.hypot(dx, dy, dz);
    if (!Number.isFinite(distance)) {
      continue;
    }
    seen.add(candidate.id);
    ranked.push({ id: candidate.id, distance });
  }
  ranked.sort((a, b) =>
    a.distance === b.distance ? a.id.localeCompare(b.id) : a.distance - b.distance,
  );
  return ranked.slice(0, Math.floor(budget)).map((entry) => entry.id);
}

/**
 * May this idle slice afford an upload step?
 *
 * A timed-out slice is admitted deliberately: without that escape a page that
 * never idles would never pre-warm at all, and the hop would fall back to the
 * 512 preview forever. The escape costs at most one upload step per timeout
 * period, never a run of them.
 */
export function canUploadInSlice(deadline: IdleDeadlineLike): boolean {
  return deadline.didTimeout || deadline.timeRemaining() >= NEIGHBOUR_WARM_SLICE_MS;
}

/**
 * Drive the warm queue: one unit of work per idle slice, always yielding
 * between them. A slice either starts ONE acquire (cheap — the fetch and
 * decode are off the main thread) or performs ONE upload step (bounded, and
 * only after {@link canUploadInSlice} says the window is real, or once the step
 * has been refused for NEIGHBOUR_WARM_TIMEOUT_MS); the next
 * acquire waits until the pending texture is resident. Acquires are strictly
 * sequential, so at most one decoded pano is held in RAM awaiting upload
 * rather than the whole neighbour set at once.
 *
 * Returns the dispose handle: it cancels the pending slice and releases every
 * registry ref taken (through `releaseOnDispose`), including one still in
 * flight.
 */
export function runNeighbourWarmQueue<T>(
  options: NeighbourWarmQueueOptions<T>,
): () => void {
  const { ids, acquire, upload, requestSlice, cancelSlice } = options;
  const releaseOnDispose =
    options.releaseOnDispose ??
    ((held: readonly (() => void)[]) => {
      for (const release of held) release();
    });
  const now = options.now ?? (() => performance.now());
  const releases: (() => void)[] = [];
  let disposed = false;
  let handle: number | null = null;
  let index = 0;
  let pending: T | null = null;
  /** When the waiting step was first refused; null while none has been. */
  let refusedAt: number | null = null;

  const schedule = (): void => {
    if (disposed || handle !== null) {
      return;
    }
    handle = requestSlice(slice);
  };

  function slice(deadline: IdleDeadlineLike): void {
    handle = null;
    if (disposed) {
      return;
    }
    if (pending !== null) {
      // THE upload step. Never more than one per slice, and never without a
      // deadline that can pay for it, unless it has waited its time out.
      let granted = deadline;
      if (!canUploadInSlice(deadline)) {
        const at = now();
        refusedAt ??= at;
        if (at - refusedAt < NEIGHBOUR_WARM_TIMEOUT_MS) {
          schedule();
          return;
        }
        granted = { didTimeout: true, timeRemaining: () => deadline.timeRemaining() };
      }
      refusedAt = null;
      if (upload(pending, granted)) {
        pending = null;
      }
      schedule();
      return;
    }
    const id = ids[index];
    if (id === undefined) {
      return; // drained
    }
    index += 1;
    void acquire(id).then((acquisition) => {
      if (acquisition === null) {
        schedule();
        return;
      }
      if (disposed) {
        // Landed after the walk moved on: the node walked to may be the one
        // this base was for, so it gets the same grace as the rest.
        releaseOnDispose([acquisition.release]);
        return;
      }
      releases.push(acquisition.release);
      pending = acquisition.texture;
      schedule();
    });
  }

  schedule();

  return () => {
    if (disposed) {
      return;
    }
    disposed = true;
    if (handle !== null) {
      cancelSlice(handle);
      handle = null;
    }
    pending = null;
    releaseOnDispose([...releases]);
    releases.length = 0;
  };
}
