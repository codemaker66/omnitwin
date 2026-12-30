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
// and one the hall has taken, or has had to fetch itself, is not started again
// in this page: the hall keeps the relief for the page's life, and the
// browser's cache holds the photographs for a second visit.
// ---------------------------------------------------------------------------

/** How long a file nobody has taken is kept after it arrived, ms. */
export const HALL_SURVEY_EARLY_HOLD_MS = 60_000;

interface EarlyFile {
  readonly body: Promise<Blob>;
  release: ReturnType<typeof setTimeout> | null;
}

const early = new Map<string, EarlyFile>();
const taken = new Set<string>();
/** When each file started here has come or failed: the hall may have taken it long before. */
const ends = new Map<string, Promise<void>>();

/**
 * Starts each URL not already started or taken, at low priority for a host
 * that heeds one, with the credentials three's ImageBitmapLoader uses. The
 * site's own does not: whoever calls this has the planner's code already. A
 * failure is dropped, not held, so a later start or the hall itself fetches
 * the file again. Settles once the last of them has come or failed: with true,
 * or with false where the hall has had to fetch one itself.
 */
export function startHallSurveyFiles(urls: readonly string[]): Promise<boolean> {
  for (const url of urls) {
    if (early.has(url) || taken.has(url)) continue;
    const file: EarlyFile = {
      body: fetch(url, { credentials: "same-origin", priority: "low" }).then((response) => {
        if (!response.ok) throw new Error(`Grand Hall survey file ${url}: HTTP ${String(response.status)}`);
        return response.blob();
      }),
      release: null,
    };
    early.set(url, file);
    ends.set(url, file.body.then(() => undefined, () => undefined));
    void file.body.then(
      () => {
        if (early.get(url) !== file) return;
        file.release = setTimeout(() => { if (early.get(url) === file) early.delete(url); }, HALL_SURVEY_EARLY_HOLD_MS);
      },
      () => { if (early.get(url) === file) early.delete(url); },
    );
  }
  const known = urls.flatMap((url) => ends.get(url) ?? []);
  return Promise.all(known).then(() => known.length === urls.length);
}

/** The early download of exactly this URL, given once; null when there is none, and the hall then fetches it. */
export function takeHallSurveyFile(url: string): Promise<Blob> | null {
  taken.add(url);
  const file = early.get(url);
  if (file === undefined) return null;
  early.delete(url);
  if (file.release !== null) clearTimeout(file.release);
  return file.body;
}

/** Forgets every early file and every file taken; for tests. */
export function resetHallSurveyEarlyForTests(): void {
  for (const file of early.values()) if (file.release !== null) clearTimeout(file.release);
  early.clear();
  taken.clear();
  ends.clear();
}
