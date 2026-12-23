import { describe, expect, it } from "vitest";
import type { SearchResults } from "../../../../api/clients.js";
import {
  activeKeyAfter,
  bestRow,
  buildFindGroups,
  dayAnswerSaid,
  findScope,
  FIND_GROUP_LIMIT,
  matchPlaces,
  normaliseQuery,
  rowsOf,
  wantsClientSearch,
  type FindPlace,
} from "../find-model.js";

// ---------------------------------------------------------------------------
// Find's model (T-635, roadmap Tier A #8): what a typed name, date or page
// finds, in which order, and where each finding opens.
// ---------------------------------------------------------------------------

const TODAY = "2026-10-07";

const STAFF_PLACES: readonly FindPlace[] = [
  { id: "plan", label: "Plan", href: "/plan" },
  { id: "diary", label: "Diary", href: "/diary" },
  { id: "hallkeeper", label: "Hallkeeper", href: "/hallkeeper/today" },
  { id: "rota", label: "Rota", href: "/dashboard?view=rota" },
  { id: "enquiries", label: "Enquiries", href: "/dashboard?view=enquiries" },
  { id: "pipeline", label: "Pipeline", href: "/dashboard?view=pipeline" },
  { id: "reviews", label: "Pending reviews", href: "/dashboard?view=reviews" },
  { id: "proposals", label: "Proposals", href: "/dashboard?view=proposals" },
  { id: "search", label: "Clients", href: "/dashboard?view=search" },
  { id: "settings", label: "Venue settings", href: "/dashboard?view=settings" },
];

/** What sales is offered: no Clients, and so no client search (Blake's C2). */
const SALES_PLACES = STAFF_PLACES.filter((place) => place.id !== "search" && place.id !== "hallkeeper" && place.id !== "plan");
/** A hallkeeper: Clients (people and layouts), but no pipeline. */
const HALLKEEPER_PLACES = STAFF_PLACES.filter((place) => place.id !== "pipeline" && place.id !== "proposals");

const AILSA = "00000000-0000-4000-8000-000000009511";
const ACCOUNT = "00000000-0000-4000-8000-000000009521";
const ORPHAN_ACCOUNT = "00000000-0000-4000-8000-000000009522";
const DEAL = "00000000-0000-4000-8000-000000009531";
const PROPOSAL = "00000000-0000-4000-8000-000000009541";
const LAYOUT = "00000000-0000-4000-8000-000000009571";

const NOTHING: SearchResults = { users: [], guestLeads: [], configurations: [], contacts: [], accounts: [], deals: [], proposals: [] };

const HENDERSON: SearchResults = {
  ...NOTHING,
  contacts: [{ id: AILSA, name: "Ailsa Henderson", email: "ailsa@example.test", phone: null, accountName: "Henderson Family" }],
  accounts: [
    { id: ACCOUNT, name: "Henderson Family", accountType: "individual", primaryContactId: AILSA },
    { id: ORPHAN_ACCOUNT, name: "Henderson Trust", accountType: "organisation", primaryContactId: null },
  ],
  deals: [{ id: DEAL, title: "Wedding reception, 5 June", stage: "proposal_sent", preferredDate: "2027-06-05", guestCount: 160, contactName: "Ailsa Henderson" }],
  proposals: [{ id: PROPOSAL, title: "Henderson wedding proposal", status: "sent", currentVersion: 2, opportunityId: DEAL, sentAt: "2026-09-30T14:00:00.000Z" }],
  configurations: [{ id: LAYOUT, name: "Henderson rounds", spaceName: "Grand Hall", userName: "Ailsa Henderson", createdAt: "2026-09-01T10:00:00.000Z" }],
};

function build(query: string, overrides: Partial<Parameters<typeof buildFindGroups>[0]> = {}) {
  const places = overrides.places ?? STAFF_PLACES;
  return buildFindGroups({
    query: normaliseQuery(query),
    today: TODAY,
    places,
    board: null,
    // As the shell decides it for an account with its venue.
    canSearchClients: places.some((place) => place.id === "search"),
    clients: null,
    ...overrides,
  });
}

describe("normaliseQuery", () => {
  it("trims and folds runs of spaces, so what is searched is what was meant", () => {
    expect(normaliseQuery("  Ailsa   Henderson ")).toBe("Ailsa Henderson");
    expect(normaliseQuery("\t")).toBe("");
  });
});

describe("matchPlaces", () => {
  it("lists every place, in the header's order, before anything is typed", () => {
    expect(matchPlaces("", STAFF_PLACES).map((place) => place.id)).toEqual(STAFF_PLACES.map((place) => place.id));
  });

  it("finds a page by the start of its name or of any word in it", () => {
    expect(matchPlaces("pip", STAFF_PLACES).map((place) => place.id)).toEqual(["pipeline"]);
    expect(matchPlaces("reviews", STAFF_PLACES).map((place) => place.id)).toEqual(["reviews"]);
    expect(matchPlaces("Venue", STAFF_PLACES).map((place) => place.id)).toEqual(["settings"]);
  });

  it("finds a page by the words a venue team uses for it", () => {
    expect(matchPlaces("calendar", STAFF_PLACES).map((place) => place.id)).toEqual(["diary"]);
    expect(matchPlaces("holds", STAFF_PLACES).map((place) => place.id)).toEqual(["diary"]);
    expect(matchPlaces("quotes", STAFF_PLACES).map((place) => place.id)).toEqual(["proposals"]);
    expect(matchPlaces("deals", STAFF_PLACES).map((place) => place.id)).toEqual(["pipeline"]);
    expect(matchPlaces("function sheet", STAFF_PLACES).map((place) => place.id)).toEqual(["hallkeeper"]);
    expect(matchPlaces("changeover", STAFF_PLACES).map((place) => place.id)).toEqual(["settings"]);
  });

  it("matches a team's word only from three letters, so one letter finds pages by name alone", () => {
    expect(matchPlaces("p", STAFF_PLACES).map((place) => place.id)).toEqual(["plan", "pipeline", "reviews", "proposals"]);
  });

  it("puts a page named by the words ahead of one only called that", () => {
    // "sale" starts no page's name; "sales" is the Pipeline's word.
    expect(matchPlaces("sale", STAFF_PLACES).map((place) => place.id)).toEqual(["pipeline"]);
    // "set" starts "Venue settings"' second word and the Hallkeeper's "setup".
    expect(matchPlaces("set", STAFF_PLACES).map((place) => place.id)).toEqual(["settings", "hallkeeper"]);
  });

  it("never offers a page the person cannot open", () => {
    expect(matchPlaces("clients", SALES_PLACES)).toEqual([]);
    expect(matchPlaces("contacts", SALES_PLACES)).toEqual([]);
  });

  it("finds nothing for words that name no page", () => {
    expect(matchPlaces("henderson", STAFF_PLACES)).toEqual([]);
  });
});

describe("the date row", () => {
  it("answers a date said the British way with the Diary on that day, room by room", () => {
    const [first] = build("14 nov");
    expect(first?.key).toBe("date");
    expect(first?.label).toBe("Date");
    expect(first?.rows).toEqual([expect.objectContaining({
      key: "date:2026-11-14",
      title: "Saturday 14 November 2026",
      detail: "See each room in the Diary",
      target: { kind: "href", href: "/diary?date=2026-11-14&goto=2026-11-14", newTab: false },
    })]);
    expect(build("05/06/27")[0]?.rows[0]?.key).toBe("date:2027-06-05");
    expect(build("today")[0]?.rows[0]?.key).toBe("date:2026-10-07");
  });

  it("does not take a month or a name for a date", () => {
    for (const words of ["June", "May Henderson", "Grand Hall"]) {
      expect(build(words).some((group) => group.key === "date")).toBe(false);
    }
  });

  it("is offered only to those who open the Diary", () => {
    const places = STAFF_PLACES.filter((place) => place.id !== "diary");
    expect(build("14 nov", { places }).some((group) => group.key === "date")).toBe(false);
  });

  const FOURTEENTH = {
    iso: "2026-11-14",
    rooms: [
      { id: "gh", name: "Grand Hall", lines: ["Confirmed, Chamber lunch, 10:00–12:00", "Confirmed, Fraser wedding, 13:00–23:00"], free: false },
      { id: "sa", name: "Saloon", lines: ["Free from 01:00"], free: true },
    ],
  };

  it("answers in place, room by room and booking by booking, once the Diary has been read for that day, and still opens it", () => {
    const [date] = build("14 nov", { dayAnswer: FOURTEENTH });
    expect(date?.rows[0]).toEqual(expect.objectContaining({
      title: "Saturday 14 November 2026",
      detail: "Open this day in the Diary",
      answer: [
        { id: "gh", room: "Grand Hall", lines: ["Confirmed, Chamber lunch, 10:00–12:00", "Confirmed, Fraser wedding, 13:00–23:00"], free: false },
        { id: "sa", room: "Saloon", lines: ["Free from 01:00"], free: true },
      ],
      // A sentence to a room: a second booking never sounds like another room.
      label: "Saturday 14 November 2026. Grand Hall: Confirmed, Chamber lunch, 10:00–12:00; Confirmed, Fraser wedding, 13:00–23:00. Saloon: Free from 01:00. Open this day in the Diary",
      target: { kind: "href", href: "/diary?date=2026-11-14&goto=2026-11-14", newTab: false },
    }));
  });

  it("never shows another day's answer", () => {
    const [date] = build("15 nov", { dayAnswer: FOURTEENTH });
    expect(date?.rows[0]?.answer).toBeUndefined();
    expect(date?.rows[0]?.detail).toBe("See each room in the Diary");
  });

  it("says a day in short for the polite region, by what is free", () => {
    expect(dayAnswerSaid(FOURTEENTH)).toBe("Saturday 14 November 2026: 1 of 2 rooms free.");
    const all = { ...FOURTEENTH, rooms: FOURTEENTH.rooms.map((room) => ({ ...room, free: true })) };
    expect(dayAnswerSaid(all)).toBe("Saturday 14 November 2026: all 2 rooms free.");
    const none = { ...FOURTEENTH, rooms: FOURTEENTH.rooms.map((room) => ({ ...room, free: false })) };
    expect(dayAnswerSaid(none)).toBe("Saturday 14 November 2026: no room free.");
    // A venue of one room names it.
    expect(dayAnswerSaid({ iso: "2026-11-14", rooms: [FOURTEENTH.rooms[1] as (typeof FOURTEENTH.rooms)[number]] }))
      .toBe("Saturday 14 November 2026: Saloon is free.");
    expect(dayAnswerSaid({ iso: "2026-11-14", rooms: [FOURTEENTH.rooms[0] as (typeof FOURTEENTH.rooms)[number]] }))
      .toBe("Saturday 14 November 2026: Grand Hall is taken.");
    // A venue with no rooms in the Diary has none free.
    expect(dayAnswerSaid({ iso: "2026-11-14", rooms: [] })).toBe("Saturday 14 November 2026: no room free.");
  });
});

describe("client findings", () => {
  it("are grouped as the Clients desk groups them, after the pages, with the search row last", () => {
    const groups = build("henderson", { clients: { status: "ready", query: "henderson", results: HENDERSON } });
    expect(groups.map((group) => group.key)).toEqual(["people", "organisations", "deals", "proposals", "layouts", "search"]);
    expect(groups.at(-1)?.rows).toEqual([expect.objectContaining({
      key: "search", title: "Search clients for “henderson”", detail: "See everything found on the Clients desk",
      target: { kind: "href", href: "/dashboard?view=search&q=henderson", newTab: false },
    })]);
  });

  it("open where each already lives: a client on the Clients desk over the results, a deal in the pipeline, a proposal on its desk, a layout in a new tab", () => {
    const rows = rowsOf(build("henderson", { clients: { status: "ready", query: "henderson", results: HENDERSON } }));
    const target = (key: string) => rows.find((row) => row.key === key)?.target;
    expect(target(`contact:${AILSA}`)).toEqual({ kind: "href", href: `/dashboard?view=search&q=henderson&client=contact%3A${AILSA}`, newTab: false });
    expect(target(`account:${ACCOUNT}`)).toEqual({ kind: "href", href: `/dashboard?view=search&q=henderson&client=contact%3A${AILSA}`, newTab: false });
    // An organisation with no contact recorded opens the desk on what was found.
    expect(target(`account:${ORPHAN_ACCOUNT}`)).toEqual({ kind: "href", href: "/dashboard?view=search&q=henderson", newTab: false });
    expect(target(`deal:${DEAL}`)).toEqual({ kind: "href", href: `/dashboard?view=pipeline&opportunity=${DEAL}`, newTab: false });
    expect(target(`proposal:${PROPOSAL}`)).toEqual({ kind: "href", href: `/dashboard?view=proposals&proposal=${PROPOSAL}`, newTab: false });
    expect(target(`layout:${LAYOUT}`)).toEqual({ kind: "href", href: `/plan/${LAYOUT}`, newTab: true });
  });

  it("never offer the planner for a layout it would refuse them: the Clients desk says who can open it", () => {
    const refused: SearchResults = { ...HENDERSON, configurations: HENDERSON.configurations.map((layout) => ({ ...layout, opens: false })) };
    const [layout] = rowsOf(build("henderson", { clients: { status: "ready", query: "henderson", results: refused } }))
      .filter((row) => row.key === `layout:${LAYOUT}`);
    expect(layout?.target).toEqual({ kind: "href", href: "/dashboard?view=search&q=henderson", newTab: false });
    expect(layout?.detail).toBe("Grand Hall · Ailsa Henderson · a manager or hallkeeper can open it");
    expect(layout?.label).toBe("Henderson rounds, layout, Grand Hall · Ailsa Henderson · a manager or hallkeeper can open it");
    // One it says they may open is offered as before.
    const theirs: SearchResults = { ...HENDERSON, configurations: HENDERSON.configurations.map((row) => ({ ...row, opens: true })) };
    expect(rowsOf(build("henderson", { clients: { status: "ready", query: "henderson", results: theirs } }))
      .find((row) => row.key === `layout:${LAYOUT}`)?.target).toEqual({ kind: "href", href: `/plan/${LAYOUT}`, newTab: true });
  });

  it("are read out as the Clients desk reads them", () => {
    const rows = rowsOf(build("henderson", { clients: { status: "ready", query: "henderson", results: HENDERSON } }));
    expect(rows.find((row) => row.key === `deal:${DEAL}`)?.label).toBe("Wedding reception, 5 June, deal, Saturday 5 June 2027, Proposal sent · Ailsa Henderson · 160 guests");
    expect(rows.find((row) => row.key === `layout:${LAYOUT}`)?.label).toContain("opens in a new tab");
  });

  it("show at most five of a kind; the search row opens the rest", () => {
    const many: SearchResults = {
      ...NOTHING,
      contacts: Array.from({ length: 9 }, (_, index) => ({
        id: `00000000-0000-4000-8000-0000000096${String(index).padStart(2, "0")}`, name: `Henderson ${String(index)}`,
        email: `h${String(index)}@example.test`, phone: null, accountName: null,
      })),
    };
    const people = build("henderson", { clients: { status: "ready", query: "henderson", results: many } }).find((group) => group.key === "people");
    expect(people?.rows).toHaveLength(FIND_GROUP_LIMIT);
  });

  it("are never an answer to an earlier query", () => {
    const groups = build("hendersen", { clients: { status: "ready", query: "henderson", results: HENDERSON } });
    expect(groups.map((group) => group.key)).toEqual(["search"]);
  });

  it("keep the search row while the search is on its way", () => {
    const groups = build("henderson", { clients: { status: "loading", query: "henderson" } });
    expect(rowsOf(groups).map((row) => row.key)).toEqual(["search"]);
  });

  it("are not offered to those the client search refuses", () => {
    const groups = build("henderson", { places: SALES_PLACES, clients: null });
    expect(groups).toEqual([]);
    expect(wantsClientSearch("henderson", false, TODAY)).toBe(false);
  });

  it("are not searched for a date, which the Diary answers and no client is called", () => {
    expect(wantsClientSearch("14 nov", true, TODAY)).toBe(false);
    expect(wantsClientSearch("today", true, TODAY)).toBe(false);
    expect(build("14 nov").map((group) => group.key)).toEqual(["date"]);
    // A month alone names no date, so a name like "May" is still searched.
    expect(wantsClientSearch("May", true, TODAY)).toBe(true);
  });

  it("show a deal's date first, as the Clients desk's tile does", () => {
    const rows = rowsOf(build("henderson", { clients: { status: "ready", query: "henderson", results: HENDERSON } }));
    expect(rows.find((row) => row.key === `deal:${DEAL}`)?.detail).toBe("Sat 5 Jun 2027 · Proposal sent · Ailsa Henderson · 160 guests");
  });

  it("are searched from two characters, as the API asks", () => {
    expect(wantsClientSearch("h", true, TODAY)).toBe(false);
    expect(wantsClientSearch("he", true, TODAY)).toBe(true);
    expect(build("h").some((group) => group.key === "search")).toBe(false);
  });
});

// Enter opens the first row, so the first row is the best match: not whatever
// the first group happens to hold.
describe("the best match", () => {
  const PRINGLE = "00000000-0000-4000-8000-000000009512";
  const OTHER = "00000000-0000-4000-8000-000000009513";
  const PLACES: readonly FindPlace[] = [...STAFF_PLACES, { id: "pricing", label: "Pricing", href: "/dashboard?view=pricing" }];
  const person = (id: string, name: string, rank = 1): NonNullable<SearchResults["people"]>[number] => ({
    ref: { kind: "contact", id }, name, email: `${id.slice(-4)}@example.test`, phone: null, rank, records: [{ kind: "contact", id }],
  });
  const ready = (query: string, results: Partial<SearchResults>) =>
    ({ status: "ready" as const, query, results: { ...NOTHING, people: [], peopleComplete: true, ...results } });
  const first = (query: string, results: Partial<SearchResults>) =>
    rowsOf(build(query, { places: PLACES, clients: ready(query, results) }))[0]?.key;

  it("puts a client whose own name begins as typed before a page whose name does", () => {
    expect(first("pri", { people: [person(PRINGLE, "Morag Pringle")] })).toBe(`contact:${PRINGLE}`);
    expect(first("pricing", { people: [person(PRINGLE, "Pricing Partners")] })).toBe(`contact:${PRINGLE}`);
    // An organisation is a client by its own name too.
    expect(first("pri", { accounts: [{ id: ACCOUNT, name: "Printworks Ltd", accountType: "company", primaryContactId: AILSA }] })).toBe(`account:${ACCOUNT}`);
  });

  it("puts a page whose name begins as typed before a client only near it, and a layout or a deal", () => {
    expect(first("pri", { people: [person(PRINGLE, "Capri Rossi")] })).toBe("page:pricing");
    expect(first("pricing", { people: [person(PRINGLE, "Morag Prising", 0.6)] })).toBe("page:pricing");
    expect(first("pri", { configurations: [{ id: LAYOUT, name: "Prizegiving", spaceName: null, userName: null, createdAt: "2026-09-01T10:00:00.000Z" }] }))
      .toBe("page:pricing");
  });

  it("puts the whole name typed first, then a name that begins so, then one that only holds the letters", () => {
    const people = [person(OTHER, "Joanna Reid"), person(PRINGLE, "Anna Reid-Pringle"), person(AILSA, "Anna Reid")];
    expect(rowsOf(build("anna reid", { places: PLACES, clients: ready("anna reid", { people }) })).slice(0, 3).map((row) => row.title))
      .toEqual(["Anna Reid", "Anna Reid-Pringle", "Joanna Reid"]);
    // Said surname first, or with an accent left out.
    expect(first("reid anna", { people })).toBe(`contact:${AILSA}`);
    expect(first("eilis", { people: [person(OTHER, "Neilis Gray"), person(PRINGLE, "Éilis Gray")] })).toBe(`contact:${PRINGLE}`);
  });

  it("opens a client by an address or a number, which no name holds", () => {
    expect(first("9512@exam", { people: [person(PRINGLE, "Morag Pringle")], configurations: [] })).toBe(`contact:${PRINGLE}`);
    expect(first("0141 555 0177", { people: [person(PRINGLE, "Morag Pringle")] })).toBe(`contact:${PRINGLE}`);
    // Before a layout somebody named by the same address or number.
    const layout = (name: string) => [{ id: LAYOUT, name, spaceName: "Grand Hall", userName: null, createdAt: "2026-09-01T10:00:00.000Z" }];
    expect(first("9512@example.test", { people: [person(PRINGLE, "Morag Pringle")], configurations: layout("9512@example.test tables") })).toBe(`contact:${PRINGLE}`);
    expect(first("0141 555 0177", { people: [person(PRINGLE, "Morag Pringle")], configurations: layout("0141 555 0177 dinner") })).toBe(`contact:${PRINGLE}`);
  });

  it("knows a client by the name of any of their records", () => {
    expect(first("pri", {
      people: [{ ...person(AILSA, "Ailsa Henderson"), records: [{ kind: "contact", id: AILSA }, { kind: "user", id: PRINGLE }] }],
      users: [{ id: PRINGLE, displayName: "Ailsa Pringle", organizationName: null, email: "a@example.test", phone: null, configurationCount: 0, enquiryCount: 1 }],
    })).toBe(`contact:${AILSA}`);
  });

  it("leads with the kind that holds the best match, and keeps the desk's order after it", () => {
    const groups = build("henderson rounds", { clients: ready("henderson rounds", {
      ...HENDERSON, people: [person(AILSA, "Ailsa Henderson", 0.7)],
    }) });
    expect(groups.map((group) => group.key)).toEqual(["layouts", "people", "organisations", "deals", "proposals", "search"]);
    expect(bestRow(groups)?.key).toBe(`layout:${LAYOUT}`);
  });

  it("is nothing when only the row that searches is left", () => {
    expect(bestRow(build("zzyzx", { clients: ready("zzyzx", {}) }))).toBeNull();
    expect(bestRow([])).toBeNull();
  });

  it("keeps the order a person has moved within, with what arrives after it", () => {
    const query = "pri";
    const clients = ready(query, { people: [person(PRINGLE, "Morag Pringle")] });
    expect(build(query, { places: PLACES, clients }).map((group) => group.key)).toEqual(["people", "pages", "search"]);
    expect(build(query, { places: PLACES, clients, held: ["pages", "search"] }).map((group) => group.key)).toEqual(["pages", "people", "search"]);
  });

  it("shows one row for one human, opening their one file", () => {
    const joined = { ...person(AILSA, "Ailsa Henderson"), records: [{ kind: "contact" as const, id: AILSA }, { kind: "user" as const, id: PRINGLE }] };
    const rows = rowsOf(build("henderson", { clients: ready("henderson", { ...HENDERSON, people: [joined] }) }));
    expect(rows.filter((row) => row.title === "Ailsa Henderson")).toEqual([expect.objectContaining({
      key: `contact:${AILSA}`, target: { kind: "href", href: `/dashboard?view=search&q=henderson&client=contact%3A${AILSA}`, newTab: false },
    })]);
  });
});

describe("the board's own findings", () => {
  it("come after a date and before the pages, under the board's own name", () => {
    const groups = build("13 nov", {
      board: { label: "On the board", rows: [{ id: "booking:b1", title: "Chamber dinner", detail: "Grand Hall · 19:00", kind: "Booking" }] },
    });
    expect(groups.map((group) => group.key)).toEqual(["date", "board"]);
    expect(groups[1]?.label).toBe("On the board");
    expect(groups[1]?.rows[0]).toEqual(expect.objectContaining({
      key: "board:booking:b1", title: "Chamber dinner", label: "Chamber dinner, booking, Grand Hall · 19:00",
      target: { kind: "local", id: "booking:b1" },
    }));
  });

  it("are listed best first, so Enter opens the same one before the clients have answered and after", () => {
    // The board found the first by its client's name, which its title does not say.
    const board = { label: "On the board", rows: [
      { id: "booking:b1", title: "Harvest supper", detail: "Morag Reid · Grand Hall", kind: "Booking" },
      { id: "booking:b2", title: "Reid dinner", detail: "Saloon", kind: "Booking" },
      { id: "booking:b3", title: "Spring supper", detail: "Morag Reid · Saloon", kind: "Booking" },
    ] };
    const waiting = build("reid", { board });
    const answered = build("reid", { board, clients: { status: "ready", query: "reid", results: { ...NOTHING, people: [], peopleComplete: true } } });
    // Enter while the clients are still being asked opens the best match of all; afterwards it opens the first row.
    expect(bestRow(waiting)?.key).toBe("board:booking:b2");
    expect(activeKeyAfter(rowsOf(answered), null, false)).toBe("board:booking:b2");
    // The rest keep the board's own order.
    expect(answered[0]?.rows.map((row) => row.title)).toEqual(["Reid dinner", "Harvest supper", "Spring supper"]);
  });
});

describe("activeKeyAfter", () => {
  const rows = rowsOf(build("henderson", { clients: { status: "ready", query: "henderson", results: HENDERSON } }));

  it("is the first row until the person moves", () => {
    expect(activeKeyAfter(rows, "search", false)).toBe(`contact:${AILSA}`);
  });

  it("stays on the row the person moved to while more arrive", () => {
    expect(activeKeyAfter(rows, `deal:${DEAL}`, true)).toBe(`deal:${DEAL}`);
  });

  it("falls back to the first row when the one moved to has gone, and to none when nothing is listed", () => {
    expect(activeKeyAfter(rows, "deal:gone", true)).toBe(`contact:${AILSA}`);
    expect(activeKeyAfter([], "search", true)).toBeNull();
  });
});

describe("findScope", () => {
  it("says what this person's Find covers, and nothing it does not", () => {
    expect(findScope(STAFF_PLACES, false, true)).toBe("Dates, pages, people, organisations, deals, proposals and layouts, by a near spelling too.");
    expect(findScope(HALLKEEPER_PLACES, false, true)).toBe("Dates, pages, people and layouts, by a near spelling too.");
    expect(findScope(SALES_PLACES, false, false)).toBe("Dates and pages.");
    expect(findScope(SALES_PLACES, true, false)).toBe("Dates, pages and what the board has read.");
  });
});
