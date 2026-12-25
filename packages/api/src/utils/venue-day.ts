// ---------------------------------------------------------------------------
// A day and a moment by a venue's own clock, for what the server writes to
// people: a notice, a reminder, a refusal. The zone is the venue's, read with
// resolveRotaTimeZone (@omnitwin/types), which answers Europe/London for a
// venue that has named none; it is asked for every time, so that no writer can
// forget whose clock it is.
//
// Assembled from parts: ICU's en-GB pattern puts a comma after the weekday,
// which the house style does not use, and a string's shape can change with an
// ICU upgrade. These are for reading, never a key: the day in a key or a link
// is rotaLocalDate's (@omnitwin/types).
// ---------------------------------------------------------------------------

/** "Saturday 14 November 2026": the house long date. */
export function formatVenueDay(instant: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone }).formatToParts(instant);
  const part = (type: "weekday" | "day" | "month" | "year"): string | undefined => parts.find((one) => one.type === type)?.value;
  const [weekday, day, month, year] = [part("weekday"), part("day"), part("month"), part("year")];
  // A part an ICU build leaves out: the ISO day, rather than no words at all.
  if (weekday === undefined || day === undefined || month === undefined || year === undefined) return instant.toISOString().slice(0, 10);
  return `${weekday} ${day} ${month} ${year}`;
}

/** "17:00 on Saturday 14 November 2026". */
export function formatVenueMoment(instant: Date, timeZone: string): string {
  const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(instant);
  return `${time} on ${formatVenueDay(instant, timeZone)}`;
}
