import { describe, expect, it } from "vitest";
import {
  EVENT_PLANNING_CONTEXT_ENVELOPE,
  EventPlanningContextDataSchema,
  EventPlanningContextQuerySchema,
  EventPlanningContextResponseSchema,
  EventPlanningContextSchema,
  EventPlanningPhaseSchema,
  EventPlanningStockSegmentSchema,
  eventPlanningContextDigest,
  type EventPlanningContext,
  type EventPlanningContextData,
} from "../event-planning-context.js";
import { sha256Hex, stableCanonicalJson } from "../canonical-layout-snapshot.js";

const venueId = "11111111-1111-4111-8111-111111111111";
const room = { id: "22222222-2222-4222-8222-222222222222", slug: "grand-hall", name: "Grand Hall" };
const at = (hour: number): string => new Date(Date.UTC(2027, 2, 6, hour)).toISOString();

function data(overrides: Partial<EventPlanningContextData> = {}): EventPlanningContextData {
  return EventPlanningContextDataSchema.parse({
    venue: { id: venueId, slug: "trades-hall", name: "Trades Hall", timezone: "Europe/London", updatedAt: at(0) },
    event: { id: "33333333-3333-4333-8333-333333333333", venueId, name: "Spring dinner", eventType: "dinner",
      status: "confirmed", startsAt: at(18), endsAt: at(23), guestCount: 120, updatedAt: at(1) },
    slots: [
      { kind: "hold", bookingId: "44444444-4444-4444-8444-444444444444", room, startsAt: at(9), endsAt: at(12),
        updatedAt: at(2), rank: 2, jointFlag: false },
      { kind: "ink", bookingId: "55555555-5555-4555-8555-555555555555", room, startsAt: at(14), endsAt: at(23),
        updatedAt: at(2), rank: null, jointFlag: null },
    ],
    phases: [
      { id: "66666666-6666-4666-8666-666666666666", room, name: "Setup", templateKey: null, startsAt: at(14),
        endsAt: at(17), durationMinutes: 180, updatedAt: at(3) },
      { id: "77777777-7777-4777-8777-777777777777", room: null, name: "Untimed", templateKey: "speeches",
        startsAt: null, endsAt: null, durationMinutes: 15, updatedAt: at(3) },
    ],
    stock: { holdings: [{ assetDefinitionId: "88888888-8888-4888-8888-888888888888", revision: 3, ownedQuantity: 200 }],
      assessments: [] },
    ...overrides,
  });
}

function answer(body: EventPlanningContextData, withheld: EventPlanningContext["withheld"] = [],
  unavailable: readonly unknown[] = []): unknown {
  return { envelope: EVENT_PLANNING_CONTEXT_ENVELOPE, serverNow: at(4), digest: eventPlanningContextDigest(body, withheld), withheld,
    unavailable, data: body };
}

describe("the event planning context", () => {
  it("accepts a house reader's full answer and binds its digest to what is withheld and its data", () => {
    const parsed = EventPlanningContextSchema.parse(answer(data()));
    expect(parsed.digest).toBe(sha256Hex(stableCanonicalJson(
      JSON.parse(JSON.stringify({ withheld: parsed.withheld, data: parsed.data })) as never)));
    expect(() => EventPlanningContextSchema.parse({ ...(answer(data()) as object), digest: "0".repeat(64) })).toThrow();
  });

  it("is sent under data and nowhere else", () => {
    const body = { data: answer(data()) };
    expect(EventPlanningContextResponseSchema.parse(body).data.envelope).toBe(EVENT_PLANNING_CONTEXT_ENVELOPE);
    // The bare answer, or anything beside `data`, is not the route's body.
    expect(() => EventPlanningContextResponseSchema.parse(answer(data()))).toThrow();
    expect(() => EventPlanningContextResponseSchema.parse({ ...body, digest: "0".repeat(64) })).toThrow();
  });

  it("gives equal data one digest, and another when a booked room, a phase or a holding changes", () => {
    const base = data();
    const same = data();
    expect(eventPlanningContextDigest(same, [])).toBe(eventPlanningContextDigest(base, []));
    const movedSlot = data({ slots: base.slots.map((slot) => slot.kind === "ink" ? { ...slot, endsAt: at(22) } : slot) });
    const removedPhase = data({ phases: base.phases.slice(1) });
    const holding = data({ stock: { holdings: [{ assetDefinitionId: "88888888-8888-4888-8888-888888888888", revision: 4, ownedQuantity: 190 }], assessments: [] } });
    for (const changed of [movedSlot, removedPhase, holding]) {
      expect(eventPlanningContextDigest(changed, [])).not.toBe(eventPlanningContextDigest(base, []));
    }
  });

  it("covers what is withheld, so equal data shown to two readers has two digests", () => {
    const inkOnly = data({ slots: data().slots.filter((slot) => slot.kind === "ink") });
    expect(eventPlanningContextDigest(inkOnly, ["rank"])).not.toBe(eventPlanningContextDigest(inkOnly, []));
    // Staff are not shown assessments; an administrator's could not be made.
    // The data is the same, the answers are not.
    const unassessed = data({ stock: { holdings: [], assessments: null } });
    const staff = EventPlanningContextSchema.parse(answer(unassessed, ["assessments"]));
    const administrator = EventPlanningContextSchema.parse(answer(unassessed, [], [{ part: "assessments", code: "INVENTORY_SOURCE_LIMIT" }]));
    expect(staff.data).toEqual(administrator.data);
    expect(staff.digest).not.toBe(administrator.digest);
    // A digest taken over the data alone is not the answer's own.
    const overDataAlone = sha256Hex(stableCanonicalJson(JSON.parse(JSON.stringify(inkOnly)) as never));
    expect(() => EventPlanningContextSchema.parse({ ...(answer(inkOnly) as object), digest: overDataAlone })).toThrow();
    // The reason a part is unavailable is outside the digest, as the server's time is.
    const otherReason = EventPlanningContextSchema.parse(answer(unassessed, [], [{ part: "assessments", code: "INVENTORY_SCOPE_INTEGRITY" }]));
    expect(otherReason.digest).toBe(administrator.digest);
  });

  it("names what is withheld, and a withheld part is null or absent, never guessed", () => {
    const clientView = data({
      slots: data().slots.map((slot) => slot.kind === "hold" ? { ...slot, rank: null, jointFlag: null } : slot),
      stock: null,
    });
    expect(EventPlanningContextSchema.parse(answer(clientView, ["rank", "stock", "assessments"])).withheld)
      .toEqual(["rank", "stock", "assessments"]);
    // A rank sent to a reader it is withheld from fails the answer.
    expect(() => EventPlanningContextSchema.parse(answer(data({ stock: null }), ["rank", "stock", "assessments"]))).toThrow();
    // Null stock must be named; named stock must be null; stock withheld withholds assessments too.
    expect(() => EventPlanningContextSchema.parse(answer(data({ stock: null }), []))).toThrow();
    expect(() => EventPlanningContextSchema.parse(answer(data(), ["stock", "assessments"]))).toThrow();
    expect(() => EventPlanningContextSchema.parse(answer(data({ stock: null }), ["stock"]))).toThrow();
    // A stock reader without assessments: holdings, and assessments null.
    const staffView = data({ stock: { holdings: [], assessments: null } });
    expect(EventPlanningContextSchema.parse(answer(staffView, ["assessments"])).data.stock).toEqual({ holdings: [], assessments: null });
    expect(() => EventPlanningContextSchema.parse(answer(staffView, []))).toThrow();
    expect(() => EventPlanningContextSchema.parse(answer(data(), ["assessments", "rank"]))).toThrow();
  });

  it("names assessments that could not be made as unavailable, with the reason, and never as withheld", () => {
    const unassessed = data({ stock: { holdings: [], assessments: null } });
    const reason = { part: "assessments", code: "INVENTORY_SCOPE_INTEGRITY" };
    expect(EventPlanningContextSchema.parse(answer(unassessed, [], [reason])).unavailable).toEqual([reason]);
    expect(EventPlanningContextSchema.parse(answer(unassessed, [], [{ ...reason, code: "INVENTORY_SOURCE_LIMIT" }])).data.stock)
      .toEqual({ holdings: [], assessments: null });
    // Missing assessments are accounted for by exactly one of the two lists.
    expect(() => EventPlanningContextSchema.parse(answer(unassessed, [], []))).toThrow();
    expect(() => EventPlanningContextSchema.parse(answer(unassessed, ["assessments"], [reason]))).toThrow();
    // Assessments that were made are not unavailable, and withheld stock is not either.
    expect(() => EventPlanningContextSchema.parse(answer(data(), [], [reason]))).toThrow();
    expect(() => EventPlanningContextSchema.parse(answer(data({ stock: null }), ["stock", "assessments"], [reason]))).toThrow();
    // Only assessments can be unavailable, once, and only for the assessment's own two refusals.
    expect(() => EventPlanningContextSchema.parse(answer(unassessed, [], [{ ...reason, code: "NOT_FOUND" }]))).toThrow();
    expect(() => EventPlanningContextSchema.parse(answer(unassessed, [], [{ ...reason, part: "stock" }]))).toThrow();
    expect(() => EventPlanningContextSchema.parse(answer(unassessed, [], [reason, reason]))).toThrow();
    expect(() => EventPlanningContextSchema.parse(answer(unassessed, [], [{ ...reason, message: "internal" }]))).toThrow();
    // An answer that does not say is not an answer.
    const { unavailable: _unavailable, ...silent } = answer(data()) as Record<string, unknown>;
    expect(() => EventPlanningContextSchema.parse(silent)).toThrow();
  });

  it("keeps an unstated headcount null and refuses a zero working count", () => {
    expect(data({ event: { ...data().event, guestCount: null } }).event.guestCount).toBeNull();
    expect(() => data({ event: { ...data().event, guestCount: 0 } })).toThrow();
  });

  it("carries the working guest count only: no read serves the other headcounts today", () => {
    for (const field of ["headcountGuaranteed", "headcountExpected", "headcountSetFor"]) {
      expect(() => data({ event: { ...data().event, [field]: 100 } as never }), field).toThrow();
    }
  });

  it("never carries a rank on confirmed ink, a note, or another event's identity", () => {
    const ink = data().slots[1];
    expect(() => data({ slots: [{ ...ink, rank: 1 } as never] })).toThrow();
    expect(() => data({ slots: [{ ...ink, notes: "internal" } as never] })).toThrow();
    expect(() => EventPlanningStockSegmentSchema.parse({ startsAt: at(1), endsAt: at(2), totalQuantity: 10, usableQuantity: 10,
      ownQuantity: 6, remainingQuantity: -2, shortageQuantity: 2, eventIds: [venueId] })).toThrow();
  });

  it("keeps a signed remainder and its shortage consistent", () => {
    expect(EventPlanningStockSegmentSchema.parse({ startsAt: at(1), endsAt: at(2), totalQuantity: 10, usableQuantity: 10,
      ownQuantity: 6, remainingQuantity: -2, shortageQuantity: 2 }).remainingQuantity).toBe(-2);
    expect(() => EventPlanningStockSegmentSchema.parse({ startsAt: at(1), endsAt: at(2), totalQuantity: 10, usableQuantity: 10,
      ownQuantity: 6, remainingQuantity: -2, shortageQuantity: 0 })).toThrow();
  });

  it("ends a timed phase its duration after it starts and leaves an unscheduled phase unscheduled", () => {
    const phase = data().phases[0];
    expect(() => EventPlanningPhaseSchema.parse({ ...phase, endsAt: at(16) })).toThrow();
    expect(() => EventPlanningPhaseSchema.parse({ ...phase, startsAt: null })).toThrow();
  });

  it("takes only an optional layout identity in its query", () => {
    expect(EventPlanningContextQuerySchema.parse({})).toEqual({});
    expect(() => EventPlanningContextQuerySchema.parse({ venueId })).toThrow();
    expect(() => EventPlanningContextQuerySchema.parse({ configurationId: "not-a-uuid" })).toThrow();
  });
});
