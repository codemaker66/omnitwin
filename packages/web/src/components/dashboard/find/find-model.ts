import { normalisePhone } from "@omnitwin/types";
import type { SearchResults } from "../../../api/clients.js";
import { freeRoomsSaid } from "../../../pages/diary/lib/day-answer.js";
import { parseGoToDate } from "../../../pages/diary/lib/go-to-date.js";
import { clientRefToSearchValue, groupResults, rowLabel, type ResultRow } from "../clients/clients-desk-format.js";
import { eventDateLong, eventDateParts } from "../enquiries/enquiry-desk-format.js";

// ---------------------------------------------------------------------------
// Find (T-635, roadmap Tier A #8): one keystroke to any record while the client
// is on the phone. What a typed name, date or page finds, in the order shown,
// and where each finding opens. Pure, so every rule here is tested directly.
//
// Every row opens something this person may open. Pages come from the
// header's own list and gates; the client search is offered only where the
// header offers Clients (the API's own gate, routes/clients.ts); a date only
// where it offers the Diary. See docs/design/find-anything-2026-10-07.
// ---------------------------------------------------------------------------

/** A page the header offers this person, in the header's order. */
export interface FindPlace {
  readonly id: string;
  readonly label: string;
  readonly href: string;
}

export type FindTarget =
  | { readonly kind: "href"; readonly href: string; readonly newTab: boolean }
  /** A finding the page itself holds (the Diary's board), handed back to it. */
  | { readonly kind: "local"; readonly id: string };

export type FindGroupKey = "date" | "board" | "pages" | "people" | "organisations" | "deals" | "proposals" | "layouts" | "search";

export interface FindRow {
  readonly key: string;
  readonly title: string;
  readonly detail: string;
  /** What the row is read out as. */
  readonly label: string;
  readonly target: FindTarget;
  /** How well it answers the words; the best leads, and Enter opens it. */
  readonly score: number;
  /** A date's answer, room by room, shown in the row itself. */
  readonly answer?: readonly FindAnswerRoom[];
}

/** One room's day, each booking its own line, as the Diary shows it. */
export interface FindAnswerRoom {
  readonly id: string;
  readonly room: string;
  readonly lines: readonly string[];
  readonly free: boolean;
}

/** A day in the Diary, room by room, in its own words (pages/diary/lib/day-answer.ts). */
export interface FindDayAnswer {
  readonly iso: string;
  readonly rooms: readonly {
    readonly id: string;
    readonly name: string;
    readonly lines: readonly string[];
    readonly free: boolean;
  }[];
}

/** What the polite region says once a day is answered: "Saturday 14 November
 *  2026: 5 of 8 rooms free." */
export function dayAnswerSaid(answer: FindDayAnswer): string {
  return `${eventDateLong(answer.iso) ?? answer.iso}: ${freeRoomsSaid(answer.rooms, false)}.`;
}

export interface FindGroup {
  readonly key: FindGroupKey;
  /** The group's heading, or null for the closing search row. */
  readonly label: string | null;
  readonly rows: readonly FindRow[];
}

/** A finding a page holds in memory, offered under the page's own heading. */
export interface FindLocalRow {
  readonly id: string;
  readonly title: string;
  readonly detail: string;
  /** "Booking", "Room": said with the title. */
  readonly kind: string;
}

/** What a page adds to Find while it is showing. The object must keep its
 *  identity across the page's renders; `find` reads the page's latest state,
 *  and `subscribe` says when that state has changed, so an open Find shows
 *  what the page holds now (a board that was still loading, a live change). */
export interface FindSource {
  readonly label: string;
  readonly find: (query: string) => readonly FindLocalRow[];
  readonly pick: (id: string) => void;
  readonly subscribe: (listener: () => void) => () => void;
}

/** The client search as Find holds it: only an answer to the query now shown counts. */
export type FindClients =
  | { readonly status: "loading"; readonly query: string }
  | { readonly status: "ready"; readonly query: string; readonly results: SearchResults }
  | { readonly status: "error"; readonly query: string };

/** Five of a kind; the search row opens the rest on the Clients desk. */
export const FIND_GROUP_LIMIT = 5;
/** The API's own bounds on a client search (routes/clients.ts SearchQuery). */
export const FIND_SEARCH_MIN = 2;
export const FIND_SEARCH_MAX = 200;
/** Fewest digits the client search takes for a phone number (services/client-search.ts). */
const PHONE_MIN_DIGITS = 6;
/** A team's word for a page counts from three letters: one letter finds pages by name. */
const PLACE_WORD_MIN = 3;

/**
 * The words a venue team uses for each page, besides its name (roadmap B3 asks
 * Blake for the team's own; these are a first list). A word may name only what
 * the page really holds.
 */
const PLACE_WORDS: Readonly<Record<string, readonly string[]>> = {
  plan: ["planner", "floor plan", "layout", "room planner"],
  diary: ["calendar", "availability", "holds", "bookings", "provisional", "dates"],
  hallkeeper: ["today", "day board", "event day", "function sheet", "setup sheet", "setup", "set-up"],
  enquiries: ["inbox", "leads", "new enquiries"],
  "log-call": ["phone call", "phone enquiry", "new enquiry", "caller", "take a message"],
  pipeline: ["deals", "opportunities", "sales", "crm"],
  reviews: ["layout sign-off", "sign-off", "approvals"],
  nights: ["last night", "closed nights", "damage", "breakages", "used on the night"],
  analytics: ["reports", "figures", "performance", "numbers"],
  proposals: ["quotes", "quotations"],
  pricing: ["prices", "rates", "price list", "room hire"],
  search: ["contacts", "people", "organisations", "client search"],
  loadouts: ["standard set-ups", "set-ups"],
  settings: ["changeovers", "turnarounds", "venue name", "address"],
  inventory: ["stock", "furniture", "equipment", "reservations"],
  rota: ["shifts", "staff", "crew", "who is on"],
  onboarding: ["access", "invitations", "accounts"],
  admin: ["platform"],
  capture: ["capture factory", "scans"],
};

/** What a page is for, said beside its name. */
const PLACE_NOTES: Readonly<Record<string, string>> = {
  plan: "Draw a layout in the room",
  diary: "Holds and bookings, room by room",
  hallkeeper: "Today's rooms and setup sheets",
  enquiries: "New and open enquiries",
  "log-call": "Write down who rang and what for",
  pipeline: "Deals by their next step",
  reviews: "Layouts waiting for sign-off",
  nights: "What was used and damaged, night by night",
  analytics: "The venue's figures",
  proposals: "Proposals and their versions",
  pricing: "Rates, and who changed them when",
  search: "People, organisations and their history",
  loadouts: "Standard set-ups for each room",
  settings: "Name, address and changeover times",
  inventory: "Stock, reservations and requests",
  rota: "Shifts and who is on",
  onboarding: "Venues, people and access",
  admin: "Platform administration",
  capture: "Room capture intake",
};

/** Trimmed, with runs of spaces folded, so what is searched is what was meant. */
export function normaliseQuery(text: string): string {
  return text.trim().replace(/\s+/gu, " ");
}

function words(text: string): string[] {
  return text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word !== "");
}

/**
 * How well a finding answers the words, the best first. A client is what most
 * people type a name for, so a client whose own name begins as typed comes
 * before a page whose name does; a page the person named comes before a
 * record that only shares the letters. A date is not a name, so it leads.
 */
const SCORE = {
  date: 100,
  /** A person's or an organisation's own name begins as typed. */
  client: 40,
  /** A finding the page itself holds, by its own title. */
  board: 38,
  page: 30,
  /** A deal's, a proposal's or a layout's title begins as typed. */
  record: 28,
  /** A later word of the page's name, a word the team uses for it, a part of one. */
  pageWord: 25,
  spoken: 20,
  spokenPart: 15,
  /** The letters stand somewhere inside. */
  holds: 10,
  /** A near spelling, or found by something the row does not show. */
  near: 5,
  /** The row that searches: never a match. */
  none: 0,
} as const;
/** The whole name typed leads what only begins so, within its kind alone. */
const WHOLE = 1;

/** How well a page answers the words: its name first, then a word of its
 *  name, then a word the team uses for it; 0 when it does not. */
function placeScore(place: FindPlace, needle: string): number {
  const label = place.label.toLowerCase();
  if (label.startsWith(needle)) return SCORE.page;
  if (!needle.includes(" ") && words(label).some((word) => word.startsWith(needle))) return SCORE.pageWord;
  if (needle.length < PLACE_WORD_MIN) return SCORE.none;
  const spoken = PLACE_WORDS[place.id] ?? [];
  if (spoken.some((word) => word.startsWith(needle))) return SCORE.spoken;
  if (!needle.includes(" ") && spoken.some((word) => words(word).some((part) => part.startsWith(needle)))) return SCORE.spokenPart;
  return SCORE.none;
}

/** Accents set aside: a name typed without them begins as the name does. */
function plain(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/** How well a name answers the words: each word typed begins a word of it, in
 *  any order ("reid anna"), else it holds the letters, else it is only near. */
function nameScore(name: string, query: string, begins: number): number {
  const typed = words(plain(query));
  const left = words(plain(name));
  if (typed.length > 0 && typed.join(" ") === left.join(" ")) return begins + WHOLE;
  const every = typed.length > 0 && typed.every((word) => {
    const at = left.findIndex((part) => part.startsWith(word));
    if (at < 0) return false;
    left.splice(at, 1);
    return true;
  });
  // Said surname first, a whole name is still the whole name.
  if (every) return begins + (left.length === 0 && words(plain(name)).every((word) => typed.includes(word)) ? WHOLE : 0);
  return plain(name).includes(plain(query)) ? SCORE.holds : SCORE.near;
}

/** Whether the words are an address or a number, which no name holds: the
 *  people the search then finds are found by it. */
function reachesSomeone(query: string): boolean {
  if (query.includes("@")) return true;
  return !/\p{L}/u.test(query) && (normalisePhone(query)?.replace(/\D/gu, "").length ?? 0) >= PHONE_MIN_DIGITS;
}

function findingScore(row: ResultRow, query: string): number {
  switch (row.kind) {
    case "person":
      if (row.rank >= 1 && reachesSomeone(query)) return SCORE.client;
      return Math.max(...row.names.map((name) => nameScore(name, query, SCORE.client)), row.rank >= 1 ? SCORE.holds : SCORE.near);
    case "user":
    case "lead":
    case "contact":
      return reachesSomeone(query) ? SCORE.client : nameScore(row.title, query, SCORE.client);
    case "account":
      return nameScore(row.title, query, SCORE.client);
    case "deal":
    case "proposal":
    case "layout":
    case "enquiry":
      return nameScore(row.title, query, SCORE.record);
  }
}

function bestOf(rows: readonly FindRow[]): number {
  return Math.max(SCORE.none, ...rows.map((row) => row.score));
}

function bestFirst(rows: readonly FindRow[]): FindRow[] {
  return [...rows].sort((a, b) => b.score - a.score);
}

/** The pages that answer the words, best first and otherwise in the header's
 *  order; every page before anything is typed. */
export function matchPlaces(query: string, places: readonly FindPlace[]): readonly FindPlace[] {
  const needle = normaliseQuery(query).toLowerCase();
  if (needle === "") return places;
  return places
    .map((place, index) => ({ place, index, score: placeScore(place, needle) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.place);
}

function offers(places: readonly FindPlace[], id: string): boolean {
  return places.some((place) => place.id === id);
}

/** Whether the words name a date ("14 Nov", "05/06/27", "today"). */
export function namesADate(query: string, today: string): boolean {
  return parseGoToDate(query, today) !== null;
}

/** Whether the words go to the client search: only for someone it answers
 *  (the shell decides: the header offers Clients and the account has its
 *  venue), within the API's bounds, and not for a date, which the Diary
 *  answers and no client is called. */
export function wantsClientSearch(query: string, canSearchClients: boolean, today: string): boolean {
  const length = normaliseQuery(query).length;
  return canSearchClients && length >= FIND_SEARCH_MIN && length <= FIND_SEARCH_MAX && !namesADate(query, today);
}

function dashboardHref(params: Readonly<Record<string, string>>): string {
  return `/dashboard?${new URLSearchParams(params).toString()}`;
}

function searchHref(query: string): string {
  return dashboardHref({ view: "search", q: query });
}

/** The day the words name, for someone who opens the Diary, or null. */
export function soughtDate(query: string, today: string, places: readonly FindPlace[]): string | null {
  return offers(places, "diary") && query !== "" ? parseGoToDate(query, today) : null;
}

function dateGroup(query: string, today: string, places: readonly FindPlace[], answered: FindDayAnswer | null): FindGroup | null {
  const iso = soughtDate(query, today, places);
  if (iso === null) return null;
  // "Saturday 14 November 2026", as the desks write a date.
  const title = eventDateLong(iso) ?? iso;
  const target: FindTarget = { kind: "href", href: `/diary?${new URLSearchParams({ date: iso, goto: iso }).toString()}`, newTab: false };
  // Answered in place once the Diary has been read for that day: the question
  // asked most on the phone, with no page to leave.
  const answer: readonly FindAnswerRoom[] | null = answered?.iso === iso
    ? answered.rooms.map((room) => ({ id: room.id, room: room.name, lines: room.lines, free: room.free }))
    : null;
  if (answer === null || answer.length === 0) {
    const detail = "See each room in the Diary";
    return { key: "date", label: "Date", rows: [{ key: `date:${iso}`, title, detail, label: `${title}, ${detail}`, score: SCORE.date, target }] };
  }
  const detail = "Open this day in the Diary";
  // Read out a sentence to a room, each booking within it after a semicolon,
  // so two bookings in the Grand Hall never sound like another room.
  const said = answer.map((room) => `${room.room}: ${room.lines.join("; ")}.`).join(" ");
  return {
    key: "date", label: "Date",
    rows: [{ key: `date:${iso}`, title, detail, label: `${title}. ${said} ${detail}`, score: SCORE.date, target, answer }],
  };
}

/** Where a client finding opens: in its own desk, by its address. */
function clientTarget(row: ResultRow, query: string): FindTarget {
  switch (row.kind) {
    case "person":
    case "user":
    case "lead":
    case "contact":
      return { kind: "href", href: dashboardHref({ view: "search", q: query, client: clientRefToSearchValue(row.ref) }), newTab: false };
    case "account":
    case "enquiry":
      return row.ref === null
        ? { kind: "href", href: searchHref(query), newTab: false }
        : { kind: "href", href: dashboardHref({ view: "search", q: query, client: clientRefToSearchValue(row.ref) }), newTab: false };
    case "deal":
      return { kind: "href", href: dashboardHref({ view: "pipeline", opportunity: row.id }), newTab: false };
    case "proposal":
      return { kind: "href", href: dashboardHref({ view: "proposals", proposal: row.id }), newTab: false };
    case "layout":
      // One the planner would refuse them stands on the Clients desk, which
      // says who can open it.
      return row.opens
        ? { kind: "href", href: `/plan/${row.id}`, newTab: true }
        : { kind: "href", href: searchHref(query), newTab: false };
  }
}

/** A row's detail as Find shows it: a deal leads with its date, which the
 *  Clients desk shows as a tile and Find has no room for. */
function findDetail(row: ResultRow): string {
  if (row.kind !== "deal") return row.detail;
  const date = eventDateParts(row.date)?.full ?? "Date TBC";
  return row.detail === "" ? date : `${date} · ${row.detail}`;
}

const CLIENT_GROUP_KEYS: Readonly<Record<string, FindGroupKey>> = {
  people: "people", organisations: "organisations", deals: "deals", proposals: "proposals", layouts: "layouts",
};

function clientGroups(clients: FindClients | null, query: string): FindGroup[] {
  if (clients === null || clients.status !== "ready" || clients.query !== query) return [];
  return groupResults(clients.results).flatMap((group) => {
    const key = CLIENT_GROUP_KEYS[group.key];
    if (key === undefined) return [];
    return [{
      key, label: group.label,
      // The best match of all found leads, so it is never one of those left out.
      rows: bestFirst(group.rows.map((row) => ({
        key: row.key, title: row.title, detail: findDetail(row), label: rowLabel(row), score: findingScore(row, query), target: clientTarget(row, query),
      }))).slice(0, FIND_GROUP_LIMIT),
    }];
  });
}

export interface FindInput {
  /** Already normalised (normaliseQuery). */
  readonly query: string;
  /** The venue's own date, "YYYY-MM-DD". */
  readonly today: string;
  readonly places: readonly FindPlace[];
  /** What the page showing found, under its heading, or null. */
  readonly board: { readonly label: string; readonly rows: readonly FindLocalRow[] } | null;
  /** Whether the client search answers this person (wantsClientSearch). */
  readonly canSearchClients: boolean;
  readonly clients: FindClients | null;
  /** The sought day as the Diary has it, once read; absent or null until then. */
  readonly dayAnswer?: FindDayAnswer | null;
  /** The groups in the order the person has begun to move through, which what
   *  arrives later never changes; absent until they move. */
  readonly held?: readonly FindGroupKey[] | null;
}

/** The clients found, led by the group that holds the best match and
 *  otherwise as the Clients desk orders them. */
function leadByBest(found: readonly FindGroup[]): FindGroup[] {
  const best = found.reduce<FindGroup | null>((top, group) => (top === null || bestOf(group.rows) > bestOf(top.rows) ? group : top), null);
  return best === null ? [] : [best, ...found.filter((group) => group !== best)];
}

/** Kept as the person met it, with a group that has arrived since placed
 *  after those they knew. */
function inHeldOrder(groups: readonly FindGroup[], held: readonly FindGroupKey[]): FindGroup[] {
  const known = held.flatMap((key) => groups.filter((group) => group.key === key));
  return [...known, ...groups.filter((group) => !held.includes(group.key))];
}

/** Everything Find shows for the words: a date first, then the page's own
 *  findings, the clients found and the pages, whichever holds the best match
 *  leading (a client before a page on a tie), then the row that searches. */
export function buildFindGroups(input: FindInput): FindGroup[] {
  const { query, today, places, board, canSearchClients, clients } = input;
  const date = dateGroup(query, today, places, input.dayAnswer ?? null);
  const boardGroups: FindGroup[] = [];
  if (board !== null && board.rows.length > 0) {
    boardGroups.push({
      key: "board", label: board.label,
      // Best first too, so that Enter opens the same one whether the clients have answered yet or not.
      rows: bestFirst(board.rows.map((row) => ({
        key: `board:${row.id}`, title: row.title, detail: row.detail,
        label: [row.title, row.kind.toLowerCase(), row.detail].filter((part) => part !== "").join(", "),
        score: nameScore(row.title, query, SCORE.board),
        target: { kind: "local", id: row.id },
      }))),
    });
  }
  const pageGroups: FindGroup[] = [];
  const needle = normaliseQuery(query).toLowerCase();
  const pages = matchPlaces(query, places);
  if (pages.length > 0) {
    pageGroups.push({
      key: "pages", label: "Pages",
      rows: pages.map((place) => {
        const detail = PLACE_NOTES[place.id] ?? "";
        return {
          key: `page:${place.id}`, title: place.label, detail,
          label: [place.label, "page", detail].filter((part) => part !== "").join(", "),
          score: needle === "" ? SCORE.none : placeScore(place, needle),
          target: { kind: "href", href: place.href, newTab: false },
        };
      }),
    });
  }
  const searched = wantsClientSearch(query, canSearchClients, today);
  const found = searched ? leadByBest(clientGroups(clients, query)) : [];
  // A stable sort: on a tie a client leads, then the page's own findings, then pages.
  const answers = [found, boardGroups, pageGroups]
    .sort((a, b) => bestOf(rowsOf(b)) - bestOf(rowsOf(a)))
    .flat();
  const ordered = [...(date === null ? [] : [date]), ...answers];
  const kept = input.held === null || input.held === undefined ? ordered : inHeldOrder(ordered, input.held);
  if (!searched) return kept;
  const title = `Search clients for “${query}”`;
  const detail = "See everything found on the Clients desk";
  return [...kept, {
    key: "search", label: null,
    rows: [{ key: "search", title, detail, label: `${title}, ${detail}`, score: SCORE.none, target: { kind: "href", href: searchHref(query), newTab: false } }],
  }];
}

export function rowsOf(groups: readonly FindGroup[]): readonly FindRow[] {
  return groups.flatMap((group) => group.rows);
}

/** The best match of everything found, or null when nothing found answers the
 *  words (the row that searches is a way on, never a match). */
export function bestRow(groups: readonly FindGroup[]): FindRow | null {
  return rowsOf(groups).reduce<FindRow | null>((best, row) => (row.score > (best?.score ?? SCORE.none) ? row : best), null);
}

/** The row Enter opens: the first, so the best finding is ready as it
 *  arrives, until the person moves to another with the arrows or the
 *  pointer; then that one for as long as it is listed, so findings arriving
 *  later never move a row the person chose. */
export function activeKeyAfter(rows: readonly FindRow[], previous: string | null, moved: boolean): string | null {
  if (moved && previous !== null && rows.some((row) => row.key === previous)) return previous;
  return rows[0]?.key ?? null;
}

function sentence(parts: readonly string[]): string {
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1) ?? ""}`;
}

/** What this person's Find covers, and nothing it does not. */
export function findScope(places: readonly FindPlace[], hasBoard: boolean, canSearchClients: boolean): string {
  const parts: string[] = [];
  if (offers(places, "diary")) parts.push("dates");
  parts.push("pages");
  if (hasBoard) parts.push("what the board has read");
  const clients = canSearchClients;
  if (clients) {
    parts.push("people");
    if (offers(places, "pipeline")) parts.push("organisations", "deals", "proposals");
    parts.push("layouts");
  }
  const said = sentence(parts);
  const capitalised = said.charAt(0).toUpperCase() + said.slice(1);
  return clients ? `${capitalised}, by a near spelling too.` : `${capitalised}.`;
}
