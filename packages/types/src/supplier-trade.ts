// ---------------------------------------------------------------------------
// Whether a supplier on file feeds the guests.
//
// The trade on file is free text ("caterer", "Wedding catering", "florist"):
// there is no list to choose from. How many guests need what goes to a caterer
// and to nobody else, so the text is read strictly. It is a caterer only where
// it says so and says nothing besides that could make it another firm
// ("catering equipment hire"). It is another trade only where every word of it
// is one that plainly feeds nobody. Whatever is left ("cakes", "bar", "food
// van", an empty field) cannot be told: the office is asked, and nothing is
// guessed.
// ---------------------------------------------------------------------------

export type SupplierTrade = "caterer" | "other" | "untold";

const CATERING: ReadonlySet<string> = new Set(["caterer", "caterers", "catering"]);

/** Words that change nothing of what a firm does. */
const PLAIN: readonly string[] = ["and", "the", "event", "events", "wedding", "weddings", "private", "corporate", "company", "firm", "service", "services", "team"];

/** What may stand beside "catering" and leave it a caterer. Not "supplier": one can supply the plates and feed nobody. */
const BESIDE_CATERING: ReadonlySet<string> = new Set([...PLAIN, "outside", "external", "contract", "hospitality", "food", "kitchen", "bar", "drinks"]);

const OTHER_TRADES: ReadonlySet<string> = new Set([
  "florist", "florists", "floristry", "floral", "flower", "flowers",
  "band", "bands", "music", "musician", "musicians", "singer", "singers", "piper", "pipers", "quartet", "choir", "ceilidh", "dj", "djs", "disco",
  "entertainment", "entertainer", "entertainers", "magician",
  "photographer", "photographers", "photography", "photo", "photos", "photobooth", "video", "videographer", "videographers", "videography", "film",
  "av", "audio", "visual", "audiovisual", "sound", "light", "lights", "lighting", "stage", "staging",
  "decor", "decorator", "decoration", "decorations", "stylist", "styling", "draping", "drapes", "balloons", "furniture", "linen", "marquee",
  "courier", "couriers", "transport", "coach", "coaches", "car", "cars", "taxi", "taxis",
  "security", "cleaner", "cleaners", "cleaning", "celebrant", "registrar", "officiant", "hair", "makeup",
  "stationery", "print", "printer", "printing", "signage",
]);
const BESIDE_ANOTHER: ReadonlySet<string> = new Set([...PLAIN, "supplier", "hire", "equipment", "live"]);

/** What the trade on file says of a supplier; null for somebody who is not on file. */
export function supplierTrade(onFile: string | null): SupplierTrade {
  const words = (onFile ?? "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  if (words.some((word) => CATERING.has(word))) {
    return words.every((word) => CATERING.has(word) || BESIDE_CATERING.has(word)) ? "caterer" : "untold";
  }
  return words.some((word) => OTHER_TRADES.has(word)) && words.every((word) => OTHER_TRADES.has(word) || BESIDE_ANOTHER.has(word)) ? "other" : "untold";
}
