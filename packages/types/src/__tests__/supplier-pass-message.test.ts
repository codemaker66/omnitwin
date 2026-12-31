import { describe, expect, it } from "vitest";
import {
  earlierPageOf,
  lastPageOf,
  movedSinceShown,
  oneEmailAddress,
  passMessage,
  supplierPassFacts,
  supplierPassLetter,
  type SupplierPassFactsSource,
  type SupplierPassLetterFacts,
} from "../supplier-pass-message.js";

// The words a supplier gets, by whichever way they go. Saturday 3 October 2026, when Glasgow is an hour ahead of UTC.
const SOURCE: SupplierPassFactsSource = {
  venueName: "Trades Hall Glasgow",
  timeZone: "Europe/London",
  eventStartsAt: "2026-10-03T12:00:00.000Z",
  rooms: ["Grand Hall", "Saloon"],
  arrivals: [{ title: "Your arrival", window: "14:30, the side door" }],
  address: "85 Glassford Street, Glasgow G1 1UH",
  contact: { name: "Isla Reid", phone: "0141 496 0100" },
  expiresAt: "2026-10-10T22:59:00.000Z",
};
const letterOf = (more: Partial<SupplierPassFactsSource> = {}, letter: Partial<Pick<SupplierPassLetterFacts, "addressedTo" | "earlier">> = {}) =>
  supplierPassLetter({ ...supplierPassFacts({ ...SOURCE, ...more }), addressedTo: "Rowan Kerr", earlier: null, ...letter });
const LINK = "https://venue.test/supplier-share/a-link";

describe("the message a supplier is sent", () => {
  it("carries the day, the rooms, when to come and by which door, the address, whom to ring and the link", () => {
    expect(passMessage({ ...supplierPassFacts(SOURCE), url: LINK })).toBe([
      "Trades Hall Glasgow: your brief for Saturday 3 October, Grand Hall and Saloon.",
      "Arrive 14:30, the side door.",
      "Address: 85 Glassford Street, Glasgow G1 1UH.",
      "Questions: Isla Reid, 0141 496 0100.",
      `Your brief: ${LINK}`,
      "The link works until Sat 10 Oct.",
    ].join("\n"));
  });

  it("leaves out what nobody has recorded", () => {
    const bare = supplierPassFacts({ ...SOURCE, venueName: null, eventStartsAt: null, rooms: [], arrivals: [], address: null, contact: null, expiresAt: null });
    expect(passMessage({ ...bare, url: LINK })).toBe(`The venue: your brief for the event.\nYour brief: ${LINK}`);
  });
});

describe("the letter the same words go in", () => {
  it("says every fact of the message, in the message's own words, and greets them by name", () => {
    expect(letterOf()).toEqual({
      subject: "Your brief for Saturday 3 October: Trades Hall Glasgow",
      opening: [
        ["Dear Rowan,"],
        ["Here is your brief for Saturday 3 October, Grand Hall and Saloon."],
        ["Arrive 14:30, the side door.", "Address: 85 Glassford Street, Glasgow G1 1UH.", "Questions: Isla Reid, 0141 496 0100."],
      ],
      button: "Open your brief",
      closing: [
        ["The link works until Sat 10 Oct. You do not need an account."],
        ["Anybody with this link can read your brief, so send it on only to people who should see it."],
        ["You can also reply to this email. It reaches Trades Hall Glasgow."],
      ],
    });
    const message = passMessage({ ...supplierPassFacts(SOURCE), url: LINK }).split("\n");
    for (const line of letterOf().opening[2] ?? []) expect(message).toContain(line);
  });

  it("says that no arrival time is written, for nobody stands beside an email to say it", () => {
    expect(letterOf({ arrivals: [] }).opening[2]?.[0]).toBe("No arrival time is written here yet: ask us when to come.");
  });

  it("greets a firm, or nobody, without a name", () => {
    for (const addressedTo of [null, "", "Clyde Catering Ltd", "bookings@clyde.example"]) {
      expect(letterOf({}, { addressedTo }).opening[0], String(addressedTo)).toEqual(["Hello,"]);
    }
  });

  it("tells whoever was sent a page before that this one takes its place", () => {
    const known = letterOf({}, { earlier: { sentAt: "2026-09-21T10:00:00.000Z" } });
    expect(known.subject).toBe("Your updated brief for Saturday 3 October: Trades Hall Glasgow");
    expect(known.opening[3]).toEqual(["This takes the place of the page we sent on 21 September: its link no longer opens."]);
    // Copied by hand, or nobody can tell: it is not said that it was sent.
    const perhaps = letterOf({}, { earlier: { sentAt: null } });
    expect(perhaps.opening[3]).toEqual(["If you have an earlier link from us for this event, it no longer opens: this one takes its place."]);
    expect(letterOf().opening).toHaveLength(3);
  });

  it("keeps a line break in a name out of the subject, and out of the greeting", () => {
    const bad = letterOf(
      { venueName: "Trades Hall\r\nBcc: everyone@elsewhere.example", rooms: ["Grand\nHall"], contact: { name: "Isla\r\nReid", phone: "0141\n496" }, arrivals: [{ title: "Load-in\nnotes", window: "14:30\u2028side door" }] },
      { addressedTo: "Rowan\r\nX-Other: 1" },
    );
    expect(bad.subject).toBe("Your brief for Saturday 3 October: Trades Hall Bcc: everyone@elsewhere.example");
    for (const line of [bad.subject, ...bad.opening.flat(), ...bad.closing.flat()]) expect(line).not.toMatch(/[\p{Cc}\p{Zl}\p{Zp}]/u);
  });

  it("keeps the subject as short as an inbox takes it", () => {
    expect(letterOf({ venueName: "Hall ".repeat(80) }).subject.length).toBeLessThanOrEqual(200);
  });
});

describe("what a fresh page takes the place of", () => {
  const sent = { state: "sent", sentAt: "2026-09-21T10:00:00.000Z" } as const;
  it("is dated by an email that is known to have gone, supposed where a link was made, and nothing where none was", () => {
    expect(earlierPageOf({ emailed: sent, handedOut: true })).toEqual({ sentAt: sent.sentAt });
    expect(earlierPageOf({ emailed: null, handedOut: true })).toEqual({ sentAt: null });
    for (const state of ["unknown", "going"] as const) expect(earlierPageOf({ emailed: { state, sentAt: null }, handedOut: true })).toEqual({ sentAt: null });
    // Its email certainly did not go, so nobody has its link.
    expect(earlierPageOf({ emailed: { state: "not_sent", sentAt: null }, handedOut: true })).toBeNull();
    expect(earlierPageOf({ emailed: null, handedOut: false })).toBeNull();
  });

  it("is the last of several that is known to have gone, else one that may have, and nothing where none reached them", () => {
    const [older, newer, perhaps] = [{ sentAt: "2026-09-21T10:00:00.000Z" }, { sentAt: "2026-09-23T10:00:00.000Z" }, { sentAt: null }];
    expect(lastPageOf([older, perhaps, null, newer])).toEqual(newer);
    expect(lastPageOf([newer, older])).toEqual(newer);
    expect(lastPageOf([null, perhaps])).toEqual(perhaps);
    expect(lastPageOf([null])).toBeNull();
    expect(lastPageOf([])).toBeNull();
  });
});

describe("what moved between the sheet and the email", () => {
  const shown = supplierPassFacts(SOURCE);
  it("says each thing the email says otherwise than the sheet did", () => {
    expect(movedSinceShown(shown, shown)).toEqual([]);
    expect(movedSinceShown(shown, supplierPassFacts({ ...SOURCE, arrivals: [{ title: "Your arrival", window: "15:00, the front door" }] })))
      .toEqual(["The arrival is 15:00, the front door now, so the email says that."]);
    expect(movedSinceShown(shown, supplierPassFacts({ ...SOURCE, eventStartsAt: "2026-10-17T12:00:00.000Z", expiresAt: "2026-10-24T22:59:00.000Z" }))).toEqual([
      "The event is Saturday 17 October, Grand Hall and Saloon now, so the email says that.",
      "The link works until Sat 24 Oct.",
    ]);
    expect(movedSinceShown(shown, supplierPassFacts({ ...SOURCE, arrivals: [] }))).toEqual(["No arrival time is on it now, and the email says so."]);
  });
});

describe("the one address a pass goes to", () => {
  it("takes one whole address, and nothing round it", () => {
    expect(oneEmailAddress(" bookings@clyde.example\n")).toEqual({ ok: true, address: "bookings@clyde.example" });
  });

  it.each([
    ["", "empty"],
    ["   ", "empty"],
    ["bookings@clyde.example, rowan@clyde.example", "several"],
    ["bookings@clyde.example; rowan@clyde.example", "several"],
    ["bookings@clyde.example rowan@clyde.example", "several"],
    ["bookings@clyde.example\r\nBcc: rowan@clyde.example", "several"],
    ["Rowan <bookings@clyde.example>", "not_whole"],
    ["bookings@clyde", "not_whole"],
    ["bookings.clyde.example", "not_whole"],
    ["book ings@clyde.example", "not_whole"],
    [`${"a".repeat(250)}@clyde.example`, "not_whole"],
  ])("refuses %j as %s", (typed, why) => {
    expect(oneEmailAddress(typed)).toMatchObject({ ok: false, why });
  });
});
