import { randomUUID } from "node:crypto";
import { PLAN_GUEST_NO_NEEDS, PlanGuestNeedsSchema, type PlanGuestSet } from "@omnitwin/types/plan-guests";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { eraseFromPlanGuests } from "../services/plan-guest-erasure.js";
import { namesToErase } from "../services/people-erasure-text.js";
import type { GuestCounts } from "../services/plan-guest-removal.js";
import { allergicTo, needing, seated, waitingFor } from "./helpers/plan-guest-cards.js";

// ---------------------------------------------------------------------------
// What an erased person takes with them out of the guests of plans: every
// guest of a plan that was theirs, and of another person's plan only the guest
// who bears their name, without a database. That it reaches the right plans,
// and that it is counted and held as it should be, is
// plan-guest-removal-postgres.test.ts.
// ---------------------------------------------------------------------------

/** The plans, and what was done to each, in order. */
const held = vi.hoisted(() => ({ plans: new Map<string, { seated: boolean; key: string; name: string; party: string; needs: unknown }[]>(), did: [] as unknown[] }));
const query = new PgDialect();
const paramsOf = (sql: SQL): readonly unknown[] => query.sqlToQuery(sql).params;
vi.mock("../services/plan-guest-removal.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  holdGuestsOf: (_tx: unknown, ids: readonly string[]) => {
    held.did.push(["held", ...ids]);
    return Promise.resolve([]);
  },
  takeGuests: (_tx: unknown, planId: string, which?: SQL): Promise<GuestCounts> => {
    const guests = held.plans.get(planId) ?? [];
    const params = which === undefined ? null : paramsOf(which);
    const gone = guests.filter((guest) => params === null || (params.includes(guest.seated) && params.includes(guest.key)));
    held.did.push(["took", planId, ...gone.map(({ name }) => name)]);
    return Promise.resolve({ seated: gone.filter((guest) => guest.seated).length, waiting: gone.filter((guest) => !guest.seated).length });
  },
  countRemoval: (_tx: unknown, ids: readonly string[]) => {
    held.did.push(["counted", ...ids]);
    return Promise.resolve();
  },
}));

/** Rows of whichever plan is asked for, and every change to one. */
const tx = {
  select: () => ({ from: () => ({ where: (which: SQL) => ({ orderBy: () => Promise.resolve(held.plans.get(String(paramsOf(which)[0])) ?? []) }) }) }),
  update: () => ({ set: (values: unknown) => ({ where: (which: SQL) => {
    const params = paramsOf(which);
    const guest = [...held.plans.values()].flat().find(({ key }) => params.includes(key));
    held.did.push(["reworded", guest?.name, values]);
    return Promise.resolve();
  } }) }),
} as never;

function plan(set: Partial<PlanGuestSet>): string {
  const id = randomUUID();
  held.plans.set(id, [
    ...(set.cards ?? []).map(({ seatId, guestName, guestNeeds }) => ({ seated: true, key: seatId, name: guestName, party: "", needs: guestNeeds as unknown })),
    ...(set.waiting ?? []).map((guest) => ({ seated: false, key: guest.id, name: guest.guestName, party: guest.guestParty, needs: guest.guestNeeds as unknown })),
  ]);
  return id;
}
beforeEach(() => {
  held.plans.clear();
  held.did.length = 0;
});

const names = namesToErase(["Isla Kerr", "isla@example.com"]);
const after = (what: string): unknown[] => held.did.filter((one) => Array.isArray(one) && one[0] === what);

describe("an erased person and the guests of plans", () => {
  it("every guest of a plan of theirs goes, whatever they are called; one with none counts no removal", async () => {
    const own = plan({ cards: [seated("Morven"), seated("Isla Kerr")], waiting: [waitingFor("Iain")] });
    const empty = plan({});
    expect(await eraseFromPlanGuests(tx, { names, ownPlanIds: [own, empty], othersPlanIds: [] })).toBe(3);
    expect(held.did).toEqual([["held", own, empty], ["took", own, "Morven", "Isla Kerr", "Iain"], ["took", empty], ["counted", own]]);
    // Also with no name of theirs to look for: the plan was theirs.
    held.did.length = 0;
    expect(await eraseFromPlanGuests(tx, { names: [], ownPlanIds: [own], othersPlanIds: [plan({ cards: [seated("Una")] })] })).toBe(3);
    expect(held.did[0]).toEqual(["held", own]);
  });

  it("of another person's plan the guest who bears the name goes whole, in any case, seated or waiting, and no other", async () => {
    const other = plan({
      cards: [seated("Isla Kerr", allergicTo("nuts")), seated("ISLA  KERR"), seated("Isla Kerr and child"), seated("Isla"), seated("Islay Kerr"), seated("Morven")],
      waiting: [waitingFor("isla kerr"), waitingFor("isla@example.com"), waitingFor("Iain")],
    });
    expect(await eraseFromPlanGuests(tx, { names, ownPlanIds: [], othersPlanIds: [other] })).toBe(5);
    expect(after("took").flat().filter((one) => one !== "took" && one !== other)).toEqual(["Isla Kerr", "ISLA  KERR", "Isla Kerr and child", "isla kerr", "isla@example.com"]);
    expect([after("reworded"), after("counted")]).toEqual([[], [["counted", other]]]);
  });

  it("where another guest's card says the name, the name goes and the guest keeps their seat and their need", async () => {
    const other = plan({
      cards: [seated("Una", allergicTo("sesame, as Isla Kerr has")), seated("Ross", allergicTo("nuts"))],
      waiting: [waitingFor("Iain", { guestParty: "Isla Kerr" }), waitingFor("Calum", { guestParty: "with Isla Kerr", guestNeeds: needing({ wheelchair: true }) }), waitingFor("Eilidh", { guestParty: "the Kerrs" })],
    });
    expect(await eraseFromPlanGuests(tx, { names, ownPlanIds: [], othersPlanIds: [other] })).toBe(3);
    expect(after("reworded")).toEqual([
      ["reworded", "Una", { guestParty: "", guestNeeds: allergicTo("sesame, as Erased has") }],
      ["reworded", "Iain", { guestParty: "", guestNeeds: PLAN_GUEST_NO_NEEDS }],
      ["reworded", "Calum", { guestParty: "", guestNeeds: needing({ wheelchair: true }) }],
    ]);
    expect([after("took"), after("counted")]).toEqual([[], [["counted", other]]]);
  });

  it("what is left of a need can still be read, however long it was", async () => {
    // "Erased" is longer than this name, which stands so often that the text would outgrow its length.
    const short = namesToErase(["Al Bo"]);
    const foods = Array.from({ length: 15 }, () => "Al Bo no").join(" ").slice(0, 120).trim();
    const other = plan({ cards: [seated("Una", allergicTo(foods))] });
    await eraseFromPlanGuests(tx, { names: short, ownPlanIds: [], othersPlanIds: [other] });
    const [[, , values]] = after("reworded") as [[string, string, { guestNeeds: unknown }]];
    const needs = PlanGuestNeedsSchema.parse(values.guestNeeds);
    expect([needs.allergy, needs.guestAllergens.includes("Al Bo")]).toEqual([true, false]);
  });

  it("a need that cannot be read loses the name all the same", async () => {
    const other = plan({ cards: [{ ...seated("Una"), guestNeeds: { note: ["ask Isla Kerr"] } as never }] });
    expect(await eraseFromPlanGuests(tx, { names, ownPlanIds: [], othersPlanIds: [other] })).toBe(1);
    expect(after("reworded")).toEqual([["reworded", "Una", { guestParty: "", guestNeeds: { note: ["ask Erased"] } }]]);
  });

  it("nothing is written where the name does not stand, and a plan that is both is taken for theirs", async () => {
    const other = plan({ cards: [seated("Morven")], waiting: [waitingFor("Iain", { guestParty: "the Reids" })] });
    expect(await eraseFromPlanGuests(tx, { names, ownPlanIds: [], othersPlanIds: [other] })).toBe(0);
    expect(held.did).toEqual([["held", other], ["counted"]]);
    held.did.length = 0;
    expect(await eraseFromPlanGuests(tx, { names, ownPlanIds: [other], othersPlanIds: [other] })).toBe(2);
    expect(held.did).toEqual([["held", other], ["took", other, "Morven", "Iain"], ["counted", other]]);
  });
});
