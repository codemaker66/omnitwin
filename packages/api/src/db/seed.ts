import "dotenv/config";
import { and, count, eq, inArray, min } from "drizzle-orm";
import {
  type FloorPlanPoint,
  polygonBoundingBox,
  rotaLocalDate,
  ACCESSORY_RULES,
  TRADES_HALL_ENQUIRY_VENUE_SLUG,
  TRADES_HALL_ROOM_FLOORS,
} from "@omnitwin/types";
import { validateEnv } from "../env.js";
import { type BindConn, insertBoundBookings } from "../services/event-binding.js";
import { createDbConnection, isLocalDatabaseUrl } from "./client.js";
import { GRAND_HALL_E57_INTERIOR } from "./grand-hall-e57.js";
import { seedCanonicalAssets } from "./seed-canonical-assets.js";
import { seedClock, seedWeekOf } from "./seed-week.js";
import {
  venues,
  spaces,
  users,
  assetAccessories,
  pricingRules,
  bookings,
  events,
  eventPhases,
  turnaroundRules,
} from "./schema.js";

// ---------------------------------------------------------------------------
// Seed — populates database with Trades Hall data
// Run: pnpm --filter @omnitwin/api db:seed
//
// All of it is written in one transaction, or none of it: a run that fails or
// is cut off leaves the database as it was, and the next run starts afresh. A
// run looks before it writes. Where the venue and its demo week are there
// already, a second run writes nothing, says so and exits 0. Where the venue
// is there without the week, it writes nothing, says why and exits 1: nobody
// can tell the seed's rows from a person's, so it neither completes nor
// clears such a database.
//
// The diary's week is that of Monday 14 September 2026, unless SEED_WEEK_OF
// names another Monday for this one run, for example SEED_WEEK_OF=2027-01-11.
// That default stays, though it is over, because the live browser tests
// (packages/web/e2e) read the week by its date. A Monday at least five weeks
// ahead leaves every hold's decision date still to come. A database that is
// seeded already keeps the week it has.
// ---------------------------------------------------------------------------

// Every booking of the demo week, and every event made for one, is a fixture
// and says so. Without the marker the only way to tell the demo week from real
// ink was to match its titles, which would also match a real Kerr wedding;
// with it, "what did the seed write" is an exact query. Nothing but this file
// sets the column, and a real booking leaves it null (migration 0073).
const FIXTURE_SOURCE = "seed:trades-hall-demo";

/** Rectangular floor plan centred at origin, for the rooms that are
 *  rectangles. The polygon is the source of truth; the seed derives
 *  width/length via `polygonBoundingBox` so the dataflow matches the runtime
 *  invariant documented in db/schema.ts. */
function rectOutline(w: number, l: number): readonly FloorPlanPoint[] {
  const hw = w / 2;
  const hl = l / 2;
  return [
    { x: -hw, y: -hl },
    { x: hw, y: -hl },
    { x: hw, y: hl },
    { x: -hw, y: hl },
  ];
}

async function seed(): Promise<void> {
  const env = validateEnv();

  // Security-review guard (T-518): this seed writes venues, users, and a
  // whole booking week — it must never run against a remote database by
  // accident. packages/api/.env points at the PRODUCTION Neon project, so
  // an unthinking `pnpm db:seed` would otherwise write straight into it.
  if (!isLocalDatabaseUrl(env.DATABASE_URL) && process.env["SEED_ALLOW_REMOTE"] !== "1") {
    console.error(
      "Refusing to seed a non-local DATABASE_URL. Point DATABASE_URL at the",
    );
    console.error(
      "local dev database (infra/dev-db/) or set SEED_ALLOW_REMOTE=1 if you",
    );
    console.error("really mean to seed a remote database.");
    process.exit(1);
  }

  const askedWeek = process.env["SEED_WEEK_OF"];
  const monday = seedWeekOf(askedWeek);
  if (monday === null) {
    console.error("SEED_WEEK_OF must be a Monday, written like 2026-09-14. Nothing was written.");
    process.exitCode = 1;
    return;
  }

  const { db, close } = createDbConnection(env.DATABASE_URL);
  try {
    const [seeded] = await db
      .select({ bookings: count(bookings.id), firstStartsAt: min(bookings.startsAt) })
      .from(venues)
      .leftJoin(bookings, and(eq(bookings.venueId, venues.id), eq(bookings.fixtureSource, FIXTURE_SOURCE)))
      .where(eq(venues.slug, TRADES_HALL_ENQUIRY_VENUE_SLUG))
      .groupBy(venues.id);

    if (seeded === undefined) {
      console.log("Seeding database, all or nothing: what follows is kept only if it ends with \"Seed complete.\".");
      await db.transaction((tx) => writeTradesHall(tx, monday));
      console.log("\nSeed complete.");
    } else if (seeded.firstStartsAt === null) {
      console.error(
        "This database holds Trades Hall Glasgow, but not the demo week: an older seed run was cut off, or the venue was made by hand. Nothing was written. Seed a new, empty database instead.",
      );
      process.exitCode = 1;
    } else {
      const firstDay = rotaLocalDate(seeded.firstStartsAt.getTime(), "Europe/London");
      console.log(
        `Already seeded: Trades Hall Glasgow is here with the demo week's ${String(seeded.bookings)} bookings, the first on ${firstDay}. Nothing was written.`,
      );
      if (askedWeek !== undefined && askedWeek !== "") {
        console.log("SEED_WEEK_OF was not used: the week is chosen when an empty database is seeded.");
      }
    }
  } finally {
    await close();
  }
}

/** Every write of the seed, on one transaction: seed() decides whether to make it. */
async function writeTradesHall(db: BindConn, monday: string): Promise<void> {
  // --- 1. Venue ---
  const [venue] = await db.insert(venues).values({
    name: "Trades Hall Glasgow",
    slug: "trades-hall-glasgow",
    address: "85 Glassford Street, Glasgow G1 1UH",
    brandColour: "#1a1a2e",
  }).returning();

  if (venue === undefined) throw new Error("Failed to create venue");
  console.log(`  Venue: ${venue.name} (${venue.id})`);

  // --- 2. Spaces (the Grand Hall's floor and clear height from its E57
  // laser scan, as production stores them: db/grand-hall-e57.ts; the three
  // shaped rooms' floors from their records in @omnitwin/types
  // (trades-hall-room-floors), as T-773's migration stores them; the
  // galleries as rectangles) ---
  // Dataflow: each room's polygon is its source of truth, and widthM/lengthM
  // are derived from the polygon's bbox, the same invariant the write path
  // enforces at runtime (db/schema.ts). A shaped room's bbox is its drawn
  // floor's (the Saloon's 13.1 x 6.9 m, with its alcoves), not its published
  // size.
  const spaceData = [
    { name: "Grand Hall", slug: "grand-hall", outline: rectOutline(GRAND_HALL_E57_INTERIOR.widthM, GRAND_HALL_E57_INTERIOR.lengthM), height: GRAND_HALL_E57_INTERIOR.heightM, sort: 0 },
    { name: "Saloon", slug: "saloon", outline: TRADES_HALL_ROOM_FLOORS.saloon.outline, height: 5.4, sort: 1 },
    { name: "Reception Room", slug: "reception-room", outline: TRADES_HALL_ROOM_FLOORS["reception-room"].outline, height: 3.2, sort: 2 },
    { name: "Robert Adam Room", slug: "robert-adam-room", outline: TRADES_HALL_ROOM_FLOORS["robert-adam-room"].outline, height: 2.18, sort: 3 },
    { name: "North Gallery", slug: "north-gallery", outline: rectOutline(8, 4), height: 3, sort: 4 },
    { name: "South Gallery", slug: "south-gallery", outline: rectOutline(8, 4), height: 3, sort: 5 },
  ] as const;

  const insertedSpaces = await db.insert(spaces).values(
    spaceData.map((s) => {
      const outline = [...s.outline];
      const bbox = polygonBoundingBox(outline);
      return {
        venueId: venue.id,
        name: s.name,
        slug: s.slug,
        widthM: String(bbox.widthM),
        lengthM: String(bbox.lengthM),
        heightM: String(s.height),
        floorPlanOutline: outline,
        sortOrder: s.sort,
      };
    }),
  ).returning();

  for (const s of insertedSpaces) {
    console.log(`  Space: ${s.name} (${s.id})`);
  }

  // --- 3. Asset definitions — reuse matching migration-registered identities
  // and insert only missing catalogue rows. Incompatible existing metadata
  // aborts registration; all canonical rows are returned for accessory lookup.
  const insertedAssets = await seedCanonicalAssets(db);

  for (const a of insertedAssets) {
    console.log(`  Asset: ${a.name} (${a.id})`);
  }

  // --- 3b. Asset accessories (hallkeeper setup rules) ---
  // Convert ACCESSORY_RULES (static lookup keyed by asset name) into DB
  // rows keyed by the parent asset's UUID. The name→UUID mapping comes
  // from the registered assets. Accessories for assets not in the
  // seed (future admin-created items) are silently skipped.
  const assetIdByName = new Map<string, string>();
  for (const a of insertedAssets) {
    assetIdByName.set(a.name, a.id);
  }

  const accessoryRows: {
    parentAssetId: string;
    name: string;
    category: string;
    quantityPerParent: number;
    phase: string;
    afterDepth: number;
  }[] = [];

  for (const [assetName, rules] of Object.entries(ACCESSORY_RULES)) {
    const parentId = assetIdByName.get(assetName);
    if (parentId === undefined) continue; // asset not in this seed run
    for (const rule of rules) {
      accessoryRows.push({
        parentAssetId: parentId,
        name: rule.name,
        category: rule.category,
        quantityPerParent: rule.quantityPerParent,
        phase: rule.phase,
        afterDepth: rule.afterDepth,
      });
    }
  }

  // A second run never gets here (seed() looks first). The seed still clears
  // its own pieces' rules before it writes them: a migration may have
  // registered those pieces already, and no unique key on (parent, name,
  // depth) would refuse a second copy of a rule.
  const seededParentIds = insertedAssets.map((asset) => asset.id);
  if (seededParentIds.length > 0) {
    await db.delete(assetAccessories).where(inArray(assetAccessories.parentAssetId, seededParentIds));
  }
  if (accessoryRows.length > 0) {
    await db.insert(assetAccessories).values(accessoryRows);
  }
  console.log(`  Accessories: ${String(accessoryRows.length)} rules created`);

  // --- 4. Users (Clerk manages auth — these are local profile records) ---
  // clerkId is null until real Clerk users are created and linked via webhook
  const insertedUsers = await db.insert(users).values([
    {
      clerkId: "clerk_seed_admin",
      email: "admin@example.test",
      name: "Admin User",
      role: "admin",
      venueId: venue.id,
    },
    {
      clerkId: "clerk_seed_hallkeeper",
      email: "elaine@example.test",
      name: "Elaine MacGregor",
      role: "hallkeeper",
      venueId: venue.id,
    },
    // Live-e2e coordinators (Diary Slice 4, T-518). clerkId stays NULL so the
    // first real Clerk sign-in with the email links through the seed-user
    // branch of getUserByClerkId — a non-null placeholder would be rejected
    // as a Clerk-ID mismatch. `+clerk_test` addresses are Clerk dev-instance
    // test users: OTP 424242, no real mail ever sent.
    {
      clerkId: null,
      email: "fiona.coordinator+clerk_test@example.com",
      name: "Fiona Coordinator",
      role: "staff",
      venueId: venue.id,
    },
    {
      clerkId: null,
      email: "graham.coordinator+clerk_test@example.com",
      name: "Graham Coordinator",
      role: "staff",
      venueId: venue.id,
    },
    // The living timetable's three identities (goal 19 S4, T-651): the
    // office, a hallkeeper and a client, for the three-identities live e2e.
    // Same Clerk test-user mechanics as the coordinators above; the client
    // holds no venue and reaches an event only through a linked plan.
    {
      clerkId: null,
      email: "office+clerk_test@example.com",
      name: "Isla Office",
      role: "admin",
      venueId: venue.id,
    },
    {
      clerkId: null,
      email: "hallkeeper+clerk_test@example.com",
      name: "Callum Hallkeeper",
      role: "hallkeeper",
      venueId: venue.id,
    },
    {
      clerkId: null,
      email: "client+clerk_test@example.com",
      name: "Morag Client",
      role: "client",
      venueId: null,
    },
  ]).returning();

  for (const u of insertedUsers) {
    console.log(`  User: ${u.email} (${u.role})`);
  }

  // --- 5. Pricing rules (from official Trades Hall price sheet) ---
  // Each room has three time slots: half day, full day, evening event. A
  // slot's window is stored on the rule (applies_from / applies_until, 0089),
  // so an estimate pays the slot that holds it rather than every slot at
  // once; the half day is two rules, one per window, as the sheet states two.
  // Amounts are in GBP. Notes are encoded in the rule name.
  //
  // Source: Trades Hall Glasgow Room Hire PDF (March 2025)
  //   Half day:  09:00–13:00 or 14:00–18:00
  //   Full day:  09:00–17:30
  //   Evening:   19:00–00:30

  // Build a space-name → id lookup from the just-inserted rows
  const spaceIdByName = new Map<string, string>();
  for (const s of insertedSpaces) {
    spaceIdByName.set(s.name, s.id);
  }

  interface SeedSlot {
    readonly label: string;
    readonly appliesFrom: string;
    readonly appliesUntil: string;
  }
  const SLOTS: Record<"halfMorning" | "halfAfternoon" | "fullDay" | "evening", SeedSlot> = {
    halfMorning: { label: "Half Day (09:00–13:00)", appliesFrom: "09:00", appliesUntil: "13:00" },
    halfAfternoon: { label: "Half Day (14:00–18:00)", appliesFrom: "14:00", appliesUntil: "18:00" },
    fullDay: { label: "Full Day (09:00–17:30)", appliesFrom: "09:00", appliesUntil: "17:30" },
    evening: { label: "Evening Event (19:00–00:30)", appliesFrom: "19:00", appliesUntil: "00:30" },
  };

  const pricingData: {
    readonly space: string;
    readonly halfDay: number;
    readonly fullDay: number;
    readonly evening: number;
    readonly note: string | null;
    readonly eveningNote?: string | null;
  }[] = [
    { space: "Grand Hall", halfDay: 550, fullDay: 900, evening: 1500, note: null, eveningNote: "Includes Saloon" },
    { space: "Saloon", halfDay: 350, fullDay: 450, evening: 500, note: "Free with Grand Hall booking", eveningNote: null },
    { space: "Reception Room", halfDay: 300, fullDay: 400, evening: 500, note: null },
    { space: "Robert Adam Room", halfDay: 450, fullDay: 550, evening: 650, note: null },
    { space: "North Gallery", halfDay: 130, fullDay: 250, evening: 250, note: "Only if venue already open" },
    { space: "South Gallery", halfDay: 130, fullDay: 250, evening: 250, note: "Only if venue already open" },
  ];

  interface SeedRule {
    readonly venueId: string;
    readonly spaceId: string | null;
    readonly name: string;
    readonly type: string;
    readonly amount: string;
    readonly currency: string;
    readonly isActive: boolean;
    readonly appliesFrom: string | null;
    readonly appliesUntil: string | null;
  }

  const ruleValues: SeedRule[] = [];
  for (const room of pricingData) {
    const spaceId = spaceIdByName.get(room.space);
    if (spaceId === undefined) throw new Error(`Space not found: ${room.space}`);
    const eveningNote = room.eveningNote === undefined ? room.note : room.eveningNote;
    const entries: readonly { readonly slot: SeedSlot; readonly amount: number; readonly note: string | null }[] = [
      { slot: SLOTS.halfMorning, amount: room.halfDay, note: room.note },
      { slot: SLOTS.halfAfternoon, amount: room.halfDay, note: room.note },
      { slot: SLOTS.fullDay, amount: room.fullDay, note: room.note },
      { slot: SLOTS.evening, amount: room.evening, note: eveningNote },
    ];
    for (const entry of entries) {
      ruleValues.push({
        venueId: venue.id,
        spaceId,
        name: entry.note !== null
          ? `${room.space} — ${entry.slot.label} (${entry.note})`
          : `${room.space} — ${entry.slot.label}`,
        type: "flat_rate",
        amount: String(entry.amount),
        currency: "GBP",
        isActive: true,
        appliesFrom: entry.slot.appliesFrom,
        appliesUntil: entry.slot.appliesUntil,
      });
    }
  }

  // Add venue-wide exclusive hire rule (spaceId: null = applies to whole venue)
  ruleValues.push({
    venueId: venue.id,
    spaceId: null,
    name: "Exclusive Use of Full Venue",
    type: "flat_rate",
    amount: "2500",
    currency: "GBP",
    // Off for now (Blake, 16 October 2026): venue-wide reads as every room to
    // the engine, so it stacked £2,500 onto each room's estimate. Kept so a
    // proper whole-venue rule can take its place.
    isActive: false,
    appliesFrom: null,
    appliesUntil: null,
  });

  const insertedRules = await db.insert(pricingRules).values(ruleValues).returning();
  console.log(`  Pricing rules: ${String(insertedRules.length)} created`);
  console.log("    Note: Breakout rooms get 10% discount on additional room charge");

  // --- 6. Diary seed (T-492; Canon §12 P0) ---
  // A believable week of mixed commitments across all six rooms, several per
  // room per day: inks (never overlapping in one space — the exclusion
  // constraint enforces it), ranked hold ladders incl. a joint first pair,
  // a non-blocking prospect, an internal block, and one linked event whose
  // room-scoped phases form an Occupancy Footprint. Two ink gaps are
  // deliberately shorter than the applicable turnaround rule so the calendar
  // shows real, honest warnings out of the box.
  //
  // Times: the week of `monday`, expressed as Europe/London wall clock (summer
  // or winter time, whichever each day has) and stored as UTC instants. Day 0
  // is the Monday, and the holds' decision dates lie before it. The week is
  // that of Mon 14 Sep 2026, which the live browser tests read by its date,
  // unless SEED_WEEK_OF names another, for example SEED_WEEK_OF=2027-01-11; a
  // Monday at least five weeks ahead leaves every decision date still to come.
  const weekLabel = `week of ${monday}`;
  const at = seedClock(monday);

  const adminUser = insertedUsers.find((u) => u.role === "admin");
  if (adminUser === undefined) throw new Error("Diary seed requires the admin user");

  const requireSpace = (name: string): string => {
    const id = spaceIdByName.get(name);
    if (id === undefined) throw new Error(`Space not found: ${name}`);
    return id;
  };

  const grandHall = requireSpace("Grand Hall");
  const saloon = requireSpace("Saloon");
  const receptionRoom = requireSpace("Reception Room");
  const robertAdam = requireSpace("Robert Adam Room");
  const northGallery = requireSpace("North Gallery");
  const southGallery = requireSpace("South Gallery");

  const insertedTurnarounds = await db.insert(turnaroundRules).values([
    { venueId: venue.id, spaceId: null, eventType: null, name: "House default turnaround", minutes: 90 },
    { venueId: venue.id, spaceId: grandHall, eventType: null, name: "Grand Hall reset", minutes: 120 },
    { venueId: venue.id, spaceId: grandHall, eventType: "wedding", name: "Grand Hall wedding reset", minutes: 180 },
    { venueId: venue.id, spaceId: northGallery, eventType: null, name: "Gallery light reset", minutes: 30 },
    { venueId: venue.id, spaceId: southGallery, eventType: null, name: "Gallery light reset", minutes: 30 },
  ]).returning();
  console.log(`  Turnaround rules: ${String(insertedTurnarounds.length)} created`);

  // One linked event with a room-scoped footprint (Canon §2.3): the Saturday
  // wedding occupies the Grand Hall as setup → live → teardown phases inside
  // its ink booking window.
  const [weddingEvent] = await db.insert(events).values({
    venueId: venue.id,
    createdBy: adminUser.id,
    name: "Mackenzie–Ross wedding",
    eventType: "wedding",
    status: "in_planning",
    startsAt: at(5, 13, 0),
    endsAt: at(6, 0, 30),
    guestCount: 120,
    clientName: "Mackenzie & Ross",
    headcountGuaranteed: 110,
    headcountExpected: 120,
    headcountSetFor: 126,
    fixtureSource: FIXTURE_SOURCE,
  }).returning();
  if (weddingEvent === undefined) throw new Error("Failed to seed the wedding event");

  await db.insert(eventPhases).values([
    {
      eventId: weddingEvent.id,
      spaceId: grandHall,
      templateKey: null,
      name: "Setup",
      sortOrder: 0,
      startsAt: at(5, 9, 0),
      durationMinutes: 240,
    },
    {
      eventId: weddingEvent.id,
      spaceId: grandHall,
      templateKey: null,
      name: "Ceremony & reception",
      sortOrder: 1,
      startsAt: at(5, 13, 0),
      durationMinutes: 690,
    },
    {
      eventId: weddingEvent.id,
      spaceId: grandHall,
      templateKey: null,
      name: "Teardown",
      sortOrder: 2,
      startsAt: at(6, 0, 30),
      // To the end of the hall's booking, also in a week when the clocks change.
      durationMinutes: (at(6, 2, 0).getTime() - at(6, 0, 30).getTime()) / 60_000,
    },
  ]);
  console.log(`  Event footprint: ${weddingEvent.name} (3 Grand Hall phases)`);

  // Hold hygiene (Canon §3): every hold carries a decision date, an owner,
  // and a dated next action — the seed obeys the same law the API enforces.
  const hygiene = (decisionAt: Date, nextAction: string): {
    decisionAt: Date;
    ownerUserId: string;
    nextAction: string;
    nextActionDueAt: Date;
  } => ({
    decisionAt,
    ownerUserId: adminUser.id,
    nextAction,
    nextActionDueAt: new Date(decisionAt.getTime() - 7 * 24 * 60 * 60 * 1000),
  });

  const diaryWeek: (typeof bookings.$inferInsert)[] = [
    // --- Grand Hall ---------------------------------------------------------
    {
      venueId: venue.id, spaceId: grandHall, kind: "ink", title: "Chamber of Commerce conference",
      eventType: "conference", startsAt: at(0, 9, 0), endsAt: at(0, 17, 0), createdBy: adminUser.id, fixtureSource: FIXTURE_SOURCE,
    },
    {
      // 90-minute gap after the conference vs the 120-minute Grand Hall reset
      // rule → an honest turnaround warning in the seeded calendar.
      venueId: venue.id, spaceId: grandHall, kind: "ink", title: "Charity ceilidh",
      eventType: "ceilidh", startsAt: at(0, 18, 30), endsAt: at(0, 23, 30), createdBy: adminUser.id, fixtureSource: FIXTURE_SOURCE,
    },
    {
      venueId: venue.id, spaceId: grandHall, kind: "prospect", title: "Design fair enquiry",
      eventType: "exhibition", startsAt: at(1, 10, 0), endsAt: at(1, 16, 0), createdBy: adminUser.id, fixtureSource: FIXTURE_SOURCE,
    },
    {
      venueId: venue.id, spaceId: grandHall, kind: "hold", rank: 1, title: "MacLeod wedding",
      eventType: "wedding", startsAt: at(4, 17, 0), endsAt: at(4, 23, 30), createdBy: adminUser.id, fixtureSource: FIXTURE_SOURCE,
      ...hygiene(at(-24, 13), "Call Fiona MacLeod about the decision date."),
    },
    {
      venueId: venue.id, spaceId: grandHall, kind: "hold", rank: 2, title: "Robertson ceilidh",
      eventType: "ceilidh", startsAt: at(4, 18, 0), endsAt: at(4, 23, 0), createdBy: adminUser.id, fixtureSource: FIXTURE_SOURCE,
      ...hygiene(at(-17, 13), "Confirm band availability with the Robertsons."),
    },
    {
      venueId: venue.id, spaceId: grandHall, eventId: weddingEvent.id, kind: "ink",
      title: "Mackenzie–Ross wedding", eventType: "wedding",
      startsAt: at(5, 9, 0), endsAt: at(6, 2, 0), createdBy: adminUser.id, fixtureSource: FIXTURE_SOURCE,
    },
    {
      venueId: venue.id, spaceId: grandHall, kind: "hold", rank: 1, jointFlag: true,
      title: "Kerr wedding", eventType: "wedding",
      startsAt: at(6, 14, 0), endsAt: at(6, 23, 0), createdBy: adminUser.id, fixtureSource: FIXTURE_SOURCE,
      ...hygiene(at(-31, 13), "Offer the Kerrs first-to-confirm terms."),
    },
    {
      venueId: venue.id, spaceId: grandHall, kind: "hold", rank: 1, jointFlag: true,
      title: "Nairn wedding", eventType: "wedding",
      startsAt: at(6, 14, 0), endsAt: at(6, 23, 0), createdBy: adminUser.id, fixtureSource: FIXTURE_SOURCE,
      ...hygiene(at(-31, 13), "Offer the Nairns first-to-confirm terms."),
    },
    // --- Saloon --------------------------------------------------------------
    {
      venueId: venue.id, spaceId: saloon, kind: "ink", title: "Conference drinks reception",
      eventType: "reception", startsAt: at(0, 17, 30), endsAt: at(0, 19, 30), createdBy: adminUser.id, fixtureSource: FIXTURE_SOURCE,
    },
    {
      venueId: venue.id, spaceId: saloon, kind: "internal_block", title: "Floor maintenance",
      startsAt: at(2, 8, 0), endsAt: at(2, 12, 0), createdBy: adminUser.id, fixtureSource: FIXTURE_SOURCE,
    },
    {
      venueId: venue.id, spaceId: saloon, kind: "hold", rank: 1, title: "Sinclair anniversary",
      eventType: "dinner", startsAt: at(3, 18, 0), endsAt: at(3, 23, 0), createdBy: adminUser.id, fixtureSource: FIXTURE_SOURCE,
      ...hygiene(at(-13, 13), "Send the Sinclairs the dinner menu options."),
    },
    // --- Reception Room ------------------------------------------------------
    {
      venueId: venue.id, spaceId: receptionRoom, kind: "ink", title: "Board strategy morning",
      eventType: "meeting", startsAt: at(1, 8, 0), endsAt: at(1, 12, 0), createdBy: adminUser.id, fixtureSource: FIXTURE_SOURCE,
    },
    {
      // 30-minute gap vs the 90-minute house default → turnaround warning.
      venueId: venue.id, spaceId: receptionRoom, kind: "ink", title: "Alumni dinner",
      eventType: "dinner", startsAt: at(1, 12, 30), endsAt: at(1, 17, 0), createdBy: adminUser.id, fixtureSource: FIXTURE_SOURCE,
    },
    {
      venueId: venue.id, spaceId: receptionRoom, kind: "hold", rank: 1, title: "Wedding breakfast option",
      eventType: "wedding", startsAt: at(5, 10, 0), endsAt: at(5, 16, 0), createdBy: adminUser.id, fixtureSource: FIXTURE_SOURCE,
      ...hygiene(at(-20, 13), "Check whether the couple wants the smaller room."),
    },
    // --- Robert Adam Room ----------------------------------------------------
    {
      venueId: venue.id, spaceId: robertAdam, kind: "ink", title: "Trustees meeting",
      eventType: "meeting", startsAt: at(2, 9, 0), endsAt: at(2, 11, 0), createdBy: adminUser.id, fixtureSource: FIXTURE_SOURCE,
    },
    {
      venueId: venue.id, spaceId: robertAdam, kind: "hold", rank: 1, title: "Portrait workshop",
      eventType: "workshop", startsAt: at(2, 10, 0), endsAt: at(2, 13, 0), createdBy: adminUser.id, fixtureSource: FIXTURE_SOURCE,
      ...hygiene(at(-10, 13), "Confirm easel count with the tutor."),
    },
    {
      venueId: venue.id, spaceId: robertAdam, kind: "prospect", title: "Podcast recording enquiry",
      startsAt: at(2, 10, 30), endsAt: at(2, 12, 30), createdBy: adminUser.id, fixtureSource: FIXTURE_SOURCE,
    },
    {
      venueId: venue.id, spaceId: robertAdam, kind: "ink", title: "Whisky tasting",
      eventType: "tasting", startsAt: at(4, 19, 0), endsAt: at(4, 22, 0), createdBy: adminUser.id, fixtureSource: FIXTURE_SOURCE,
    },
    // --- Galleries -----------------------------------------------------------
    {
      venueId: venue.id, spaceId: northGallery, kind: "ink", title: "Craft exhibition install",
      eventType: "exhibition", startsAt: at(2, 9, 0), endsAt: at(2, 17, 0), createdBy: adminUser.id, fixtureSource: FIXTURE_SOURCE,
    },
    {
      venueId: venue.id, spaceId: northGallery, kind: "ink", title: "Craft exhibition",
      eventType: "exhibition", startsAt: at(3, 9, 0), endsAt: at(5, 8, 0), createdBy: adminUser.id, fixtureSource: FIXTURE_SOURCE,
    },
    {
      venueId: venue.id, spaceId: southGallery, kind: "hold", rank: 1, title: "Photography backdrop",
      eventType: "photography", startsAt: at(1, 9, 0), endsAt: at(1, 13, 0), createdBy: adminUser.id, fixtureSource: FIXTURE_SOURCE,
      ...hygiene(at(-15, 13), "Ask the photographer for the shot list."),
    },
    {
      venueId: venue.id, spaceId: southGallery, kind: "ink", title: "Wedding photography overflow",
      eventType: "wedding", startsAt: at(5, 12, 0), endsAt: at(5, 23, 0), createdBy: adminUser.id, fixtureSource: FIXTURE_SOURCE,
    },
  ];

  // The bind (migration 0090): every hold and ink is written with its event,
  // made the way the API makes one and marked as the seed's like the booking,
  // in one transaction; then each event takes the status its bookings give
  // it (services/event-binding.ts). Keep this the seed's last write: the
  // integration suite's gate takes these bookings as the sign that the whole
  // seed ran (scripts/run-integration-postgres-tests.ts, seedPlan).
  const insertedBookings = await insertBoundBookings(db, diaryWeek);
  console.log(`  Diary bookings: ${String(insertedBookings.length)} created (${weekLabel}), each hold and confirmed booking with its event`);
}

seed().catch((err: unknown) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
