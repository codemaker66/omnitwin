import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  CONFIGURATION_REVIEW_STATUSES,
  PLAN_DOCUMENT_LIMITS,
  documentFromRows,
  isPlannerEditable,
  type ConfigurationReviewStatus,
  type PlanRow,
  type PlanViewReason,
} from "@omnitwin/types";
import { EventArchitectRequestSchema, EventArchitectRunSchema, type EventArchitectCandidate } from "@omnitwin/types/event-architect";
import { runEventArchitect } from "@omnitwin/types/event-architect-engine";
import { projectPlanDocument } from "@omnitwin/types/plan-projection";
import { describe, expect, it } from "vitest";
import type { JwtUser } from "../middleware/auth.js";
import {
  SWITCHES_CLOSED,
  openPlanFor,
  planAccessOf,
  planSaveFactsOf,
  planSaveVerdict,
  planSavedAt,
  rowPlanAdoptable,
  storedPlanFormat,
  withheldFor,
  type PlanRecord,
  type PlanSaveFacts,
  type PlanSaveVerdict,
  type PlanSwitches,
  type Transaction,
} from "../services/plan-access.js";

// ---------------------------------------------------------------------------
// Whether a save of a plan would be accepted, and why not (T-926). No database.
//
// One function answers for the load's `access`, the state read's `access` and
// the save's refusal, in two orders the contract gives
// (docs/engineering/studio-bridge.md): the refusal's code names what stops a
// row plan being adopted before the review lock (4.3, step 5), and the reason
// a reader is shown names the review first (3.4). Each row of the table below
// is written out by hand, and a sweep over every combination holds what must
// be true of all of them.
// ---------------------------------------------------------------------------

const PLAN = "5e4f0a2c-7b1d-4c3e-9f20-6a8b1c2d3e4f";
const OTHER_PLAN = "0b7c4e21-6f3a-4d58-9e12-a4c7f0d3b601";
const VENUE = "3c1d9b52-8e07-4f6a-b2d4-71a05c9e8f13";
const ROOM = "6b2f8a14-3d5c-4e79-a01b-c2d3e4f5a6b7";
const TABLE = "a1ef4d89-7786-5878-bee1-87b3fac28200";
const CHAIR = "ea8b110e-b4a6-5185-8ee3-932d77508721";
/** The catalogue's poseur-table: a table to the older planner and on the venue's sheet, and none that Studio numbers. */
const STANDING = "19d030aa-bc18-5665-8561-1e26e0679fe3";

const switches = (saveRoute: PlanSwitches["saveRoute"], adoption: PlanSwitches["adoption"], named: readonly string[] = []): PlanSwitches =>
  ({ ...SWITCHES_CLOSED, saveRoute, adoption, adoptionPlanIds: new Set(named) });

const OPEN = switches("open", "open");
const TO_NONE = switches("open", "closed");
const TO_THIS = switches("open", "named", [OTHER_PLAN, PLAN]);
const TO_ANOTHER = switches("open", "named", [OTHER_PLAN]);

/** A row plan in a furnished room that nothing holds, with every switch open: the one a save is accepted for. */
const ACCEPTED: PlanSaveFacts = {
  planId: PLAN, format: 1, switches: OPEN, furnished: true, adoptable: true, reviewStatus: "draft", reviewHolds: false,
};
const facts = (change: Partial<PlanSaveFacts>): PlanSaveFacts => ({ ...ACCEPTED, ...change });
const SENT = { reviewStatus: "submitted", reviewHolds: true } as const;

const refused = (code: "SAVING_NOT_OPEN" | "ROOM_NOT_FURNISHED" | "CONFIG_LOCKED", viewReason: PlanViewReason): PlanSaveVerdict =>
  ({ accept: false, code, viewReason });

type Row = readonly [string, PlanSaveFacts, PlanSaveVerdict];
const TABLE_OF_FACTS: readonly Row[] = [
  // The save route is closed: to every plan, whatever else is so. The reason shown is still the first that holds.
  ["the route closed", facts({ switches: SWITCHES_CLOSED }), refused("SAVING_NOT_OPEN", "saving-not-open")],
  ["the route closed, a document plan", facts({ switches: SWITCHES_CLOSED, format: 2, adoptable: false }), refused("SAVING_NOT_OPEN", "saving-not-open")],
  ["the route closed, adoption open", facts({ switches: switches("closed", "open") }), refused("SAVING_NOT_OPEN", "saving-not-open")],
  ["the route closed, the plan sent", facts({ switches: SWITCHES_CLOSED, ...SENT }), refused("SAVING_NOT_OPEN", "sent")],
  ["the route closed, a room not furnished", facts({ switches: SWITCHES_CLOSED, furnished: false }), refused("SAVING_NOT_OPEN", "room-not-furnished")],
  ["the route closed, a room not furnished, the plan sent", facts({ switches: SWITCHES_CLOSED, furnished: false, ...SENT }), refused("SAVING_NOT_OPEN", "sent")],
  // A room Studio does not furnish: never adopted and never saved, whatever the adoption switch says.
  ["a room not furnished", facts({ furnished: false }), refused("ROOM_NOT_FURNISHED", "room-not-furnished")],
  ["a room not furnished, adoption closed", facts({ furnished: false, switches: TO_NONE }), refused("ROOM_NOT_FURNISHED", "room-not-furnished")],
  ["a room not furnished, a document plan", facts({ furnished: false, format: 2, adoptable: false }), refused("ROOM_NOT_FURNISHED", "room-not-furnished")],
  ["a room not furnished, the plan sent", facts({ furnished: false, ...SENT }), refused("ROOM_NOT_FURNISHED", "sent")],
  // A row plan adoption is closed to. Named before the lock, so that nobody is offered a choice that cannot work.
  ["a row plan, adoption closed", facts({ switches: TO_NONE }), refused("SAVING_NOT_OPEN", "saving-not-open")],
  ["a row plan, adoption closed, the plan sent", facts({ switches: TO_NONE, ...SENT }), refused("SAVING_NOT_OPEN", "sent")],
  ["a row plan, adoption open to other plans", facts({ switches: TO_ANOTHER }), refused("SAVING_NOT_OPEN", "saving-not-open")],
  ["a row plan, adoption open to other plans, in review", facts({ switches: TO_ANOTHER, reviewStatus: "under_review", reviewHolds: true }), refused("SAVING_NOT_OPEN", "in-review")],
  // A row plan that cannot be adopted as it stands.
  ["a row plan that is not adoptable", facts({ adoptable: false }), refused("SAVING_NOT_OPEN", "saving-not-open")],
  ["a row plan that is not adoptable, named", facts({ adoptable: false, switches: TO_THIS }), refused("SAVING_NOT_OPEN", "saving-not-open")],
  ["a row plan that is not adoptable, approved", facts({ adoptable: false, reviewStatus: "approved", reviewHolds: true }), refused("SAVING_NOT_OPEN", "approved")],
  // Only now the review lock.
  ["a row plan that may be adopted, sent", facts(SENT), refused("CONFIG_LOCKED", "sent")],
  ["a row plan named for adoption, archived", facts({ switches: TO_THIS, reviewStatus: "archived", reviewHolds: true }), refused("CONFIG_LOCKED", "archived")],
  ["a document plan, in review", facts({ format: 2, adoptable: false, reviewStatus: "under_review", reviewHolds: true }), refused("CONFIG_LOCKED", "in-review")],
  ["a document plan, approved, adoption closed", facts({ format: 2, adoptable: false, switches: TO_NONE, reviewStatus: "approved", reviewHolds: true }), refused("CONFIG_LOCKED", "approved")],
  // And a save is accepted.
  ["a row plan that may be adopted", ACCEPTED, { accept: true }],
  ["a row plan named for adoption", facts({ switches: TO_THIS }), { accept: true }],
  ["a row plan sent, for whoever the lock does not hold", facts({ reviewStatus: "submitted", reviewHolds: false }), { accept: true }],
  ["a document plan", facts({ format: 2, adoptable: false }), { accept: true }],
  ["a document plan, adoption closed", facts({ format: 2, adoptable: false, switches: TO_NONE }), { accept: true }],
  ["a document plan, adoption open to other plans", facts({ format: 2, adoptable: false, switches: TO_ANOTHER }), { accept: true }],
];

const REVIEW_REASON: Readonly<Record<ConfigurationReviewStatus, PlanViewReason | null>> = {
  draft: null, changes_requested: null, rejected: null, withdrawn: null,
  submitted: "sent", under_review: "in-review", approved: "approved", archived: "archived",
};

interface Fixture { readonly plan: { readonly id?: string }; readonly rows: readonly PlanRow[] }
function fixture(name: string): Fixture {
  return JSON.parse(readFileSync(resolve("../types/src/__tests__/plan-fixtures", `${name}.json`), "utf8")) as Fixture;
}

/** A dining table as the older planner stores one, wearing a label or none. */
function table(n: number, label: string | null): PlanRow {
  return {
    id: `0b7c4e21-6f3a-4d58-9e12-${n.toString(16).padStart(12, "0")}`, assetDefinitionId: TABLE,
    positionX: `${String(n * 3)}.000`, positionY: "0.000", positionZ: "1.500", rotationX: "0.00000", rotationY: "0.00000", rotationZ: "0.00000",
    scale: "1.000", sortOrder: n, metadata: { clothed: true, clothStyle: "white", tableSetting: "dinner", chairStyle: null, centerpiece: null, groupId: null, ...(label === null ? {} : { displayLabel: label }) },
  };
}
const chair = (n: number, metadata: unknown = { clothed: false }): PlanRow => ({ ...table(n, null), assetDefinitionId: CHAIR, metadata });

const PLAN_OWNER: JwtUser = { id: "user-owner", email: "owner@example.test", name: "Owner", role: "client", platformRole: "none", venueId: null };
/** A plan of the older planner in a furnished room, as its row and its room's are read. */
const record = (roomsVenue: string = VENUE): PlanRecord => ({
  id: PLAN, code: "abc234", name: "A dinner", ownerId: PLAN_OWNER.id, isPublicPreview: false, planFormat: 1,
  revision: 7, removals: 1, notesRemovedAt: 1, guestCount: 10, reviewStatus: "draft", reviewNote: null, submittedAt: null,
  updatedAt: new Date("2026-12-01T10:00:00.000Z"), documentSavedAt: null,
  venue: { id: VENUE, slug: "trades-hall-glasgow", name: "Trades Hall" },
  space: { id: ROOM, venueId: roomsVenue, slug: "grand-hall", name: "Grand Hall", widthM: "21.140", lengthM: "10.590", heightM: "7.000", floorPlanOutline: [] },
});

describe("whether a save of a plan would be accepted", () => {
  it.each(TABLE_OF_FACTS)("the verdict, one case for each row of the table of facts: the code by 4.3 step 5, adoption before the lock, and the view reason by 3.4, the review first (%s)", (_what, given, verdict) => {
    expect(planSaveVerdict(given)).toEqual(verdict);
  });

  it("holds for every combination of the facts what the table holds for its rows", () => {
    const everySwitch = [SWITCHES_CLOSED, switches("closed", "named", [PLAN]), switches("closed", "open"), TO_NONE, TO_THIS, TO_ANOTHER, OPEN];
    let accepted = 0;
    let seen = 0;
    for (const position of everySwitch) for (const format of [1, 2] as const) for (const furnished of [true, false]) for (const adoptable of [true, false]) {
      for (const reviewStatus of CONFIGURATION_REVIEW_STATUSES) for (const reviewHolds of [true, false]) {
        const given: PlanSaveFacts = { planId: PLAN, format, switches: position, furnished, adoptable, reviewStatus, reviewHolds };
        const verdict = planSaveVerdict(given);
        const where = JSON.stringify({ ...given, switches: [position.saveRoute, position.adoption, [...position.adoptionPlanIds]] });
        seen += 1;
        // The lock holds a planner only in a state a planner may not change; it has a reason exactly there.
        const review = reviewHolds ? REVIEW_REASON[reviewStatus] : null;
        expect(REVIEW_REASON[reviewStatus] === null, reviewStatus).toBe(isPlannerEditable(reviewStatus));
        const adopted = format === 2 || (adoptable && (position.adoption === "open" || (position.adoption === "named" && position.adoptionPlanIds.has(PLAN))));
        const open = position.saveRoute === "open" && furnished && adopted;
        if (verdict.accept) {
          accepted += 1;
          expect(open && review === null, where).toBe(true);
          continue;
        }
        expect(open && review === null, where).toBe(false);
        // The reason shown: the review first, then the room, and last that saving is not open.
        expect(verdict.viewReason, where).toBe(review ?? (furnished ? "saving-not-open" : "room-not-furnished"));
        // The code: what stops the save whoever asks comes before the lock, and the lock is named only when nothing else stops it.
        expect(verdict.code === "CONFIG_LOCKED", where).toBe(open);
        if (position.saveRoute === "closed") expect(verdict.code, where).toBe("SAVING_NOT_OPEN");
        else if (!furnished) expect(verdict.code, where).toBe("ROOM_NOT_FURNISHED");
      }
    }
    expect(seen).toBe(7 * 2 * 2 * 2 * 8 * 2);
    // Of 896 combinations a save is accepted in few, and in none while the route is closed.
    expect(accepted).toBeGreaterThan(0);
    for (const reviewStatus of CONFIGURATION_REVIEW_STATUSES) {
      expect(planSaveVerdict(facts({ switches: SWITCHES_CLOSED, format: 2, reviewStatus })).accept, reviewStatus).toBe(false);
    }
  });

  it("a row plan that is not adoptable is refused as one adoption is closed to", () => {
    const closedTo = planSaveVerdict(facts({ switches: TO_NONE }));
    expect(closedTo).toEqual({ accept: false, code: "SAVING_NOT_OPEN", viewReason: "saving-not-open" });
    for (const position of [OPEN, TO_THIS]) expect(planSaveVerdict(facts({ adoptable: false, switches: position }))).toEqual(closedTo);
    // With the review holding it too, the two are still one answer: there is no code of its own.
    expect(planSaveVerdict(facts({ adoptable: false, ...SENT }))).toEqual(planSaveVerdict(facts({ switches: TO_NONE, ...SENT })));
    expect(planSaveVerdict(facts({ adoptable: false, ...SENT }))).toEqual({ accept: false, code: "SAVING_NOT_OPEN", viewReason: "sent" });
  });

  it("a row plan whose rows gave a replaced number, and one whose tables would be renumbered, are not adoptable", () => {
    // numbers-replaced: three stored numbers no writer makes, each replaced by the read, so the plan is not as stored.
    const replaced = fixture("numbers-replaced");
    expect(rowPlanAdoptable(replaced.rows, replaced.plan.id ?? PLAN)).toBe(false);

    // older-table-2: Table 1 was deleted and the table that remains wears "Table 2". Studio numbers tables by their
    // order and would call it Table 1, so a card or a guest bound by the number would move to another table.
    const olderTable2 = [table(0, "Table 2"), chair(1), chair(2)];
    expect(rowPlanAdoptable(olderTable2, PLAN)).toBe(false);
    // The same room with the table wearing the number Studio gives it, or a name of its own, is adoptable.
    expect(rowPlanAdoptable([table(0, "Table 1"), chair(1), chair(2)], PLAN)).toBe(true);
    expect(rowPlanAdoptable([table(0, "Top table"), chair(1), chair(2)], PLAN)).toBe(true);
    // Two tables whose numbers are the other way round from their order would each be renumbered.
    expect(rowPlanAdoptable([table(0, "Table 2"), table(1, "Table 1")], PLAN)).toBe(false);
    expect(rowPlanAdoptable([table(0, "Table 1"), table(1, "Table 2")], PLAN)).toBe(true);
    // A replaced number alone is enough, on a plan whose tables agree.
    expect(rowPlanAdoptable([table(0, "Table 1"), { ...chair(1), scale: "NaN" }], PLAN)).toBe(false);

    // The plans written down that hold neither: a dinner whose tables wear the numbers Studio gives, a talk, an empty room.
    for (const name of ["dinner", "theatre", "empty"]) expect(rowPlanAdoptable(fixture(name).rows, PLAN), name).toBe(true);
    expect(rowPlanAdoptable([], PLAN)).toBe(true);
  });

  it("a row plan whose tables wear no number is not adoptable: the first save would number them, and the venue's sheet would name tables nobody named", () => {
    // As the older planner stores them unless a device asks for its newer frame. The number people see beside such a table is
    // worked out on their screen, front to back, and Studio's goes by the order of the pieces, which is that of random ids.
    expect(rowPlanAdoptable([table(0, null), table(1, null), chair(2)], PLAN)).toBe(false);
    expect(rowPlanAdoptable([table(0, null), chair(1)], PLAN)).toBe(false);
    // One that wears the number Studio gives it says nothing for the others.
    expect(rowPlanAdoptable([table(0, "Table 1"), table(1, null), chair(2)], PLAN)).toBe(false);
    expect(rowPlanAdoptable([table(0, null), table(1, "Table 2")], PLAN)).toBe(false);
    // Nor does a name no document can hold, or a number in other letters than the save would write: the sheet prints them as they are.
    for (const displayLabel of [null, "", 12, "A long name ".repeat(8), "table 1", " Table 1", "Table 01"]) {
      const one = { ...table(0, null), metadata: { clothed: true, displayLabel } };
      expect(rowPlanAdoptable([one, chair(1)], PLAN), JSON.stringify(displayLabel)).toBe(false);
    }
    for (const metadata of [null, "loose words", ["not", "a", "record"]]) expect(rowPlanAdoptable([{ ...table(0, null), metadata }], PLAN), JSON.stringify(metadata)).toBe(false);
    // Named in the older planner, each table by its number or by words of its own, the same plan is adoptable. Tables of one
    // sort order, as its 3D room leaves them, stand in the order of the numbers they wear.
    expect(rowPlanAdoptable([table(0, "Table 1"), table(1, "Top table"), table(2, "Table 3"), chair(3)], PLAN)).toBe(true);
    expect(rowPlanAdoptable([table(0, "Table 2"), table(1, "Table 1"), chair(2)].map((row) => ({ ...row, sortOrder: 0 })), PLAN)).toBe(true);
  });

  it("a layout from the Event Architect is adoptable as it was stored, and one made before its tables had names is not", () => {
    const stored = JSON.parse(readFileSync(resolve("../types/src/__tests__/stored-runs", "event-architect-run-version-1.json"), "utf8")) as { readonly request: unknown; readonly run: unknown };
    /** A candidate's rows as services/event-architect.ts writes them and the database gives them back. */
    const rowsOf = ({ candidateId, snapshot }: EventArchitectCandidate): PlanRow[] => snapshot.objects.map((object) => ({
      id: object.objectId, assetDefinitionId: object.assetDefinition.assetDefinitionId, sortOrder: object.sortOrder,
      positionX: object.position.x.toFixed(3), positionY: object.position.y.toFixed(3), positionZ: object.position.z.toFixed(3),
      rotationX: object.rotation.x.toFixed(5), rotationY: object.rotation.y.toFixed(5), rotationZ: object.rotation.z.toFixed(5),
      scale: object.scale.toFixed(3),
      metadata: { ...object.metadata, groupId: object.groupId, eventArchitectCandidateId: candidateId },
    }));
    const adoptable = (candidates: readonly EventArchitectCandidate[]): boolean[] => candidates.map((candidate) => rowPlanAdoptable(rowsOf(candidate), PLAN));
    const request = EventArchitectRequestSchema.parse(stored.request);
    expect(adoptable(runEventArchitect(request).candidates)).toEqual([true, true, true]);
    expect(adoptable(EventArchitectRunSchema.parse(stored.run).candidates)).toEqual([false, false, false]);
    // Rows of chairs have no table to name.
    expect(adoptable(runEventArchitect({ ...request, brief: { ...request.brief, layoutStyle: "theatre" } }).candidates)).toEqual([true, true, true]);
    // And what a save that changes nothing would write keeps the candidate's mark on every piece.
    for (const candidate of runEventArchitect(request).candidates) {
      const rows = rowsOf(candidate);
      const written = projectPlanDocument(documentFromRows(rows, PLAN).stored);
      expect(written.map(({ id, metadata }) => [id, metadata?.["eventArchitectCandidateId"], metadata?.["role"]]))
        .toEqual(candidate.snapshot.objects.map((object) => [object.objectId, candidate.candidateId, object.metadata?.["role"]]));
    }
  });

  it("a row plan is not adoptable when a piece that is no dining table wears a table's number: Studio shows no such name, and gives the number to a dining table", () => {
    const standing = (n: number, label: string | null): PlanRow => ({ ...table(n, label), assetDefinitionId: STANDING });
    // The first save would take the name off the standing table, and the first of these would put it on the dining table.
    expect(rowPlanAdoptable([standing(0, "Table 1"), table(1, null)], PLAN)).toBe(false);
    expect(rowPlanAdoptable([standing(0, "Table 1"), table(1, "Top table")], PLAN)).toBe(false);
    // Two of them wear one number, and the second would lose it.
    expect(rowPlanAdoptable([standing(0, "Table 7"), standing(1, "Table 7")], PLAN)).toBe(false);
    // The number is free as the plan stands, and the next dining table that is added in Studio would take it.
    expect(rowPlanAdoptable([table(0, "Table 1"), standing(1, "Table 2")], PLAN)).toBe(false);
    expect(rowPlanAdoptable([standing(0, "table 9"), chair(1)], PLAN)).toBe(false);
    expect(rowPlanAdoptable([table(0, "Table 1"), chair(1, { displayLabel: `${" ".repeat(80)}Table 2` })], PLAN)).toBe(false);
    // A name in words, and no name, stay as they are: every such row keeps its own.
    expect(rowPlanAdoptable([table(0, "Table 1"), standing(1, null), standing(2, "Bar"), chair(3, { displayLabel: "Table 1, seat 4" })], PLAN)).toBe(true);
  });

  it("over older plans of every mixture of names, a plan is adoptable exactly when the rows its first save writes wear the names they wore, and no other piece a table's number", () => {
    const words = [undefined, null, "", 12, "Top table", "Bar", "Table 1", "Table 2", "Table 3", "table 2", "Table 4 by the window", "Table 02", " Top table ", { words: "Table 1" }, "x".repeat(81)];
    // A small generator of its own, so that a failure is the same one every time.
    let seed = 20_261_226;
    const next = (below: number): number => {
      seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0;
      return Math.floor((seed / 2 ** 32) * below);
    };
    const wears = (details: unknown): unknown => (typeof details === "object" && details !== null && "displayLabel" in details ? details.displayLabel : undefined);
    const seen = { adoptable: 0, dining: 0, not: 0 };
    for (let round = 0; round < 4_000; round += 1) {
      let dining = 0;
      let numbered = false;
      const rows = Array.from({ length: next(5) }, (_, n): PlanRow => {
        const kind = [TABLE, TABLE, STANDING, CHAIR][next(4)] ?? CHAIR;
        if (kind === TABLE) dining += 1;
        // Half the dining tables wear the number their place gives them, so that whole plans agree often enough to say something.
        const displayLabel = kind === TABLE && next(2) === 0 ? `Table ${String(dining)}` : words[next(words.length)];
        numbered ||= kind !== TABLE && typeof displayLabel === "string" && /^table \d+$/iu.test(displayLabel);
        return { ...table(n, null), assetDefinitionId: kind, metadata: displayLabel === undefined ? { clothed: true } : { clothed: true, displayLabel } };
      });
      // What the first save writes when nothing is changed. A piece keeps its place, so the two lists are in one order.
      const written = projectPlanDocument(documentFromRows(rows, PLAN).stored).map(({ metadata }) => wears(metadata));
      const kept = JSON.stringify(written) === JSON.stringify(rows.map(({ metadata }) => wears(metadata)));
      const adoptable = rowPlanAdoptable(rows, PLAN);
      expect(adoptable, JSON.stringify(rows.map(({ assetDefinitionId, metadata }) => [assetDefinitionId.slice(0, 4), wears(metadata)]))).toBe(kept && !numbered);
      if (adoptable && dining > 0) seen.dining += 1;
      seen[adoptable ? "adoptable" : "not"] += 1;
    }
    // Both ends were met often, and plans with dining tables among those that are adoptable.
    expect(Math.min(seen.adoptable, seen.dining, seen.not), JSON.stringify(seen)).toBeGreaterThan(300);
  });

  it("a row plan of more pieces than a document may be saved with is not adoptable: it is loaded whole, to look at", () => {
    // Contract 1.10, item 6. Only the older planner's route for one piece can make one.
    const chairs = Array.from({ length: PLAN_DOCUMENT_LIMITS.pieces + 1 }, (_, n) => chair(n));
    expect(rowPlanAdoptable(chairs, PLAN)).toBe(false);
    expect(rowPlanAdoptable(chairs.slice(1), PLAN)).toBe(true);
  });

  it("a row plan with a group under an opaque id is not adoptable, while no stored copy may hold such an id", () => {
    // Contract section 10. The stored document would have to name the group, and the id is made from a person's words.
    const odd = fixture("group-id-odd");
    expect(rowPlanAdoptable(odd.rows, odd.plan.id ?? PLAN)).toBe(false);
    expect(rowPlanAdoptable([table(0, "Table 1"), chair(1, { groupId: "top table" })], PLAN)).toBe(false);
    expect(rowPlanAdoptable([table(0, "Table 1"), chair(1, { groupId: "north@set" })], PLAN)).toBe(false);
    // A group both planners make, and a value kept on the server for any other reason, hold nothing back.
    expect(rowPlanAdoptable([table(0, "Table 1"), chair(1, { groupId: "9f1c2a44-6d0b-4a8e-b0c7-2e5d7f3a1b6c" })], PLAN)).toBe(true);
    expect(rowPlanAdoptable([table(0, "Table 1"), chair(1, { displayLabel: "x".repeat(200), clothed: "yes", assignedTo: { words: "Isla" } })], PLAN)).toBe(true);
  });

  it("a row plan with a note that no document can hold is not adoptable: once adopted, no planner could show it and change it", () => {
    const noted = (notes: unknown): boolean => rowPlanAdoptable([table(0, "Table 1"), chair(1, { notes })], PLAN);
    for (const notes of ["x".repeat(501), 42, true, { words: "by the door" }, ["by the door"], "half a pair \ud83d"]) expect(noted(notes), JSON.stringify(notes)).toBe(false);
    // A note a document holds, up to its longest, and what is no note at all.
    for (const notes of ["by the door", "x".repeat(500), "", null, undefined]) expect(noted(notes), JSON.stringify(notes)).toBe(true);
    // Whoever is not shown the plan's notes is refused by it too, and learns no more than that saving is not open.
    expect(planSaveVerdict(facts({ adoptable: noted(42) }))).toEqual({ accept: false, code: "SAVING_NOT_OPEN", viewReason: "saving-not-open" });
  });

  it("a visitor's plan is not taken over by anybody's save, whatever the switch says, until it is somebody's", async () => {
    // The new planner cannot take such a plan into an account yet, and once it is kept as a document the older one, which
    // can, shows it and saves nothing more in it.
    const rows = [table(0, "Table 1"), chair(1)];
    const admin: JwtUser = { ...PLAN_OWNER, id: "user-admin", email: "admin@example.test", role: "admin", venueId: VENUE };
    // The rows are given, so nothing is asked of the database.
    const none: Transaction = {} as never;
    const visitors: PlanRecord = { ...record(), ownerId: null, isPublicPreview: true };
    for (const position of [OPEN, TO_THIS]) {
      for (const [reader, user] of [["maker", null], ["link", null], ["link", PLAN_OWNER], ["venue", admin]] as const) {
        const caller = { user, claimSecret: null };
        expect(planSaveVerdict(await planSaveFactsOf(none, visitors, caller, reader, position, rows)), reader).toEqual(refused("SAVING_NOT_OPEN", "saving-not-open"));
        expect((await planAccessOf(none, visitors, caller, reader, position, rows)).access, reader).toMatchObject({ mode: "view", viewReason: "saving-not-open" });
      }
      // The same plan once its maker has taken it into their account, and a plan an account left to the venue.
      for (const ownerId of [PLAN_OWNER.id, null]) {
        expect(planSaveVerdict(await planSaveFactsOf(none, { ...record(), ownerId }, { user: admin, claimSecret: null }, "venue", position, rows))).toEqual({ accept: true });
      }
    }
    // One made in the new planner is no older plan: it is its document from the start, and is saved while it is nobody's.
    expect(planSaveVerdict(await planSaveFactsOf(none, { ...visitors, planFormat: 2 }, { user: null, claimSecret: null }, "maker", TO_NONE))).toEqual({ accept: true });
  });

  it("a row plan whose stored group is itself written as an opaque id is not adoptable, though its read reports nothing", () => {
    // The document can hold the text, so it travels as it is and no decision names it; and no stored copy may hold it.
    const rows = [table(0, "Table 1"), chair(1, { groupId: "g-0123456789abcdef0123456789abcdef" })];
    expect(documentFromRows(rows, PLAN).decisions).toEqual([]);
    expect(rowPlanAdoptable(rows, PLAN)).toBe(false);
    // One letter short, or in capitals, it is a group id like any other.
    for (const groupId of ["g-0123456789abcdef0123456789abcde", "g-0123456789ABCDEF0123456789ABCDEF"]) {
      expect(rowPlanAdoptable([table(0, "Table 1"), chair(1, { groupId })], PLAN), groupId).toBe(true);
    }
  });
});

describe("when a plan was last saved", () => {
  it("is when its document was, for a plan kept as one, and when its row was written, for any other", () => {
    const updatedAt = new Date("2026-12-24T09:30:00.000Z");
    const documentSavedAt = new Date("2026-12-23T18:05:07.008Z");
    // The row of a plan kept as a document was written since: by being sent, for one.
    expect(planSavedAt({ planFormat: 2, updatedAt, documentSavedAt })).toBe("2026-12-23T18:05:07.008Z");
    expect(planSavedAt({ planFormat: 1, updatedAt, documentSavedAt: null })).toBe("2026-12-24T09:30:00.000Z");
    // A plan kept as a document that has none stored, and a document stored for a plan kept as rows, which is no record of it.
    expect(planSavedAt({ planFormat: 2, updatedAt, documentSavedAt: null })).toBe("2026-12-24T09:30:00.000Z");
    expect(planSavedAt({ planFormat: 1, updatedAt, documentSavedAt })).toBe("2026-12-24T09:30:00.000Z");
  });
});

describe("finding a plan for a caller", () => {
  const OTHER_VENUE = "9d8e7f60-1a2b-4c3d-8e4f-5a6b7c8d9e0f";
  const OWNER = PLAN_OWNER;
  const STRANGER: JwtUser = { ...OWNER, id: "user-stranger", email: "stranger@example.test" };
  const OTHER_FLOOR: JwtUser = { ...OWNER, id: "user-floor", email: "floor@example.test", role: "staff", venueId: OTHER_VENUE };

  /** A transaction in which one plan is found, whatever is asked for, with its format as its row holds it. */
  function finding(plan: PlanRecord, planFormat: number = plan.planFormat): Transaction {
    const query = { from: () => query, innerJoin: () => query, where: () => query, limit: () => Promise.resolve([{ ...plan, planFormat }]) };
    return { select: () => query } as never;
  }
  const openedTo = (roomsVenue: string, user: JwtUser | null, planFormat?: number) =>
    openPlanFor(finding(record(roomsVenue), planFormat), { id: PLAN }, { user, claimSecret: null });

  it("a plan whose room is not one of its venue's opens for nobody, and only who might have opened it meets the server's failure", async () => {
    expect(await openedTo(VENUE, OWNER)).toEqual({ kind: "open", plan: record(VENUE), reader: "owner" });
    await expect(openedTo(OTHER_VENUE, OWNER)).rejects.toThrow(`Room ${ROOM} is not one of venue ${VENUE}'s rooms`);
    // Whoever may not open the plan is told that and no more, the floor of the room's own venue too.
    for (const user of [STRANGER, OTHER_FLOOR]) expect(await openedTo(OTHER_VENUE, user), user.id).toEqual({ kind: "not-yours" });
    expect(await openedTo(OTHER_VENUE, null)).toEqual({ kind: "not-found" });
  });

  it("a plan whose format this version does not know opens for nobody, and only who might have opened it meets the server's failure", async () => {
    expect(await openedTo(VENUE, OWNER, 2)).toEqual({ kind: "open", plan: { ...record(VENUE), planFormat: 2 }, reader: "owner" });
    // A later version may write a third format while this one still answers beside it. Whether the plan is there at all
    // is told to nobody else: a failure would tell it.
    await expect(openedTo(VENUE, OWNER, 3)).rejects.toThrow("A plan's format cannot be read");
    for (const user of [STRANGER, OTHER_FLOOR]) expect(await openedTo(VENUE, user, 3), user.id).toEqual({ kind: "not-yours" });
    expect(await openedTo(VENUE, null, 3)).toEqual({ kind: "not-found" });
  });
});

describe("what is read of a plan's own row", () => {
  it("a stored format that is neither 1 nor 2 is the server's failure", () => {
    expect(storedPlanFormat(1)).toBe(1);
    expect(storedPlanFormat(2)).toBe(2);
    // Said without the plan's id: a public preview's id opens it, and the failure is written down.
    for (const stored of [0, 3, -1, 1.5, Number.NaN]) expect(() => storedPlanFormat(stored), String(stored)).toThrow("A plan's format cannot be read");
  });

  it("a reader by link is told that the notes and the brief are withheld, and nobody else that anything is", () => {
    expect(withheldFor("link")).toEqual(["notes", "brief"]);
    for (const reader of ["maker", "owner", "venue", "platform"] as const) expect(withheldFor(reader), reader).toEqual([]);
  });
});
