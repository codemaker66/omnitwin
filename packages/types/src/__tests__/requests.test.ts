import { describe, expect, it } from "vitest";
import {
  COUNTABLE_REQUEST_KINDS,
  ClientCreateRequestSchema,
  CreateVenueRequestSchema,
  EventClientSchema,
  REQUEST_KINDS,
  REQUEST_OUTCOMES,
  REQUEST_STATES,
  RequestTransitionSchema,
  VenueHandlerSchema,
  describeRequestKind,
  describeRequestOutcome,
  describeRequestState,
  RequestListQuerySchema,
  RequestsWaitingSchema,
  isOpenRequest,
  isUnownedRequest,
  isWaitingFor,
  nextRequestState,
  requestRoundStart,
  requestWaitingSince,
} from "../requests.js";

// Goal 19 S4: the people a request can be handed to, as the picker reads
// them. A name and a role, never an email or a phone: the picker names a
// colleague, it does not expose the staff record.
describe("the venue's handlers", () => {
  it("is a name and a role, and nothing more of the person", () => {
    const handler = { id: UUID, name: "Elaine MacGregor", role: "hallkeeper" };
    expect(VenueHandlerSchema.parse(handler)).toEqual(handler);
    expect(VenueHandlerSchema.safeParse({ ...handler, email: "elaine@example.test" }).success).toBe(false);
    expect(VenueHandlerSchema.safeParse({ ...handler, venueId: UUID }).success).toBe(false);
    expect(VenueHandlerSchema.safeParse({ ...handler, name: "" }).success).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Goal 19 S1 — the request vocabulary widened (D4): chairs, tables and setup
// join the kinds; underway, handed-over and reopened join the ladder;
// "substituted" joins the outcomes. The ladder still only climbs, except that
// a finished request may be reopened, which starts it again.
// ---------------------------------------------------------------------------

const UUID = "00000000-0000-4000-8000-00000000d001";

describe("a request written down for a client", () => {
  const press = { roomId: UUID, kind: "chairs", quantity: 10, urgency: "soon", idempotencyKey: UUID };

  it("names the client by their account and nothing else of them, and only at the venue's own door", () => {
    expect(CreateVenueRequestSchema.safeParse(press).success).toBe(true);
    expect(CreateVenueRequestSchema.parse({ ...press, forClientUserId: UUID }).forClientUserId).toBe(UUID);
    expect(CreateVenueRequestSchema.safeParse({ ...press, forClientUserId: "Ada Example" }).success).toBe(false);
    expect(CreateVenueRequestSchema.safeParse({ ...press, requestedByName: "Ada Example" }).success).toBe(false);
    // A client asks as themselves.
    expect(ClientCreateRequestSchema.safeParse({ bookingId: UUID, kind: "chairs", urgency: "soon", idempotencyKey: UUID, forClientUserId: UUID }).success).toBe(false);
  });

  it("reads a client as a name, never the account", () => {
    expect(EventClientSchema.parse({ id: UUID, name: "Ada Example" })).toEqual({ id: UUID, name: "Ada Example" });
    expect(EventClientSchema.safeParse({ id: UUID, name: "Ada Example", email: "ada@example.test" }).success).toBe(false);
  });
});

describe("the widened vocabulary", () => {
  it("keeps the shipped kinds first and adds the room's furniture", () => {
    expect([...REQUEST_KINDS]).toEqual([
      "refreshments", "temperature", "cleaning", "av", "access", "chairs", "tables", "setup", "other",
    ]);
    expect(describeRequestKind("chairs")).toBe("Chairs");
    expect(describeRequestKind("tables")).toBe("Tables");
    expect(describeRequestKind("setup")).toBe("Room setup");
  });

  it("counts the kinds that have a number", () => {
    expect([...COUNTABLE_REQUEST_KINDS]).toEqual(["refreshments", "av", "chairs", "tables", "other"]);
  });

  it("adds underway, handed-over and reopened to the ladder", () => {
    expect([...REQUEST_STATES]).toEqual([
      "sent", "acknowledged", "accepted", "underway", "handed-over", "resolved", "reopened",
    ]);
    expect(describeRequestState("underway")).toBe("Underway");
    expect(describeRequestState("handed-over")).toBe("Handing over");
    expect(describeRequestState("reopened")).toBe("Reopened");
  });

  it("adds an outcome for a request done another way", () => {
    expect([...REQUEST_OUTCOMES]).toEqual(["done", "not_possible", "no_longer_needed", "substituted"]);
    expect(describeRequestOutcome("substituted")).toBe("Done another way");
  });
});

describe("the ladder", () => {
  it("climbs through underway", () => {
    expect(nextRequestState("accepted", "underway").ok).toBe(true);
    expect(nextRequestState("underway", "resolved").ok).toBe(true);
    expect(nextRequestState("sent", "underway").ok).toBe(false);
  });

  it("hands over only something somebody owns, and the next person accepts it", () => {
    expect(nextRequestState("accepted", "handed-over").ok).toBe(true);
    expect(nextRequestState("underway", "handed-over").ok).toBe(true);
    expect(nextRequestState("sent", "handed-over").ok).toBe(false);
    expect(nextRequestState("handed-over", "accepted").ok).toBe(true);
    expect(nextRequestState("handed-over", "resolved").ok).toBe(true);
    expect(nextRequestState("handed-over", "underway").ok).toBe(false);
    // The owner of record hands it on again when the relief never came (S7);
    // every other step still refuses to repeat itself.
    expect(nextRequestState("handed-over", "handed-over").ok).toBe(true);
    expect(nextRequestState("accepted", "accepted")).toEqual({ ok: false, reason: "This request is already marked “Someone is on it”." });
  });

  it("reopens only a finished request, and a reopened one climbs again", () => {
    expect(nextRequestState("resolved", "reopened").ok).toBe(true);
    expect(nextRequestState("accepted", "reopened").ok).toBe(false);
    expect(nextRequestState("reopened", "acknowledged").ok).toBe(true);
    expect(nextRequestState("reopened", "accepted").ok).toBe(true);
    expect(nextRequestState("reopened", "resolved").ok).toBe(true);
    expect(nextRequestState("resolved", "accepted").ok).toBe(false);
  });

  it("counts a handed-over or reopened request as open", () => {
    expect(isOpenRequest({ state: "handed-over" })).toBe(true);
    expect(isOpenRequest({ state: "reopened" })).toBe(true);
    expect(isOpenRequest({ state: "underway" })).toBe(true);
    expect(isOpenRequest({ state: "resolved" })).toBe(false);
  });
});

describe("what may be sent to move a request", () => {
  it("names the person a handover goes to", () => {
    expect(RequestTransitionSchema.safeParse({ to: "handed-over", toUserId: UUID }).success).toBe(true);
    expect(RequestTransitionSchema.safeParse({ to: "handed-over" }).success).toBe(false);
  });

  it("takes a note on reopening and an outcome on finishing", () => {
    expect(RequestTransitionSchema.safeParse({ to: "reopened", note: "Still only eight chairs" }).success).toBe(true);
    expect(RequestTransitionSchema.safeParse({ to: "resolved", outcome: "substituted", note: "Benches instead" }).success).toBe(true);
    expect(RequestTransitionSchema.safeParse({ to: "resolved" }).success).toBe(false);
  });

  it("carries the state and owner a kept step was pressed against, the owner a person or nobody", () => {
    const kept = { to: "resolved", outcome: "done", expectedState: "accepted", expectedOwnerUserId: UUID };
    expect(RequestTransitionSchema.safeParse(kept).success).toBe(true);
    expect(RequestTransitionSchema.safeParse({ to: "accepted", expectedState: "sent", expectedOwnerUserId: null }).success).toBe(true);
    expect(RequestTransitionSchema.safeParse({ to: "accepted", expectedOwnerUserId: "Elaine" }).success).toBe(false);
    expect(RequestTransitionSchema.safeParse({ to: "accepted", expectedState: "lost" }).success).toBe(false);
  });

  it("carries the round a step was pressed in, on every step, as an instant and nothing else", () => {
    const round = "2026-10-10T12:00:00.000Z";
    for (const step of [
      { to: "acknowledged" }, { to: "accepted" }, { to: "underway" }, { to: "handed-over", toUserId: UUID },
      { to: "resolved", outcome: "done" }, { to: "reopened" },
    ]) {
      expect(RequestTransitionSchema.parse({ ...step, expectedRoundStartedAt: round })).toMatchObject({ expectedRoundStartedAt: round });
      expect(RequestTransitionSchema.safeParse({ ...step, expectedRoundStartedAt: "this morning" }).success).toBe(false);
    }
  });

  it("refuses to carry a time, a layout or an audience", () => {
    expect(RequestTransitionSchema.safeParse({ to: "accepted", startsAt: "2026-10-10T12:00:00Z" }).success).toBe(false);
    expect(RequestTransitionSchema.safeParse({ to: "accepted", audienceRoles: ["client"] }).success).toBe(false);
  });
});

describe("how long a request has waited, and for whom", () => {
  const asked = "2026-10-10T12:00:00.000Z";
  const again = "2026-10-10T15:00:00.000Z";
  const handedOn = "2026-10-10T16:00:00.000Z";

  it("begins a round when it is made, and a new one each time it is reopened", () => {
    expect(requestRoundStart({ createdAt: asked, reopenedAt: null })).toBe(asked);
    expect(requestRoundStart({ createdAt: asked, reopenedAt: again })).toBe(again);
  });

  it("waits since it was asked for, reopened or handed on, whichever its wait began with", () => {
    const once = { createdAt: asked, reopenedAt: null, handedOverAt: null };
    expect(requestWaitingSince({ ...once, state: "sent" })).toBe(asked);
    expect(requestWaitingSince({ ...once, state: "acknowledged" })).toBe(asked);
    expect(requestWaitingSince({ ...once, state: "reopened", reopenedAt: again })).toBe(again);
    expect(requestWaitingSince({ ...once, state: "handed-over", handedOverAt: handedOn })).toBe(handedOn);
    // Handed on once, and since finished and reopened: that handover is history.
    expect(requestWaitingSince({ state: "reopened", createdAt: asked, reopenedAt: handedOn, handedOverAt: again })).toBe(handedOn);
  });

  it("is nobody's until somebody takes it: seen is not taken, nor is one its relief has not taken", () => {
    expect(isUnownedRequest({ state: "sent", ownerUserId: null })).toBe(true);
    expect(isUnownedRequest({ state: "acknowledged", ownerUserId: null })).toBe(true);
    expect(isUnownedRequest({ state: "reopened", ownerUserId: null })).toBe(true);
    expect(isUnownedRequest({ state: "handed-over", ownerUserId: UUID })).toBe(true);
    expect(isUnownedRequest({ state: "accepted", ownerUserId: UUID })).toBe(false);
    expect(isUnownedRequest({ state: "underway", ownerUserId: UUID })).toBe(false);
    expect(isUnownedRequest({ state: "resolved", ownerUserId: UUID })).toBe(false);
  });

  it("waits for whoever reads it while nobody has it, and one handed on for the person it was handed to alone", () => {
    const reader = "00000000-0000-4000-8000-0000000000aa";
    const colleague = "00000000-0000-4000-8000-0000000000bb";
    const nobody = { ownerUserId: null, handoverToUserId: null };
    for (const state of ["sent", "acknowledged", "reopened"] as const) expect(isWaitingFor({ state, ...nobody }, reader)).toBe(true);
    expect(isWaitingFor({ state: "handed-over", ownerUserId: colleague, handoverToUserId: reader }, reader)).toBe(true);
    expect(isWaitingFor({ state: "handed-over", ownerUserId: colleague, handoverToUserId: colleague }, reader)).toBe(false);
    // The reader's own, handed on and not taken yet, is on its way to somebody by name.
    expect(isWaitingFor({ state: "handed-over", ownerUserId: reader, handoverToUserId: colleague }, reader)).toBe(false);
    expect(isWaitingFor({ state: "accepted", ownerUserId: colleague, handoverToUserId: null }, reader)).toBe(false);
    expect(isWaitingFor({ state: "resolved", ...nobody }, reader)).toBe(false);
  });

  it("wait for everybody while a client's words under one stand unopened, finished or not", () => {
    const reader = "00000000-0000-4000-8000-0000000000aa";
    const colleague = "00000000-0000-4000-8000-0000000000bb";
    const clientWrote = { messageId: UUID, by: "Morag", words: "Two are broken.", count: 1, at: "2026-10-10T13:02:00.000Z" };
    for (const state of ["resolved", "accepted"] as const) {
      const request = { state, ownerUserId: colleague, handoverToUserId: null };
      expect(isWaitingFor({ ...request, clientWrote }, reader)).toBe(true);
      expect(isWaitingFor({ ...request, clientWrote: null }, reader)).toBe(false);
      expect(isWaitingFor(request, reader)).toBe(false);
    }
  });

  it("are counted with the words that have waited longest, and by an older server without them", () => {
    expect(RequestsWaitingSchema.parse({ count: 2 })).toEqual({ count: 2 });
    expect(RequestsWaitingSchema.parse({ count: 0, wrote: null })).toEqual({ count: 0, wrote: null });
    const wrote = { requestId: UUID, about: "Chairs × 10 · Grand Hall", finished: true, by: "Morag", words: "Two are broken.", count: 1, at: "2026-10-10T13:02:00.000Z" };
    expect(RequestsWaitingSchema.parse({ count: 1, wrote })).toEqual({ count: 1, wrote });
  });

  it("asks for the next page by the last request read", () => {
    expect(RequestListQuerySchema.parse({ olderThan: UUID }).olderThan).toBe(UUID);
    expect(RequestListQuerySchema.parse({}).olderThan).toBeUndefined();
    expect(RequestListQuerySchema.safeParse({ olderThan: "the last one" }).success).toBe(false);
  });
});

describe("what a client may send", () => {
  it("names the slot, not the room: the room comes from the booking", () => {
    const made = ClientCreateRequestSchema.safeParse({
      bookingId: UUID, kind: "chairs", quantity: 10, urgency: "soon", idempotencyKey: UUID,
    });
    expect(made.success).toBe(true);
    expect(ClientCreateRequestSchema.safeParse({
      roomId: UUID, bookingId: UUID, kind: "chairs", urgency: "soon", idempotencyKey: UUID,
    }).success).toBe(false);
  });

  it("cannot name an audience, a time or a price", () => {
    for (const extra of [{ audienceRoles: ["admin"] }, { startsAt: "x" }, { price: 100 }]) {
      expect(ClientCreateRequestSchema.safeParse({
        bookingId: UUID, kind: "chairs", urgency: "soon", idempotencyKey: UUID, ...extra,
      }).success).toBe(false);
    }
  });
});
