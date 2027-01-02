import Fastify, { type FastifyInstance } from "fastify";
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema.js";
import { configurationReviewRoutes } from "../routes/configuration-reviews.js";
import { configurationRoutes } from "../routes/configurations.js";
import { eventRoutes } from "../routes/events.js";
import { opsHandoffRoutes } from "../routes/ops-handoff.js";
import { phaseLayoutSnapshotRoutes } from "../routes/phase-layout-snapshots.js";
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
//
// After every press the three places are read together, the caterer's page, the
// office's list and the sheet for the next pass: none may say less than
// another, or promise what another does not say.
// ---------------------------------------------------------------------------

const DAY_MS = 86_400_000;
const OUTLINE = [{ x: -6, y: -4 }, { x: 6, y: -4 }, { x: 6, y: 4 }, { x: -6, y: 4 }];
const NONE = { vegetarian: 0, vegan: 0, glutenFree: 0, nutFree: 0, halal: 0, kosher: 0, otherAllergies: "" };
type Dietary = typeof NONE;
const DINNER: Dietary = { ...NONE, vegetarian: 6, vegan: 2, nutFree: 2 };
const ROW = "6 vegetarian \u00b7 2 vegan \u00b7 2 no nuts";
const SEVERAL = "One guest can be in more than one of these.";
const FROM = "From the plan for the Grand Hall, approved on <day>.";
const LAST = "These numbers may not be everything: ask the office about allergies before you order.";
const BESIDES = "The venue has written notes besides the numbers, and they can be about allergies.";
const LAST_WITH_NOTES = "These numbers may not be everything: ask the office about the notes and any allergies before you order.";
const NOTHING_IN = "Nothing is filled in under dietary needs in the approved plan. That does not mean there are none.";
const LAST_OF_NOTHING = "Ask the office about allergies before you order.";
const WHETHER = "Ask the office whether it counts for you too.";
const PRESS = "open Ops in the planner and press \u201cCompile ops handoff pack\u201d";
const SAY_SO = "Their page says so, and to ask you.";
const FRESH = `Make a fresh pass from the plan that is for them. One made now comes from the plan approved on <day>: for another, ${PRESS} on that one first.`;
const UNTIL = "That stays so until a plan with those needs is approved and they have a pass from it.";
const TELL = "A pass gives what a plan was approved with, not what was written in it since: tell them that yourself.";
const MORE = "The venue has written other needs since that plan was approved.";
const EMPTY_THEN = "had nothing filled in under dietary needs, and the venue has written some since.";
const EMPTY = "has nothing filled in under dietary needs.";
const newer = (says: string): string => `A newer plan for the Grand Hall, approved on <day>, ${says}`;
const earlier = (says: string): string => `An earlier plan for the Grand Hall, approved on <day>, ${says}`;
const known = (...words: readonly string[]): string => ["Its dietary needs are for the Grand Hall.", ...words, "Their page says so too, and to ask you."].join(" ");
const onSheet = (...words: readonly string[]): string =>
  `${words.join(" ")} Their page will say so too, and to ask you. If ${words.length === 1 ? "that is the plan" : "one of those is the plan"} for them, ${PRESS} on it first.`;
/** What was written in the Event details of the pass's own plan since; `other`: where that plan had some already. */
const since = (other: "other " | "") => ({
  page: `The venue has written ${other}dietary needs since that plan was approved: ask the office for them.`,
  list: `The plan's Event details were given ${other}dietary needs after it was approved. Their page does not give them: it tells them to ask you. ${UNTIL}`,
  sheet: `The plan's Event details were given ${other}dietary needs after it was approved. The pass does not give them: it tells the caterer to ask you.`,
});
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
interface Pass { readonly packId: string; readonly token: string }
/** What is said of the needs: on the page, beside the pass on the list, and on the sheet for the next one. */
interface Said {
  readonly page: { readonly says: readonly string[]; readonly since: string | null };
  readonly list: PassDietary;
  readonly sheet: readonly string[];
}
const QUIET: PassDietary = { rooms: null, look: [] };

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
    await server.register(phaseLayoutSnapshotRoutes, { db, prefix: "/events" });
    await server.register(supplierCoordinationRoutes, { db, prefix: "/supplier-coordination" });
    await server.register(supplierShareRoutes, { db, prefix: "/supplier-share" });
    await server.ready();
  }, 120_000);
  afterAll(async () => { await server.close(); await spine.close(); }, 120_000);

  /** Every plan here is approved today, at a minute nobody can foretell: what is said beside it is what matters. */
  const dayless = (text: string): string => text.replace(/approved on \w{3} \d{1,2} \w+(?: at \d{2}:\d{2})?(?: \(\u201c[^\u201d]*\u201d\))?/gu, "approved on <day>");

  async function venue() {
    const { db } = spine;
    const [venueId, hall, saloon, admin, eventId, phaseId, caterer, table, chair] = Array.from({ length: 9 }, () => randomUUID()) as [string, string, string, string, string, string, string, string, string];
    const starts = new Date(Date.now() + 20 * DAY_MS);
    await db.insert(schema.venues).values({ id: venueId, name: "Test venue", slug: venueId, address: "1 Test Street" });
    await db.insert(schema.spaces).values([[hall, "Grand Hall"], [saloon, "Saloon"]].map(([id = "", name = ""]) => ({
      id, venueId, name, slug: id, widthM: "12", lengthM: "8", heightM: "6", floorPlanOutline: OUTLINE,
    })));
    await db.insert(schema.users).values({ id: admin, venueId, email: `${admin}@venue.test`, name: "Kerry Mackay", role: "admin" });
    await db.insert(schema.events).values({ id: eventId, venueId, createdBy: admin, name: "Test dinner", guestCount: 120, startsAt: starts, endsAt: new Date(starts.getTime() + DAY_MS / 4) });
    await db.insert(schema.eventPhases).values({ id: phaseId, eventId, spaceId: hall, name: "Dinner", templateKey: "dinner", sortOrder: 0, durationMinutes: 180, startsAt: starts });
    await db.insert(schema.suppliers).values({ id: caterer, venueId, name: "Clyde Catering", category: "Catering" });
    await db.insert(schema.assetDefinitions).values([
      { id: table, name: `Test table ${table}`, category: "table", widthM: "1.8", depthM: "1.8", heightM: "0.76", collisionType: "cylinder" },
      { id: chair, name: `Test chair ${chair}`, category: "chair", widthM: "0.45", depthM: "0.45", heightM: "0.9", collisionType: "box" },
    ]);
    const authorization = `Bearer ${JSON.stringify({ id: admin, email: `${admin}@venue.test`, role: "admin", platformRole: "none", venueId })}`;
    async function ask(statuses: readonly number[], method: "GET" | "POST" | "PATCH", url: string, payload?: Record<string, unknown>): Promise<string> {
      const res = await server.inject({ method, url, headers: { authorization }, ...(payload === undefined ? {} : { payload }) });
      expect(statuses, `${method} ${url}: ${res.body}`).toContain(res.statusCode);
      return res.body;
    }
    async function call<T>(...request: Parameters<typeof ask>): Promise<T> {
      return (JSON.parse(await ask(...request)) as { data: T }).data;
    }

    /** A plan that was approved and, unless it is to come later, linked to the event; it can be compiled, changed afterwards and put away. */
    async function plan(dietary: Dietary, over: { readonly chairNote?: string; readonly name?: string; readonly room?: string; readonly linked?: false } = {}) {
      const [configId, tableId, chairId] = [randomUUID(), randomUUID(), randomUUID()];
      let details = dietary;
      await db.insert(schema.configurations).values({
        id: configId, venueId, spaceId: over.room ?? hall, userId: admin, name: over.name ?? "Test plan", layoutStyle: "custom", slug: configId, guestCount: 120, metadata: { instructions: needs(dietary) },
      });
      await db.insert(schema.placedObjects).values([
        { id: tableId, assetDefinitionId: table, positionZ: "1", metadata: { groupId: tableId } },
        { id: chairId, assetDefinitionId: chair, positionZ: "0", metadata: { groupId: tableId, ...(over.chairNote === undefined ? {} : { notes: over.chairNote }) } },
      ].map((object) => ({ ...object, configurationId: configId, positionX: "1", positionY: "0", coordinateSpace: "real_m_v1" as const, coordinateWriteToken: randomUUID() })));
      for (const action of ["submit", "start-review", "approve"]) await ask([200], "POST", `/configurations/${configId}/review/${action}`, {});
      const link = async (): Promise<void> => { await ask([201], "POST", `/events/${eventId}/configuration-links`, { configurationId: configId, linkType: "source_configuration" }); };
      if (over.linked !== false) await link();
      return {
        link,
        compile: async () => { await ask([200, 201], "POST", `/ops/handoff-packs/from-configuration/${configId}`, { eventId }); },
        fillIn: async (next: Dietary) => {
          await ask([200], "PATCH", `/configurations/${configId}`, { metadata: { instructions: needs(next) }, instructionsBase: needs(details) });
          details = next;
        },
        putAway: async () => { await ask([200], "POST", `/configurations/${configId}/review/archive`, {}); },
        freeze: async () => { await ask([200, 201], "POST", `/events/${eventId}/phases/${phaseId}/layout-snapshots`, { configurationId: configId }); },
      };
    }

    const BOARD = `/supplier-coordination/events/${eventId}/passes?eventLines=true&dietaryNumbers=true`;
    const board = async (): Promise<Board> => await call([200], "GET", BOARD);
    /** A pass for the caterer, as the office's sheet makes it: from the plan that was compiled last. */
    async function pass(inPlaceOf?: Pass): Promise<Pass> {
      const { handoff, scope } = await board();
      const made = await call<{ pack: { id: string } }>([201], "POST", "/supplier-coordination/packs", {
        handoffPackId: handoff?.id, supplierInstructionIds: [scope.find((part) => part.category === "catering")?.instructionId],
        supplierId: caterer, title: "Clyde Catering", eventLines: { arrivalId: null, dietaryNumbers: true },
      });
      const packId = made.pack.id;
      const { token } = await call<{ token: string }>([201], "POST", `/supplier-coordination/packs/${packId}/share-token`, inPlaceOf === undefined ? {} : { supersedesPackId: inPlaceOf.packId });
      return { packId, token };
    }
    async function page(token: string): Promise<Said["page"]> {
      const { items } = await call<Page>([200], "GET", `/supplier-share/${token}?eventLines=true`);
      const line = items.find((item) => item.line?.kind === "dietary");
      if (line === undefined) throw new Error("the page has no line on dietary needs");
      const moved = line.line?.changed?.now ?? null;
      return { says: dayless(line.detail).split("\n"), since: moved === null ? null : dayless(moved) };
    }
    /** All that is said of the needs at this moment, of each of these passes. */
    async function reads(...passes: readonly Pass[]): Promise<readonly Said[]> {
      const { eventLines, passes: list } = await board();
      const sheet = eventLines.dietary.look.map(dayless);
      return await Promise.all(passes.map(async ({ packId, token }) => {
        const found = list.find((entry) => entry.id === packId)?.eventLines;
        if (found === undefined) throw new Error("the pass is not on the office's list");
        expect(found.changed).toEqual([]);
        const { rooms, look } = found.dietary;
        return { page: await page(token), list: { rooms: rooms === null ? null : dayless(rooms), look: look.map(dayless) }, sheet };
      }));
    }
    const raw = async ({ token }: Pass): Promise<{ readonly office: string; readonly page: string }> => ({ office: await ask([200], "GET", BOARD), page: await ask([200], "GET", `/supplier-share/${token}?eventLines=true`) });
    return { plan, pass, reads, raw, saloon };
  }

  const dinnerPage = (...beside: readonly string[]): readonly string[] => [ROW, SEVERAL, FROM, ...beside, LAST];

  it("keeps the dinner's numbers before the caterer when a pass is made from a plan that was approved with nothing filled in and had needs written in since", async () => {
    const at = await venue();
    await (await at.plan(DINNER)).compile();
    const old = await at.pass();
    expect(await at.reads(old)).toEqual([{ page: { says: dinnerPage(), since: null }, list: QUIET, sheet: [] }]);

    const drinks = await at.plan(NONE);
    expect(await at.reads(old)).toEqual([{
      page: { says: dinnerPage(), since: null }, list: { rooms: `Its dietary needs are for the Grand Hall. ${newer(EMPTY)}`, look: [] },
      sheet: [`${newer(EMPTY)} Check which plan is for them before you make the pass.`],
    }]);
    await drinks.fillIn({ ...NONE, vegan: 1, otherAllergies: "severe nut allergy at table 3" });
    const told = newer(EMPTY_THEN);
    const ofTheOld = { page: { says: dinnerPage(), since: told }, list: { rooms: null, look: [`${told} ${SAY_SO} ${TELL} ${FRESH}`] } };
    expect(await at.reads(old)).toEqual([{ ...ofTheOld, sheet: [onSheet(told)] }]);

    // The office does what its list says. Its sheet says what their page will say, before the press.
    await drinks.compile();
    const [dinners, own] = [earlier(`says: ${ROW}.`), since("")];
    expect(await at.reads(old)).toEqual([{ ...ofTheOld, sheet: [onSheet(dinners), own.sheet] }]);
    const fresh = await at.pass(old);
    const says = [NOTHING_IN, FROM, own.page, dinners, WHETHER, LAST_OF_NOTHING];
    expect(await at.reads(fresh)).toEqual([{ page: { says, since: null }, list: { rooms: known(dinners), look: [own.list] }, sheet: [onSheet(dinners), own.sheet] }]);

    // A later dinner has one need more: it is told to both, beside what was there.
    await at.plan({ ...NONE, nutFree: 7 });
    const later = newer("says: 7 no nuts.");
    expect(await at.reads(fresh)).toEqual([{
      page: { says, since: later }, list: { rooms: known(dinners), look: [`${later} ${SAY_SO} ${FRESH}`, own.list] }, sheet: [onSheet(later, dinners), own.sheet],
    }]);
  }, 60_000);

  it("has nothing left to call once its own advice was followed, with no plan put away, and calls again at the next need", async () => {
    const at = await venue();
    const first = await at.plan(DINNER);
    await first.compile();
    const old = await at.pass();
    await first.fillIn({ ...DINNER, nutFree: 5 });
    const own = since("other ");
    expect(await at.reads(old)).toEqual([{ page: { says: dinnerPage(own.page), since: null }, list: { rooms: null, look: [own.list] }, sheet: [own.sheet] }]);

    // A plan with those needs is approved, and they get a pass from it.
    const five = "6 vegetarian \u00b7 2 vegan \u00b7 5 no nuts";
    const second = await at.plan({ ...DINNER, nutFree: 5 });
    const told = newer(`says: ${five}.`);
    const ofTheOld = { page: { says: dinnerPage(own.page), since: told }, list: { rooms: null, look: [`${told} ${SAY_SO} ${FRESH}`, own.list] } };
    expect(await at.reads(old)).toEqual([{ ...ofTheOld, sheet: [onSheet(told), own.sheet] }]);
    await second.compile();
    expect(await at.reads(old)).toEqual([{ ...ofTheOld, sheet: [] }]);
    const fresh = await at.pass(old);
    const says = [five, SEVERAL, FROM, LAST];
    expect(await at.reads(fresh)).toEqual([{ page: { says, since: null }, list: QUIET, sheet: [] }]);

    // One need more, written into the plan that the first pass was from.
    await first.fillIn({ ...DINNER, nutFree: 8 });
    const more = earlier(`says: ${ROW}. ${MORE}`);
    expect(await at.reads(fresh)).toEqual([{
      page: { says: [five, SEVERAL, FROM, more, WHETHER, LAST], since: null }, list: { rooms: null, look: [`${more} ${SAY_SO} ${TELL} ${FRESH}`] }, sheet: [onSheet(more)],
    }]);
    // And the same advice ends that.
    await (await at.plan({ ...DINNER, nutFree: 8 })).compile();
    const last = await at.pass(fresh);
    const fives = earlier(`says: ${five}.`);
    expect(await at.reads(last)).toEqual([{
      page: { says: ["6 vegetarian \u00b7 2 vegan \u00b7 8 no nuts", SEVERAL, FROM, fives, WHETHER, LAST], since: null }, list: { rooms: known(fives), look: [] }, sheet: [onSheet(fives)],
    }]);
  }, 60_000);

  it("sends nobody round in a ring where two plans were both changed and the caterer has one pass", async () => {
    const at = await venue();
    const dinner = await at.plan(DINNER);
    const drinks = await at.plan({ ...NONE, vegan: 1 });
    await dinner.compile();
    await dinner.fillIn({ ...DINNER, nutFree: 5 });
    await drinks.fillIn({ ...NONE, vegan: 1, halal: 3 });
    const pass = await at.pass();
    // Both stood so when the pass was made: the sheet said it before the press. Only the pass's own plan still waits for an approval.
    const changed = newer(`says: 1 vegan. ${MORE}`);
    const look = async (of: Pass): Promise<readonly string[] | undefined> => (await at.reads(of))[0]?.list.look;
    expect((await at.reads(pass))[0]?.list).toEqual({ rooms: known(changed), look: [since("other ").list] });

    await at.plan({ ...NONE, vegan: 1, halal: 3 });
    await (await at.plan({ ...DINNER, nutFree: 5 })).compile();
    const fresh = await at.pass(pass);
    expect(await look(fresh)).toEqual([]);
    expect((await at.reads(fresh))[0]?.list.rooms).toBe(known(earlier("says: 1 vegan \u00b7 3 halal."), earlier(`says: 1 vegan. ${MORE}`)));
    // What is written after that calls.
    await drinks.fillIn({ ...NONE, vegan: 1, halal: 4 });
    expect(await look(fresh)).toEqual([`${earlier(`says: 1 vegan. ${MORE}`)} ${SAY_SO} ${TELL} ${FRESH}`]);
  }, 60_000);

  it("is done with a change once a fresh pass was made, in whatever words its note was typed again, and hears of each change after that, also of a number that comes back", async () => {
    const at = await venue();
    const look = async (of: Pass): Promise<readonly string[] | undefined> => (await at.reads(of))[0]?.list.look;
    const first = await at.plan({ ...DINNER, otherAllergies: "severe nut allergy, table 3" });
    await first.compile();
    let pass = await at.pass();
    for (const nutFree of [5, 6, 5]) {
      await first.fillIn({ ...DINNER, nutFree, otherAllergies: "severe nut allergy, table 3" });
      const called = await look(pass);
      expect(called, `${String(nutFree)} written`).toHaveLength(1);
      // The office does what its list says, and types the note of the new plan by hand.
      await (await at.plan({ ...DINNER, nutFree, otherAllergies: `Severe nut allergy at table 3, guest ${String(nutFree)}.` })).compile();
      pass = await at.pass(pass);
      expect(await look(pass), `${String(nutFree)} approved, and a fresh pass`).toEqual([]);
    }
    // The sixth guest comes after all. A plan was approved with six once, and nobody has told the caterer.
    await first.fillIn({ ...DINNER, nutFree: 6, otherAllergies: "severe nut allergy, table 3" });
    expect((await look(pass))?.join(" ")).toContain(`${MORE} ${SAY_SO} ${TELL} ${FRESH}`);
    expect(await look(await at.pass(pass))).toEqual([]);
  }, 60_000);

  it("hears of a need that comes back to what the other plan was approved with", async () => {
    const at = await venue();
    await (await at.plan(DINNER)).compile();
    const drinks = await at.plan({ ...NONE, halal: 6 });
    await drinks.fillIn({ ...NONE, halal: 5 });
    const pass = await at.pass();
    expect((await at.reads(pass))[0]?.list).toEqual({ rooms: known(newer(`says: 6 halal. ${MORE}`)), look: [] });
    await drinks.fillIn({ ...NONE, halal: 6 });
    expect((await at.reads(pass))[0]?.list).toEqual({ rooms: null, look: [`${newer("says: 6 halal.")} ${SAY_SO} ${FRESH}`] });
  }, 60_000);

  it("keeps the dinner's needs before the caterer when the drinks of the same room are approved after it, whichever plan a pass is made from", async () => {
    const at = await venue();
    const dinner = await at.plan(DINNER);
    await dinner.compile();
    const first = await at.pass();
    const drinks = await at.plan({ ...NONE, vegan: 1 });
    const theirs = newer("says: 1 vegan.");
    expect(await at.reads(first)).toEqual([{ page: { says: dinnerPage(), since: theirs }, list: { rooms: null, look: [`${theirs} ${SAY_SO} ${FRESH}`] }, sheet: [onSheet(theirs)] }]);

    // A pass from the drinks: the dinner's needs are on it still, by the dinner's own plan. And the office has nothing left to press.
    await drinks.compile();
    const dinners = earlier(`says: ${ROW}.`);
    const fromDrinks = await at.pass(first);
    expect(await at.reads(fromDrinks)).toEqual([{ page: { says: ["1 vegan", FROM, dinners, WHETHER, LAST], since: null }, list: { rooms: known(dinners), look: [] }, sheet: [onSheet(dinners)] }]);

    // The same from the dinner, which is the older of the two.
    await dinner.compile();
    const fromDinner = await at.pass(fromDrinks);
    expect(await at.reads(fromDinner)).toEqual([{ page: { says: dinnerPage(), since: theirs }, list: { rooms: known(theirs), look: [] }, sheet: [onSheet(theirs)] }]);
  }, 60_000);

  it("loses no number to a ceremony that has one note on a chair, and none to one with nothing at all", async () => {
    const at = await venue();
    await (await at.plan(DINNER)).compile();
    const first = await at.pass();
    const noted = await at.plan(NONE, { chairNote: "Reserved for the registrar" });
    expect((await at.reads(first))[0]?.page.since).toBe(newer("has no numbers, but written notes, and they can be about allergies."));
    await noted.compile();
    const fresh = await at.pass(first);
    const dinners = earlier(`says: ${ROW}.`);
    expect((await at.reads(fresh))[0]?.page.says).toEqual(["No numbers are filled in under dietary needs in this plan.", FROM, dinners, WHETHER,
      "The venue has written notes, and they can be about allergies.", "Ask the office about the notes and any allergies before you order."]);
    await noted.putAway();
    await (await at.plan(NONE)).compile();
    const empty = await at.pass(fresh);
    expect((await at.reads(empty))[0]?.page).toEqual({ says: [NOTHING_IN, FROM, dinners, WHETHER, LAST_OF_NOTHING], since: null });
  }, 60_000);

  it("takes a note for the same only where its words are, wherever they stand, and lets neither a word nor its digest out", async () => {
    const at = await venue();
    const words = "sesame; nuts";
    await (await at.plan({ ...DINNER, otherAllergies: words })).compile();
    const pass = await at.pass();
    const nothing = [{ page: { says: [ROW, SEVERAL, FROM, BESIDES, LAST_WITH_NOTES], since: null }, list: QUIET, sheet: [] }];
    expect(await at.reads(pass)).toEqual(nothing);
    // Other blanks, no note at all, and the same words on a chair.
    const copy = await at.plan({ ...DINNER, otherAllergies: ` sesame;  nuts\n` });
    await at.plan(DINNER);
    await at.plan(DINNER, { chairNote: words });
    expect(await at.reads(pass)).toEqual(nothing);
    await at.plan({ ...DINNER, otherAllergies: "celery" });
    const other = newer("has the same numbers, and other written notes: they can be about allergies.");
    expect(await at.reads(pass)).toEqual([{ page: { says: [ROW, SEVERAL, FROM, BESIDES, LAST_WITH_NOTES], since: other }, list: { rooms: null, look: [`${other} ${SAY_SO} ${FRESH}`] }, sheet: [onSheet(other)] }]);
    await copy.fillIn({ ...DINNER, otherAllergies: "mustard" });
    expect((await at.reads(pass))[0]?.page.since).toBe(`${other} ${newer(`has the same needs. ${MORE}`)}`);
    const { office, page } = await at.raw(pass);
    for (const text of [office, page]) {
      for (const word of [words, "celery", "mustard"]) expect(text).not.toContain(word);
      for (const hash of ["sha256", "md5"]) for (const word of [words, "celery", "mustard"]) expect(text).not.toContain(createHash(hash).update(word, "utf8").digest("hex").slice(0, 12));
    }
  }, 60_000);

  it("does not trouble the office with an earlier plan that had nothing filled in", async () => {
    const at = await venue();
    await at.plan(NONE);
    await (await at.plan(DINNER)).compile();
    expect(await at.reads(await at.pass())).toEqual([{ page: { says: dinnerPage(), since: null }, list: QUIET, sheet: [] }]);
  }, 60_000);

  it("calls the office to a plan that came onto the event after the pass was made, by a link or by a part of the day, though it was approved before", async () => {
    for (const comes of ["link", "freeze"] as const) {
      const at = await venue();
      const drinks = await at.plan({ ...NONE, vegan: 1 }, { linked: false });
      await (await at.plan(DINNER)).compile();
      const pass = await at.pass();
      expect(await at.reads(pass), comes).toEqual([{ page: { says: dinnerPage(), since: null }, list: QUIET, sheet: [] }]);
      await drinks[comes]();
      const told = earlier("says: 1 vegan.");
      expect(await at.reads(pass), comes).toEqual([{ page: { says: dinnerPage(told, WHETHER), since: null }, list: { rooms: null, look: [`${told} ${SAY_SO} ${FRESH}`] }, sheet: [onSheet(told)] }]);
      const fresh = await at.pass(pass);
      expect((await at.reads(fresh))[0]?.list, comes).toEqual({ rooms: known(told), look: [] });
      // It is put on the event the other way too: it has been there since the first.
      await drinks[comes === "link" ? "freeze" : "link"]();
      expect((await at.reads(fresh))[0]?.list, comes).toEqual({ rooms: known(told), look: [] });
    }
  }, 60_000);

  it("tells plans of one day apart by the time, and for the office alone by their names", async () => {
    const at = await venue();
    await (await at.plan(DINNER, { name: "Round tables" })).compile();
    const pass = await at.pass();
    await at.plan({ ...NONE, vegan: 1 }, { name: "Drinks at the bar" });
    const { office, page } = await at.raw(pass);
    const { eventLines, passes } = (JSON.parse(office) as { data: Board }).data;
    expect(eventLines.dietary.look.join("\n")).toMatch(/^A newer plan for the Grand Hall, approved on \w{3} \d+ \w+ at \d{2}:\d{2} \(\u201cDrinks at the bar\u201d\), says: 1 vegan\./u);
    expect(passes[0]?.eventLines.dietary.look.join("\n")).toMatch(/comes from the plan approved on \w{3} \d+ \w+ at \d{2}:\d{2} \(\u201cRound tables\u201d\): for another,/u);
    expect(page).toMatch(/From the plan for the Grand Hall, approved on \w{3} \d+ \w+ at \d{2}:\d{2}\./u);
    expect(page).toMatch(/A newer plan for the Grand Hall, approved on \w{3} \d+ \w+ at \d{2}:\d{2}, says: 1 vegan\./u);
    expect(page).not.toMatch(/Round tables|Drinks at the bar/u);
  }, 60_000);

  it("says of another room how many plans it has", async () => {
    const at = await venue();
    await at.plan({ ...NONE, halal: 4 }, { room: at.saloon });
    await (await at.plan(DINNER)).compile();
    const pass = await at.pass();
    expect(await at.reads(pass)).toEqual([{
      page: { says: dinnerPage("The Saloon has its own plan: ask the office about it."), since: null }, list: { rooms: "Its dietary needs are for the Grand Hall. The Saloon has its own plan.", look: [] },
      sheet: ["The Saloon has its own plan. The pass does not give its dietary needs: it tells the caterer to ask you."],
    }]);
    await at.plan({ ...NONE, vegan: 9 }, { room: at.saloon });
    expect(await at.reads(pass)).toEqual([{
      page: { says: dinnerPage("The Saloon has its own plans: ask the office about them."), since: null }, list: { rooms: "Its dietary needs are for the Grand Hall. The Saloon has its own plans.", look: [] },
      sheet: ["The Saloon has its own plans. The pass does not give their dietary needs: it tells the caterer to ask you."],
    }]);
  }, 60_000);

  // -------------------------------------------------------------------------
  // The walk: every state that two or three plans of a room come to, in every
  // order. What is true is asked here in plain code, of what was written and
  // pressed, and the three places are held against it.
  // -------------------------------------------------------------------------

  /** A plan as the walk knows it: what it was approved with, and what stands in its Event details. */
  interface Known { readonly approved: Dietary; details: Dietary; /** Since the passes were made, whatever it was. */ written: boolean }
  const row = (of: Dietary): string => ([["vegetarian", "vegetarian"], ["vegan", "vegan"], ["nutFree", "no nuts"]] as const)
    .filter(([key]) => of[key] > 0).map(([key, word]) => `${String(of[key])} ${word}`).join(" \u00b7 ");
  const nothingIn = (of: Dietary): boolean => row(of) === "" && of.otherAllergies === "";
  /** Written since: a need that the plan was not approved with. What was taken out is none. */
  const changed = ({ approved, details }: Known): boolean =>
    (row(details) !== "" && row(details) !== row(approved)) || (details.otherAllergies !== "" && details.otherAllergies !== approved.otherAllergies);
  const today = (plan: Known): Dietary => changed(plan) ? plan.details : plan.approved;
  /** Whoever has these needs has those too: the same numbers, and no note that is new. */
  const covers = (these: Dietary, those: Dietary): boolean => row(these) === row(those) && (those.otherAllergies === "" || those.otherAllergies === these.otherAllergies);

  /** What has to be read, in the order the plans were approved, of a pass from `own` that was made when all of them stood. */
  function truth(plans: readonly Known[], own: Known): Said {
    const given = own.approved;
    const later = (plan: Known): boolean => plans.indexOf(plan) > plans.indexOf(own);
    const others = plans.filter((plan) => plan !== own).reverse();
    const told = others.filter((plan) => !nothingIn(today(plan)) && !covers(given, today(plan)));
    const silent = others.find((plan) => later(plan) && nothingIn(today(plan)) && !covers(given, today(plan)));
    const sentence = (plan: Known): string => {
      const { approved } = plan;
      const [numbers, notes] = [row(approved), approved.otherAllergies !== ""];
      const news = notes && approved.otherAllergies !== given.otherAllergies;
      const says = nothingIn(approved) ? EMPTY_THEN
        : numbers === "" && (row(given) !== "" || given.otherAllergies === "") ? "has no numbers, but written notes, and they can be about allergies."
          : numbers !== row(given) ? `says: ${numbers}.${notes ? " It has written notes too, and they can be about allergies." : ""}`
            : !news ? `has the same ${notes || given.otherAllergies === "" ? "needs" : "numbers, and no written notes"}.`
              : numbers === "" ? "has other written notes, and they can be about allergies."
                : `has the same numbers, and ${given.otherAllergies === "" ? "written notes besides" : "other written notes"}: they can be about allergies.`;
      return `${(later(plan) ? newer : earlier)(says)}${changed(plan) && !nothingIn(approved) ? ` ${MORE}` : ""}`;
    };
    const [before, after] = [told.filter((plan) => !later(plan)), told.filter(later)];
    const calls = told.filter((plan) => plan.written);
    const quiet = told.filter((plan) => !calls.includes(plan));
    const numbers = row(given);
    const notes = given.otherAllergies !== "";
    const words = since(nothingIn(given) ? "" : "other ");
    return {
      page: {
        says: [
          ...(numbers === "" ? [notes ? "No numbers are filled in under dietary needs in this plan." : NOTHING_IN] : numbers.includes("\u00b7") ? [numbers, SEVERAL] : [numbers]),
          FROM,
          ...(changed(own) ? [words.page] : []),
          ...before.map(sentence),
          ...(before.length === 0 ? [] : [before.length === 1 ? WHETHER : "Ask the office whether they count for you too."]),
          ...(numbers === "" ? notes ? ["The venue has written notes, and they can be about allergies.", "Ask the office about the notes and any allergies before you order."] : [LAST_OF_NOTHING]
            : notes ? [BESIDES, LAST_WITH_NOTES] : [LAST]),
        ],
        since: after.length === 0 ? null : after.map(sentence).join(" "),
      },
      list: {
        rooms: quiet.length === 0 && silent === undefined ? null
          : ["Its dietary needs are for the Grand Hall.", ...quiet.map(sentence), ...(quiet.length === 0 ? [] : ["Their page says so too, and to ask you."]), ...(silent === undefined ? [] : [newer(EMPTY)])].join(" "),
        look: [...(calls.length === 0 ? [] : [`${calls.map(sentence).join(" ")} ${SAY_SO} ${calls.some(changed) ? `${TELL} ` : ""}${FRESH}`]), ...(changed(own) ? [words.list] : [])],
      },
      sheet: [
        ...(told.length === 0 ? [] : [onSheet(...told.map(sentence))]),
        ...(silent === undefined ? [] : [`${newer(EMPTY)} Check which plan is for them before you make the pass.`]),
        ...(changed(own) ? [words.sheet] : []),
      ],
    };
  }

  const NOTED: Dietary = { ...DINNER, otherAllergies: "sesame" };
  const DRINKS: Dietary = { ...NONE, vegan: 1 };
  const STATES: Readonly<Record<string, Dietary>> = {
    "nothing filled in": NONE, "the dinner's needs": DINNER, "the same with a note": NOTED, "the same with another note": { ...DINNER, otherAllergies: "celery" }, "the drinks' needs": DRINKS, "a note alone": { ...NONE, otherAllergies: "sesame" },
  };

  /** Approves plans with these needs in this order, makes a pass from each, and then writes into each plan's details in turn. */
  async function walk(approved: readonly Dietary[], written: readonly Dietary[]): Promise<number> {
    const at = await venue();
    const plans: (Known & { readonly does: Awaited<ReturnType<typeof at.plan>> })[] = [];
    for (const dietary of approved) plans.push({ approved: dietary, details: dietary, written: false, does: await at.plan(dietary) });
    const passes: Pass[] = [];
    for (const { does } of plans) {
      await does.compile();
      passes.push(await at.pass());
    }
    const compiledLast = plans.at(-1);
    let states = 0;
    const hold = async (press: string): Promise<void> => {
      const sheet = compiledLast === undefined ? [] : truth(plans, compiledLast).sheet;
      const read = await at.reads(...passes);
      for (const [index, plan] of plans.entries()) expect(read[index], `${JSON.stringify(approved)}, pass ${String(index + 1)}, ${press}`).toEqual({ ...truth(plans, plan), sheet });
      states += 1;
    };
    await hold("before anything was written");
    for (const [index, plan] of plans.entries()) {
      for (const next of written) {
        await plan.does.fillIn(next);
        plan.details = next;
        plan.written = true;
        await hold(`after ${JSON.stringify(next)} was written into plan ${String(index + 1)}`);
      }
    }
    return states;
  }

  it.each(Object.keys(STATES))("says what is true of two plans in every state they come to: the first approved with %s", async (first) => {
    let states = 0;
    for (const second of Object.values(STATES)) states += await walk([STATES[first] ?? NONE, second], [DINNER, NOTED, DRINKS]);
    expect(states).toBe(42);
  }, 180_000);

  it.each(["nothing filled in", "the dinner's needs", "the same with a note", "the drinks' needs"])("says what is true of three plans in every state they come to: the first approved with %s", async (first) => {
    const rest = [NONE, DINNER, NOTED, DRINKS].filter((state) => state !== STATES[first]);
    let states = 0;
    for (const second of rest) for (const third of rest) if (second !== third) states += await walk([STATES[first] ?? NONE, second, third], [{ ...DINNER, nutFree: 5 }, DRINKS]);
    expect(states).toBe(42);
  }, 180_000);
});
