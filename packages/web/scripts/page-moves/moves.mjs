// ---------------------------------------------------------------------------
// The moves people make between pages, for measure.mjs: where each starts,
// what is pressed, and how the page has to look before it counts as there.
//
// `heading` and `main` are { sel, text? }: an element that matches and holds
// the words, inside the window, opaque and not covered (recorder.js). `main`
// is the thing people came for: a row, a booking, a field, never a frame or a
// waiting line. `loaded` asks for a picture's own bytes as well.
// `press` is { sel, text?, open? }: the first such element that shows, and what
// is pressed before it so that it does.
// ---------------------------------------------------------------------------

import { LAYOUT, STAFF, VENUE_ID } from "./sample-answers.mjs";

const at = (sel, text) => (text === undefined ? { sel } : { sel, text });

/** Who the staff moves are made as: a made-up venue administrator. */
export const SEED_USER = {
  id: STAFF, email: "catherine@moves.example.test", role: "admin", platformRole: "none", venueId: VENUE_ID, name: "Catherine Tait",
};

/** These two open on a photograph, which is most of what there is to see. The front door's is the app's own page, not the
 *  first screen that stands in the document before it (lib/front-door-block-plugin.ts). */
const FRONT_DOOR = { heading: at("[data-testid='rooms-home'] h1", "Grand Hall"),
  main: { sel: "[data-testid='rooms-home'] img.rooms__heroPoster", loaded: true, within: ".rooms__hero" } };
/** Its foot, where the browser returns someone who pressed a link there. */
const FRONT_DOOR_FOOT = { heading: at(".rooms__footLinks a, #enquire a, [data-testid='rooms-home'] h1"), main: at(".rooms__footLegal a, #enquire button, [data-testid='rooms-home'] .rooms__heroActions a") };
const ABOUT = { heading: at("h1"), main: { sel: "img.fr-hero-photo", loaded: true } };
const SIGN_IN = { heading: at("h1", "Sign in"), main: at(".auth-page__form-shell") };
const LEGAL = { heading: at("h1"), main: at("main p") };
const ENQUIRIES = { heading: at("h1", "Enquiries"), main: at("[data-enquiry-id], .enq-row, [data-row-key]", "Elaine Fraser") };
const DIARY = { heading: at("h1", "Diary"), main: at("[data-entry-id], .diary-ribbon, [data-booking-id], .diary-booking") };
/** The planner's curtain: the hall, and the room's name over it. The room itself comes later. */
const CURTAIN = { heading: at("h1"), main: { sel: "img.vv-arrival__plate--start", loaded: true, within: ".vv-arrival" } };
/** The day in a sentence, and its rooms, which on a phone stand below the first screen. */
const DAY_BOARD = { heading: at(".dayboard-summary", "live"), main: { ...at(".dayboard-room", "Chamber dinner"), offscreen: true } };
/** Its guests and pieces: a phone's first screen ends above the list itself, which comes with them. */
const SHEET = { heading: at("h1", "Grand Hall"), main: at(".hkf-facts span", "pieces to set") };

const ENQUIRIES_ADDRESS = "/dashboard?view=enquiries";
/** A button in the staff header's More menu, which is opened first. */
const more = (label) => ({
  open: at("button.dashboard-layout-nav-item", "More"),
  ...at(".dashboard-layout-more-links button", label),
});
const header = (href) => ({ sel: `a.dashboard-layout-nav-link[href="${href}"]` });

/**
 * group: "public" or "staff" (signed in as SEED_USER), or "3d" for the pages
 * whose main content is the hall itself: those are timed to the screen that
 * they open with, and are not held to the same half second.
 * live: only on the real site, or under its name (--as), because the sign-in
 * service answers for no other.
 * wayBack: what is on the screen again after Back, where that is not the top
 * of the page the press was made on.
 */
export const MOVES = {
  "home>login": { group: "public", start: "/", ready: FRONT_DOOR, press: { sel: "a.rooms__navLogin" }, dest: { path: "^/login", ...SIGN_IN } },
  "home>signinform": { group: "public", live: true, start: "/", ready: FRONT_DOOR, press: { sel: "a.rooms__navLogin" },
    dest: { path: "^/login", heading: SIGN_IN.heading, main: at(".auth-page__form-shell input") } },
  "home>about": { group: "public", start: "/", ready: FRONT_DOOR, press: { sel: '.rooms__footLinks a[href="/fresh"]' }, wayBack: FRONT_DOOR_FOOT,
    dest: { path: "^/fresh", ...ABOUT } },
  "home>enquire": { group: "public", start: "/", ready: FRONT_DOOR, press: { sel: '.rooms__primaryNav a[href="#enquire"]' },
    // On a computer the form stands over the end of its heading's line, where no words are.
    dest: { path: "#enquire$", heading: { ...at("#rooms-enquiry-title"), within: "#enquire" }, main: at("#enquire input, #enquire button") } },
  "home>privacy": { group: "public", start: "/", ready: FRONT_DOOR, press: { sel: '.rooms__footLegal a[href*="privacy"]' }, wayBack: FRONT_DOOR_FOOT,
    dest: { path: "privacy", ...LEGAL } },
  "about>rooms": { group: "public", start: "/fresh", ready: ABOUT, press: { sel: '.fr-primary-nav a[href="/"]' }, dest: { path: "^/$", ...FRONT_DOOR } },
  "about>login": { group: "public", start: "/fresh", ready: ABOUT, press: { sel: "a.fr-primary-login" }, dest: { path: "^/login", ...SIGN_IN } },

  "home>tour": { group: "3d", start: "/", ready: FRONT_DOOR, press: { sel: 'a.rooms__enter[href="/tour"]' },
    dest: { path: "^/tour", heading: { sel: "h1", offscreen: true }, main: at(".vv-twin-work-in-progress, .vv-twin-line, .vv-twin-stage canvas") } },
  "home>plan": { group: "3d", start: "/", ready: FRONT_DOOR, press: { sel: "a.rooms__enter--plan" }, dest: { path: "^/plan", ...CURTAIN } },
  "about>plan": { group: "3d", start: "/fresh", ready: ABOUT, press: { sel: '.fr-primary-nav a[href^="/plan"]' }, dest: { path: "^/plan", ...CURTAIN } },

  "desk>diary": { group: "staff", start: ENQUIRIES_ADDRESS, ready: ENQUIRIES, press: header("/diary"), dest: { path: "^/diary", ...DIARY } },
  // Up to December 2026 this link led to /hallkeeper, which forwards to the board.
  "desk>dayboard": { group: "staff", start: ENQUIRIES_ADDRESS, ready: ENQUIRIES, press: { sel: 'a.dashboard-layout-nav-link[href^="/hallkeeper"]' }, dest: { path: "^/hallkeeper/today", ...DAY_BOARD } },
  "desk>proposals": { group: "staff", start: ENQUIRIES_ADDRESS, ready: ENQUIRIES, press: more("Proposals"),
    dest: { path: "view=proposals", heading: at("h1", "Proposals"), main: at("[data-row-key], .enq-row", "proposal") } },
  "desk>clients": { group: "staff", start: ENQUIRIES_ADDRESS, ready: ENQUIRIES, press: more("Clients"),
    dest: { path: "view=search", heading: at("h1", "Clients"), main: at("[data-row-key]", "Elaine Fraser") } },
  "desk>pipeline": { group: "staff", start: ENQUIRIES_ADDRESS, ready: ENQUIRIES, press: more("Pipeline"),
    dest: { path: "view=pipeline", heading: at("h1", "Pipeline"), main: at('[data-testid^="opportunity-"], [data-row-key]') } },
  "desk>settings": { group: "staff", start: ENQUIRIES_ADDRESS, ready: ENQUIRIES, press: more("Venue settings"),
    dest: { path: "view=settings", heading: at("h2", "Venue settings"), main: at("form input") } },
  "diary>desk": { group: "staff", start: "/diary", ready: DIARY, press: more("Enquiries"), dest: { path: "view=enquiries", ...ENQUIRIES } },
  "dayboard>sheet": { group: "staff", start: "/hallkeeper/today", ready: DAY_BOARD,
    press: { open: at(".dayboard-slab", "Chamber dinner"), sel: `a[href*="/hallkeeper/${LAYOUT}"]` }, dest: { path: `^/hallkeeper/${LAYOUT}`, ...SHEET } },
  "sheet>dayboard": { group: "staff", start: `/hallkeeper/${LAYOUT}`, ready: SHEET, press: { sel: 'a[href="/hallkeeper/today"]' },
    dest: { path: "^/hallkeeper/today", ...DAY_BOARD } },
};

/** The moves a name stands for: a group, "all" of them but the live ones, or a list of their own names. */
export function movesNamed(want) {
  const names = Object.keys(MOVES);
  if (want === "all") return names.filter((name) => MOVES[name].live !== true);
  const group = names.filter((name) => MOVES[name].group === want && MOVES[name].live !== true);
  if (group.length > 0) return group;
  const listed = want.split(",");
  const unknown = listed.filter((name) => MOVES[name] === undefined);
  if (unknown.length > 0) throw new Error(`No move called ${unknown.join(" or ")}. They are: ${names.join(" ")}`);
  return listed;
}
