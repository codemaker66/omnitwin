import { describe, expect, it } from "vitest";
import {
  CLIENT_FILE_ENTRY_KINDS, CLIENT_FILE_STATES, CLIENT_FILE_TYPES, REQUEST_OUTCOMES,
  type ClientFileEntry, type ClientFileEntryKind, type ClientFileFacts, type LiveClientFile,
} from "@omnitwin/types";
import {
  detailWords, elsewhereWords, entryKindWords, entryStateWords, entryTypeWords, fileMoment, fileSpan, fileView, lineLabel, notShownWords,
  nothingWords, recordsWords,
  type FileLine, type FileReader, type FileView,
} from "../client-file-format.js";

// ---------------------------------------------------------------------------
// A client's file in the office's words: every kind and every stored state
// has its words, each line stands where it belongs on the venue's own clock,
// opens only what the reader's role opens, and says no more than is known.
// ---------------------------------------------------------------------------

/** 11:00 in Glasgow on Tuesday 22 December 2026. */
const NOW = Date.parse("2026-12-22T11:00:00.000Z");
const EVERYTHING: FileReader = { commercial: true, diary: true, events: true };
const SALES: FileReader = { commercial: true, diary: true, events: false };
const HALLKEEPER: FileReader = { commercial: false, diary: true, events: true };
const DEAL = "00000000-0000-4000-8000-00000000d001";
const PROPOSAL = "00000000-0000-4000-8000-00000000d002";
const EVENT = "00000000-0000-4000-8000-00000000d003";

const ROUTES: Readonly<Record<ClientFileEntryKind, (id: string) => string>> = {
  enquiry: (id) => `/enquiries/${id}`,
  deal: (id) => `/opportunities/${id}`,
  "deal-note": () => `/opportunities/${DEAL}`,
  "follow-up": () => `/opportunities/${DEAL}`,
  proposal: (id) => `/proposals/${id}`,
  "proposal-version": () => `/proposals/${PROPOSAL}/versions/2`,
  agreement: () => `/proposals/${PROPOSAL}/contract`,
  signature: () => `/proposals/${PROPOSAL}/contract`,
  "recorded-signature": () => `/proposals/${PROPOSAL}/contract`,
  "deposit-request": () => `/proposals/${PROPOSAL}/deposit`,
  "deposit-payment": () => `/proposals/${PROPOSAL}/deposit`,
  payment: () => `/proposals/${PROPOSAL}/payments`,
  booking: (id) => `/bookings/${id}`,
  event: (id) => `/events/${id}`,
  request: (id) => `/requests/${id}`,
  conversation: (id) => `/threads/${id}`,
};

let made = 0;
function entry(kind: ClientFileEntryKind, at: string, facts?: ClientFileFacts, id = `${kind}-${String(made += 1)}`): ClientFileEntry {
  return { kind, id, at, summary: "an older page's line", route: ROUTES[kind](id), ...(facts === undefined ? {} : { facts }) };
}

function file(entries: readonly ClientFileEntry[], complete = true, enquiriesElsewhere: number | undefined = 0): LiveClientFile {
  return {
    status: "live", complete, entries: [...entries], layouts: [], enquiriesElsewhere,
    person: { name: "Ailsa Henderson", emails: [], phones: [], records: [], organisation: null, role: null },
  };
}

function view(entries: readonly ClientFileEntry[], reader: FileReader = EVERYTHING): FileView {
  return fileView(file(entries), reader, NOW);
}

function only(entries: readonly ClientFileEntry[], reader: FileReader = EVERYTHING): FileLine {
  const { toCome, history } = view(entries, reader);
  const lines = [...toCome, ...history.flatMap((year) => year.lines)];
  const [line] = lines;
  if (line === undefined || lines.length !== 1) throw new Error(`Expected one line, found ${String(lines.length)}`);
  return line;
}

const words = (line: FileLine): string => [line.what, line.title, ...line.details].filter((part) => part !== null).join(" | ");

describe("the words of every record", () => {
  /** Words a person reads: a capital first, and nothing of a stored code. */
  const isWords = (value: string | null, code: string): void => {
    expect(value, code).not.toBeNull();
    expect(value, code).toMatch(/^[A-Z]/u);
    expect(value, code).not.toContain("_");
    expect(value, code).not.toBe(code);
  };

  it("has words for every kind, state and type the API can send, and never shows the stored code", () => {
    for (const kind of CLIENT_FILE_ENTRY_KINDS) {
      isWords(entryKindWords(kind), kind);
      expect(entryKindWords(kind), kind).not.toBe("Another record");
      for (const state of CLIENT_FILE_STATES[kind]) isWords(entryStateWords(kind, state), `${kind} ${state}`);
      for (const type of CLIENT_FILE_TYPES[kind]) isWords(entryTypeWords(kind, type), `${kind} ${type}`);
    }
  });

  it("says every one of them on its line without a stored code", () => {
    for (const kind of CLIENT_FILE_ENTRY_KINDS) {
      const states: readonly (string | undefined)[] = CLIENT_FILE_STATES[kind].length === 0 ? [undefined] : CLIENT_FILE_STATES[kind];
      const types: readonly (string | undefined)[] = CLIENT_FILE_TYPES[kind].length === 0 ? [undefined] : CLIENT_FILE_TYPES[kind];
      for (const state of states) {
        for (const type of types) {
          const said = lineLabel(only([entry(kind, "2026-11-02T09:00:00.000Z", { state, type, startsAt: "2027-06-05T14:00:00.000Z" })]));
          expect(said, `${kind} ${String(state)} ${String(type)}`).not.toMatch(/_|\bundefined\b|\bnull\b/u);
        }
      }
    }
    for (const outcome of REQUEST_OUTCOMES) {
      const line = only([entry("request", "2026-11-02T09:00:00.000Z", { state: "resolved", type: "chairs", outcome })]);
      expect(words(line), outcome).not.toMatch(/_/u);
      expect(line.details, outcome).toHaveLength(1);
    }
  });

  it("says a kind and a state it does not know yet in plain words, never by their codes", () => {
    const newer: ClientFileEntry = {
      kind: "loyalty_card", id: "x", at: "2026-11-02T09:00:00.000Z", summary: "loyalty_card · gold_tier", route: "/loyalty/x", facts: { title: "gold_tier", state: "gold_tier" },
    };
    expect(only([newer])).toMatchObject({ what: "Another record", title: null, details: [], opening: null });
    const moved = only([entry("deal", "2026-11-02T09:00:00.000Z", { title: "Wedding", state: "gone_quiet" })]);
    expect(words(moved)).toBe("Deal | Wedding");
  });

  it("says what each record is in the office's own words", () => {
    const say = (kind: ClientFileEntryKind, facts: ClientFileFacts): string => words(only([entry(kind, "2026-11-02T09:00:00.000Z", facts)]));
    expect(say("enquiry", { state: "submitted", type: "wedding", day: "2027-06-05", guests: 120, room: "Grand Hall" }))
      .toBe("Enquiry | Wedding, for Sat 5 Jun 2027 | New | 120 guests | Grand Hall");
    // 0 is a number nobody has given.
    expect(say("enquiry", { state: "submitted", type: "wedding", day: "2027-06-05", guests: 0, room: "Grand Hall" }))
      .toBe("Enquiry | Wedding, for Sat 5 Jun 2027 | New | Grand Hall");
    expect(say("deal", { title: "Henderson wedding", state: "proposal_sent", day: "2027-06-05", guests: 0 }))
      .toBe("Deal | Henderson wedding | Proposal sent | for Sat 5 Jun 2027");
    expect(say("enquiry", { state: "approved" })).toBe("Enquiry | Occasion not given, no date given | Approved | room not chosen");
    expect(say("deal", { title: "Henderson wedding", state: "proposal_sent", amountMinor: 1_250_000, currency: "GBP", day: "2027-06-05", guests: 160 }))
      .toBe("Deal | Henderson wedding | Proposal sent | worth £12,500.00 | for Sat 5 Jun 2027 | 160 guests");
    expect(say("deal", { title: "Henderson wedding", state: "archived", won: true })).toBe("Deal | Henderson wedding | Won, now archived");
    expect(say("deal-note", { type: "call", text: "Rang about the menu" })).toBe("Call | Rang about the menu");
    // The version the client was sent, never one saved since.
    expect(say("proposal", { title: "Wedding proposal", state: "changes_requested", sentAt: "2026-10-10T09:00:00.000Z", version: 2 }))
      .toBe("Proposal | Wedding proposal | Changes asked for | version 2 sent Sat 10 Oct 2026, 10:00");
    expect(say("proposal", { title: "Wedding proposal", state: "changes_requested", sentAt: "2026-10-10T09:00:00.000Z" }))
      .toBe("Proposal | Wedding proposal | Changes asked for | sent Sat 10 Oct 2026, 10:00");
    expect(say("signature", { title: "Wedding proposal", signer: "Ailsa Henderson", version: 1 }))
      .toBe("Agreement signed | Wedding proposal | by Ailsa Henderson | version 1");
    const onPaper: ClientFileFacts = { title: "Wedding proposal", signer: "Ailsa Henderson", version: 1, type: "paper", day: "2026-10-30" };
    expect(say("recorded-signature", onPaper)).toBe("Agreement signed on paper | Wedding proposal | by Ailsa Henderson | on Fri 30 Oct 2026 | version 1");
    // One that was taken back is never read as a signature that stands.
    expect(say("recorded-signature", { ...onPaper, state: "taken_back" }))
      .toBe("Agreement signed on paper | Wedding proposal | Record taken back | by Ailsa Henderson | on Fri 30 Oct 2026 | version 1");
    expect(say("recorded-signature", { ...onPaper, type: "by_drone" }))
      .toBe("Agreement recorded as signed | Wedding proposal | by Ailsa Henderson | on Fri 30 Oct 2026 | version 1");
    expect(say("deposit-request", { title: "Wedding proposal", amountMinor: 25_000, currency: "GBP", state: "requested" }))
      .toBe("Deposit asked for | £250.00 | Not paid yet | Wedding proposal");
    const cheque: ClientFileFacts = { title: "Wedding proposal", amountMinor: 25_000, currency: "GBP", type: "received", method: "cheque", day: "2026-10-30" };
    expect(say("payment", cheque)).toBe("Payment received | £250.00 | by cheque | on Fri 30 Oct 2026 | Wedding proposal");
    // One that was written down in error is never read as money the venue holds.
    expect(say("payment", { ...cheque, state: "taken_back" })).toBe("Payment received | £250.00 | Record taken back | by cheque | on Fri 30 Oct 2026 | Wedding proposal");
    expect(say("payment", { ...cheque, type: "given_back", method: "by_drone" })).toBe("Money given back | £250.00 | on Fri 30 Oct 2026 | Wedding proposal");
    expect(say("request", { type: "chairs", quantity: 12, text: "By the bar", state: "resolved", outcome: "not_possible" }))
      .toMatch(/^Request \| .+ × 12 \| By the bar \| /u);
    expect(say("conversation", { title: "Menu", type: "client-facing", messages: 1 })).toBe("Conversation | Menu | With the client | 1 message");
  });

  /** A deal made on Monday 2 November 2026, and what its line says of it. */
  const deal = (facts: ClientFileFacts): string =>
    words(only([entry("deal", "2026-11-02T09:00:00.000Z", { title: "Henderson wedding", ...facts })]));

  it("says the day a deal was won or lost, on the venue's clock", () => {
    expect(deal({ state: "won", won: true, stateSince: "2026-12-01T10:00:00.000Z" })).toBe("Deal | Henderson wedding | Won on Tue 1 Dec 2026");
    // Half past eleven on a summer night in UTC is the next day in Glasgow.
    expect(deal({ state: "lost", won: false, stateSince: "2027-06-11T23:30:00.000Z" })).toBe("Deal | Henderson wedding | Lost on Sat 12 Jun 2027");
  });

  it("says won or lost alone where no day came with it", () => {
    expect(deal({ state: "won", won: true })).toBe("Deal | Henderson wedding | Won");
    expect(deal({ state: "lost", won: false })).toBe("Deal | Henderson wedding | Lost");
    expect(deal({ state: "won", won: true, stateSince: "not a date" })).toBe("Deal | Henderson wedding | Won");
    // The day an archived deal was filed is not the day it was won, and one
    // still being worked on gives no day at all.
    expect(deal({ state: "archived", won: true, stateSince: "2026-12-01T10:00:00.000Z" })).toBe("Deal | Henderson wedding | Won, now archived");
    expect(deal({ state: "archived", won: false, stateSince: "2026-12-01T10:00:00.000Z" })).toBe("Deal | Henderson wedding | Archived");
    expect(deal({ state: "proposal_sent", won: false, stateSince: "2026-12-01T10:00:00.000Z" })).toBe("Deal | Henderson wedding | Proposal sent");
  });

  it("begins what stands under a title with a capital, and does not repeat that a task to do is to do", () => {
    const signed = only([entry("signature", "2026-11-02T09:00:00.000Z", { signer: "Ailsa Henderson", version: 1 })]);
    expect(detailWords(signed)).toBe("By Ailsa Henderson · version 1");
    expect(only([entry("follow-up", "2026-11-02T09:00:00.000Z", { title: "Ring", state: "open" })]).details).toEqual([]);
    expect(only([entry("follow-up", "2026-11-02T09:00:00.000Z", { title: "Ring", state: "cancelled" })]).details).toEqual(["Cancelled"]);
  });

  it("names a hold by its place among the options, and says what a booking that no longer stands was", () => {
    const booking = (facts: ClientFileFacts): string =>
      words(only([entry("booking", "2026-11-02T09:00:00.000Z", { title: "Henderson wedding", startsAt: "2027-06-05T14:00:00.000Z", room: "Grand Hall", ...facts })]));
    expect(booking({ type: "ink", state: "ink" })).toContain("Booking | Henderson wedding | Confirmed | Grand Hall");
    expect(booking({ type: "hold", state: "hold", rank: 2, joint: false })).toContain("| 2nd option |");
    expect(booking({ type: "hold", state: "hold", rank: 1, joint: true })).toContain("| Joint 1st |");
    expect(booking({ type: "hold", state: "hold" })).toContain("| Provisional |");
    expect(booking({ type: "hold", state: "released" })).toBe("Booking | Henderson wedding | Released | was Provisional | Grand Hall | for Sat 5 Jun 2027, 15:00");
    expect(booking({ type: "viewing", state: "viewing" })).toMatch(/^Viewing \| Henderson wedding \| Grand Hall/u);
    expect(booking({ type: "viewing", state: "cancelled" })).toMatch(/^Viewing \| Henderson wedding \| Cancelled \| Grand Hall/u);
  });

  it("gives an entry an older API sends without its facts its kind and its time, and none of its codes", () => {
    const line = only([{ ...entry("deal", "2026-11-02T09:00:00.000Z"), summary: "Deal · Henderson wedding · proposal_sent" }]);
    expect(line).toMatchObject({ what: "Deal", title: null, details: [], when: "Mon 2 Nov 2026, 09:00" });
    expect(line.opening).toMatchObject({ kind: "deal" });
  });
});

describe("the venue's own clock", () => {
  it("reads half past midnight in summer as the day it is in Glasgow, not the day before", () => {
    expect(fileMoment("2027-06-11T23:30:00.000Z")).toBe("Sat 12 Jun 2027, 00:30");
    expect(fileMoment("2027-12-07T00:30:00.000Z")).toBe("Tue 7 Dec 2027, 00:30");
    const line = only([entry("booking", "2026-11-02T09:00:00.000Z", {
      title: "Get-out", type: "ink", state: "ink", startsAt: "2027-06-11T23:30:00.000Z", endsAt: "2027-06-12T01:00:00.000Z",
    })]);
    expect(line.when).toBe("Sat 12 Jun 2027, 00:30–02:00");
    // The Diary opens on that day too.
    expect(line.opening).toMatchObject({ href: "/diary?date=2027-06-12&goto=2027-06-12" });
  });

  it("holds on both sides of a clock change, and through the night it happens", () => {
    // Clocks go back on Sunday 31 October 2027 and forward on Sunday 28 March 2027.
    expect(fileSpan("2027-10-30T18:00:00.000Z", "2027-10-31T00:30:00.000Z")).toBe("Sat 30 Oct 2027, 19:00–01:30");
    expect(fileSpan("2027-10-31T18:00:00.000Z", "2027-10-31T22:00:00.000Z")).toBe("Sun 31 Oct 2027, 18:00–22:00");
    expect(fileSpan("2027-03-27T19:00:00.000Z", "2027-03-28T01:30:00.000Z")).toBe("Sat 27 Mar 2027, 19:00–02:30");
    expect(fileSpan("2027-03-28T18:00:00.000Z", "2027-03-28T22:00:00.000Z")).toBe("Sun 28 Mar 2027, 19:00–23:00");
  });

  it("names the day a function ends once it runs past the night, and only the start where no end is kept", () => {
    expect(fileSpan("2027-06-04T14:00:00.000Z", "2027-06-06T10:00:00.000Z")).toBe("Fri 4 Jun 2027, 15:00 to Sun 6 Jun 2027, 11:00");
    expect(fileSpan("2027-06-05T14:00:00.000Z", "2027-06-05T23:00:00.000Z")).toBe("Sat 5 Jun 2027, 15:00–00:00");
    expect(fileSpan("2027-06-05T14:00:00.000Z", undefined)).toBe("Sat 5 Jun 2027, 15:00");
    expect(fileSpan("not a time", undefined)).toBe("Date not recorded");
  });

  it("files a record made in the first minutes of a new year under that year", () => {
    // Half past midnight on 1 July 2026 in Glasgow, and on 1 January 2026.
    const years = view([entry("enquiry", "2025-12-31T23:59:00.000Z", { state: "submitted" }), entry("enquiry", "2026-01-01T00:01:00.000Z", { state: "submitted" })]).history;
    expect(years.map((year) => [year.year, year.lines.length])).toEqual([["2026", 1], ["2025", 1]]);
  });
});

describe("where each line stands", () => {
  const booking = (id: string, facts: ClientFileFacts, at = "2026-10-01T09:00:00.000Z"): ClientFileEntry =>
    entry("booking", at, { title: id, type: "ink", state: "ink", ...facts }, id);
  const placed = (entries: readonly ClientFileEntry[]): { toCome: string[]; history: string[] } => {
    const { toCome, history } = view(entries);
    const id = (line: FileLine): string => line.key.slice(line.key.indexOf(":") + 1);
    return { toCome: toCome.map(id), history: history.flatMap((year) => year.lines).map(id) };
  };

  it("sets what is still to come apart, soonest first, above the history newest first, each record once", () => {
    const entries = [
      booking("june", { startsAt: "2027-06-05T14:00:00.000Z", endsAt: "2027-06-05T23:00:00.000Z" }),
      booking("last-year", { startsAt: "2025-05-10T14:00:00.000Z", endsAt: "2025-05-10T22:00:00.000Z" }, "2024-11-01T09:00:00.000Z"),
      booking("released", { state: "released", type: "hold", startsAt: "2027-07-05T14:00:00.000Z" }, "2026-09-01T09:00:00.000Z"),
      entry("event", "2026-10-02T09:00:00.000Z", { title: "Wedding", state: "in_planning", startsAt: "2027-06-05T14:00:00.000Z" }, "event"),
      entry("follow-up", "2026-10-03T09:00:00.000Z", { title: "Ring about the menu", state: "open", dueAt: "2026-12-20T12:00:00.000Z" }, "overdue"),
      entry("follow-up", "2026-10-03T09:00:00.000Z", { title: "Some day", state: "open" }, "undated"),
      entry("follow-up", "2026-10-03T09:00:00.000Z", { title: "Sent the dates", state: "done", doneAt: "2026-11-20T12:00:00.000Z" }, "done"),
      entry("enquiry", "2026-09-15T09:00:00.000Z", { state: "approved", day: "2027-06-05" }, "enquiry"),
    ];
    const { toCome, history } = placed(entries);
    expect(toCome).toEqual(["overdue", "june", "event", "undated"]);
    expect(history).toEqual(["done", "enquiry", "released", "last-year"]);
    expect([...toCome, ...history].sort()).toEqual(entries.map((made) => made.id).sort());
  });

  it("keeps a booking ahead until it is over: today's all day where no end is kept, and tonight's until it ends", () => {
    expect(placed([
      booking("on-now", { startsAt: "2026-12-22T09:00:00.000Z", endsAt: "2026-12-22T12:00:00.000Z" }),
      booking("just-over", { startsAt: "2026-12-22T08:00:00.000Z", endsAt: "2026-12-22T11:00:00.000Z" }),
      booking("today-no-end", { startsAt: "2026-12-22T09:00:00.000Z" }),
      booking("yesterday-no-end", { startsAt: "2026-12-21T20:00:00.000Z" }),
    ])).toEqual({ toCome: ["on-now", "today-no-end"], history: ["just-over", "yesterday-no-end"] });
  });

  it("says when a follow-up is due, and marks the one owed now", () => {
    const task = (dueAt?: string): FileLine => only([entry("follow-up", "2026-10-03T09:00:00.000Z", { title: "Ring", state: "open", ...(dueAt === undefined ? {} : { dueAt }) })]);
    expect(task("2026-12-20T12:00:00.000Z")).toMatchObject({ when: "Overdue by 2 days", pressing: true });
    expect(task("2026-12-22T17:00:00.000Z")).toMatchObject({ when: "Due today", pressing: true });
    expect(task("2027-01-14T12:00:00.000Z")).toMatchObject({ when: "Due 14 Jan 2027", pressing: false });
    expect(task()).toMatchObject({ when: "No date set", pressing: false });
  });

  it("gives each line of the history its day without the year its heading gives, and the whole day when read out", () => {
    const line = only([entry("deal", "2026-11-02T09:00:00.000Z", { title: "Henderson wedding", state: "won" })]);
    expect(line.whenInYear).toBe("Mon 2 Nov, 09:00");
    expect(lineLabel(line)).toBe("Deal, Henderson wedding, Won, Mon 2 Nov 2026, 09:00, opens the deal");
  });

  it("keeps two hundred records whole and in order", () => {
    const entries = Array.from({ length: 200 }, (_, index) =>
      entry("conversation", new Date(Date.parse("2024-01-01T12:00:00.000Z") + index * 5 * 86_400_000).toISOString(), { title: `Talk ${String(index)}`, messages: index }));
    const lines = view(entries).history.flatMap((year) => year.lines);
    expect(lines).toHaveLength(200);
    expect(new Set(lines.map((line) => line.key)).size).toBe(200);
    expect(lines[0]?.title).toBe("Talk 199");
    expect(lines.at(-1)?.title).toBe("Talk 0");
  });
});

describe("what each reader is offered", () => {
  const BOOKED = "2027-06-05T14:00:00.000Z";
  const all = (): ClientFileEntry[] => CLIENT_FILE_ENTRY_KINDS.map((kind) => entry(kind, "2026-11-02T09:00:00.000Z",
    kind === "booking" ? { startsAt: BOOKED, state: "ink", type: "ink" }
      : kind === "event" ? { startsAt: BOOKED, state: "draft" }
        : kind === "request" || kind === "conversation" ? { eventId: EVENT, bookingId: "the-booking" } : {}, kind === "booking" ? "the-booking" : `the-${kind}`));
  const openings = (reader: FileReader): Record<string, string | null> => {
    const { toCome, history } = view(all(), reader);
    return Object.fromEntries([...toCome, ...history.flatMap((year) => year.lines)].map((line) => [
      line.key.slice(0, line.key.indexOf(":")),
      line.opening === null ? null : line.opening.kind === "page" ? line.opening.href : `${line.opening.kind} ${line.opening.id}`,
    ]));
  };
  const DAY = "/diary?date=2027-06-05&goto=2027-06-05";

  it("opens each line on its own desk for a reader who may open them all", () => {
    expect(openings(EVERYTHING)).toEqual({
      enquiry: "enquiry the-enquiry", deal: "deal the-deal", "deal-note": `deal ${DEAL}`, "follow-up": `deal ${DEAL}`,
      proposal: "proposal the-proposal", "proposal-version": `proposal ${PROPOSAL}`, agreement: `proposal ${PROPOSAL}`, signature: `proposal ${PROPOSAL}`,
      "recorded-signature": `proposal ${PROPOSAL}`,
      "deposit-request": `proposal ${PROPOSAL}`, "deposit-payment": `proposal ${PROPOSAL}`, payment: `proposal ${PROPOSAL}`,
      booking: DAY, event: "/ops/events/the-event", request: `/ops/events/${EVENT}`, conversation: `/ops/events/${EVENT}`,
    });
  });

  it("offers no deal or proposal to a hallkeeper, and no event to sales", () => {
    const hallkeeper = openings(HALLKEEPER);
    for (const kind of ["deal", "deal-note", "follow-up", "proposal", "proposal-version", "agreement", "signature", "recorded-signature", "deposit-request", "deposit-payment", "payment"]) {
      expect(hallkeeper[kind], kind).toBeNull();
    }
    expect(hallkeeper["event"]).toBe("/ops/events/the-event");
    const sales = openings(SALES);
    expect(sales["event"]).toBeNull();
    expect(sales["booking"]).toBe(DAY);
    // Theirs to open is only the day the booking is on.
    expect(sales["request"]).toBe(DAY);
    expect(openings({ commercial: false, diary: false, events: false })).toEqual(
      Object.fromEntries(CLIENT_FILE_ENTRY_KINDS.map((kind) => [kind, kind === "enquiry" ? "enquiry the-enquiry" : null])));
  });

  it("offers nothing for a request or a conversation that is about neither an event nor a booking on this page", () => {
    expect(only([entry("request", "2026-11-02T09:00:00.000Z", { state: "sent", type: "chairs", bookingId: "elsewhere" })]).opening).toBeNull();
  });

  it("says what a role is not shown, so that a short file is not read as the whole", () => {
    expect(notShownWords(EVERYTHING)).toBeNull();
    expect(notShownWords(SALES)).toBe("Your role is not shown events, requests and conversations, so there may be more on record.");
    expect(notShownWords(HALLKEEPER)).toBe("Your role is not shown deals, proposals, agreements and deposits, so there may be more on record.");
  });
});

describe("the facts at the head of the file", () => {
  const facts = (entries: readonly ClientFileEntry[], reader: FileReader = EVERYTHING, complete = true) => fileView(file(entries, complete), reader, NOW).facts;
  const deal = (facts: ClientFileFacts): ClientFileEntry => entry("deal", "2026-11-02T09:00:00.000Z", facts);

  it("counts since the first thing on record, in whatever order the file gives them, on the venue's calendar", () => {
    const first = entry("enquiry", "2026-07-11T23:30:00.000Z", { state: "approved" });
    expect(facts([entry("conversation", "2026-11-02T09:00:00.000Z", {}), first])[0]).toEqual({ value: "12 Jul 2026", label: "with the venue since", tone: "words" });
    expect(facts([])[0]).toEqual({ value: "Not recorded", label: "with the venue since", tone: "muted" });
  });

  it("claims only 'at least' where the file is not whole, or not all shown to this role", () => {
    const entries = [entry("enquiry", "2026-07-11T09:00:00.000Z", { state: "approved" })];
    expect(facts(entries, EVERYTHING, false)[0]?.label).toBe("with the venue since at least");
    expect(facts(entries, HALLKEEPER)[0]?.label).toBe("with the venue since at least");
  });

  it("says nothing of what was won where a deal comes without saying whether it was", () => {
    // An older API sends a deal with no facts of its own, won or not.
    const older = entry("deal", "2026-11-02T09:00:00.000Z");
    const labels = (entries: readonly ClientFileEntry[]): string[] => facts(entries).map((fact) => fact.label);
    expect(labels([older])).toEqual(["with the venue since", "deal"]);
    expect(labels([older, deal({ won: true, amountMinor: 100_000, currency: "GBP" })])).toEqual(["with the venue since", "deals"]);
    expect(fileView({ ...file([older]), enquiriesElsewhere: undefined }, EVERYTHING, NOW).facts.map((fact) => fact.label))
      .toEqual(["with the venue since at least", "deal"]);
  });

  it("adds up only what was won, archived since or not, and never two currencies together", () => {
    const won = (amountMinor: number, state = "won", currency = "GBP"): ClientFileEntry => deal({ state, won: true, amountMinor, currency });
    expect(facts([won(1_000_000), won(250_000), deal({ state: "negotiation", won: false, amountMinor: 9_000_000, currency: "GBP" })]).slice(1))
      .toEqual([{ value: "3", label: "deals" }, { value: "£12,500.00", label: "won" }]);
    expect(facts([won(400_000, "archived"), deal({ state: "archived", won: false, amountMinor: 50_000, currency: "GBP" })])[2])
      .toEqual({ value: "£4,000.00", label: "won" });
    expect(facts([won(100_000), won(900_000, "won", "EUR"), won(50_000)])[2]).toEqual({ value: "£1,500.00 + €9,000.00", label: "won" });
  });

  it("says none yet rather than £0, and that a won deal's worth is not recorded", () => {
    expect(facts([deal({ state: "lost", won: false, amountMinor: 500_000, currency: "GBP" })])[2]).toEqual({ value: "None yet", label: "won", tone: "muted" });
    expect(facts([deal({ state: "won", won: true })])[2]).toEqual({ value: "1", label: "won, worth not recorded" });
  });

  it("says beside the sum how many won deals it leaves out, because nobody recorded their worth", () => {
    const worth = (amountMinor: number): ClientFileEntry => deal({ state: "won", won: true, amountMinor, currency: "GBP" });
    const bare = deal({ state: "won", won: true });
    expect(facts([worth(480_000), bare])[2]).toEqual({ value: "£4,800.00", label: "won, and 1 more with no worth recorded" });
    expect(facts([bare, worth(480_000), deal({ state: "archived", won: true })])[2]).toEqual({ value: "£4,800.00", label: "won, and 2 more with no worth recorded" });
  });

  it("tells a role that reads no deals how often they enquired instead", () => {
    expect(facts([entry("enquiry", "2026-07-11T09:00:00.000Z", {})], HALLKEEPER)[1]).toEqual({ value: "1", label: "enquiry" });
  });
});

describe("enquiries from their account or address that are not in the file", () => {
  const asked = entry("enquiry", "2026-07-11T09:00:00.000Z", { state: "submitted" });
  const elsewhere = (entries: readonly ClientFileEntry[], count: number | undefined): LiveClientFile => ({ ...file(entries), enquiriesElsewhere: count });

  it("says how many there are and where each reader finds them, and nothing where there are none", () => {
    expect(elsewhereWords(elsewhere([], 2), EVERYTHING)).toBe(
      "2 enquiries from the same account or email address are not on this page. They are on the Enquiries desk, and in the file of anyone they are filed under.");
    expect(elsewhereWords(elsewhere([asked], 1), SALES)).toBe(
      "1 enquiry from the same account or email address is not on this page. It is on the Enquiries desk, and in the file of anyone it is filed under.");
    // The People Book, where most of them are filed, is not a hallkeeper's to open.
    expect(elsewhereWords(elsewhere([], 2), HALLKEEPER)).toBe(
      "2 enquiries from the same account or email address are not on this page. They are on the Enquiries desk.");
    expect(elsewhereWords(elsewhere([], 0), EVERYTHING)).toBeNull();
    expect(elsewhereWords(elsewhere([], undefined), EVERYTHING)).toBeNull();
  });

  it("says there is no enquiry only where the API says there is none", () => {
    expect(nothingWords(elsewhere([], 0), EVERYTHING)).toBe("Nothing is recorded with them yet: no enquiry, no booking.");
    expect(nothingWords(elsewhere([], 2), EVERYTHING)).toBe(elsewhereWords(elsewhere([], 2), EVERYTHING));
    // An API from before it said.
    expect(nothingWords(elsewhere([], undefined), EVERYTHING)).toBe("This page holds no enquiry and no booking.");
  });

  it("counts none of a thing only where every enquiry of theirs is on the page", () => {
    const labels = (count: number | undefined, reader: FileReader, entries: readonly ClientFileEntry[] = []): string[] =>
      fileView(elsewhere(entries, count), reader, NOW).facts.map((fact) => `${fact.value} ${fact.label}`);
    for (const count of [2, undefined]) {
      expect(labels(count, EVERYTHING), String(count)).toEqual([]);
      expect(labels(count, HALLKEEPER), String(count)).toEqual([]);
      // What is on the page is still counted, as what is on the page.
      expect(labels(count, EVERYTHING, [asked]), String(count)).toEqual(["11 Jul 2026 with the venue since at least"]);
      expect(labels(count, HALLKEEPER, [asked]), String(count)).toEqual(["11 Jul 2026 with the venue since at least", "1 enquiry on this page"]);
      expect(labels(count, EVERYTHING, [asked, entry("deal", "2026-07-12T09:00:00.000Z", { state: "won", won: true, amountMinor: 100_000, currency: "GBP" })]), String(count))
        .toEqual(["11 Jul 2026 with the venue since at least", "1 deal", "£1,000.00 won"]);
    }
    expect(labels(0, EVERYTHING)).toEqual(["Not recorded with the venue since", "0 deals", "None yet won"]);
    expect(labels(0, HALLKEEPER)).toEqual(["Not recorded with the venue since at least", "0 enquiries"]);
  });
});

describe("calls and notes shown beside the history", () => {
  it("are left out of it, with what Venviewer recorded of itself still told", () => {
    const entries = [
      entry("deal-note", "2026-10-02T09:00:00.000Z", { type: "call", text: "Rang about the menu" }, "rang"),
      entry("deal-note", "2026-10-01T09:00:00.000Z", { type: "system", text: "The client opened the proposal." }, "opened"),
    ];
    const lines = (reader: FileReader): readonly string[] => view(entries, reader).history.flatMap((year) => year.lines.map((line) => line.key));
    expect(lines(EVERYTHING)).toHaveLength(2);
    const [left, ...others] = lines({ ...EVERYTHING, notesApart: true });
    expect(others).toEqual([]);
    expect(left).toContain("opened");
  });
});

describe("the records that stand for them", () => {
  const record = (kind: string, id: string): { kind: string; id: string } => ({ kind, id });

  it("says each plainly, and that the page joins them", () => {
    expect(recordsWords([record("contact", "1"), record("user", "2"), record("lead", "3")]))
      .toBe("On record in the People Book, with a Venviewer account and as a guest who enquired. This page joins them.");
    expect(recordsWords([record("lead", "3")])).toBe("On record as a guest who enquired.");
    expect(recordsWords([record("contact", "1"), record("lead", "3"), record("lead", "4")]))
      .toBe("On record in the People Book and as a guest who enquired from 2 email addresses. This page joins them.");
    expect(recordsWords([])).toBe("");
  });
});
