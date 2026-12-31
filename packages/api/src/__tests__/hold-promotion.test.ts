import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import {
  announcePromotionNotices, composeConfirmedOverNotice, composeFreedNotice, composePromotionDraft, composePromotionNotice, composeTakenBackNotice, jointlyPromoted, type HoldExit,
} from "../services/hold-promotion.js";
import { __resetRegistryForTests, subscribe } from "../observability/event-bus.js";

process.env["DATABASE_URL"] = "postgresql://mock:mock@localhost/mock";
process.env["JWT_SECRET"] = "test-jwt-secret-that-is-at-least-32-characters-long";

const { buildServer } = await import("../index.js");

// ---------------------------------------------------------------------------
// The promoted 2nd option's words (Blake, 26 September 2026). The database
// behaviour — same transaction, every exit, the office fallback, who may read
// the draft — is proven in hold-promotion-postgres.test.ts; these pin the copy
// and the route's boundary without a database.
// ---------------------------------------------------------------------------

describe("composePromotionNotice", () => {
  const base = {
    holdTitle: "MacLeod wedding",
    spaceName: "Grand Hall",
    venueDay: "Saturday 15 June 2030",
    joint: false,
    exit: "released" as const,
    movedBy: "Moira Stewart",
    officeContact: null,
    owned: true,
    confirmedOver: [],
  };

  it("says what happened, who did it, and that nothing was sent", () => {
    expect(composePromotionNotice(base)).toEqual({
      title: "Now 1st option: Saturday 15 June 2030, Grand Hall",
      body: "MacLeod wedding has moved up. The hold ahead of it was released by Moira Stewart. "
        + "A drafted email to your client is ready for you to read, change and send from your own email. Nothing has been sent.",
    });
  });

  it("names who in the office confirms or releases it for an owner who cannot", () => {
    const text = composePromotionNotice({ ...base, exit: "expired", officeContact: "Moira Stewart" });
    expect(text.body).toContain("The hold ahead of it was marked as lapsed by Moira Stewart.");
    expect(text.body).toContain("When the client answers, Moira Stewart in the office will confirm or release the hold.");
  });

  it("says joint 1st option, and gives an unowned hold a way forward", () => {
    expect(composePromotionNotice({ ...base, joint: true }).title).toBe("Now joint 1st option: Saturday 15 June 2030, Grand Hall");
    const unowned = composePromotionNotice({ ...base, owned: false, exit: "lost" });
    expect(unowned.title).toBe("1st option, no owner: Saturday 15 June 2030, Grand Hall");
    expect(unowned.body).toContain("Give it an owner in the Diary");
    expect(unowned.body).toContain("Nothing has been sent.");
  });

  it("names the confirmed booking that stands on the date, and offers no email while it does", () => {
    const text = composePromotionNotice({ ...base, officeContact: "Moira Stewart", confirmedOver: ["Chamber dinner"] });
    expect(text.title).toBe("Now 1st option: Saturday 15 June 2030, Grand Hall");
    expect(text.body).toBe("MacLeod wedding has moved up. The hold ahead of it was released by Moira Stewart. "
      + "Chamber dinner is confirmed for some or all of that time, so this hold cannot be confirmed while it stands. "
      + "There is nothing to offer the client yet.");
    const unowned = composePromotionNotice({ ...base, owned: false, confirmedOver: ["Morning fair", "Chamber dinner"] });
    expect(unowned.body).toContain("Morning fair and Chamber dinner are confirmed for some or all of that time, so this hold cannot be confirmed while they stand.");
    expect(unowned.body).toContain("Give it an owner in the Diary.");
    expect(unowned.body).not.toContain("drafted email");
  });

  it.each([
    ["released", "released"], ["expired", "marked as lapsed"], ["lost", "marked as lost"], ["cancelled", "cancelled"],
    ["prospect", "put back to interest only"], ["internal_block", "made a house block"], ["hold", "put back to provisional"],
    ["moved_time", "moved to another time"], ["moved_room", "moved to another room"], ["later_option", "given a later option"],
  ] as const satisfies readonly (readonly [HoldExit, string])[])("says how the hold ahead went when it was %s", (exit, words) => {
    expect(composePromotionNotice({ ...base, exit }).body).toContain(`The hold ahead of it was ${words} by Moira Stewart.`);
    expect(composePromotionNotice({ ...base, exit, movedBy: null }).body).toContain(`The hold ahead of it was ${words}. A drafted email`);
  });

  it("names three confirmed bookings with one and, and the office when it has nobody by name", () => {
    expect(composePromotionNotice({ ...base, confirmedOver: ["Morning fair", "Chamber lunch", "Guild dinner"] }).body)
      .toContain("Morning fair, Chamber lunch and Guild dinner are confirmed for some or all of that time");
    expect(composePromotionNotice({ ...base, officeContact: "the office (a member of staff or an administrator)" }).body)
      .toContain("When the client answers, the office (a member of staff or an administrator) will confirm or release the hold.");
  });

  it("uses no system words", () => {
    const text = JSON.stringify([
      composeFreedNotice({ ...base, gone: { title: "Chamber dinner", exit: "cancelled" } }),
      composePromotionNotice({ ...base, officeContact: "Moira Stewart" }),
      composePromotionNotice({ ...base, confirmedOver: ["Chamber dinner"] }),
    ]);
    for (const word of ["rank", "ladder", "pencil", " ink", "resequence", "hash", "snapshot", "token"]) {
      expect(text.toLowerCase()).not.toContain(word);
    }
  });
});

describe("composeFreedNotice", () => {
  const base = {
    holdTitle: "MacLeod wedding",
    spaceName: "Grand Hall",
    venueDay: "Saturday 15 June 2030",
    joint: false,
    gone: { title: "Chamber dinner", exit: "cancelled" as const },
    movedBy: "Moira Stewart",
    officeContact: null,
    owned: true,
  };

  it("tells a 1st option's owner that the booking over it has gone, and that the date can be offered", () => {
    expect(composeFreedNotice(base)).toEqual({
      title: "Free to offer: Saturday 15 June 2030, Grand Hall",
      body: "Chamber dinner was cancelled by Moira Stewart, so nothing is confirmed over MacLeod wedding any more. It is 1st option. "
        + "A drafted email to your client is ready for you to read, change and send from your own email. Nothing has been sent.",
    });
  });

  it("says who confirms it, that it shares its option, and gives an unowned one a way forward", () => {
    const shared = composeFreedNotice({ ...base, joint: true, movedBy: null, officeContact: "Moira Stewart", gone: { title: "Chamber dinner", exit: "moved_room" } });
    expect(shared.body).toContain("Chamber dinner was moved to another room, so nothing is confirmed over MacLeod wedding any more. It is joint 1st option.");
    expect(shared.body).toContain("When the client answers, Moira Stewart in the office will confirm or release the hold.");
    const unowned = composeFreedNotice({ ...base, owned: false });
    expect(unowned.title).toBe("Free to offer, no owner: Saturday 15 June 2030, Grand Hall");
    expect(unowned.body).toContain("Nobody owns this hold now. Give it an owner in the Diary so the client hears from someone; a drafted email is ready.");
  });
});

describe("composeConfirmedOverNotice", () => {
  const base = {
    holdTitle: "MacLeod wedding", spaceName: "Grand Hall", venueDay: "Saturday 15 June 2030",
    movedBy: "Moira Stewart", officeContact: "Moira Stewart", owned: true,
  };

  it("tells an owner that another booking is confirmed on their hold's time, that nothing is released, and who can move it", () => {
    expect(composeConfirmedOverNotice(base)).toEqual({
      title: "Another booking is confirmed: Saturday 15 June 2030, Grand Hall",
      body: "Another booking was confirmed by Moira Stewart for some or all of the time that MacLeod wedding holds. "
        + "Your hold still stands, and it cannot be confirmed while that booking does. Nothing has been released, and nobody has written to the client. "
        + "Moira Stewart in the office can move it or release it.",
      opensHold: true,
    });
  });

  it("names nobody to an owner who moves it themselves, and asks the office to give a hold nobody owns an owner", () => {
    expect(composeConfirmedOverNotice({ ...base, officeContact: null }).body).toMatch(/nobody has written to the client\.$/u);
    const unowned = composeConfirmedOverNotice({ ...base, movedBy: null, officeContact: null, owned: false });
    expect(unowned.title).toBe("Another booking is confirmed, no owner: Saturday 15 June 2030, Grand Hall");
    expect(unowned.body).toMatch(/^Another booking was confirmed for some or all .* The hold still stands.* Nobody owns this hold now\. Give it an owner in the Diary/u);
  });
});

describe("composeTakenBackNotice", () => {
  const base = {
    holdTitle: "MacLeod wedding",
    spaceName: "Grand Hall",
    venueDay: "Saturday 15 June 2030",
    rank: 2,
    joint: false,
    back: "Fraser wedding",
    movedBy: "Moira Stewart",
    owned: true,
  };

  it("tells an owner whose hold was 1st option for a moment which it is again, and what to put right", () => {
    expect(composeTakenBackNotice(base)).toEqual({
      title: "No longer 1st option: Saturday 15 June 2030, Grand Hall",
      body: "Fraser wedding was moved back by Moira Stewart, so MacLeod wedding is 2nd option again. "
        + "If you have told your client that they are 1st option, let them know that this has changed.",
      drafts: false,
    });
  });

  it("says that it shares its option, and tells the office of one nobody owns", () => {
    expect(composeTakenBackNotice({ ...base, rank: 3, joint: true, movedBy: null }).body)
      .toContain("Fraser wedding was moved back, so MacLeod wedding is joint 3rd option again.");
    // Made with no option number, it had moved up all the same.
    expect(composeTakenBackNotice({ ...base, rank: null }).body)
      .toContain("Fraser wedding was moved back by Moira Stewart, so MacLeod wedding has no option number again.");
    const unowned = composeTakenBackNotice({ ...base, owned: false });
    expect(unowned.title).toBe("No longer 1st option, no owner: Saturday 15 June 2030, Grand Hall");
    expect(unowned.body).toContain("Nobody owns this hold now. If its client has been told that they are 1st option, let them know that this has changed.");
  });
});

describe("announcePromotionNotices", () => {
  afterEach(() => { __resetRegistryForTests(); });

  it("tells the screens of each hold's notice once, at its venue, and of none when there is none", () => {
    const heard: unknown[] = [];
    subscribe("notification.created", { name: "test", handle: (payload) => { heard.push(payload); } });
    const { log } = Fastify({ logger: false });
    announcePromotionNotices(log, []);
    expect(heard).toEqual([]);
    const notice = { bookingId: "booking-1", venueId: "venue-1", notificationIds: ["n1", "n2"], recipientUserIds: ["u1"], audienceRoles: ["staff"] as const,
      title: "Now 1st option: Saturday 15 June 2030, Grand Hall" };
    // The last one's venue has nobody who could be told: nothing was written for it, and nothing is announced.
    announcePromotionNotices(log, [notice, { ...notice, bookingId: "booking-2", notificationIds: ["n3"] }, { ...notice, bookingId: "booking-3", notificationIds: [] }]);
    expect(heard).toEqual([
      expect.objectContaining({ venueId: "venue-1", notificationIds: ["n1", "n2"], recipientUserIds: ["u1"], audienceRoles: ["staff"], title: notice.title }),
      expect.objectContaining({ venueId: "venue-1", notificationIds: ["n3"] }),
    ]);
  });
});

describe("composePromotionDraft", () => {
  const base = {
    contactName: "Jane MacLeod",
    spaceName: "Grand Hall",
    venueName: "Trades Hall",
    venueDay: "Saturday 15 June 2030",
    joint: false,
    decisionDay: "Thursday 30 May 2030",
    senderName: "Sam Morrison",
  };

  it("writes a plain, signed email with the decision date", () => {
    const draft = composePromotionDraft(base);
    expect(draft.subject).toBe("Your date at Trades Hall: Saturday 15 June 2030, Grand Hall");
    expect(draft.body.split("\n")[0]).toBe("Dear Jane,");
    expect(draft.body).toContain("Your provisional booking of the Grand Hall on Saturday 15 June 2030 is now 1st option.");
    expect(draft.body).toContain("I can hold the date for you until Thursday 30 May 2030.");
    expect(draft.body.endsWith("Sam Morrison\nTrades Hall")).toBe(true);
  });

  it("falls back plainly when there is no name, no date ahead, or the room already says 'the'", () => {
    const draft = composePromotionDraft({ ...base, contactName: null, decisionDay: null, spaceName: "The Saloon", senderName: null, joint: true });
    expect(draft.body.split("\n")[0]).toBe("Hello,");
    expect(draft.body).toContain("Your provisional booking of The Saloon on Saturday 15 June 2030 is now joint 1st option.");
    expect(draft.body).toContain("Please let me know whether you would like to confirm, and I will take you through the next steps.");
    expect(draft.body.endsWith("Kind regards,\n\nTrades Hall")).toBe(true);
  });

  it.each([
    ["a phone number", "07700 900123"], ["a number with its country", "+44 7700 900123"], ["an address", "guest@example.test"], ["a web address", "th-deposit.example"], ["nothing", "  "],
  ])("greets nobody by %s", (_what, contactName) => {
    expect(composePromotionDraft({ ...base, contactName }).body.split("\n")[0]).toBe("Hello,");
  });

  it.each([["Siobhán O’Neill", "Dear Siobhán,"], [" J.R.R. Tolkien ", "Dear J.R.R.,"], ["Anne-Marie", "Dear Anne-Marie,"]])("greets %s by the first word of a real name", (contactName, greeting) => {
    expect(composePromotionDraft({ ...base, contactName }).body.split("\n")[0]).toBe(greeting);
  });

  it.each([
    ["Mr Smith", "Dear Mr Smith,"], ["Dr. Grant", "Dear Dr. Grant,"], ["mrs  Ailsa Grant", "Dear mrs Ailsa Grant,"], ["Lady Bain", "Dear Lady Bain,"],
    ["Mr", "Hello,"], ["Drew Bain", "Dear Drew,"], ["Missy Orr", "Dear Missy,"], ["Deacon Shaw", "Dear Deacon Shaw,"], ["Deacon", "Hello,"],
  ])("keeps a title with its name: %s", (contactName, greeting) => {
    expect(composePromotionDraft({ ...base, contactName }).body.split("\n")[0]).toBe(greeting);
  });

  it.each(["The Smiths", "No name given", "Unknown", "Somebody from the bank", "Caller"])("greets nobody by words that name nobody: %s", (contactName) => {
    expect(composePromotionDraft({ ...base, contactName }).body.split("\n")[0]).toBe("Hello,");
  });

  it("carries no praise or cheerleading", () => {
    const body = composePromotionDraft(base).body.toLowerCase();
    for (const word of ["great news", "good news", "congratulations", "exciting", "!"]) expect(body).not.toContain(word);
  });
});

describe("jointlyPromoted", () => {
  const at = (hour: number): Date => new Date(Date.UTC(2030, 5, 15, hour));
  const hold = (id: string, rank: number | null, jointFlag: boolean, from: number, to: number) =>
    ({ id, rank, jointFlag, startsAt: at(from), endsAt: at(to) });

  it("calls two joint holds that moved up together for the same time joint", () => {
    expect([...jointlyPromoted([hold("a", 2, true, 10, 14), hold("b", 2, true, 12, 16)])].sort()).toEqual(["a", "b"]);
  });

  it("does not call holds joint when one exit promoted two separate times", () => {
    // The departed hold bridged a morning and an evening slot; each had a
    // joint-flagged 2nd option whose partner had already gone.
    expect(jointlyPromoted([hold("a", 2, true, 9, 11), hold("b", 2, true, 18, 22)]).size).toBe(0);
  });

  it("does not call holds joint that only touch, nor any that has no option", () => {
    // One ends at two as the other begins: a changeover, not one time.
    expect(jointlyPromoted([hold("a", 2, true, 10, 14), hold("b", 2, true, 14, 18)]).size).toBe(0);
    expect(jointlyPromoted([hold("a", 2, true, 14, 18), hold("b", 2, true, 10, 14)]).size).toBe(0);
    expect(jointlyPromoted([hold("a", null, true, 10, 14), hold("b", null, true, 10, 14)]).size).toBe(0);
  });

  it("names only the holds that share, of a ladder with others in it", () => {
    const ladder = [hold("a", 1, false, 10, 14), hold("b", 2, true, 10, 14), hold("c", 2, true, 12, 16), hold("d", 3, true, 10, 16)];
    expect([...jointlyPromoted(ladder)].sort()).toEqual(["b", "c"]);
  });

  it("needs one flag of the two, and the same original rank", () => {
    // The Diary marks only the one made beside the other.
    expect([...jointlyPromoted([hold("a", 2, true, 10, 14), hold("b", 2, false, 10, 14)])].sort()).toEqual(["a", "b"]);
    expect(jointlyPromoted([hold("a", 2, false, 10, 14), hold("b", 2, false, 10, 14)]).size).toBe(0);
    expect(jointlyPromoted([hold("a", 2, true, 10, 14), hold("b", 3, true, 10, 14)]).size).toBe(0);
    expect(jointlyPromoted([hold("a", 2, true, 10, 14)]).size).toBe(0);
  });
});

describe("GET /bookings/:id/promotion-draft", () => {
  let server: FastifyInstance;
  beforeAll(async () => { server = await buildServer(); });
  afterAll(async () => { await server.close(); });

  const token = JSON.stringify({ id: "00000000-0000-4000-8000-000000000099", email: "sales@test.com", role: "sales",
    venueId: "00000000-0000-4000-8000-000000000001" });

  it("needs a signed-in person", async () => {
    const res = await server.inject({ method: "GET", url: "/bookings/00000000-0000-4000-8000-000000000003/promotion-draft" });
    expect(res.statusCode).toBe(401);
  });

  it("refuses a booking id that is not a uuid", async () => {
    const res = await server.inject({
      method: "GET", url: "/bookings/not-a-booking/promotion-draft", headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(400);
  });
});
