// ---------------------------------------------------------------------------
// The day a working paper is for (T-1091): the setup sheet, on screen and
// printed, and the day's cover. "Sat 18 Sept" is enough for this year's; a
// paper printed in December for next September says the year.
// ---------------------------------------------------------------------------

export type PaperDayForm = "short" | "long";

const formats = new Map<string, Intl.DateTimeFormat>();

function partsOf(at: number, timeZone: string, form: PaperDayForm): ReadonlyMap<string, string> {
  const key = `${form} ${timeZone}`;
  let format = formats.get(key);
  if (format === undefined) {
    format = new Intl.DateTimeFormat("en-GB", { weekday: form, day: "numeric", month: form, year: "numeric", timeZone });
    formats.set(key, format);
  }
  return new Map(format.formatToParts(at).map((part) => [part.type, part.value]));
}

/**
 * An instant's day on the venue's clock, as a paper printed (or a page read)
 * at `printedAt` says it: "Sat 18 Sept", "Saturday 18 September"; with its year
 * when that is not the year on the venue's clock then: "Sat 18 Sept 2027".
 */
export function paperDay(iso: string, timeZone: string, printedAt: string | number, form: PaperDayForm = "short"): string {
  const day = partsOf(Date.parse(iso), timeZone, form);
  const printed = partsOf(typeof printedAt === "number" ? printedAt : Date.parse(printedAt), timeZone, form);
  const words = ["weekday", "day", "month"].map((part) => day.get(part) ?? "").join(" ");
  const year = day.get("year") ?? "";
  return year === printed.get("year") ? words : `${words} ${year}`;
}
