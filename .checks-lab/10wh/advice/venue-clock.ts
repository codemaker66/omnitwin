// ---------------------------------------------------------------------------
// How far a venue's clock stands from UTC.
//
// Intl.DateTimeFormat#formatToParts costs some ten microseconds a call, and a
// venue's book asks it for every start and end: thousands of calls to learn
// what changes twice a year. So the offset is read at the two ends of a week
// of UTC and kept. Where both agree it holds for the whole week (no zone
// changes its clocks and changes them back within one); a week in which the
// clocks do change is read instant by instant, as before.
// ---------------------------------------------------------------------------

const MINUTE_MS = 60_000;
const WEEK_MS = 7 * 24 * 60 * MINUTE_MS;
/** Weeks kept for each zone: some forty years. */
const WEEKS_KEPT = 2_000;

const formatters = new Map<string, Intl.DateTimeFormat>();

function readOffsetMs(ms: number, timeZone: string): number {
  let formatter = formatters.get(timeZone);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat("en-GB", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    });
    formatters.set(timeZone, formatter);
  }
  const parts = formatter.formatToParts(ms);
  const read = (type: Intl.DateTimeFormatPartTypes): number => Number(parts.find((part) => part.type === type)?.value ?? "0");
  return Date.UTC(read("year"), read("month") - 1, read("day"), read("hour") % 24, read("minute")) - Math.floor(ms / MINUTE_MS) * MINUTE_MS;
}

/** The offset at the start of a week, by zone and week. */
const weekStarts = new Map<string, Map<number, number>>();

/** What to add to an instant to read the venue's own clock with the UTC getters, in whole minutes. */
export function venueOffsetMs(ms: number, timeZone: string): number {
  let weeks = weekStarts.get(timeZone);
  if (weeks === undefined) {
    weeks = new Map();
    weekStarts.set(timeZone, weeks);
  }
  const known = weeks;
  const startOf = (week: number): number => {
    let offset = known.get(week);
    if (offset === undefined) {
      offset = readOffsetMs(week * WEEK_MS, timeZone);
      if (known.size >= WEEKS_KEPT) known.clear();
      known.set(week, offset);
    }
    return offset;
  };
  const week = Math.floor(ms / WEEK_MS);
  const offset = startOf(week);
  return offset === startOf(week + 1) ? offset : readOffsetMs(ms, timeZone);
}
