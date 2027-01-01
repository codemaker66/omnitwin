import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { SafeOpsTextSchema, type ConfigurationSheetSnapshot, type EventPhaseGraph, type SheetEventNumbers, type Zone } from "@omnitwin/types";
import {
  compileOpsHandoffDraft,
  eventArchitectOpsCompilationReviewGate,
  eventGraphBindsConfiguration,
  inParts,
} from "../services/ops-compiler.js";
import { setupDetailWithoutNotes } from "../services/piece-note-retention.js";
import { generateManifestV2, type AccessoryRule, type ManifestObjectV2 } from "../services/manifest-generator-v2.js";

process.env["DATABASE_URL"] = "postgresql://mock:mock@localhost/mock";
process.env["JWT_SECRET"] = "test-jwt-secret-that-is-at-least-32-characters-long";

const { buildServer } = await import("../index.js");

let server: FastifyInstance;

const CONFIG_ID = "00000000-0000-4000-8000-000000000301";
const SNAPSHOT_ID = "00000000-0000-4000-8000-000000000302";
const PREVIOUS_SNAPSHOT_ID = "00000000-0000-4000-8000-000000000303";
const USER_ID = "00000000-0000-4000-8000-000000000304";
const EVENT_ID = "00000000-0000-4000-8000-000000000305";
const PHASE_ID = "00000000-0000-4000-8000-000000000306";
const VENUE_ID = "00000000-0000-4000-8000-000000000307";
const NOW = "2026-06-12T09:00:00.000Z";
const HASH = "d".repeat(64);
const PREVIOUS_HASH = "e".repeat(64);

function signToken(payload: { id: string; email: string; role: string; venueId: string | null }): string {
  return JSON.stringify(payload);
}

function adminToken(): string {
  return signToken({
    id: USER_ID,
    email: "admin@test.com",
    role: "admin",
    venueId: VENUE_ID,
  });
}

function snapshot(overrides: Partial<ConfigurationSheetSnapshot> = {}): ConfigurationSheetSnapshot {
  return {
    id: SNAPSHOT_ID,
    configurationId: CONFIG_ID,
    version: 2,
    payload: {
      config: {
        id: CONFIG_ID,
        name: "Grand Hall dinner",
        guestCount: 120,
        layoutStyle: "dinner-rounds",
      },
      venue: {
        name: "Trades Hall of Glasgow",
        address: "85 Glassford Street",
        timezone: "Europe/London",
      },
      space: {
        name: "Grand Hall",
        widthM: 21,
        lengthM: 10.5,
        heightM: 7,
      },
      timing: null,
      instructions: {
        specialInstructions: "Keep VIP table note visible to staff.",
        dayOfContact: null,
        phaseDeadlines: [],
        accessNotes: "Use service entrance before guest arrival.",
        accessibility: null,
        dietary: {
          vegetarian: 12,
          vegan: 4,
          glutenFree: 3,
          nutFree: 1,
          halal: 0,
          kosher: 0,
          otherAllergies: "Nut allergy on table 4.",
        },
        doorSchedule: null,
      },
      phases: [
        {
          phase: "furniture",
          zones: [
            {
              zone: "Centre",
              rows: [
                {
                  key: "furniture|Centre|Round Table|0",
                  name: "Round Table",
                  category: "table",
                  qty: 12,
                  afterDepth: 0,
                  isAccessory: false,
                  notes: "VIP table at the north edge.",
                  positions: [],
                },
              ],
            },
          ],
        },
        {
          phase: "dress",
          zones: [
            {
              zone: "Centre",
              rows: [
                {
                  key: "dress|Centre|Ivory Tablecloth|1",
                  name: "Ivory Tablecloth",
                  category: "linen",
                  qty: 12,
                  afterDepth: 1,
                  isAccessory: true,
                  notes: "",
                  positions: [],
                },
              ],
            },
          ],
        },
      ],
      totals: {
        entries: [
          { name: "Round Table", category: "table", qty: 12 },
          { name: "Ivory Tablecloth", category: "linen", qty: 12 },
        ],
        totalRows: 2,
        totalItems: 24,
      },
      diagramUrl: null,
      webViewUrl: "https://example.test/hallkeeper/configuration",
      generatedAt: NOW,
      approval: {
        version: 2,
        approvedAt: NOW,
        approverName: "Venue reviewer",
      },
    },
    diagramUrl: null,
    pdfUrl: null,
    sourceHash: HASH,
    createdAt: NOW,
    createdBy: USER_ID,
    approvedAt: NOW,
    approvedBy: USER_ID,
    ...overrides,
  };
}

function previousSnapshot(): ConfigurationSheetSnapshot {
  return snapshot({
    id: PREVIOUS_SNAPSHOT_ID,
    version: 1,
    sourceHash: PREVIOUS_HASH,
    payload: {
      ...snapshot().payload,
      totals: {
        entries: [
          { name: "Round Table", category: "table", qty: 10 },
          { name: "Lectern", category: "lectern", qty: 1 },
        ],
        totalRows: 2,
        totalItems: 11,
      },
    },
  });
}

function eventGraph(): EventPhaseGraph {
  return {
    event: {
      id: EVENT_ID,
      venueId: VENUE_ID,
      createdBy: USER_ID,
      name: "Morgan and Alex wedding",
      eventType: "wedding",
      status: "in_planning",
      startsAt: null,
      endsAt: null,
      guestCount: 120,
      clientName: "Morgan",
      notes: null,
      createdAt: NOW,
      updatedAt: NOW,
    },
    phases: [
      {
        id: "00000000-0000-4000-8000-000000000311",
        eventId: EVENT_ID,
        spaceId: null,
        templateKey: "ceremony",
        name: "Ceremony",
        sortOrder: 0,
        startsAt: null,
        durationMinutes: 45,
        guestCount: 120,
        opsTasksCount: 0,
        reviewGatesCount: 0,
        densityStatus: "not_checked",
        densityLabel: "Density not checked",
        staffConflictsStatus: "not_checked",
        staffConflictsLabel: "Staff conflicts not checked",
        notes: null,
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: PHASE_ID,
        eventId: EVENT_ID,
        spaceId: null,
        templateKey: "room-flip",
        name: "Room Flip",
        sortOrder: 1,
        startsAt: null,
        durationMinutes: 45,
        guestCount: 120,
        opsTasksCount: 2,
        reviewGatesCount: 1,
        densityStatus: "not_checked",
        densityLabel: "Density not checked",
        staffConflictsStatus: "not_checked",
        staffConflictsLabel: "Staff conflicts not checked",
        notes: null,
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: "00000000-0000-4000-8000-000000000312",
        eventId: EVENT_ID,
        spaceId: null,
        templateKey: "dinner",
        name: "Dinner",
        sortOrder: 2,
        startsAt: null,
        durationMinutes: 90,
        guestCount: 120,
        opsTasksCount: 0,
        reviewGatesCount: 0,
        densityStatus: "not_checked",
        densityLabel: "Density not checked",
        staffConflictsStatus: "not_checked",
        staffConflictsLabel: "Staff conflicts not checked",
        notes: null,
        createdAt: NOW,
        updatedAt: NOW,
      },
    ],
    scenarios: [],
    layoutVariants: [],
    configurationLinks: [],
    phaseLayoutSnapshots: [],
  };
}

/** The approved sheet with these words on its one furniture row, in its instructions, and as the names of its layout and its room. */
function wordy(input: {
  readonly piece?: string; readonly rowNotes?: string; readonly special?: string;
  readonly access?: string; readonly layout?: string; readonly room?: string;
}): ConfigurationSheetSnapshot {
  const base = snapshot();
  const { config, space, instructions, phases, totals } = base.payload;
  if (instructions === null) throw new Error("fixture");
  const isTable = (item: { readonly name: string }): boolean => item.name === "Round Table";
  return snapshot({ payload: {
    ...base.payload,
    config: { ...config, name: input.layout ?? config.name },
    space: { ...space, name: input.room ?? space.name },
    instructions: {
      ...instructions,
      specialInstructions: input.special ?? instructions.specialInstructions,
      accessNotes: input.access ?? instructions.accessNotes,
    },
    phases: phases.map((phase) => ({ ...phase, zones: phase.zones.map((zone) => ({ ...zone, rows: zone.rows.map((row) =>
      isTable(row) ? { ...row, name: input.piece ?? row.name, notes: input.rowNotes ?? row.notes } : row) })) })),
    totals: { ...totals, entries: totals.entries.map((entry) => isTable(entry) ? { ...entry, name: input.piece ?? entry.name } : entry) },
  } });
}

type Dressing = NonNullable<ConfigurationSheetSnapshot["payload"]["phases"][number]["zones"][number]["rows"][number]["dressing"]>;

/** The approved plan with its twelve round tables dressed so, or as a sheet from before the lines said it, and with these notes on them. */
function dressedPlan(dressing: Dressing | undefined, rowNotes = ""): ConfigurationSheetSnapshot {
  const base = wordy({ rowNotes });
  const labels = [...new Set((dressing ?? []).flatMap(({ names }) => names ?? []))];
  return { ...base, payload: { ...base.payload, phases: base.payload.phases.map((phase) => ({ ...phase, zones: phase.zones.map((zone) => ({ ...zone, rows: zone.rows.map((row) =>
    row.isAccessory || dressing === undefined ? row : { ...row, dressing, ...(labels.length > 0 ? { labels } : {}) }) })) })) } };
}

/** The approved plan with its round tables in these parts of the room, and nothing else in it. */
function roundsIn(...parts: readonly { readonly zone: Zone; readonly qty: number; readonly labels?: string[]; readonly dressing?: Dressing }[]): ConfigurationSheetSnapshot {
  const { payload } = snapshot();
  const zones = parts.map(({ zone, qty, labels, dressing }) => ({ zone, rows: [{
    key: `furniture|${zone}|Round Table|0`, name: "Round Table", category: "table", qty, afterDepth: 0, isAccessory: false, notes: "", positions: [],
    ...(labels === undefined ? {} : { labels }), ...(dressing === undefined ? {} : { dressing }),
  }] }));
  const qty = parts.reduce((sum, part) => sum + part.qty, 0);
  return snapshot({ payload: { ...payload, phases: [{ phase: "furniture", zones }], totals: { entries: [{ name: "Round Table", category: "table", qty }], totalRows: parts.length, totalItems: qty } } });
}

beforeAll(async () => {
  server = await buildServer();
});

afterAll(async () => {
  await server.close();
});

describe("ops compiler services", () => {
  it("requires an explicit same-venue event binding before event-bound compilation", () => {
    const graph = eventGraph();
    expect(eventGraphBindsConfiguration(graph, CONFIG_ID, VENUE_ID)).toBe(false);
    expect(eventGraphBindsConfiguration({
      ...graph,
      configurationLinks: [{
        id: "00000000-0000-4000-8000-000000000313",
        eventId: EVENT_ID,
        configurationId: CONFIG_ID,
        layoutVariantId: null,
        linkType: "approved_snapshot_source",
        createdAt: NOW,
      }],
    }, CONFIG_ID, VENUE_ID)).toBe(true);
    expect(eventGraphBindsConfiguration({
      ...graph,
      configurationLinks: [{
        id: "00000000-0000-4000-8000-000000000313",
        eventId: EVENT_ID,
        configurationId: CONFIG_ID,
        layoutVariantId: null,
        linkType: "approved_snapshot_source",
        createdAt: NOW,
      }],
    }, CONFIG_ID, "00000000-0000-4000-8000-000000000399")).toBe(false);
  });

  it("keeps Event Architect blocked until a separate reviewed evidence artifact exists", () => {
    expect(eventArchitectOpsCompilationReviewGate(null)).toBeNull();
    expect(eventArchitectOpsCompilationReviewGate({
      status: "requires_human_review",
      reason: "planning_assumptions_and_simplified_crowd_model",
      requiredData: [
        "surveyed_door_positions",
        "reviewed_route_model",
        "venue_operations_signoff",
      ],
      blockingForOpsCompilation: true,
    })).toEqual({
      source: "event_architect_guest_flow",
      reason: "planning_assumptions_and_simplified_crowd_model",
      requiredData: [
        "surveyed_door_positions",
        "reviewed_route_model",
        "venue_operations_signoff",
      ],
      resolution: "reviewed_evidence_artifact_required",
    });
  });

  it("compiles deterministic handoff output", () => {
    const left = compileOpsHandoffDraft({
      snapshot: snapshot(),
      previousSnapshot: previousSnapshot(),
      eventGraph: eventGraph(),
      eventNumbers: null,
      clientNotes: "Bride arrival is expected at 17:00.",
    });
    const right = compileOpsHandoffDraft({
      snapshot: snapshot(),
      previousSnapshot: previousSnapshot(),
      eventGraph: eventGraph(),
      eventNumbers: null,
      clientNotes: "Bride arrival is expected at 17:00.",
    });

    expect(right.digest).toBe(left.digest);
    expect(right.opsTasks.map((task) => task.title)).toEqual(left.opsTasks.map((task) => task.title));
  });

  it("says how many the room is set for when the pack is made, what the layout was approved with where that is another, and covers both in its digest", () => {
    const compile = (eventNumbers: SheetEventNumbers | null, guestCount = 120): ReturnType<typeof compileOpsHandoffDraft> => {
      const plan = snapshot();
      return compileOpsHandoffDraft({
        snapshot: { ...plan, payload: { ...plan.payload, config: { ...plan.payload.config, guestCount } } },
        previousSnapshot: null, eventGraph: eventGraph(), eventNumbers, clientNotes: null,
      });
    };
    const line = (draft: ReturnType<typeof compileOpsHandoffDraft>): string | undefined => draft.beoBody.split("\n").find((words) => words.startsWith("Guests"));
    const set = compile({ setFor: 130, expected: 126 });
    expect(line(set)).toBe("Guests when this pack was made: Set for 130 · 126 expected. This layout was approved with 120.");
    expect(line(compile({ setFor: 120, expected: 120 }))).toBe("Guests when this pack was made: Set for 120.");
    expect(line(compile({ setFor: null, expected: 1250 }, 1250))).toBe("Guests when this pack was made: 1,250 expected.");
    expect(line(compile(null))).toBe("Guests when this pack was made: Layout for 120.");
    expect(line(compile({ setFor: null, expected: null }, 0))).toBe("Guests when this pack was made: Guests not set.");
    expect(compile({ setFor: 130, expected: 126 }).digest).toBe(set.digest);
    expect(compile({ setFor: 131, expected: 126 }).digest).not.toBe(set.digest);
    expect(compile({ setFor: 130, expected: 127 }).digest).not.toBe(set.digest);
  });

  it("keeps counts and generated sections correct", () => {
    const draft = compileOpsHandoffDraft({
      snapshot: snapshot(),
      previousSnapshot: null,
      eventGraph: eventGraph(),
      eventNumbers: null,
      clientNotes: null,
    });

    expect(draft.pickListItems).toHaveLength(2);
    expect(draft.pickListItems.reduce((sum, item) => sum + item.quantity, 0)).toBe(24);
    expect(draft.opsTasks.some((task) => task.kind === "setup")).toBe(true);
    expect(draft.opsTasks.some((task) => task.kind === "breakdown")).toBe(true);
    expect(draft.roomFlipPlans).toHaveLength(1);
  });

  it("computes snapshot diffs from the previous approved version", () => {
    const draft = compileOpsHandoffDraft({
      snapshot: snapshot(),
      previousSnapshot: previousSnapshot(),
      eventGraph: null,
      eventNumbers: null,
      clientNotes: null,
    });

    expect(draft.snapshotDiff.addedCount).toBe(1);
    expect(draft.snapshotDiff.removedCount).toBe(1);
    expect(draft.snapshotDiff.changedCount).toBe(1);
    expect(draft.snapshotDiff.payload.added).toContain("12 x Ivory Tablecloth");
    expect(draft.snapshotDiff.payload.removed).toContain("1 x Lectern");
    expect(draft.snapshotDiff.payload.changed).toContain("Round Table: 10 -> 12");
  });

  it("keeps supplier pack wording inside safe internal planning language", () => {
    const draft = compileOpsHandoffDraft({
      snapshot: snapshot({
        payload: {
          ...snapshot().payload,
          instructions: {
            ...snapshot().payload.instructions!,
            accessNotes: "This is certified safe and production ready.",
          },
        },
      }),
      previousSnapshot: null,
      eventGraph: null,
      eventNumbers: null,
      clientNotes: "Layout is legally compliant.",
    });

    const source = `${draft.supplierInstructions.map((item) => item.detail).join(" ")} ${draft.beoBody}`;
    expect(source).not.toMatch(/\bcertified safe\b/iu);
    expect(source).not.toMatch(/\bproduction ready\b/iu);
    expect(source).not.toMatch(/\blegally compliant\b/iu);
  });

  // T-695 api-eventday-sheet-9. A chair set at a table folds into the table's
  // manifest row ("Round Table with 4 chairs"), so the manifest's totals have
  // no line for it; the frozen floor plan still holds every piece. The pick
  // list, its total, the breakdown and the BEO count what the store sends out.
  describe("counts every placed piece, chairs set at tables included", () => {
    const ROOM = { widthM: 21, lengthM: 10.5 };
    const ASSET = {
      table: "00000000-0000-4000-8000-000000000401",
      chiavari: "00000000-0000-4000-8000-000000000402",
      banquet: "00000000-0000-4000-8000-000000000403",
    } as const;
    const CLOTH: AccessoryRule = { name: "Ivory Tablecloth", category: "linen", quantityPerParent: 1, phase: "dress", afterDepth: 1 };

    /** Two round tables of `seatedPerTable` chairs, as the planner groups
     *  them, plus `looseChairs` chairs nobody grouped; frozen as an approval
     *  freezes them. */
    function frozen(chair: "Chiavari Chair" | "Banquet Chair", looseChairs: number, seatedPerTable = 4): ConfigurationSheetSnapshot {
      const objects: ManifestObjectV2[] = [];
      for (let table = 0; table < 2; table += 1) {
        const tableId = `00000000-0000-4000-8000-0000000005${String(table)}0`;
        const x = table * 5 - 2.5;
        objects.push({ id: tableId, assetName: "Round Table", assetCategory: "table", positionX: x, positionY: 0, positionZ: 0, rotationY: 0, chairCount: 0, groupId: tableId });
        for (let seat = 0; seat < seatedPerTable; seat += 1) {
          const angle = (seat * Math.PI) / 2;
          objects.push({
            id: `00000000-0000-4000-8000-0000000005${String(table)}${String(seat + 1)}`, assetName: chair, assetCategory: "chair",
            positionX: x + Math.cos(angle), positionY: 0, positionZ: Math.sin(angle), rotationY: 0, chairCount: 0, groupId: tableId,
          });
        }
      }
      for (let seat = 0; seat < looseChairs; seat += 1) {
        objects.push({ id: `00000000-0000-4000-8000-0000000006${String(seat).padStart(2, "0")}`, assetName: chair, assetCategory: "chair", positionX: seat, positionY: 0, positionZ: 4, rotationY: 0, chairCount: 0, groupId: null });
      }
      return freeze(objects, chair);
    }

    /** One round table per entry, seating that many Chiavari chairs (0: a
     *  bare table, for the cake, say), laid out in rows of six. */
    function frozenTables(seats: readonly number[]): ConfigurationSheetSnapshot {
      const objects: ManifestObjectV2[] = [];
      seats.forEach((count, table) => {
        const id = (seat: number): string => `00000000-0000-4000-8000-000007${String(table).padStart(3, "0")}${String(seat).padStart(3, "0")}`;
        const x = (table % 6) * 3 - 7.5;
        const z = Math.floor(table / 6) * 3 - 3;
        objects.push({ id: id(0), assetName: "Round Table", assetCategory: "table", positionX: x, positionY: 0, positionZ: z, rotationY: 0, chairCount: 0, groupId: id(0) });
        for (let seat = 0; seat < count; seat += 1) {
          const angle = (seat * 2 * Math.PI) / count;
          objects.push({
            id: id(seat + 1), assetName: "Chiavari Chair", assetCategory: "chair",
            positionX: x + Math.cos(angle), positionY: 0, positionZ: z + Math.sin(angle), rotationY: 0, chairCount: 0, groupId: id(0),
          });
        }
      });
      return freeze(objects, "Chiavari Chair");
    }

    /** As an approval freezes these pieces, with a cloth on every round table. */
    function freeze(objects: readonly ManifestObjectV2[], chair: "Chiavari Chair" | "Banquet Chair"): ConfigurationSheetSnapshot {
      const manifest = generateManifestV2(objects, ROOM, new Map([["Round Table", [CLOTH]]]));
      return snapshot({
        payload: {
          ...snapshot().payload,
          phases: manifest.phases,
          totals: manifest.totals,
          floorPlan: {
            coordinateSpace: "real_m_v1",
            outline: [{ x: -10.5, z: -5.25 }, { x: 10.5, z: -5.25 }, { x: 10.5, z: 5.25 }, { x: -10.5, z: 5.25 }],
            objects: objects.map((object) => ({
              objectId: object.id,
              assetDefinitionId: object.assetCategory === "table" ? ASSET.table : chair === "Chiavari Chair" ? ASSET.chiavari : ASSET.banquet,
              name: object.assetName, category: object.assetCategory, x: object.positionX, z: object.positionZ,
              rotationY: 0, scale: 1, widthM: object.assetCategory === "table" ? 1.8 : 0.45, depthM: object.assetCategory === "table" ? 1.8 : 0.45,
              collisionType: object.assetCategory === "table" ? "cylinder" as const : "box" as const,
            })),
          },
        },
      });
    }

    it("lists the chairs on the pick list, and counts them in its total and the BEO", () => {
      const draft = compileOpsHandoffDraft({ snapshot: frozen("Chiavari Chair", 2), previousSnapshot: null, eventGraph: null, eventNumbers: null, clientNotes: null });
      const lines = draft.pickListItems.map((item) => `${String(item.quantity)} x ${item.name} (${item.category})`);
      expect(lines.sort()).toEqual(["10 x Chiavari Chair (chair)", "2 x Ivory Tablecloth (linen)", "2 x Round Table (table)"]);
      expect(draft.pickListItems.reduce((sum, item) => sum + item.quantity, 0)).toBe(14);
      expect(draft.beoBody).toContain("Pick list items: 3; total quantity 14.");
      // Set-up still reads table by table, as the sheet does.
      expect(draft.opsTasks.filter((task) => task.kind === "setup").map((task) => task.title)).toContain("Set 2 x Round Table with 4 chairs");
    });

    it("has the breakdown account for every chair", () => {
      const draft = compileOpsHandoffDraft({ snapshot: frozen("Chiavari Chair", 2), previousSnapshot: null, eventGraph: null, eventNumbers: null, clientNotes: null });
      const breakdown = draft.opsTasks.filter((task) => task.kind === "breakdown").map((task) => task.detail);
      expect(breakdown).toContain("Account for 10 x Chiavari Chair from the approved handoff pack.");
      expect(breakdown).toContain("Account for 2 x Round Table from the approved handoff pack.");
    });

    it("shows a change of chair at the tables in the changes since the last handoff", () => {
      const draft = compileOpsHandoffDraft({
        snapshot: frozen("Chiavari Chair", 0),
        previousSnapshot: { ...frozen("Banquet Chair", 0), id: PREVIOUS_SNAPSHOT_ID, version: 1, sourceHash: PREVIOUS_HASH },
        eventGraph: null,
        eventNumbers: null,
        clientNotes: null,
      });
      expect(draft.snapshotDiff.payload).toEqual({ added: ["8 x Chiavari Chair"], removed: ["8 x Banquet Chair"], changed: [] });
    });

    // T-695 review C7: counting pieces alone hid a re-seating that keeps every
    // count, which the row-based diff used to show: the tables' rows that name
    // the chairs set at them are compared as well. A bare table's row is not
    // (review I3): it bears the table's own name, which the placed count
    // already uses for every table of that kind.
    const earlier = (plan: ConfigurationSheetSnapshot): ConfigurationSheetSnapshot =>
      ({ ...plan, id: PREVIOUS_SNAPSHOT_ID, version: 1, sourceHash: PREVIOUS_HASH });
    const diffOf = (current: ConfigurationSheetSnapshot, previous: ConfigurationSheetSnapshot) =>
      compileOpsHandoffDraft({ snapshot: current, previousSnapshot: earlier(previous), eventGraph: null, eventNumbers: null, clientNotes: null }).snapshotDiff;

    it("shows chairs moved from the tables into rows, though every count is the same", () => {
      const diff = diffOf(frozen("Chiavari Chair", 8, 0), frozen("Chiavari Chair", 0));
      expect(diff.payload).toEqual({ added: [], removed: ["2 x Round Table with 4 chairs"], changed: [] });
    });

    it("shows twelve tables of ten reseated as six of twelve and six of eight, though every count is the same", () => {
      const diff = diffOf(frozenTables([...Array<number>(6).fill(12), ...Array<number>(6).fill(8)]), frozenTables(Array<number>(12).fill(10)));
      expect(diff.payload).toEqual({
        added: ["6 x Round Table with 12 chairs", "6 x Round Table with 8 chairs"],
        removed: ["12 x Round Table with 10 chairs"],
        changed: [],
      });
    });

    // Review I3: ten tables of ten and two bare ones (cake, gifts), then a third bare one.
    it("gives one count for a table added beside seated tables of the same kind", () => {
      const diff = diffOf(frozenTables([...Array<number>(10).fill(10), 0, 0, 0]), frozenTables([...Array<number>(10).fill(10), 0, 0]));
      expect(diff.payload).toEqual({ added: [], removed: [], changed: ["Ivory Tablecloth: 12 -> 13", "Round Table: 12 -> 13"] });
      expect(diff.changedCount).toBe(2);
    });

    // Review I4: a change both counts would see, listed once.
    it("does not report a change twice", () => {
      const diff = diffOf(frozenTables([0, 0, 0]), frozenTables([0, 0]));
      expect(diff.payload).toEqual({ added: [], removed: [], changed: ["Ivory Tablecloth: 2 -> 3", "Round Table: 2 -> 3"] });
      expect(diff.changedCount).toBe(2);
    });

    it("reports no change when nothing moved", () => {
      const same = diffOf(frozen("Chiavari Chair", 2), frozen("Chiavari Chair", 2));
      expect(same.summary).toBe("No furniture count changes since the previous approved snapshot.");
    });

    // A plan frozen before 6 September 2026 has no floor plan, so the model
    // of the chairs set at its tables was never recorded. The comparison
    // stays totals against totals, and (review C6, as ruled) it says chairs
    // at tables can't be compared rather than "No furniture count changes".
    const CHAIRS_NOT_COMPARED = "Chairs at tables can't be compared with a plan frozen before 6 September 2026.";
    const before = (plan: ConfigurationSheetSnapshot): ConfigurationSheetSnapshot =>
      ({ ...plan, id: PREVIOUS_SNAPSHOT_ID, version: 1, sourceHash: PREVIOUS_HASH, payload: { ...plan.payload, floorPlan: null } });

    it("compares a plan frozen before floor plans by its totals on both sides, never totals against pieces", () => {
      const current = frozen("Chiavari Chair", 2);
      const draft = compileOpsHandoffDraft({ snapshot: current, previousSnapshot: before(current), eventGraph: null, eventNumbers: null, clientNotes: null });
      expect(draft.snapshotDiff.payload).toEqual({ added: [], removed: [], changed: [] });
      expect(draft.snapshotDiff.summary).toBe(CHAIRS_NOT_COMPARED);
    });

    it("keeps the other furniture counts beside the chairs note", () => {
      const draft = compileOpsHandoffDraft({
        snapshot: frozen("Chiavari Chair", 4), previousSnapshot: before(frozen("Chiavari Chair", 2)), eventGraph: null, eventNumbers: null, clientNotes: null,
      });
      expect(draft.snapshotDiff.payload.changed).toEqual(["Chiavari Chair: 2 -> 4"]);
      expect(draft.snapshotDiff.summary).toBe(`0 added, 0 removed, 1 quantity changed since the previous approved snapshot. ${CHAIRS_NOT_COMPARED}`);
    });

    // Such a plan still says how many chairs stand at each table, in the
    // table's own name: the store sends them out too.
    it("counts the chairs at the tables of a plan frozen before floor plans, of no known kind", () => {
      const old = frozen("Chiavari Chair", 3, 8);
      const draft = compileOpsHandoffDraft({ snapshot: { ...old, payload: { ...old.payload, floorPlan: null } }, previousSnapshot: null, eventGraph: null, eventNumbers: null, clientNotes: null });
      const lines = draft.pickListItems.map((item) => `${String(item.quantity)} x ${item.name} (${item.category})`);
      expect(lines.sort()).toEqual(["16 x Chairs for the tables (chair)", "2 x Ivory Tablecloth (linen)", "2 x Round Table (table)", "3 x Chiavari Chair (chair)"]);
      expect(draft.beoBody).toContain("Pick list items: 4; total quantity 23.");
      expect(draft.opsTasks.filter((task) => task.kind === "breakdown").map((task) => task.detail))
        .toContain("Account for 16 x Chairs for the tables from the approved handoff pack.");
    });

    it("claims no change against an older plan when no table on either has chairs", () => {
      const draft = compileOpsHandoffDraft({
        snapshot: frozen("Chiavari Chair", 8, 0), previousSnapshot: before(frozen("Chiavari Chair", 8, 0)), eventGraph: null, eventNumbers: null, clientNotes: null,
      });
      expect(draft.snapshotDiff.summary).toBe("No furniture count changes since the previous approved snapshot.");
    });

    // The counts say nothing of a table's linen or centrepiece, and a plan
    // approved before the sheet said them does not hold them.
    it("says that the tables' dressing changed, and that it cannot be compared with a plan that does not hold it", () => {
      const NO_CHANGE = "No furniture count changes since the previous approved snapshot.";
      const summary = (current: Dressing | undefined, previous: Dressing | undefined): string => diffOf(dressedPlan(current), dressedPlan(previous)).summary;
      const white: Dressing = [{ part: "linen", words: "White linen", tables: 12 }];
      const roses: Dressing = [...white, { part: "centrepiece", words: "Centrepiece: Rosa's roses", tables: 1, names: ["Table 4"] }];
      expect(summary(roses, white)).toBe(`${NO_CHANGE} What the tables are dressed with has changed.`);
      expect(summary(undefined, white)).toBe(`${NO_CHANGE} What the tables are dressed with has changed.`);
      expect(summary(roses, undefined)).toBe(`${NO_CHANGE} The earlier plan says nothing of what its tables are dressed with, so this can't be compared.`);
      for (const same of [roses, undefined]) expect(summary(same, same)).toBe(NO_CHANGE);
      // Tables with white linen that seat others than before have white linen still: how they are seated the counts say.
      const reseated = dressedPlan(white);
      const plan = { ...reseated, payload: { ...reseated.payload, phases: reseated.payload.phases.map((phase) => ({ ...phase, zones: phase.zones.map((zone) => ({ ...zone,
        rows: zone.rows.map((row) => (row.name === "Round Table" ? { ...row, name: "Round Table with 8 chairs" } : row)) })) })) } };
      expect(diffOf(plan, dressedPlan(white)).summary).not.toContain("dressed with");
    });

    it("counts a change by the tables that have something, not by those that have nothing", () => {
      const CHANGED = "What the tables are dressed with has changed.";
      const named = (...tables: number[]): Dressing => [{ part: "centrepiece", words: "Centrepiece: candelabra", tables: tables.length, names: tables.map((n) => `Table ${String(n)}`) }];
      const told = (current: ConfigurationSheetSnapshot, previous: ConfigurationSheetSnapshot): boolean => diffOf(current, previous).summary.includes(CHANGED);
      const of = (qty: number, dressing: Dressing): ConfigurationSheetSnapshot => {
        const plan = dressedPlan(dressing);
        return { ...plan, payload: { ...plan.payload, phases: plan.payload.phases.map((phase) => ({ ...phase, zones: phase.zones.map((zone) => ({ ...zone, rows: zone.rows.map((row) => (row.name === "Round Table" ? { ...row, qty } : row)) })) })) } };
      };
      expect(told(of(3, named(1, 2)), of(2, named(1, 2)))).toBe(false);
      expect(told(of(3, named(1, 2, 3)), of(2, named(1, 2)))).toBe(true);
      expect(told(of(4, named(1, 4)), of(4, named(1, 2)))).toBe(true);
      expect(told(of(2, named(7, 8)), of(2, named(1, 2)))).toBe(false);
      const unnamed: Dressing = [{ part: "centrepiece", words: "Centrepiece: candelabra", tables: 2 }];
      expect(told(of(4, named(1, 2)), of(4, unnamed))).toBe(false);
    });

    it("counts a change by the part of the room, where the tables have no names", () => {
      const candelabra = (tables: number, names?: string[]): Dressing => [{ part: "centrepiece", words: "Centrepiece: candelabra", tables, ...(names === undefined ? {} : { names }) }];
      const told = (current: ConfigurationSheetSnapshot, previous: ConfigurationSheetSnapshot): boolean => diffOf(current, previous).summary.includes("What the tables are dressed with has changed.");
      const north = roundsIn({ zone: "North wall", qty: 4, dressing: candelabra(3) }, { zone: "Centre", qty: 4 });
      expect(told(roundsIn({ zone: "North wall", qty: 4 }, { zone: "Centre", qty: 4, dressing: candelabra(3) }), north)).toBe(true);
      expect(told(roundsIn({ zone: "North wall", qty: 4, dressing: candelabra(2) }, { zone: "Centre", qty: 4, dressing: candelabra(1) }), north)).toBe(true);
      expect(told(roundsIn({ zone: "Centre", qty: 4 }, { zone: "North wall", qty: 4, dressing: candelabra(3) }), north)).toBe(false);
      // Where every table has it, a table that stands elsewhere has it still.
      expect(told(roundsIn({ zone: "Centre", qty: 3, dressing: candelabra(3) }), roundsIn({ zone: "North wall", qty: 3, dressing: candelabra(3) }))).toBe(false);
      // A table that both plans name has it wherever it stands.
      const top = { labels: ["Top table"], qty: 1, dressing: candelabra(1, ["Top table"]) };
      expect(told(roundsIn({ zone: "Centre", ...top }, { zone: "North wall", qty: 4 }), roundsIn({ zone: "North wall", ...top }, { zone: "Centre", qty: 4 }))).toBe(false);
    });

    it("goes by the names that both plans have, where some of the tables have none", () => {
      const told = (current: ConfigurationSheetSnapshot, previous: ConfigurationSheetSnapshot): boolean => diffOf(current, previous).summary.includes("What the tables are dressed with has changed.");
      /** Four tables in one part of the room, two of them with the candelabra: these, and as many more as have no name. */
      const of = (labels: string[], names: string[]): ConfigurationSheetSnapshot =>
        roundsIn({ zone: "Centre", qty: 4, labels, dressing: [{ part: "centrepiece", words: "Centrepiece: candelabra", tables: 2, ...(names.length > 0 ? { names } : {}) }] });
      const first = of(["Table 1", "Table 2"], ["Table 1"]);
      expect(told(of(["Table 1", "Table 2"], ["Table 1"]), first)).toBe(false);
      expect(told(of(["Table 1", "Table 2"], ["Table 2"]), first)).toBe(true);
      expect(told(first, of(["Table 1", "Table 2"], []))).toBe(true);
      // One of the others was given a name since, which says nothing of its candelabra.
      expect(told(of(["Table 1", "Table 2", "Table 3"], ["Table 1", "Table 3"]), first)).toBe(false);
    });
  });

  // Staff chose the linen, the place setting, the chairs and the centrepiece,
  // and none of it was in the work the floor was given.
  describe("says what a line's tables are dressed with", () => {
    const setTables = (dressing: Dressing | undefined, notes = "") =>
      compileOpsHandoffDraft({ snapshot: dressedPlan(dressing, notes), previousSnapshot: null, eventGraph: eventGraph(), clientNotes: null, eventNumbers: null })
        .opsTasks.filter((task) => task.kind === "setup" && task.title.startsWith("Set 12 x Round Table"));
    const CANDELABRA: Dressing = [
      { part: "linen", words: "White linen", tables: 12 }, { part: "setting", words: "Dinner place setting", tables: 12 },
      { part: "centrepiece", words: "Centrepiece: candelabra", tables: 2, names: ["Table 1", "Table 4"] },
    ];

    it("in the task that sets them, before the notes, and still when the notes' time is up", () => {
      const said = "White linen \u00b7 Dinner place setting \u00b7 Centrepiece: candelabra (Tables 1, 4).";
      const [bare] = setTables(undefined);
      expect(bare?.detail).toMatch(/^Place in Centre during [^.]+\.$/u);
      expect(setTables(CANDELABRA).map((task) => task.detail)).toEqual([`${bare?.detail ?? ""} ${said}`]);
      const [noted] = setTables(CANDELABRA, "VIP table at the north edge.");
      expect(noted?.detail).toBe(`${bare?.detail ?? ""} ${said} Notes: VIP table at the north edge.`);
      expect(setupDetailWithoutNotes(noted?.detail ?? "")).toBe(`${bare?.detail ?? ""} ${said}`);
    });

    it("whatever the planner typed, as it was typed", () => {
      // " Notes: " is where a task's notes begin when they are taken out (piece-note-retention.ts).
      const typed = "Centrepiece: black Label roses, fire approved. Notes: on the left.";
      const [task] = setTables([{ part: "centrepiece", words: typed, tables: 12 }], "VIP table");
      const detail = task?.detail ?? "";
      expect(detail.replaceAll("\u00a0", " ").replaceAll("\u2011", "-")).toMatch(new RegExp(`\\. ${typed.replaceAll(".", "\\.")} Notes: VIP table$`, "u"));
      expect(setupDetailWithoutNotes(detail)?.endsWith("on the left.")).toBe(true);
    });

    it("to the last of forty tables that each have a style and a centrepiece of their own", () => {
      const own: Dressing = (["chairs", "centrepiece"] as const).flatMap((part) => Array.from({ length: 40 }, (_, index) => ({
        part, words: `${part === "chairs" ? "Chairs" : "Centrepiece"}: ${`number ${String(index + 1)} of a long description `.repeat(4).slice(0, part === "chairs" ? 40 : 80).trim()}`, tables: 1, names: [`Table ${String(index + 1)}`],
      })));
      const notes = Array.from({ length: 9 }, (_, table) => `Table ${String(table + 1)}: ${"set the cloth to the floor and keep the legs hidden ".repeat(9)}end`).join(" \u00b7 ");
      const tasks = setTables(own, notes);
      expect(tasks.every((task) => task.detail.length <= 3800)).toBe(true);
      const all = tasks.map((task) => task.detail).join("\n");
      for (const { words, names } of own) expect(all.split(`${words} (${names?.[0] ?? ""})`)).toHaveLength(2);
      // Every note after them, and each task that is not the last of a text says that it goes on.
      expect(tasks.flatMap((task) => (task.detail.includes(" Notes: ") ? [task.detail.slice(task.detail.indexOf(" Notes: ") + " Notes: ".length)] : [])).join(" \u00b7 ")).toBe(notes);
      expect(tasks.map((task) => task.title.slice("Set 12 x Round Table".length))).toEqual([
        "", ": more of their dressing (2 of 4)", ": more of their dressing (3 of 4)", ": more of their dressing (4 of 4)", ": more notes (2 of 2)",
      ]);
      expect(tasks[0]?.detail).toContain(" What they are dressed with goes on in the next task.");
      expect(tasks[1]?.detail).toMatch(/^The same pieces as in the task before, not more of them\. /u);
      expect(tasks.map((task) => task.sortOrder - (tasks[0]?.sortOrder ?? 0))).toEqual([0, 1, 2, 3, 4]);
      expect(new Set(tasks.map((task) => task.sourceRef)).size).toBe(1);
      expect(tasks.slice(1).every((task) => task.spatialAnchors.length === 0)).toBe(true);
    });
  });

  // T-695 review H3: phases tied on sortOrder came back in whatever order the
  // database gave, so a room flip's neighbours (its from and to labels) could
  // differ between two compiles of one plan, and the recompile made a new pack.
  it("reads a room flip's neighbours the same way whatever order phases tied on sortOrder arrive in", () => {
    const graph = eventGraph();
    const [ceremony, flip, dinner] = graph.phases;
    if (ceremony === undefined || flip === undefined || dinner === undefined) throw new Error("fixture");
    const drinks = { ...ceremony, id: "00000000-0000-4000-8000-000000000314", templateKey: "arrival" as const, name: "Drinks reception" };
    const compile = (phases: EventPhaseGraph["phases"]) => compileOpsHandoffDraft({
      snapshot: snapshot(), previousSnapshot: null, eventGraph: { ...graph, phases }, eventNumbers: null, clientNotes: null,
    });
    const one = compile([ceremony, drinks, flip, dinner]);
    const other = compile([drinks, ceremony, flip, dinner]);
    expect(other.roomFlipPlans).toEqual(one.roomFlipPlans);
    expect(other.opsTasks.filter((task) => task.kind === "room_flip")).toEqual(one.opsTasks.filter((task) => task.kind === "room_flip"));
  });

  // A crew that reads a text to its end must have read all of it. Every text
  // of a pack used to stop at 3,800 characters with "...", so the last note on
  // nine tables, or the end of a long instruction, never reached the floor.
  describe("carries long instructions whole", () => {
    const compile = (plan: ConfigurationSheetSnapshot, clientNotes: string | null = null) =>
      compileOpsHandoffDraft({ snapshot: plan, previousSnapshot: null, eventGraph: eventGraph(), eventNumbers: null, clientNotes });
    /** `count` sentences of some eighty characters, each with its own number. */
    const sentences = (what: string, count: number): string => Array.from({ length: count }, (_, index) =>
      `${what} ${String(index + 1)}: leave the side by the east window clear until the piano is in.`).join(" ");
    const numbered = (text: string, what: string): string[] => text.match(new RegExp(`${what} \\d+:`, "gu")) ?? [];
    const all = (what: string, count: number): string[] => Array.from({ length: count }, (_, index) => `${what} ${String(index + 1)}:`);

    it("goes on in the next setup task with a row's notes, to the last of them", () => {
      const notes = Array.from({ length: 9 }, (_, table) => `Table ${String(table + 1)}: ${"set the cloth to the floor and keep the legs hidden ".repeat(9)}end`);
      notes[8] = `${notes[8] ?? ""}, and leave space for a wheelchair`;
      const draft = compile(wordy({ rowNotes: notes.join(" \u00b7 ") }));
      const about = draft.opsTasks.filter((task) => task.kind === "setup" && task.title.startsWith("Set 12 x Round Table"));
      expect(about.map((task) => task.title)).toEqual(["Set 12 x Round Table", "Set 12 x Round Table: more notes (2 of 2)"]);
      const [first, second] = about;
      if (first === undefined || second === undefined) throw new Error("tasks");
      // Together they say every note, parted between two of them.
      const said = about.map((task) => task.detail.slice(task.detail.indexOf(" Notes: ") + " Notes: ".length));
      expect(said.join(" \u00b7 ")).toBe(notes.join(" \u00b7 "));
      expect(second.detail).toContain("leave space for a wheelchair");
      expect(about.every((task) => task.detail.length <= 3800)).toBe(true);
      // The first says that there is more, the second that it is the same work.
      expect(first.detail).toMatch(/^Place in Centre during .+\. Its notes go on in the next task\. Notes: Table 1: /u);
      expect(second.detail).toMatch(/^The same pieces as in the task before, not more of them\. Notes: Table \d: /u);
      // Beside each other, from the same row of the sheet.
      expect(second.sortOrder).toBe(first.sortOrder + 1);
      expect(second.sourceRef).toBe(first.sourceRef);
      // When the notes' time is up, they are found in both (piece-note-retention.ts).
      expect(setupDetailWithoutNotes(second.detail)).toBe("The same pieces as in the task before, not more of them.");
      // Nothing is asked of the store twice.
      expect(draft.pickListItems.find((item) => item.name === "Round Table")?.quantity).toBe(12);
    });

    it("leaves a row's short notes as they were, in one task", () => {
      const draft = compile(snapshot());
      expect(draft.opsTasks.filter((task) => task.title.includes("Round Table") && task.kind === "setup").map((task) => task.detail))
        .toEqual([expect.stringMatching(/^Place in Centre during .+\. Notes: VIP table at the north edge\.$/u)]);
    });

    it("carries long special instructions and client's notes to the last word, and still ends with its review lines", () => {
      const special = sentences("Instruction", 48);
      const clientNotes = sentences("Wish", 48);
      expect(special.length).toBeGreaterThan(3700);
      expect(special.length).toBeLessThanOrEqual(4000);
      const draft = compile(wordy({ special }), clientNotes);
      const reading = draft.opsTasks.filter((task) => task.title.startsWith("Read the rest of the "));
      expect(reading.map((task) => [task.kind, task.title])).toEqual([
        ["setup", "Read the rest of the special instructions (2 of 2)"],
        ["setup", "Read the rest of the client's notes (2 of 2)"],
      ]);
      const everything = [draft.beoBody, ...reading.map((task) => task.detail)].join("\n");
      expect(numbered(everything, "Instruction")).toEqual(all("Instruction", 48));
      expect(numbered(everything, "Wish")).toEqual(all("Wish", 48));
      // The document says where the rest is, and keeps what stands after the two texts.
      expect(draft.beoBody).toContain("Special instructions (the rest is in the setup tasks): Instruction 1:");
      expect(draft.beoBody).toContain("Client/event notes (the rest is in the setup tasks): Wish 1:");
      expect(draft.beoBody.trimEnd().split("\n").at(-1)).toBe(`Compiler digest: ${draft.digest}.`);
      expect(draft.beoBody.length).toBeLessThanOrEqual(3800);
      // They are read before the first piece is carried in.
      expect(draft.opsTasks.filter((task) => task.kind === "setup").slice(0, 2)).toEqual(reading);
      expect(draft.opsTasks.map((task) => task.sortOrder)).toEqual(draft.opsTasks.map((_, index) => index));
    });

    it("gives the room one text leaves to the other", () => {
      const draft = compile(wordy({ special: sentences("Instruction", 40) }), "The bride arrives at 17:00.");
      expect(draft.beoBody).toContain("Client/event notes: The bride arrives at 17:00.");
      const reading = draft.opsTasks.filter((task) => task.title.startsWith("Read the rest of the "));
      const everything = [draft.beoBody, ...reading.map((task) => task.detail)].join("\n");
      expect(numbered(everything, "Instruction")).toEqual(all("Instruction", 40));
      expect(numbered(draft.beoBody, "Instruction").length).toBeGreaterThan(30);
    });

    it.each([
      ["special instructions and no client's notes", "special"],
      ["client's notes and no special instructions", "client"],
    ])("keeps the document's last lines whole with long %s", (_which, long) => {
      // Words without a full stop fill the document to its last character.
      const text = "carry the gold chairs up by the north stair ".repeat(90).trim();
      const draft = compile(wordy({ special: long === "special" ? text : "" }), long === "client" ? text : undefined);
      expect(draft.beoBody).toContain(long === "special"
        ? "Client/event notes: none supplied for this compiler run."
        : "Special instructions: none captured in the approved snapshot.");
      expect(draft.beoBody.split("\n").slice(-2)).toEqual([expect.stringMatching(/^Review note: .+\.$/u), `Compiler digest: ${draft.digest}.`]);
      expect(draft.beoBody.length).toBeLessThanOrEqual(3800);
      const here = /^(?:Special instructions|Client\/event notes) \(the rest is in the setup tasks\): (?<words>.+)$/mu.exec(draft.beoBody)?.groups?.["words"];
      const further = draft.opsTasks.filter((task) => task.title.startsWith("Read the rest of the ")).map((task) => task.detail);
      expect([here, ...further].join(" ")).toBe(text);
    });

    it.each([
      ["special instructions", 1561],
      ["special instructions", 1600],
      ["client's notes", 1561],
      ["client's notes", 1600],
    ])("keeps the document's last line whole where %s of %i characters stand beside a long text", (which, length) => {
      // About half the document's room each: one that just fits stands whole.
      // One that is just too long gains the words that say where its rest is.
      const words = "carry the gold chairs up by the north stair ".repeat(90);
      const aboutHalf = words.slice(0, length);
      const long = words.trim();
      const [special, clientNotes] = which === "special instructions" ? [aboutHalf, long] : [long, aboutHalf];
      const draft = compile(wordy({ special }), clientNotes);
      expect(draft.beoBody.split("\n").at(-1)).toBe(`Compiler digest: ${draft.digest}.`);
      expect(draft.beoBody.length).toBeLessThanOrEqual(3800);
      const whole = (label: string, what: string): string => {
        const here = new RegExp(`^${label}(?: \\(the rest is in the setup tasks\\))?: (.+)$`, "mu").exec(draft.beoBody)?.[1];
        const further = draft.opsTasks.filter((task) => task.title.startsWith(`Read the rest of the ${what} (`)).map((task) => task.detail);
        return [here, ...further].join(" ");
      };
      expect(whole("Special instructions", "special instructions")).toBe(special);
      expect(whole("Client/event notes", "client's notes")).toBe(clientNotes);
    });

    it("holds two texts whole while together they fill the document's room, and parts one that is a character longer", () => {
      const words = (length: number): string => "carry the gold chairs up by the north stair ".repeat(90).slice(0, length - 1).trimEnd().padEnd(length, "s");
      const reading = (draft: ReturnType<typeof compile>): number => draft.opsTasks.filter((task) => task.title.startsWith("Read the rest of the ")).length;
      // What the document's other lines leave for the two, less two characters
      // kept back for a longer count of the setup tasks.
      const room = 3798 - (compile(wordy({ special: words(100) }), words(100)).beoBody.length - 200);
      const special = words(1800);
      const full = compile(wordy({ special }), words(room - 1800));
      expect(full.beoBody.length).toBe(3798);
      expect(full.beoBody).toContain(`Special instructions: ${special}\n`);
      expect(full.beoBody).toContain(`Client/event notes: ${words(room - 1800)}\n`);
      expect(reading(full)).toBe(0);
      const over = compile(wordy({ special }), words(room - 1799));
      expect(over.beoBody.length).toBeLessThanOrEqual(3800);
      expect(over.beoBody.split("\n").at(-1)).toBe(`Compiler digest: ${over.digest}.`);
      expect(reading(over)).toBeGreaterThan(0);
    });

    it("adds no task where the document holds both texts", () => {
      const draft = compile(wordy({ special: sentences("Instruction", 15) }), sentences("Wish", 15));
      expect(draft.opsTasks.some((task) => task.title.startsWith("Read the rest"))).toBe(false);
      expect(numbered(draft.beoBody, "Instruction")).toEqual(all("Instruction", 15));
      expect(numbered(draft.beoBody, "Wish")).toEqual(all("Wish", 15));
      expect(draft.beoBody).not.toContain("the rest is in");
    });

    it("parts a text at the best place there is, and never loses a character of it", () => {
      expect(inParts("", 10, 10)).toEqual([]);
      expect(inParts("Short.", 10, 10)).toEqual(["Short."]);
      expect(inParts("One two. Three four five", 12, 40)).toEqual(["One two.", "Three four five"]);
      expect(inParts("alpha beta gamma", 12, 40)).toEqual(["alpha beta", "gamma"]);
      // No place to part it: it is parted where it is full, and never within one character.
      const run = "x".repeat(25);
      expect(inParts(run, 10, 10)).toEqual(["x".repeat(10), "x".repeat(10), "x".repeat(5)]);
      const faces = "\u{1F600}".repeat(9);
      const parted = inParts(faces, 5, 5);
      expect(parted.join("")).toBe(faces);
      expect(parted.every((part) => part.length <= 5 && part.replaceAll("\u{1F600}", "") === "")).toBe(true);
    });
  });

  // The pack is the crew's own working paper. The rule that stops the venue
  // making claims in public used to reword it: "Black Label" on a bar's note
  // read "review-gated tier", and "not fire approved" was turned round.
  describe("keeps the planner's and the client's words in an event's pack", () => {
    const compile = (plan: ConfigurationSheetSnapshot, clientNotes: string | null = null, graph: EventPhaseGraph | null = eventGraph()) =>
      compileOpsHandoffDraft({ snapshot: plan, previousSnapshot: null, eventGraph: graph, eventNumbers: null, clientNotes });
    type Draft = ReturnType<typeof compile>;
    /** As the eye reads it: a no-break space and hyphen as plain ones. */
    const plain = (text: string): string => text.replaceAll("\u00a0", " ").replaceAll("\u2011", "-");
    const tasksOf = (draft: Draft, kind: Draft["opsTasks"][number]["kind"]) => draft.opsTasks.filter((task) => task.kind === kind);
    const setTheRow = (draft: Draft): Draft["opsTasks"][number] => {
      const task = tasksOf(draft, "setup").find((candidate) => candidate.title.startsWith("Set 12 x ") && candidate.sourceRef?.startsWith("furniture|") === true);
      if (task === undefined) throw new Error("The draft has no set-up task for the furniture row");
      return task;
    };

    const BAR_NOTE = "Johnnie Walker Black Label for the toast. Drapes are not fire approved.";
    const SPECIAL = "AV production ready by 17:00";
    const CLIENT = "Survey-grade tape on the floor, please";
    const BAR = "Black Label bar";
    /** Twelve characters over and over, so that one of these phrases stands wherever the text is parted. */
    const OVER_AND_OVER = "Black Label ".repeat(300).trim();

    it("keeps a planner's words in the set-up tasks", () => {
      const { detail } = setTheRow(compile(wordy({ rowNotes: BAR_NOTE })));
      expect(plain(detail)).toMatch(/^Place in Centre during .+\. Notes: Johnnie/u);
      expect(plain(detail.slice(detail.indexOf(" Notes: ") + " Notes: ".length))).toBe(BAR_NOTE);
      // When the notes' time is up, they are still found (piece-note-retention.ts).
      expect(setupDetailWithoutNotes(detail)).toMatch(/^Place in Centre during .+\.$/u);
    });

    it("keeps the special instructions and the client's notes in the event document", () => {
      const lines = plain(compile(wordy({ special: SPECIAL }), CLIENT).beoBody).split("\n");
      expect(lines).toContain(`Special instructions: ${SPECIAL}`);
      expect(lines).toContain(`Client/event notes: ${CLIENT}`);
    });

    /** Special instructions as the pack carries them: what the document holds of them, then what each reading task does. */
    function parted(special: string): readonly [string, ...string[]] {
      const draft = compile(wordy({ special }));
      const here = /^Special instructions \(the rest is in the setup tasks\): (?<words>.+)$/mu.exec(draft.beoBody)?.groups?.["words"] ?? "";
      const further = tasksOf(draft, "setup").filter((task) => task.title.startsWith("Read the rest of the special instructions (")).map((task) => task.detail);
      expect(further.length).toBeGreaterThan(0);
      expect([draft.beoBody, ...further].every((text) => text.length <= 3800)).toBe(true);
      return [plain(here), ...further.map(plain)];
    }

    it("keeps them in the parts of a long text", () => {
      const partedAfter = new Set<string>();
      // The x's before the words move the place where they are parted, letter by letter.
      for (let shift = 1; shift <= 12; shift += 1) {
        const special = `${"x".repeat(shift)} ${OVER_AND_OVER}`;
        const parts = parted(special);
        expect(parts.join(" ")).toBe(special);
        partedAfter.add(parts[0].split(" ").at(-1) ?? "");
      }
      // Within a phrase in some of them, between two in the others.
      expect([...partedAfter].sort()).toEqual(["Black", "Label"]);
    });

    // A text without a space in it (a pasted link) is parted wherever it is
    // full, which can leave a phrase at the head of a part that the whole had
    // only inside a longer word: a reading task's words are its own to keep.
    it("keeps them in a part that begins in the middle of a word", () => {
      const heads = new Set<string>();
      for (let shift = 0; shift < 14; shift += 1) {
        const special = "x".repeat(shift).concat("xsurvey-grade-".repeat(280));
        const parts = parted(special);
        expect(parts.join("")).toBe(special);
        heads.add(parts[1]?.slice(0, 12) ?? "");
      }
      expect(heads).toContain("survey-grade");
    });

    it("keeps them in such a part of the client's notes, and of a row's own", () => {
      const further = (draft: Draft, title: string): readonly string[] =>
        tasksOf(draft, "setup").filter((task) => task.title.startsWith(title)).map((task) => plain(task.detail).replace(/^.+ Notes: /u, ""));
      const heads = { client: new Set<string>(), row: new Set<string>() };
      for (let shift = 0; shift < 14; shift += 1) {
        const long = "x".repeat(shift).concat("xsurvey-grade-".repeat(280));
        const client = further(compile(wordy({}), long), "Read the rest of the client's notes (").join("");
        const row = further(compile(wordy({ rowNotes: long })), "Set 12 x Round Table: more notes (").join("");
        for (const rest of [client, row]) {
          expect(rest.length).toBeGreaterThan(12);
          expect(long.endsWith(rest), rest.slice(0, 60)).toBe(true);
        }
        heads.client.add(client.slice(0, 12));
        heads.row.add(row.slice(0, 12));
      }
      expect(heads.client).toContain("survey-grade");
      expect(heads.row).toContain("survey-grade");
    });

    it("keeps the piece's name", () => {
      const plan = wordy({ piece: BAR });
      const [phase, ...others] = plan.payload.phases;
      const zone = phase?.zones[0];
      const row = zone?.rows[0];
      if (phase === undefined || zone === undefined || row === undefined) throw new Error("fixture");
      const placed = { ...row, positions: [{ objectId: "00000000-0000-4000-8000-000000000321", x: 1, z: 2, rotationY: 0 }] };
      const draft = compile({ ...plan, payload: { ...plan.payload, phases: [{ ...phase, zones: [{ ...zone, rows: [placed] }] }, ...others] } });
      const task = setTheRow(draft);
      expect(plain(task.title)).toBe(`Set 12 x ${BAR}`);
      expect(task.spatialAnchors.map((anchor) => plain(anchor.label ?? ""))).toEqual([`${BAR} - Centre`]);
      const away = tasksOf(draft, "breakdown").map((entry) => [plain(entry.title), plain(entry.detail)]);
      expect(away).toContainEqual([`Break down ${BAR}`, `Account for 12 x ${BAR} from the approved handoff pack.`]);
      expect(draft.pickListItems.map((item) => plain(item.name))).toContain(BAR);
      // In the title of a row's further notes too, and in what was added since the last pack.
      const long = compile(wordy({ piece: BAR, rowNotes: OVER_AND_OVER.concat(" ", OVER_AND_OVER) }));
      expect(tasksOf(long, "setup").map((entry) => plain(entry.title))).toContain(`Set 12 x ${BAR}: more notes (2 of 2)`);
      const changed = compileOpsHandoffDraft({ snapshot: plan, previousSnapshot: previousSnapshot(), eventGraph: eventGraph(), eventNumbers: null, clientNotes: null });
      expect(changed.snapshotDiff.payload.added).toContain(`12 x ${BAR}`);
    });

    /** The event with these words as its name and as the names of its phases round the room flip. */
    function namedGraph(): EventPhaseGraph {
      const graph = eventGraph();
      const names = ["Black Label tasting", "Reset, not fire approved", "Certified safe supper"];
      return {
        ...graph,
        event: { ...graph.event, name: "Black Label anniversary" },
        phases: graph.phases.map((phase, index) => ({ ...phase, name: names[index] ?? phase.name })),
      };
    }

    it("keeps the names of the layout, the room, the event and its phases", () => {
      const draft = compile(wordy({ layout: "Black Label dinner", room: "Black Label Suite" }), null, namedGraph());
      expect(plain(draft.beoTitle)).toBe("Black Label dinner BEO internal handoff");
      expect(plain(draft.beoBody)).toContain("BEO internal operations handoff for Black Label dinner.\nEvent: Black Label anniversary (in_planning).\n");
      expect(plain(draft.pickListTitle)).toBe("Black Label Suite furniture pick list");
      expect(draft.roomFlipPlans.map((plan) => plain(plan.notes))).toEqual([expect.stringMatching(/^Reset, not fire approved is an internal /u)]);
      expect(tasksOf(draft, "room_flip").map((task) => plain(task.detail)))
        .toEqual([expect.stringMatching(/^Black Label tasting -> Certified safe supper; target duration 45 min\. Reset, not fire approved is an /u)]);
    });

    // The room beside the two texts is measured in the words the document is
    // written in: measured in others, two texts that fit would be parted.
    it("holds two texts whole that just fill the document of a layout with such a name", () => {
      const words = (length: number): string => "carry the gold chairs up by the north stair ".repeat(90).slice(0, length - 1).trimEnd().padEnd(length, "s");
      const layout = "Black Label dinner";
      const room = 3798 - (compile(wordy({ layout, special: words(100) }), words(100)).beoBody.length - 200);
      const full = compile(wordy({ layout, special: words(1800) }), words(room - 1800));
      expect(full.beoBody.length).toBe(3798);
      expect(full.beoBody.split("\n").at(-1)).toBe(`Compiler digest: ${full.digest}.`);
      expect(full.opsTasks.some((task) => task.title.startsWith("Read the rest"))).toBe(false);
    });

    /** Every text of a draft that is written under the pack's own rule. */
    const textsOf = (draft: Draft): string[] => [
      draft.summary, draft.sourceLabel, draft.beoTitle, draft.beoBody, draft.pickListTitle, draft.snapshotDiff.summary,
      ...draft.opsTasks.flatMap((task) => [task.title, task.detail, ...task.spatialAnchors.map((anchor) => anchor.label ?? "Unlabelled")]),
      ...draft.pickListItems.flatMap((item) => [item.name, item.category]),
      ...draft.supplierInstructions.flatMap((item) => [item.category, item.title, item.detail]),
      ...[...draft.loadInSequence, ...draft.breakdownSequence].flatMap((step) => [step.title, step.detail]),
      ...draft.roomFlipPlans.map((plan) => plan.notes),
    ];
    const everywhere = wordy({ piece: BAR, rowNotes: BAR_NOTE, special: SPECIAL, access: "The lift is certified safe", layout: "Black Label dinner", room: "Black Label Suite" });

    it("every text of the pack still passes the pack's own rule", () => {
      for (const draft of [compile(everywhere, CLIENT, namedGraph()), compile(wordy({ special: OVER_AND_OVER, rowNotes: OVER_AND_OVER }), CLIENT)]) {
        const texts = textsOf(draft);
        expect(texts.length).toBeGreaterThan(20);
        expect(texts.filter((text) => !SafeOpsTextSchema.safeParse(text).success)).toEqual([]);
      }
    });

    it("rewords what a supplier can be sent, in an event's pack too", () => {
      const draft = compile(wordy({ access: "The lift is certified safe", room: "Black Label Suite" }));
      const line = draft.supplierInstructions.find((item) => item.title === "Load-in access notes");
      const task = tasksOf(draft, "supplier").find((candidate) => candidate.title === "Load-in access notes");
      expect(line?.detail).toBe("Access note from approved snapshot: The lift is requires human review");
      expect(task?.detail).toBe(line?.detail);
      // Neither the phrase nor the same words held together, in anything the supplier's pass
      // shows or the draft of a message to them is made from.
      const sent = [
        ...draft.supplierInstructions.flatMap((item) => [item.category, item.title, item.detail]),
        ...tasksOf(draft, "supplier").flatMap((item) => [item.title, item.detail]),
        draft.sourceLabel, draft.snapshotDiff.summary, draft.summary,
      ];
      expect(sent.filter((text) => /certified safe|black label/iu.test(plain(text)) || text !== plain(text))).toEqual([]);
    });

    it("keeps today's wording in a pack without an event", () => {
      const draft = compile(everywhere, CLIENT, null);
      expect(setTheRow(draft).title).toBe("Set 12 x review-gated tier bar");
      expect(setTheRow(draft).detail).toMatch(/ Notes: Johnnie Walker review-gated tier for the toast\. Drapes are not requires appropriate fire review\.$/u);
      expect(draft.beoBody).toContain("Special instructions: AV not yet production reviewed by 17:00\nClient/event notes: planning evidence tape on the floor, please\n");
      expect(draft.beoTitle).toBe("review-gated tier dinner BEO internal handoff");
      expect(draft.summary).toMatch(/^review-gated tier Suite handoff compiled from /u);
      expect(draft.pickListItems.map((item) => item.name)).toContain("review-gated tier bar");
      expect(tasksOf(draft, "breakdown").map((task) => task.title)).toContain("Break down review-gated tier bar");
      // Nothing in it is held together: its reader may be a client.
      expect(textsOf(draft).filter((text) => /[\u00a0\u2011]/u.test(text))).toEqual([]);
      const long = compile(wordy({ special: OVER_AND_OVER }), null, null);
      expect(textsOf(long).filter((text) => text !== plain(text) || text.includes("Black Label"))).toEqual([]);
    });
  });

  // "av" stands in the middle of "Chiavari": a room with nothing but these
  // chairs asked for a technical supplier.
  it("asks for a technical supplier only where something technical is in the plan", () => {
    const withPieces = (...entries: { name: string; category: string; qty: number }[]) => compileOpsHandoffDraft({
      snapshot: snapshot({ payload: { ...snapshot().payload, totals: { entries, totalRows: entries.length, totalItems: entries.reduce((sum, entry) => sum + entry.qty, 0) } } }),
      previousSnapshot: null, eventGraph: null, eventNumbers: null, clientNotes: null,
    }).opsTasks.filter((task) => task.kind === "supplier").map((task) => task.title);
    const chairs = { name: "Chiavari Chair", category: "chair", qty: 80 };
    expect(withPieces(chairs)).not.toContain("Technical supplier handoff");
    for (const piece of [
      { name: "AV trolley", category: "equipment", qty: 1 },
      { name: "Trolley", category: "av", qty: 1 },
      { name: "Wireless microphones", category: "equipment", qty: 2 },
      { name: "Stage deck", category: "stage", qty: 4 },
    ]) {
      expect(withPieces(chairs, piece), piece.name).toContain("Technical supplier handoff");
    }
  });

  // A chair at a table is counted in its table's line, and a row of chairs has one line for all: no line says which chair a note is on.
  it("sends the crew to the notes on guests' chairs, first of the set-up tasks, and quotes none of them", () => {
    const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
    /** A table and three chairs at it, with these notes or names; and a chair by itself, which has a line. */
    const packOf = (words: readonly { note?: string; label?: string }[], eventBound = true) => {
      const piece = (n: number, category: "table" | "chair", typed: { note?: string; label?: string } = {}) => ({
        objectId: uuid(n), assetDefinitionId: uuid(category === "table" ? 900 : 901), name: category === "table" ? "Round Table" : "Chair", category, x: n, z: 2, rotationY: 0, scale: 1,
        widthM: 0.5, depthM: 0.5, collisionType: "box" as const, ...typed,
      });
      const base = snapshot().payload, line = { afterDepth: 0, isAccessory: false, notes: "" };
      const payload = {
        ...base,
        phases: [{ phase: "furniture" as const, zones: [{ zone: "Centre" as const, rows: [
          { ...line, key: "tables", name: "Round Table with 3 chairs", category: "table", qty: 1, positions: [{ objectId: uuid(1), x: 1, z: 2, rotationY: 0 }] },
          { ...line, key: "piper", name: "Chair", category: "chair", qty: 1, positions: [{ objectId: uuid(9), x: 9, z: 2, rotationY: 0 }] },
        ] }] }],
        floorPlan: {
          coordinateSpace: "real_m_v1" as const, outline: [{ x: 0, z: 0 }, { x: 12, z: 0 }, { x: 12, z: 8 }, { x: 0, z: 8 }],
          objects: [piece(1, "table"), ...[0, 1, 2].map((n) => piece(2 + n, "chair", words[n])), piece(9, "chair", words[3])],
        },
      };
      return compileOpsHandoffDraft({ snapshot: snapshot({ payload }), previousSnapshot: null, eventGraph: eventBound ? eventGraph() : null, clientNotes: null, eventNumbers: null });
    };
    const setup = (draft: ReturnType<typeof packOf>): string[] => draft.opsTasks.filter((task) => task.kind === "setup").map((task) => task.title);
    const rows = ["Set 1 x Round Table with 3 chairs", "Set 1 x Chair"];

    for (const eventBound of [true, false]) {
      const several = packOf([{ note: "Sesame allergy" }, { label: "Mrs Brown", note: "Uses a wheelchair" }, { note: "Sesame allergy" }], eventBound);
      expect(setup(several)).toEqual(["Read the notes on 3 guests' chairs", ...rows]);
      expect(several.opsTasks[0]?.detail).toBe("When this pack was made, 3 chairs had a note on the approved setup sheet. Read them there before the room is set: the sheet shows which chairs they are.");
      expect(several.beoBody).toContain("Setup tasks: 3;");
      expect(JSON.stringify(several)).not.toMatch(/sesame|wheelchair|brown/iu);
    }
    const one = packOf([{}, { note: "Sesame allergy" }]);
    expect(setup(one)).toEqual(["Read the note on a guest's chair", ...rows]);
    expect(one.opsTasks[0]?.detail).toBe("When this pack was made, 1 chair had a note on the approved setup sheet. Read it there before the room is set: the sheet shows which chair it is.");
    // The chair that has a line of its own can have a need typed as its name.
    expect(setup(packOf([{}, {}, {}, { label: "Mrs Brown, wheelchair" }]))).toEqual(["Read the note on a guest's chair", ...rows]);
    expect(setup(packOf([]))).toEqual(rows);
    // Names that say no more are counted apart, and alone they are not called notes.
    const named = packOf([{ label: "Gregor Murray" }, { note: "Sesame allergy" }, { label: "Isla Fraser" }]);
    expect(setup(named)[0]).toBe("Read the note on a guest's chair");
    expect(named.opsTasks[0]?.detail).toContain("which chair it is. It has a name on 2 more as well. A need can be typed as a name. Read these too.");
    expect(setup(packOf([{ label: "Gregor Murray" }, {}, { label: "Isla Fraser" }]))[0]).toBe("Read the names on 2 guests' chairs");
    expect(packOf([{ label: "Gregor Murray" }]).opsTasks[0]?.detail).toBe("When this pack was made, 1 chair had a name on the approved setup sheet. Read it there before the room is set: the sheet shows which chair it is. A need can be typed as a name.");
    expect(JSON.stringify(named)).not.toMatch(/sesame|gregor|isla/iu);
    // What may be more than a name is asked for before the names, in words of its own.
    const unsure = packOf([{ label: "Speaker 1" }, { label: "Anna + 1" }, { label: "Isla Fraser" }]);
    expect(setup(unsure)[0]).toBe("Read the words on 2 guests' chairs");
    expect(unsure.opsTasks[0]?.detail).toBe("When this pack was made, 2 chairs had words that may be more than a name on the approved setup sheet. Read them there before the room is set: the sheet shows which chairs they are. It has a name on 1 more as well. A need can be typed as a name. Read it too.");
    const all = packOf([{ note: "Sesame allergy" }, { label: "Speaker 1" }, { label: "Isla Fraser" }]);
    expect(setup(all)[0]).toBe("Read the note on a guest's chair");
    expect(all.opsTasks[0]?.detail).toContain("which chair it is. It has words that may be more than a name on 1 more. Read them too. It has a name on 1 more as well.");
    expect(JSON.stringify([unsure, all])).not.toMatch(/sesame|speaker 1|anna|isla/iu);
  });

  // Flowers on the tables are the decor supplier's work, and no line counts them.
  it("asks for a decor supplier where a table has a centrepiece or linen, and not for its place setting or chairs", () => {
    const suppliers = (dressing?: Dressing): readonly string[] =>
      compileOpsHandoffDraft({ snapshot: roundsIn({ zone: "Centre", qty: 8, dressing }), previousSnapshot: null, eventGraph: null, clientNotes: null, eventNumbers: null }).supplierInstructions.map((item) => item.title);
    expect(suppliers([{ part: "centrepiece", words: "Centrepiece: low white florals", tables: 2 }])).toContain("Decor supplier handoff");
    expect(suppliers([{ part: "linen", words: "White linen", tables: 8 }])).toContain("Decor supplier handoff");
    // Whatever was typed for the chairs, they are not decor.
    for (const other of [undefined, [{ part: "setting" as const, words: "Dinner place setting", tables: 8 }], [{ part: "chairs" as const, words: "Chairs: with a floral cushion", tables: 8 }]]) {
      expect(suppliers(other)).not.toContain("Decor supplier handoff");
    }
  });

  it("does not mutate the hallkeeper sheet snapshot", () => {
    const original = snapshot();
    const before = JSON.stringify(original);
    compileOpsHandoffDraft({
      snapshot: original,
      previousSnapshot: previousSnapshot(),
      eventGraph: eventGraph(),
      eventNumbers: null,
      clientNotes: null,
    });
    expect(JSON.stringify(original)).toBe(before);
  });
});

describe("ops handoff routes", () => {
  it("requires auth before compiling a handoff pack", async () => {
    const res = await server.inject({
      method: "POST",
      url: `/ops/handoff-packs/from-configuration/${CONFIG_ID}`,
    });
    expect(res.statusCode).toBe(401);
  });

  it("validates compile configuration IDs before database access", async () => {
    const res = await server.inject({
      method: "POST",
      url: "/ops/handoff-packs/from-configuration/not-a-uuid",
      headers: { authorization: `Bearer ${adminToken()}` },
    });
    expect(res.statusCode).toBe(400);
  });

  it("validates compile body before database access", async () => {
    const res = await server.inject({
      method: "POST",
      url: `/ops/handoff-packs/from-configuration/${CONFIG_ID}`,
      headers: { authorization: `Bearer ${adminToken()}` },
      payload: { eventId: "not-a-uuid" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("validates handoff pack IDs before database access", async () => {
    const res = await server.inject({
      method: "GET",
      url: "/ops/handoff-packs/not-a-uuid",
      headers: { authorization: `Bearer ${adminToken()}` },
    });
    expect(res.statusCode).toBe(400);
  });

  it("mounts the ops route prefix", async () => {
    const source = await readFile(resolve("src/index.ts"), "utf-8");
    expect(source).toContain('prefix: "/ops"');
  });

  it("keeps compiler route and service wording inside safe boundaries", async () => {
    const routeSource = await readFile(resolve("src/routes/ops-handoff.ts"), "utf-8");
    const serviceSource = await readFile(resolve("src/services/ops-compiler.ts"), "utf-8");
    const source = `${routeSource}\n${serviceSource}`;
    expect(source).not.toMatch(/\bfire approved\b/iu);
    expect(source).not.toMatch(/\bcertified safe\b/iu);
    expect(source).not.toMatch(/\blegally compliant\b/iu);
    expect(source).not.toMatch(/\bsurvey-grade\b/iu);
    expect(source).not.toMatch(/\bapproved for occupancy\b/iu);
    expect(source).not.toMatch(/\bguaranteed accessible\b/iu);
    expect(source).not.toMatch(/\bBlack Label\b/u);
    expect(source).not.toMatch(/\bphotoreal digital twin\b/iu);
    expect(source).toContain('code: "BLOCKING_REVIEW_GATE"');
    expect(source).toContain('code: "EVENT_CONFIGURATION_BINDING_REQUIRED"');
  });
});
