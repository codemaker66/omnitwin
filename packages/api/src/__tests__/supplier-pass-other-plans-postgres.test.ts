import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema.js";
import { configurationReviewRoutes } from "../routes/configuration-reviews.js";
import { configurationRoutes } from "../routes/configurations.js";
import { eventRoutes } from "../routes/events.js";
import { opsHandoffRoutes } from "../routes/ops-handoff.js";
import { supplierCoordinationRoutes, supplierShareRoutes } from "../routes/supplier-coordination.js";
import { openSpineDatabase, platformTarget, type SpineDatabase } from "./helpers/event-spine-fixtures.js";

vi.mock("../services/email.js", () => ({ sendEmailAsync: () => undefined }));

// ---------------------------------------------------------------------------
// Several approved plans of one room on one event, and the caterer's numbers.
//
// Each plan here is submitted, reviewed, approved, linked, changed afterwards,
// compiled and put away by the product's own routes, in the order a venue does
// it: supplier-pass-scope-postgres.test.ts writes its plans with SQL, and so
// can hold states that no venue reaches. Only the drafts are inserted.
// ---------------------------------------------------------------------------

const DAY_MS = 86_400_000;
const OUTLINE = [{ x: -6, y: -4 }, { x: 6, y: -4 }, { x: 6, y: 4 }, { x: -6, y: 4 }];
const NONE = { vegetarian: 0, vegan: 0, glutenFree: 0, nutFree: 0, halal: 0, kosher: 0, otherAllergies: "" };
const DINNER = { ...NONE, vegetarian: 6, vegan: 2, nutFree: 2 };
const ROW = "6 vegetarian \u00b7 2 vegan \u00b7 2 no nuts";
const SEVERAL = "One guest can be in more than one of these.";
const FROM = "From the plan for the Grand Hall, approved on <day>.";
const LAST = "These numbers may not be everything: ask the office about allergies before you order.";
const NOTHING_IN = "Nothing is filled in under dietary needs in this plan.";
const PRESS = "open Ops in the planner and press \u201cCompile ops handoff pack\u201d";
const SAY_SO = "Their page says so, and to ask you.";
const FRESH = `Make a fresh pass from the plan that is for them. One made now comes from the plan approved on <day>: for another, ${PRESS} on that one first.`;
const UNTIL = "That stays so until a plan with those needs is approved and they have a pass from it.";
const newer = (says: string): string => `A newer plan for the Grand Hall, approved on <day>, ${says}`;
const earlier = (says: string): string => `An earlier plan for the Grand Hall, approved on <day>, ${says}`;
const known = (words: string): string => `Its dietary needs are for the Grand Hall. ${words} Their page says so too, and to ask you.`;
const needs = (dietary: unknown) => ({
  specialInstructions: "", dayOfContact: null, phaseDeadlines: [], accessNotes: "", accessibility: null, dietary, doorSchedule: null,
});

interface PassDietary { readonly rooms: string | null; readonly look: readonly string[] }
interface Board {
  readonly handoff: { readonly id: string } | null;
  readonly scope: readonly { readonly instructionId: string; readonly category: string }[];
  readonly eventLines: { readonly dietary: { readonly look: readonly string[] } };
  readonly passes: readonly { readonly id: string; readonly eventLines: { readonly changed: readonly unknown[]; readonly dietary: PassDietary } }[];
}
interface Page { readonly items: readonly { readonly detail: string; readonly line?: { readonly kind: string; readonly changed: { readonly now: string | null } | null } }[] }

describe.skipIf(platformTarget() === undefined)("a room with several approved plans, and the caterer's numbers", () => {
  let spine: SpineDatabase;
  let server: FastifyInstance;

  beforeAll(async () => {
    spine = await openSpineDatabase("supplier_pass_other_plans");
    const { db } = spine;
    server = Fastify();
    await server.register(configurationRoutes, { db, prefix: "/configurations" });
    await server.register(configurationReviewRoutes, { db, prefix: "/configurations" });
    await server.register(opsHandoffRoutes, { db, prefix: "/ops" });
    await server.register(eventRoutes, { db, prefix: "/events" });
    await server.register(supplierCoordinationRoutes, { db, prefix: "/supplier-coordination" });
    await server.register(supplierShareRoutes, { db, prefix: "/supplier-share" });
    await server.ready();
  }, 120_000);
  afterAll(async () => { await server.close(); await spine.close(); }, 120_000);

  /** The day a plan was approved is today's: what is said beside it is what matters. */
  const dayless = (text: string): string => text.replace(/approved on \w{3} \d{1,2} \w+/gu, "approved on <day>");

  async function venue() {
    const { db } = spine;
    const [venueId, hall, admin, eventId, caterer, table, chair] = Array.from({ length: 7 }, () => randomUUID()) as [string, string, string, string, string, string, string];
    const starts = new Date(Date.now() + 20 * DAY_MS);
    await db.insert(schema.venues).values({ id: venueId, name: "Test venue", slug: venueId, address: "1 Test Street" });
    await db.insert(schema.spaces).values({ id: hall, venueId, name: "Grand Hall", slug: hall, widthM: "12", lengthM: "8", heightM: "6", floorPlanOutline: OUTLINE });
    await db.insert(schema.users).values({ id: admin, venueId, email: `${admin}@venue.test`, name: "Kerry Mackay", role: "admin" });
    await db.insert(schema.events).values({ id: eventId, venueId, createdBy: admin, name: "Test dinner", guestCount: 120, startsAt: starts, endsAt: new Date(starts.getTime() + DAY_MS / 4) });
    await db.insert(schema.eventPhases).values({ eventId, spaceId: hall, name: "Dinner", templateKey: "dinner", sortOrder: 0, durationMinutes: 180, startsAt: starts });
    await db.insert(schema.suppliers).values({ id: caterer, venueId, name: "Clyde Catering", category: "Catering" });
    await db.insert(schema.assetDefinitions).values([
      { id: table, name: `Test table ${table}`, category: "table", widthM: "1.8", depthM: "1.8", heightM: "0.76", collisionType: "cylinder" },
      { id: chair, name: `Test chair ${chair}`, category: "chair", widthM: "0.45", depthM: "0.45", heightM: "0.9", collisionType: "box" },
    ]);
    const authorization = `Bearer ${JSON.stringify({ id: admin, email: `${admin}@venue.test`, role: "admin", platformRole: "none", venueId })}`;
    async function call<T>(statuses: readonly number[], method: "GET" | "POST" | "PATCH", url: string, payload?: Record<string, unknown>): Promise<T> {
      const res = await server.inject({ method, url, headers: { authorization }, ...(payload === undefined ? {} : { payload }) });
      expect(statuses, `${method} ${url}: ${res.body}`).toContain(res.statusCode);
      return res.json<{ data: T }>().data;
    }

    /** A plan of the hall that was approved and linked to the event, and can be compiled, changed afterwards and put away. */
    async function plan(dietary: Record<string, unknown>, chairNote?: string) {
      const [configId, tableId, chairId] = [randomUUID(), randomUUID(), randomUUID()];
      await db.insert(schema.configurations).values({
        id: configId, venueId, spaceId: hall, userId: admin, name: "Test plan", layoutStyle: "custom", slug: configId, guestCount: 120, metadata: { instructions: needs(dietary) },
      });
      await db.insert(schema.placedObjects).values([
        { id: tableId, assetDefinitionId: table, positionZ: "1", metadata: { groupId: tableId } },
        { id: chairId, assetDefinitionId: chair, positionZ: "0", metadata: { groupId: tableId, ...(chairNote === undefined ? {} : { notes: chairNote }) } },
      ].map((object) => ({ ...object, configurationId: configId, positionX: "1", positionY: "0", coordinateSpace: "real_m_v1" as const, coordinateWriteToken: randomUUID() })));
      for (const action of ["submit", "start-review", "approve"]) await call([200], "POST", `/configurations/${configId}/review/${action}`, {});
      await call([201], "POST", `/events/${eventId}/configuration-links`, { configurationId: configId, linkType: "source_configuration" });
      return {
        compile: async () => { await call([200, 201], "POST", `/ops/handoff-packs/from-configuration/${configId}`, { eventId }); },
        fillIn: async (next: Record<string, unknown>, was: Record<string, unknown>) => {
          await call([200], "PATCH", `/configurations/${configId}`, { metadata: { instructions: needs(next) }, instructionsBase: needs(was) });
        },
        putAway: async () => { await call([200], "POST", `/configurations/${configId}/review/archive`, {}); },
      };
    }

    const board = async (): Promise<Board> => await call([200], "GET", `/supplier-coordination/events/${eventId}/passes?eventLines=true&dietaryNumbers=true`);
    /** A pass for the caterer, as the office's sheet makes it: from the plan that was compiled last. */
    async function pass(inPlaceOf?: string): Promise<{ readonly packId: string; readonly token: string }> {
      const { handoff, scope } = await board();
      const made = await call<{ pack: { id: string } }>([201], "POST", "/supplier-coordination/packs", {
        handoffPackId: handoff?.id, supplierInstructionIds: [scope.find((part) => part.category === "catering")?.instructionId],
        supplierId: caterer, title: "Clyde Catering", eventLines: { arrivalId: null, dietaryNumbers: true },
      });
      const packId = made.pack.id;
      const { token } = await call<{ token: string }>([201], "POST", `/supplier-coordination/packs/${packId}/share-token`, inPlaceOf === undefined ? {} : { supersedesPackId: inPlaceOf });
      return { packId, token };
    }
    /** What the caterer reads: the line, and what became of its plan. */
    async function page(token: string): Promise<{ readonly says: string[]; readonly since: string | null }> {
      const { items } = await call<Page>([200], "GET", `/supplier-share/${token}?eventLines=true`);
      const line = items.find((item) => item.line?.kind === "dietary");
      if (line === undefined) throw new Error("the page has no line on dietary needs");
      const since = line.line?.changed?.now ?? null;
      return { says: dayless(line.detail).split("\n"), since: since === null ? null : dayless(since) };
    }
    /** What the office's list says of a pass. */
    async function listed(packId: string): Promise<PassDietary> {
      const found = (await board()).passes.find((entry) => entry.id === packId)?.eventLines;
      if (found === undefined) throw new Error("the pass is not on the office's list");
      expect(found.changed).toEqual([]);
      return { rooms: found.dietary.rooms === null ? null : dayless(found.dietary.rooms), look: found.dietary.look.map(dayless) };
    }
    const sheet = async (): Promise<string[]> => (await board()).eventLines.dietary.look.map(dayless);
    return { plan, pass, page, listed, sheet };
  }

  it("tells the caterer of needs that were written on a newer plan which had none when it was approved, and sends nobody for a page that cannot give them", async () => {
    const at = await venue();
    const first = await at.plan(DINNER);
    await first.compile();
    const old = await at.pass();
    const second = await at.plan(NONE);
    expect(await at.page(old.token)).toEqual({ says: [ROW, SEVERAL, FROM, LAST], since: null });
    await second.fillIn({ ...DINNER, nutFree: 5, otherAllergies: "severe nut allergy at table 3" }, NONE);

    const told = newer("had nothing filled in under dietary needs, and the venue has written some since.");
    expect(await at.page(old.token)).toEqual({ says: [ROW, SEVERAL, FROM, LAST], since: told });
    expect(await at.listed(old.packId)).toEqual({ rooms: null, look: [`${told} ${SAY_SO} ${FRESH}`] });
    // The office follows it: the newer plan is compiled, and a fresh pass made from it.
    await second.compile();
    const fresh = await at.pass(old.packId);
    const { says, since } = await at.page(fresh.token);
    expect([says, since]).toEqual([["The venue has dietary needs on record. They are not on this page: ask for the numbers before you order."], null]);
    // What makes an end of it is a plan approved with those needs.
    await (await at.plan({ ...DINNER, nutFree: 5 })).compile();
    await first.putAway();
    await second.putAway();
    const last = await at.pass(fresh.packId);
    expect(await at.page(last.token)).toEqual({ says: ["6 vegetarian \u00b7 2 vegan \u00b7 5 no nuts", SEVERAL, FROM, LAST], since: null });
    expect(await at.listed(last.packId)).toEqual({ rooms: null, look: [] });
  }, 60_000);

  it("keeps the dinner's needs before the caterer when the drinks of the same room are approved after it, whichever plan a pass is made from", async () => {
    const at = await venue();
    const dinner = await at.plan(DINNER);
    await dinner.compile();
    const first = await at.pass();
    const drinks = await at.plan({ ...NONE, vegan: 1 });
    const theirs = newer("says: 1 vegan.");
    expect(await at.page(first.token)).toEqual({ says: [ROW, SEVERAL, FROM, LAST], since: theirs });
    expect(await at.listed(first.packId)).toEqual({ rooms: null, look: [`${theirs} ${SAY_SO} ${FRESH}`] });

    // A pass from the drinks: the dinner's needs are on it still, by the dinner's own plan.
    await drinks.compile();
    const dinners = earlier(`says: ${ROW}.`);
    expect(await at.sheet()).toEqual([`${dinners} Their page will say so too, and to ask you. If that is the plan for them, ${PRESS} on it first.`]);
    const fromDrinks = await at.pass(first.packId);
    expect(await at.page(fromDrinks.token)).toEqual({ says: ["1 vegan", FROM, `${dinners} Ask the office whether it counts for you too.`, LAST], since: null });
    // And the office has nothing left to press: no advice leads round in a ring.
    expect(await at.listed(fromDrinks.packId)).toEqual({ rooms: known(dinners), look: [] });

    // The same from the dinner, which is the older of the two.
    await dinner.compile();
    const fromDinner = await at.pass(fromDrinks.packId);
    expect(await at.page(fromDinner.token)).toEqual({ says: [ROW, SEVERAL, FROM, LAST], since: theirs });
    expect(await at.listed(fromDinner.packId)).toEqual({ rooms: known(theirs), look: [] });
  }, 60_000);

  it("loses no number to a ceremony that has one note on a chair, and none to one with nothing at all", async () => {
    const at = await venue();
    await (await at.plan(DINNER)).compile();
    const first = await at.pass();
    const noted = await at.plan(NONE, "Reserved for the registrar");
    expect((await at.page(first.token)).since).toBe(newer("has no numbers, but written notes, and they can be about allergies."));
    await noted.compile();
    const fresh = await at.pass(first.packId);
    const dinners = `${earlier(`says: ${ROW}.`)} Ask the office whether it counts for you too.`;
    expect((await at.page(fresh.token)).says).toContain(dinners);
    await noted.putAway();
    await (await at.plan(NONE)).compile();
    const empty = await at.pass(fresh.packId);
    expect(await at.page(empty.token)).toEqual({ says: [NOTHING_IN, FROM, dinners, "There can be some all the same: ask the office about allergies before you order."], since: null });
  }, 60_000);

  it("does not trouble the office with an earlier plan that had nothing filled in", async () => {
    const at = await venue();
    await at.plan(NONE);
    await (await at.plan(DINNER)).compile();
    expect(await at.sheet()).toEqual([]);
    expect(await at.listed((await at.pass()).packId)).toEqual({ rooms: null, look: [] });
  }, 60_000);

  it("says what ends it where needs were written on the other plan after the pass was made, and takes the same words with other blanks for no change", async () => {
    const at = await venue();
    const dinner = await at.plan({ ...DINNER, otherAllergies: "sesame; nuts" });
    const drinks = await at.plan({ ...NONE, vegan: 1 });
    await dinner.compile();
    const { packId, token } = await at.pass();
    const before = await at.listed(packId);
    expect(before).toEqual({ rooms: known(newer("says: 1 vegan.")), look: [] });
    await dinner.fillIn({ ...DINNER, otherAllergies: " sesame;  nuts\n" }, { ...DINNER, otherAllergies: "sesame; nuts" });
    expect(await at.listed(packId)).toEqual(before);
    await drinks.fillIn({ ...NONE, vegan: 1, halal: 3 }, { ...NONE, vegan: 1 });
    const told = newer("says: 1 vegan. The venue has written other needs since that plan was approved.");
    expect((await at.page(token)).since).toBe(told);
    expect(await at.listed(packId)).toEqual({ rooms: null, look: [`${told} ${SAY_SO} ${UNTIL}`] });
  }, 60_000);
});
