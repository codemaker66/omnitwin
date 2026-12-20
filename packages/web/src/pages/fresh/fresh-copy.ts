import { tradesHallVenueImages } from "../../lib/trades-hall-room-showcase.js";
import {
  FOOTER_EMAIL,
  FOOTER_PHONE_DISPLAY,
  FOOTER_PHONE_HREF,
  HALL_LIT_YEARS,
} from "../landing/rite-copy.js";

// -----------------------------------------------------------------------------
// fresh-copy — every word on /fresh, as data, claim-guarded by its test.
//
// Register: plain, warm, specific. Sentence case throughout. Figures are
// imported (venue truth, derived years), never typed here. Photography is
// the venue's own; alt text describes what the photograph actually shows.
// -----------------------------------------------------------------------------

export const FRESH_META_TITLE = "Trades Hall of Glasgow — weddings and events";

export const FRESH_BRAND_SMALL = "Est. 1791 · Glasgow";
export const FRESH_BRAND_NAME = "Trades Hall";

/** The hero thesis. The word "lit" carries the page's one bold move — a
 *  slow variable-font breath, like candlelight. */
export const FRESH_HEADLINE_BEFORE = "The hall has been";
export const FRESH_HEADLINE_KINETIC = "lit";
export const FRESH_HEADLINE_AFTER = `for ${String(HALL_LIT_YEARS)} years.`;

export const FRESH_LEDE =
  "Weddings, dinners and conferences in Robert Adam's Glasgow hall.";

export const FRESH_CTA_DATES = "Ask about a date";
export const FRESH_CTA_ROOMS = "See the rooms";
export const FRESH_CTA_TOUR = "Panorama tour";

/** The whole-building walkthrough — the Twin, at its memorable alias.
 *  149 viewpoints is a capture fact (the scan's own sweep count). */
export const FRESH_TOUR_HREF = "/tour";

/** The panorama tour was verified rendering on production on 2026-09-19.
 *  Production uses its configured asset source; the missing local default
 *  bundle does not establish live availability. Blake chose on 16 October
 *  2026 to name what is there: the tour is called the panorama tour, plainly,
 *  and the 3D room is not mentioned while the founder hold stands. */
export const FRESH_TOUR_ENABLED: boolean = true;
export const FRESH_TOUR_TITLE = "Panorama tour";
export const FRESH_TOUR_LINE = "Captured panoramas of the whole building.";
export const FRESH_TOUR_CTA = "Open the panorama tour";
/** The door's ground: the walkthrough's own dollhouse view — product
 *  output, not photography, so the no-repeat photo law is untouched. */
export const FRESH_TOUR_GROUND = "/images/venue/tour-door-1800.webp";
export const FRESH_TOUR_GROUND_SRCSET =
  "/images/venue/tour-door-900.webp 900w, /images/venue/tour-door-1800.webp 1800w";
export const FRESH_TOUR_GROUND_SIZES = "(max-width: 980px) calc(100vw - 32px), 900px";
export const FRESH_TOUR_GROUND_ALT =
  "Trades Hall opened as a captured model — rooms and the spiral stair seen from above in the walkthrough's dollhouse view, viewpoints dotted across the floors";
export const FRESH_TWIN_BASE = "/venues/trades-hall/twin";
export const FRESH_DOSSIER_TWIN_CTA = "See this room in the panorama tour";

/** Section kickers — the page's running heads: small letterspaced marks
 *  above each heading. Written sentence case; CSS sets them uppercase. */
export const FRESH_KICKER_ROOMS = "The house";
export const FRESH_KICKER_WALK = "The capture";
export const FRESH_KICKER_RATES = "The rates";
export const FRESH_KICKER_ENQUIRE = "The first word";
export const FRESH_KICKER_HERITAGE = "The story";
export const FRESH_KICKER_CONTACT = "The people";

// The rooms with published capacities, not every room in the house (the front
// door shows eight): the title names no count it cannot stand behind.
export const FRESH_ROOMS_TITLE = "Rooms of one house";
export const FRESH_ROOMS_LEDE =
  "Venue-published capacities.";

export interface FreshRoom {
  readonly slug: "grand-hall" | "saloon" | "reception-room" | "robert-adam-room";
  readonly name: string;
  readonly line: string;
  readonly image: string;
  readonly alt: string;
  readonly width: number;
  readonly height: number;
  /** Rung widths available in /images/venue/ladder/ for this photo. */
  readonly ladder: readonly number[];
  /** Portrait photographs render taller so nobody in them loses their head. */
  readonly portrait?: boolean;
  /** object-position focus, when the subject is not centred. */
  readonly focus?: string;
  /** Walkthrough deep link (?node/look query) — hero framing for this room,
   *  validated against this photography before shipping. */
  readonly twinLook?: string;
}

/** Responsive delivery: pre-encoded webp rungs live in
 *  /images/venue/ladder/ as <basename>-<width>.webp — one visitor
 *  downloads one rung, never the full-size original. */
export function ladderSrcSet(imagePath: string, widths: readonly number[]): string {
  const basename = (imagePath.split("/").pop() ?? "").replace(/\.[a-z0-9]+$/i, "");
  return widths
    .map((w) => `/images/venue/ladder/${basename}-${String(w)}.webp ${String(w)}w`)
    .join(", ");
}

export const FRESH_HERO_LADDER = [480, 768, 1120, 1536] as const;
export const FRESH_HERO_SIZES =
  "(max-width: 760px) calc(100vw - 32px), calc(100vw - 88px)";
/** Narrow screens get a purpose-cut portrait of the hall (dome centred) —
 *  the landscape aerial survives no phone crop. Same photograph, one
 *  rendered image: the no-repeat law counts elements, not crops. */
export const FRESH_HERO_PORTRAIT_MEDIA = "(max-width: 760px)";
export const FRESH_HERO_PORTRAIT_SRCSET =
  "/images/venue/ladder/trades-hall-exterior-portrait-480.webp 480w, /images/venue/ladder/trades-hall-exterior-portrait-768.webp 768w";
export const FRESH_ROOM_SIZES = "(max-width: 760px) calc(100vw - 32px), 558px";
export const FRESH_HERITAGE_LADDER = [480, 768, 1120, 1448] as const;
export const FRESH_HERITAGE_SIZES = "(max-width: 980px) calc(100vw - 32px), 900px";

/** The hero is the house itself, from above. */
export const FRESH_HERO_IMAGE = tradesHallVenueImages.exterior;
export const FRESH_HERO_ALT =
  "Trades Hall and its dome from above, amid the rooftops of Glasgow's Merchant City";

/** The photographed rooms, newest shoot only (June 2026), one photograph
 *  each — never repeated anywhere on the page. The two galleries are
 *  listed without photography — honestly — below. */
export const FRESH_ROOMS: readonly FreshRoom[] = [
  {
    slug: "grand-hall",
    name: "The Grand Hall",
    line: "Dinner beneath the dome.",
    image: tradesHallVenueImages.grandHall,
    alt: "The Grand Hall dressed and candlelit beneath the dome",
    width: 1535,
    height: 1024,
    ladder: [480, 768, 1120, 1535],
    twinLook: "node=scan_028&look=scan_028%2C90%2C6%2C75",
  },
  {
    slug: "saloon",
    name: "The Saloon",
    line: "Panelled walls and stained glass.",
    image: tradesHallVenueImages.saloon,
    alt: "The Saloon, stained-glass windows above panelled walls",
    width: 1535,
    height: 1025,
    ladder: [480, 768, 1120, 1535],
    twinLook: "node=scan_058&look=scan_058%2C-90%2C5%2C75",
  },
  {
    slug: "reception-room",
    name: "The Reception Room",
    line: "Ceremonies and receptions.",
    twinLook: "node=scan_126&look=scan_126%2C-20%2C4%2C75",
    image: tradesHallVenueImages.receptionRoom,
    alt: "The Reception Room dressed for a ceremony, candles along the aisle",
    width: 1536,
    height: 1024,
    ladder: [480, 768, 1120, 1536],
  },
  {
    slug: "robert-adam-room",
    name: "The Robert Adam Room",
    line: "An intimate ceremony room.",
    image: tradesHallVenueImages.robertAdamRoom,
    alt: "A bride mid-aisle at a ceremony in the Robert Adam Room",
    width: 1122,
    height: 1402,
    ladder: [480, 768, 1122],
    portrait: true,
    focus: "center 18%",
    twinLook: "node=scan_105&look=scan_105%2C0%2C4%2C72",
  },
] as const;

/** Today's artwork (2026-07-11): an illustrated portrait of the facade,
 *  and the arms of the Trades House. Labelled as artwork — never as
 *  photography. */
export const FRESH_HERITAGE_ART = "/images/brand/facade-art.webp";
export const FRESH_HERITAGE_ART_ALT =
  "An illustrated portrait of the Trades Hall facade — dome, portico, and lit windows";
export const FRESH_ARMS = "/images/brand/coat-of-arms-240.webp";
export const FRESH_ARMS_MARK = "/images/brand/coat-of-arms-mark-64.webp";
export const FRESH_ARMS_ALT = "The arms of the Trades House of Glasgow";
export const FRESH_MOTTO = "Union is strength";
export const FRESH_MOTTO_ATTR = "The motto of the Trades House of Glasgow";

export const FRESH_GALLERIES_NOTE =
  "North and South Galleries: 40 seats each.";

export const FRESH_RATES_TITLE = "Wedding hire";
export const FRESH_RATES_NOTE =
  "Exclusive wedding hire. Contact the team for other events.";

/** The Enquiry Composer — the page answers with published fit, then writes
 *  the enquiry and posts it. Sentences it composes live in enquiry-fit.ts,
 *  swept there. */
export const FRESH_ENQUIRY_TITLE = "Ask about a date";
export const FRESH_ENQUIRY_LEDE =
  "Choose an occasion and guest count to find a room.";
export const FRESH_ENQUIRY_EVENT_LABEL = "The occasion";
export const FRESH_ENQUIRY_GUESTS_LABEL = "Guests";
export const FRESH_ENQUIRY_DATE_LABEL = "Date (optional)";
export const FRESH_ENQUIRY_GUESTS_PROMPT =
  "Enter a guest count to see suitable rooms.";
export const FRESH_ENQUIRY_COPY_ACTION = "Copy the enquiry";
export const FRESH_ENQUIRY_COPIED = "Copied";
export const FRESH_ENQUIRY_OR_CALL = "or call";

/** Contact fields. The composer used to collect none: it wrote an email and
 *  handed it to the visitor's own mail client, so the visitor supplied their
 *  own identity by sending it. Posting the enquiry ourselves means we must ask
 *  — email is the only required field, because it is the only one the venue
 *  needs to reply. */
export const FRESH_ENQUIRY_NAME_LABEL = "Your name";
export const FRESH_ENQUIRY_EMAIL_LABEL = "Your email";
export const FRESH_ENQUIRY_PHONE_LABEL = "Phone";
export const FRESH_ENQUIRY_OPTIONAL = "optional";

export const FRESH_ENQUIRY_SUBMIT = "Send enquiry";
export const FRESH_ENQUIRY_SENDING = "Sending…";
export const FRESH_ENQUIRY_EMAIL_REQUIRED = "Enter your email address.";
export const FRESH_ENQUIRY_EMAIL_INVALID = "Enter a valid email address.";

/**
 * Why Send holds the date, in the owner's words (FreshEnquiry's
 * eventDateRefusal names which). Blake chose on 13 November 2026 that the
 * forms refuse a date before today, and on 14 November these three
 * sentences, word for word: a date before the guest's own today; a year
 * past the last the API takes (a doubled key gives 20277), "Four digits";
 * and a day the calendar does not have (30 February), "From the calendar".
 */
export const FRESH_ENQUIRY_DATE_BEFORE_TODAY = "Choose a date from today onwards.";
export const FRESH_ENQUIRY_DATE_AFTER_LAST = "Choose a year with four digits.";
export const FRESH_ENQUIRY_DATE_NOT_A_DATE = "Choose a date from the calendar.";

export const FRESH_ENQUIRY_SENT_TITLE = "Enquiry sent";
export const FRESH_ENQUIRY_SENT_LINE =
  "The events team will reply by email.";
/** T-616: this used to read "Try your email app or call the hall." The email
 *  app was the mailto the composer no longer offers, so half the instruction
 *  pointed nowhere. The phone number sits on screen beside this line and is
 *  the fallback that actually reaches a person. */
export const FRESH_ENQUIRY_ERROR =
  "Enquiry not sent. Try again, or call the hall.";
/** Said when the API refused the enquiry in a way another Send would meet
 *  again (what it was sent, or the venue it names): another go cannot help,
 *  and the phone number beside it reaches a person. */
export const FRESH_ENQUIRY_REFUSED = "Enquiry not sent. Please call the hall.";
/** Said when no answer came from the API itself to say how the enquiry went
 *  (the connection dropped, what stands in front of the API answered for it
 *  while it restarted, or a page came back that is not the API's): the API
 *  stores an enquiry before it answers, so this one may have reached the hall,
 *  and a second Send could make it twice. */
export const FRESH_ENQUIRY_UNANSWERED =
  "No answer came back to say whether this enquiry reached the hall. Please call before you send it again.";
/** Said when the form has taken all the enquiries it takes from one place in
 *  an hour: when the next will be taken, from the API's own count of seconds
 *  (its refusal's details), rounded up to the minute; "in an hour", which is
 *  never too soon, when it gave none. */
export function freshEnquiryTooMany(retryAfterSeconds: number | null): string {
  const minutes = retryAfterSeconds === null ? null : Math.max(1, Math.ceil(retryAfterSeconds / 60));
  const when = minutes === null ? "in an hour" : `in ${String(minutes)} ${minutes === 1 ? "minute" : "minutes"}`;
  return `Enquiry not sent: too many enquiries have come from here in the last hour. Send it again ${when}, or call the hall.`;
}

/** Prefix for the Craft the Discover Your Craft quiz drew, carried into the
 *  message so an introduction request does not reach the team looking like an
 *  ordinary wedding enquiry. The quiz used to put this in a mailto body. */
export const FRESH_ENQUIRY_CRAFT_PREFIX = "From the Discover Your Craft quiz, my Craft was";

/** Shown at the point of collection, as UK GDPR transparency requires. */
export const FRESH_ENQUIRY_PRIVACY_NOTE =
  "Your details go to Trades Hall so they can answer this enquiry, and are kept as a record of it.";
export const FRESH_ENQUIRY_PRIVACY_LINK = "How we handle your data";
export const FRESH_ENQUIRY_PRIVACY_HREF = "/privacy";

/** The section that used to announce the unavailable 3D room. While the
 *  founder hold stands it offers what exists instead — the panorama tour and
 *  the room photographs above — and no 3D room is mentioned or pictured. */
export const FRESH_WALK_TITLE = "Look around";
export const FRESH_WALK_LEDE =
  "Explore the building in captured panoramas, or see the venue's photographs of each room above.";

/** The room dossiers — each card opens into the room's own page-within-
 *  the-page: published dimensions, and every capacity drawn to count. */
export const FRESH_DOSSIER_OPEN = "Open the room";
export const FRESH_DOSSIER_CLOSE = "Close";
export const FRESH_DOSSIER_CTA = "Ask about this room";
export const FRESH_DOSSIER_DRAWN_NOTE = "drawn to count";

export const FRESH_HERITAGE_TITLE = "The house of the trades";
export const FRESH_HERITAGE_BODY =
  "Designed by Robert Adam in 1791, Trades Hall has been home to Glasgow's fourteen incorporated crafts since it opened in 1794.";

export const FRESH_CONTACT_TITLE = "Speak with the events team";
export const FRESH_CONTACT_TEL_LABEL = "Telephone";
export const FRESH_CONTACT_EMAIL_LABEL = "Email";
export const FRESH_CONTACT_VISIT_LABEL = "Visit";
export const FRESH_CONTACT_PHONE_DISPLAY = FOOTER_PHONE_DISPLAY;
export const FRESH_CONTACT_PHONE_HREF = FOOTER_PHONE_HREF;
export const FRESH_CONTACT_EMAIL = FOOTER_EMAIL;

export const FRESH_ADDRESS = "85 Glassford Street, Glasgow G1 1UH";
export const FRESH_MAPS_HREF = "https://maps.google.com/?q=Trades+Hall+of+Glasgow,+85+Glassford+Street,+Glasgow+G1+1UH";

export const FRESH_THEME_LABEL = "Theme";
export const FRESH_THEME_OPTIONS = [
  { key: "auto", label: "Auto" },
  { key: "light", label: "Light" },
  { key: "dark", label: "Dark" },
] as const;

export const FRESH_FOOTER_NOTE = "© 2026 The Trades House of Glasgow · Powered by Venviewer";

/** Legal links. UK GDPR transparency requires the privacy notice to be easy to
 *  find from anywhere personal data is collected; the footer had no legal links
 *  at all until 2026-08-15. */
export interface FreshLegalLink {
  readonly href: string;
  readonly label: string;
}
export const FRESH_LEGAL_LINKS: readonly FreshLegalLink[] = [
  { href: "/privacy", label: "Privacy" },
  { href: "/terms", label: "Terms" },
  { href: "/accessibility", label: "Accessibility" },
] as const;

/** Everything user-visible, for the claim-guard sweep. */
export function allFreshCopy(): readonly string[] {
  return [
    FRESH_META_TITLE,
    FRESH_BRAND_SMALL,
    FRESH_BRAND_NAME,
    FRESH_HEADLINE_BEFORE,
    FRESH_HEADLINE_KINETIC,
    FRESH_HEADLINE_AFTER,
    FRESH_LEDE,
    FRESH_CTA_DATES,
    FRESH_CTA_ROOMS,
    FRESH_CTA_TOUR,
    FRESH_TOUR_TITLE,
    FRESH_TOUR_LINE,
    FRESH_TOUR_CTA,
    FRESH_TOUR_GROUND_ALT,
    FRESH_DOSSIER_TWIN_CTA,
    FRESH_KICKER_ROOMS,
    FRESH_KICKER_WALK,
    FRESH_KICKER_RATES,
    FRESH_KICKER_ENQUIRE,
    FRESH_KICKER_HERITAGE,
    FRESH_KICKER_CONTACT,
    FRESH_ROOMS_TITLE,
    FRESH_ROOMS_LEDE,
    FRESH_HERO_ALT,
    FRESH_HERITAGE_ART_ALT,
    FRESH_ARMS_ALT,
    FRESH_MOTTO,
    FRESH_MOTTO_ATTR,
    ...FRESH_ROOMS.flatMap((r) => [r.name, r.line, r.alt]),
    FRESH_GALLERIES_NOTE,
    FRESH_RATES_TITLE,
    FRESH_RATES_NOTE,
    FRESH_ENQUIRY_TITLE,
    FRESH_ENQUIRY_LEDE,
    FRESH_ENQUIRY_EVENT_LABEL,
    FRESH_ENQUIRY_GUESTS_LABEL,
    FRESH_ENQUIRY_DATE_LABEL,
    FRESH_ENQUIRY_GUESTS_PROMPT,
    FRESH_ENQUIRY_COPY_ACTION,
    FRESH_ENQUIRY_COPIED,
    FRESH_ENQUIRY_OR_CALL,
    FRESH_ENQUIRY_NAME_LABEL,
    FRESH_ENQUIRY_EMAIL_LABEL,
    FRESH_ENQUIRY_PHONE_LABEL,
    FRESH_ENQUIRY_OPTIONAL,
    FRESH_ENQUIRY_SUBMIT,
    FRESH_ENQUIRY_SENDING,
    FRESH_ENQUIRY_EMAIL_REQUIRED,
    FRESH_ENQUIRY_EMAIL_INVALID,
    FRESH_ENQUIRY_DATE_BEFORE_TODAY,
    FRESH_ENQUIRY_DATE_AFTER_LAST,
    FRESH_ENQUIRY_DATE_NOT_A_DATE,
    FRESH_ENQUIRY_SENT_TITLE,
    FRESH_ENQUIRY_SENT_LINE,
    FRESH_ENQUIRY_ERROR,
    FRESH_ENQUIRY_REFUSED,
    FRESH_ENQUIRY_UNANSWERED,
    freshEnquiryTooMany(720),
    freshEnquiryTooMany(null),
    FRESH_ENQUIRY_CRAFT_PREFIX,
    FRESH_ENQUIRY_PRIVACY_NOTE,
    FRESH_ENQUIRY_PRIVACY_LINK,
    FRESH_DOSSIER_OPEN,
    FRESH_DOSSIER_CLOSE,
    FRESH_DOSSIER_CTA,
    FRESH_DOSSIER_DRAWN_NOTE,
    FRESH_WALK_TITLE,
    FRESH_WALK_LEDE,
    FRESH_HERITAGE_TITLE,
    FRESH_HERITAGE_BODY,
    FRESH_CONTACT_TITLE,
    FRESH_CONTACT_TEL_LABEL,
    FRESH_CONTACT_EMAIL_LABEL,
    FRESH_CONTACT_VISIT_LABEL,
    FRESH_ADDRESS,
    FRESH_THEME_LABEL,
    ...FRESH_THEME_OPTIONS.map((o) => o.label),
    FRESH_FOOTER_NOTE,
    ...FRESH_LEGAL_LINKS.map((l) => l.label),
  ] as const;
}
