import { randomUUID } from "node:crypto";
import { PLAN_DOCUMENT_FRAME, PLAN_DOCUMENT_SCHEMA, type PlanDocumentV1, type PlanPiece, type PlanStackMember, type StoredPlanDocumentV1 } from "@omnitwin/types";
import { TABLE_SETTING_TOKENS } from "@omnitwin/types/plan-table-service";
import { PLAN_CHAIR, PLAN_TABLE } from "./plan-readers.js";

// ---------------------------------------------------------------------------
// Plans kept as one document, as the server stores them and as each reader is
// answered them, written out side by side (tests only).
//
// Each holds something the plan's rows cannot give back: a stack, a table
// set, a rigid group, a service with its plates, a number past a column's
// decimals, what the plan is for. An answer made from the rows is therefore none of these. The
// answer is written here from the plan's description, never made from the
// stored document by the code under test.
// ---------------------------------------------------------------------------

export const STORED_PLAN_NAMES = ["stack-of-ten", "every-service", "exact-numbers", "carried-keys", "rigid-groups", "empty-document", "event-details"] as const;
export type StoredPlanName = (typeof STORED_PLAN_NAMES)[number];

/** What stands at a piece's id beside the document: the note on its row, and what the server alone keeps for it. */
interface Beside { readonly note?: string; readonly carried?: Readonly<Record<string, unknown>> }

export interface StoredPlan {
  readonly stored: StoredPlanDocumentV1;
  readonly notes: ReadonlyMap<string, string>;
  /** What a reader who is shown notes is answered. */
  readonly answered: PlanDocumentV1;
  /** What a reader by link is answered. */
  readonly answeredByLink: PlanDocumentV1;
}

export const STORED_NOTE = "CANARYNOTE the third chair wobbles";
export const STORED_CARRIED = "CANARYCARRIED another service's word";
export const STORED_EVENT = "CANARYEVENT Winter dinner";
export const STORED_USE = "CANARYUSE Speeches";

type Bare = Omit<PlanPiece, "notes" | "noteHeld" | "stacked"> & { readonly stacked?: readonly BareMember[] };
type BareMember = Omit<PlanStackMember, "notes" | "noteHeld">;

function planOf(parts: {
  readonly pieces: readonly Bare[]; readonly beside?: ReadonlyMap<string, Beside>;
  readonly tableSets?: PlanDocumentV1["room"]["tableSets"]; readonly rigidGroups?: PlanDocumentV1["rigidGroups"]; readonly plannedGuests?: number | null;
  readonly brief?: PlanDocumentV1["brief"];
}): StoredPlan {
  const beside = (id: string): Beside => parts.beside?.get(id) ?? {};
  const document = <Piece>(pieces: Piece[], brief = parts.brief ?? null) => ({
    schema: PLAN_DOCUMENT_SCHEMA, frame: PLAN_DOCUMENT_FRAME, room: { pieces, tableSets: parts.tableSets ?? null },
    rigidGroups: parts.rigidGroups ?? null, counts: { plannedGuests: parts.plannedGuests ?? null }, brief,
  } as const);
  /** Each piece, and each member of its stack, with what this copy adds at its id. */
  const each = <Extra extends object>(extra: (id: string) => Extra) => parts.pieces.map(({ stacked, ...piece }) => ({
    ...piece, ...extra(piece.id),
    ...(stacked === undefined ? {} : { stacked: stacked.map((member) => ({ ...member, ...extra(member.id) })) }),
  }));
  const ids = parts.pieces.flatMap(({ id, stacked }) => [id, ...(stacked ?? []).map((member) => member.id)]);
  return {
    stored: document(each((id) => { const { carried } = beside(id); return carried === undefined ? {} : { carried }; })),
    notes: new Map(ids.flatMap((id) => { const { note } = beside(id); return note === undefined ? [] : [[id, note] as const]; })),
    answered: document(each((id) => { const { note } = beside(id); return note === undefined ? {} : { notes: note }; })),
    answeredByLink: document(each((id) => (beside(id).note === undefined ? {} : { noteHeld: true as const })), null),
  };
}

const at = (positionX: number, positionZ: number, assetDefinitionId = PLAN_CHAIR) =>
  ({ id: randomUUID(), assetDefinitionId, positionX, positionY: 0, positionZ, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1 });

/** The plans, with ids of their own each time, so that one database can hold more than one of each. */
export function storedPlan(name: StoredPlanName): StoredPlan {
  switch (name) {
    case "stack-of-ten": {
      // A base and nine more on it, in order, the third of the ten with a note; a member's own place may be out of date.
      const base = at(-3, 2);
      const members = Array.from({ length: 9 }, (_, n) => ({ ...at(n, 0 - n), rotationY: n / 10 })); // 0 - n, for JSON writes -0 as 0
      const loose = { ...at(4.25, -1.5), label: "CANARYLABEL By the door" };
      return planOf({
        pieces: [{ ...base, stacked: members }, loose], tableSets: [], plannedGuests: 10,
        beside: new Map([[members[1]?.id ?? "", { note: STORED_NOTE }], [loose.id, { note: "CANARYNOTE keep clear" }]]),
      });
    }
    case "every-service": {
      // One table for each setting a table can be laid with. A service with plates is "dinner" on its row.
      const pieces = TABLE_SETTING_TOKENS.map((tableSetting, n) => ({
        ...at((n % 13) - 6, Math.floor(n / 13) - 2, PLAN_TABLE), clothed: true, clothStyle: "white" as const, tableSetting,
      }));
      return planOf({ pieces, tableSets: [], plannedGuests: 650 });
    }
    case "exact-numbers": {
      // A third of a metre, a turn of forty radians, one of 1,200, a scale under a thousandth: each past its column's decimals or reach.
      const pieces = [{ ...at(1 / 3, -2 / 3), rotationY: 40 }, { ...at(0.1 + 0.2, 1e-7), rotationY: 1200.123456789 }, { ...at(-5.0004, 2.71828182845904), scale: 0.0004, rotationX: 1e-9 }];
      return planOf({ pieces });
    }
    case "carried-keys": {
      const alone = at(0, 0);
      const member = at(1, 0);
      const carried = { eventArchitectCandidateId: STORED_CARRIED, assignedTo: { words: STORED_CARRIED } };
      return planOf({
        pieces: [alone, { ...at(1, 0), stacked: [member] }],
        beside: new Map<string, Beside>([[alone.id, { carried, note: STORED_NOTE }], [member.id, { carried: { another: STORED_CARRIED } }]]),
      });
    }
    case "rigid-groups": {
      // A table and its two chairs in one set and one rigid group; the other layout's groups name pieces this room does not hold.
      const table = { ...at(0, 0, PLAN_TABLE), groupId: "grp-1", clothed: true, tableSetting: "service-5" as const, label: "Top Table" };
      const chairs = [{ ...at(1.2, 0), groupId: "grp-1" }, { ...at(-1.2, 0), groupId: "grp-1" }];
      const ids = [table.id, ...chairs.map((chair) => chair.id)];
      return planOf({
        pieces: [table, ...chairs], tableSets: [{ groupId: "grp-1", ids: [...ids, randomUUID()] }],
        rigidGroups: { current: [ids], prior: [[randomUUID(), randomUUID()], [randomUUID(), randomUUID(), randomUUID()]] }, plannedGuests: 2,
      });
    }
    case "empty-document":
      return planOf({ pieces: [], tableSets: [], plannedGuests: 120 });
    case "event-details": {
      // The event in every part it can have, with a room Studio has and the platform has not, and one table laid for it.
      const table = { ...at(0, 0, PLAN_TABLE), clothed: true };
      const activity = { fold: 0, setup: "", finish: "", layout: "", guests: "", covers: "", coversReview: false } as const;
      return planOf({
        pieces: [table], tableSets: [], beside: new Map([[table.id, { note: STORED_NOTE }]]),
        brief: {
          title: STORED_EVENT, date: "2027-01-23", guests: "96", exclusive: true,
          schedule: [
            { ...activity, key: randomUUID(), room: "foyer", use: "Arrivals", time: "18:00", guests: "96" },
            { ...activity, key: randomUUID(), room: "grand-hall", use: STORED_USE, time: "19:00", setup: "16:30", finish: "23:30", layout: "dinner", covers: "96", coversReview: true },
          ],
          flow: { start: "foyer", total: 96, links: [{ from: "foyer", to: "grand-hall", kind: "window", unit: "percent", amount: 100, time: "18:45", end: "19:00", duration: 10, fold: 0, endFold: 0 }] },
        },
      });
    }
  }
}
