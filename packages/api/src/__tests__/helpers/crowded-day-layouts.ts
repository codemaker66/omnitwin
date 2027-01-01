import { randomUUID } from "node:crypto";
import type { HallkeeperSheetV2 } from "@omnitwin/types";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import type { SeededCrowdedDay } from "../../test-support/crowded-day-seed.js";
import { crowdedDay } from "../fixtures/hallkeeper-day-fixtures.js";

// ---------------------------------------------------------------------------
// Layouts for the crowded Trades Hall day once seedCrowdedDay has written it.
//
// Every event booking that starts on the day gets a layout in its own room,
// approved with the sheet the day fixtures give that booking; except:
// - the hold's is a live draft with nothing in it;
// - the book club's is a live variant of its event, with no link;
// - the portraits' is only the plan last frozen onto the event's Setup phase;
// - the interview panel has none.
//
// Beside them stand layouts the day's events refer to and the day must never
// print (`never`). Disposable test databases only.
// ---------------------------------------------------------------------------

export const DRAFT_TITLE = "Speyside whisky tasting";
export const VARIANT_TITLE = "Book club lunch";
export const FROZEN_TITLE = "Bridal portraits";
export const NO_LAYOUT_BOOKING_TITLE = "Housing co-op interview panel";
const GUARDED_TITLE = "Merchants' Breakfast Briefing";

export interface CrowdedDayLayouts {
  /** The layout written for the booking of this title; null for the one with none. */
  readonly layoutOf: (title: string) => string | null;
  /** By what is wrong with each. */
  readonly never: Readonly<Record<"otherRoom" | "otherVenue" | "otherVenueInThisRoom" | "archivedVariant" | "frozenInOtherRoom" | "supersededPlan" | "deleted", string>>;
}

/** The written id of a fixture's row. */
function writtenId(seeded: SeededCrowdedDay, fixtureId: string): string {
  const id = seeded.ids.get(fixtureId);
  if (id === undefined) throw new Error(`The crowded day wrote no row for ${fixtureId}`);
  return id;
}

/** A layout with nothing in it. */
export async function insertLayout(db: Database, input: { readonly venueId: string; readonly spaceId: string; readonly name: string; readonly deletedAt?: Date }): Promise<string> {
  const id = randomUUID();
  await db.insert(schema.configurations).values({ id, ...input, userId: null, slug: `day-${id}`, layoutStyle: "custom" });
  return id;
}

export async function linkLayout(db: Database, eventId: string, configurationId: string): Promise<void> {
  await db.insert(schema.eventConfigurationLinks).values({ eventId, configurationId, linkType: "source_configuration" });
}

/** Freezes the layout onto the phase, as routes/phase-layout-snapshots.ts records it. */
export async function freezeOntoPhase(db: Database, eventPhaseId: string, configurationId: string, frozenBy: string, frozenAt: Date): Promise<void> {
  await db.insert(schema.phaseLayoutSnapshots).values({ eventPhaseId, configurationId, status: "frozen", frozenBy, createdAt: frozenAt, frozenAt });
}

/** An approved layout whose frozen sheet is `sheet`. */
export async function insertApprovedLayout(db: Database, input: { readonly venueId: string; readonly spaceId: string; readonly approvedBy: string; readonly sheet: HallkeeperSheetV2; readonly name?: string }): Promise<string> {
  const id = randomUUID();
  const approvedAt = new Date("2026-11-10T10:00:00.000Z");
  const name = input.name ?? input.sheet.config.name;
  await db.insert(schema.configurations).values({
    id, venueId: input.venueId, spaceId: input.spaceId, userId: null, name, slug: `day-${id}`, layoutStyle: "custom",
    reviewStatus: "approved", approvedAt, approvedBy: input.approvedBy,
  });
  // The hours are never read from a frozen sheet: the Diary gives them.
  const payload = { ...structuredClone(input.sheet), config: { ...input.sheet.config, id, name }, timing: null, approval: null, paperCheck: undefined };
  await db.insert(schema.configurationSheetSnapshots).values({
    configurationId: id, version: 3, payload, sourceHash: id.replaceAll("-", "").repeat(2), createdBy: input.approvedBy, approvedAt, approvedBy: input.approvedBy,
  });
  return id;
}

export async function seedCrowdedDayLayouts(db: Database, seeded: SeededCrowdedDay): Promise<CrowdedDayLayouts> {
  const { venueId } = seeded;
  const admin = seeded.day.people.find((person) => person.role === "admin");
  if (admin === undefined) throw new Error("The crowded day has an administrator.");
  const adminId = writtenId(seeded, admin.id);
  const phaseOf = (title: string): string => {
    const booking = seeded.day.calendar.entries.find((entry) => entry.entryType === "booking" && entry.title === title);
    const phase = seeded.day.calendar.entries.find((entry) => entry.entryType === "phase"
      && booking !== undefined && entry.eventId === booking.eventId && entry.spaceId === booking.spaceId);
    if (phase === undefined) throw new Error(`${title} has no phase in its room`);
    return writtenId(seeded, phase.id);
  };

  const layouts = new Map<string, string>();
  for (const { booking, sheets } of crowdedDay().uses) {
    const [sheet] = sheets?.printed ?? [];
    if (sheet === undefined || booking.eventId === null || booking.title === NO_LAYOUT_BOOKING_TITLE) continue;
    const spaceId = writtenId(seeded, booking.room.id);
    const eventId = writtenId(seeded, booking.eventId);
    if (booking.title === DRAFT_TITLE) {
      const draft = await insertLayout(db, { venueId, spaceId, name: "Tasting tables" });
      await linkLayout(db, eventId, draft);
      layouts.set(booking.title, draft);
      continue;
    }
    const layout = await insertApprovedLayout(db, { venueId, spaceId, approvedBy: adminId, sheet, name: `${booking.title} layout`.slice(0, 200) });
    layouts.set(booking.title, layout);
    if (booking.title === VARIANT_TITLE) await db.insert(schema.layoutVariants).values({ eventId, configurationId: layout, name: "The long table", status: "candidate" });
    else if (booking.title === FROZEN_TITLE) await freezeOntoPhase(db, phaseOf(FROZEN_TITLE), layout, adminId, new Date("2026-11-11T10:00:00.000Z"));
    else await linkLayout(db, eventId, layout);
  }

  const guarded = crowdedDay().uses.find((use) => use.booking.title === GUARDED_TITLE);
  const elsewhere = seeded.day.rooms.find((room) => room.slug === "reception-room");
  if (guarded === undefined || guarded.booking.eventId === null || elsewhere === undefined) throw new Error("The crowded day has its breakfast and its Reception Room.");
  const eventId = writtenId(seeded, guarded.booking.eventId);
  const spaceId = writtenId(seeded, guarded.booking.room.id);
  const otherSpaceId = writtenId(seeded, elsewhere.id);

  const otherVenueId = randomUUID();
  const otherVenueSpaceId = randomUUID();
  await db.insert(schema.venues).values({ id: otherVenueId, name: "TEST ONLY other venue", slug: `other-${otherVenueId}`, address: "Disposable fixture" });
  await db.insert(schema.spaces).values({
    id: otherVenueSpaceId, venueId: otherVenueId, name: "Grand Hall", slug: `hall-${otherVenueSpaceId}`, widthM: "10", lengthM: "10", heightM: "3",
    floorPlanOutline: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }],
  });

  const never = {
    otherRoom: await insertLayout(db, { venueId, spaceId: otherSpaceId, name: "Breakfast in another room" }),
    otherVenue: await insertLayout(db, { venueId: otherVenueId, spaceId: otherVenueSpaceId, name: "Another venue's layout" }),
    // A stray row: another venue's, yet naming this venue's room.
    otherVenueInThisRoom: await insertLayout(db, { venueId: otherVenueId, spaceId, name: "Another venue's layout, in this room" }),
    archivedVariant: await insertLayout(db, { venueId, spaceId, name: "Breakfast, archived" }),
    frozenInOtherRoom: await insertLayout(db, { venueId, spaceId, name: "Breakfast, frozen onto another room's phase" }),
    supersededPlan: await insertLayout(db, { venueId, spaceId: await roomOf(db, layouts.get(FROZEN_TITLE)), name: "Portraits, an older plan" }),
    deleted: await insertLayout(db, { venueId, spaceId, name: "Breakfast, deleted", deletedAt: new Date("2026-11-01T10:00:00.000Z") }),
  };
  await linkLayout(db, eventId, never.otherRoom);
  await linkLayout(db, eventId, never.otherVenue);
  await linkLayout(db, eventId, never.otherVenueInThisRoom);
  await linkLayout(db, eventId, never.deleted);
  await db.insert(schema.layoutVariants).values({ eventId, configurationId: never.archivedVariant, name: "Rows", status: "archived" });
  const otherPhaseId = randomUUID();
  await db.insert(schema.eventPhases).values({ id: otherPhaseId, eventId, spaceId: otherSpaceId, name: "Coats", sortOrder: 9, durationMinutes: 30 });
  await freezeOntoPhase(db, otherPhaseId, never.frozenInOtherRoom, adminId, new Date("2026-11-11T10:00:00.000Z"));
  await freezeOntoPhase(db, phaseOf(FROZEN_TITLE), never.supersededPlan, adminId, new Date("2026-11-09T10:00:00.000Z"));

  return { layoutOf: (title) => layouts.get(title) ?? null, never };
}

async function roomOf(db: Database, layoutId: string | undefined): Promise<string> {
  const layout = await db.query.configurations.findFirst({ where: (table, { eq }) => eq(table.id, layoutId ?? ""), columns: { spaceId: true } });
  if (layout === undefined) throw new Error("The portraits have their layout.");
  return layout.spaceId;
}
