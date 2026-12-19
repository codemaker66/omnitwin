// ---------------------------------------------------------------------------
// The Grand Hall's first files, started before the hall exists (T-685)
//
// The drawn hall asks for its photographs and the walls' relief only once its
// 3D scene has mounted: after the planner's code, its bootstrap and the room
// itself, the last and largest downloads on the way to a lit room. When the
// room the planner will open is the hall, its route start
// (planner-route-start.ts) requests them here instead, and the hall takes
// each one by its URL (hall-photos.ts, hall-relief.ts), so nothing is
// downloaded twice. A file nobody takes is let go a minute after it arrived,
// and one the hall has taken is not started again in this page: the hall
// keeps the relief for the page's life, and the browser's cache holds the
// photographs for a second visit.
// ---------------------------------------------------------------------------

/** How long a file nobody has taken is kept after it arrived, ms. */
export const HALL_SURVEY_EARLY_HOLD_MS = 60_000;

interface EarlyFile {
  readonly body: Promise<Blob>;
  release: ReturnType<typeof setTimeout> | null;
}

const early = new Map<string, EarlyFile>();
const taken = new Set<string>();
/** Every URL started early in this page, whatever became of it. */
const requested = new Set<string>();

export interface HallSurveyStart {
  /**
   * The fetches' priority: low by default, so the page's own code keeps the
   * line first; high when the hall is already waiting for them (a light
   * arrival starts them as its 3D view comes up, hall-arrival-survey.ts).
   */
  readonly priority?: RequestPriority;
}

/**
 * Starts each URL not already started or taken, in order, at low priority
 * unless told otherwise, with the credentials three's ImageBitmapLoader uses.
 * A failure is dropped, not held, so a later start or the hall itself fetches
 * the file again. Returns how many it started.
 */
export function startHallSurveyFiles(urls: readonly string[], { priority = "low" }: HallSurveyStart = {}): number {
  let started = 0;
  for (const url of urls) {
    if (early.has(url) || taken.has(url)) continue;
    started += 1;
    requested.add(url);
    const file: EarlyFile = {
      body: fetch(url, { credentials: "same-origin", priority }).then((response) => {
        if (!response.ok) throw new Error(`Grand Hall survey file ${url}: HTTP ${String(response.status)}`);
        return response.blob();
      }),
      release: null,
    };
    early.set(url, file);
    void file.body.then(
      () => {
        if (early.get(url) !== file) return;
        file.release = setTimeout(() => { if (early.get(url) === file) early.delete(url); }, HALL_SURVEY_EARLY_HOLD_MS);
      },
      () => { if (early.get(url) === file) early.delete(url); },
    );
  }
  return started;
}

/**
 * The early download of exactly this URL, given once; null when there is
 * none. The hall then fetches the file itself, so one never started early is
 * taken all the same: a start that comes later (a route start or a light
 * arrival waiting on the link verdict) would only download it a second time.
 */
export function takeHallSurveyFile(url: string): Promise<Blob> | null {
  const file = early.get(url);
  if (file === undefined) {
    if (!requested.has(url)) taken.add(url);
    return null;
  }
  early.delete(url);
  taken.add(url);
  if (file.release !== null) clearTimeout(file.release);
  return file.body;
}

/** Forgets every early file and every file taken; for tests. */
export function resetHallSurveyEarlyForTests(): void {
  for (const file of early.values()) if (file.release !== null) clearTimeout(file.release);
  early.clear();
  taken.clear();
  requested.clear();
}
