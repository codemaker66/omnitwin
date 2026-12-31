import { describe, it, expect } from "vitest";
import {
  HallkeeperSheetV2Schema, crowdedTradesHallDay, emptyDietarySummary, emptyEventInstructions, sheetTimes, type HallkeeperSheetV2,
} from "@omnitwin/types";
import {
  ApprovedSnapshotUnavailableError,
  bookingForSheet,
  bookingTiming,
  buildSheetApproval,
  deriveSheetTiming,
  doorsTiming,
  resolveApprovedSnapshotPayload,
  resolveGangwayReview,
  resolveInstructions,
  parseStoredSnapshotPayload,
  type SheetRoomPhaseRow,
} from "../../services/hallkeeper-sheet-v2-data.js";

/** One pinch under the guidance, decided, as the planner stores it (QoL E-03). */
const DECIDED_PINCH = {
  id: "gangway:zMin:group-1+wall:zMin",
  widthM: 0.95,
  guidance: { thresholdM: 1.1, source: "Scottish Government, Practical fire safety guidance for existing non-residential premises, ch. 7" },
  gangway: "the window wall",
  location: { kind: "segment", from: { x: -1, z: -5.25 }, to: { x: 1, z: -5.25 } },
  pieceIds: ["p-1"],
  sides: ["the window wall", "Table 4's chairs"],
  status: "approved",
  reviewer: "Hallkeeper",
  decidedAt: "2026-10-26T09:00:00.000Z",
} as const;

describe("resolveGangwayReview", () => {
  it("carries the layout's list onto the sheet as it was measured: a state that is written in the layout decides nothing", () => {
    const { status: _status, reviewer: _reviewer, decidedAt: _decidedAt, ...measured } = DECIDED_PINCH;
    expect(resolveGangwayReview({ instructions: {}, gangwayReview: { items: [{ ...DECIDED_PINCH, decisionNote: "Fine by us" }] } }))
      .toEqual({ items: [{ ...measured, status: "open" }] });
  });

  it("keeps the list of a layout that was measured and has no tight gangway", () => {
    expect(resolveGangwayReview({ gangwayReview: { items: [] } })).toEqual({ items: [] });
  });

  it("is null for a layout with no list, or one that does not read as one", () => {
    expect(resolveGangwayReview(null)).toBeNull();
    expect(resolveGangwayReview({ instructions: {} })).toBeNull();
    expect(resolveGangwayReview({ gangwayReview: { items: [{ ...DECIDED_PINCH, status: "maybe" }] } })).toBeNull();
  });
});
import { LEGACY_RENDER_COORDINATE_SPACE, REAL_METRE_COORDINATE_SPACE } from "../../db/coordinate-space.js";

// ---------------------------------------------------------------------------
// parseStoredSnapshotPayload — pure unit tests
//
// The function parses the `configuration_sheet_snapshots.payload` jsonb
// column into a validated `HallkeeperSheetV2`. Because the payload is
// persisted, schema drift across releases is a real concern:
//
//   - Pre-Phase-4c snapshots lack the required `approval` field.
//     The parser backfills `approval: null` before validation so
//     older rows remain readable.
//   - A corrupt or manually-patched row should return null so the
//     caller rejects unavailable approved evidence instead of using live data.
//
// These tests pin both corners directly, without needing a DB fixture.
// ---------------------------------------------------------------------------

const VALID_PAYLOAD: Record<string, unknown> = {
  config: {
    id: "00000000-0000-4000-8000-000000000001",
    name: "Anderson Wedding Reception",
    guestCount: 120,
    layoutStyle: "dinner-rounds",
  },
  venue: { name: "Trades Hall Glasgow", address: "85 Glassford St", logoUrl: null, timezone: "Europe/London" },
  space: { name: "Grand Hall", widthM: 21, lengthM: 10.5, heightM: 7 },
  timing: null,
  instructions: null,
  phases: [],
  totals: { entries: [], totalRows: 0, totalItems: 0 },
  diagramUrl: null,
  webViewUrl: "https://example.com/hallkeeper/abc",
  generatedAt: "2026-04-15T10:00:00.000Z",
  approval: null,
};

// ---------------------------------------------------------------------------
// resolveInstructions: what a layout holds under its Event details, as its
// sheet carries it (T-1016). Until T-993 a person's erasure could leave one
// field that no longer reads: an address with its middle gone, or a text a
// letter past its limit. The page reads the whole sheet by one schema, so that
// one field took the sheet away, and the snapshot of a submission with it.
// ---------------------------------------------------------------------------

describe("resolveInstructions", () => {
  const ALLERGIES = "Table 5, seat 4: severe shellfish allergy.";
  const held = {
    ...emptyEventInstructions(),
    specialInstructions: "The cake arrives at two.",
    dayOfContact: { name: "Anna Reid", role: "Planner", phone: "0141 496 0000", email: "anna@example.test" },
    phaseDeadlines: [{ phase: "final" as const, deadline: "2026-10-03T17:00:00.000Z", reason: "The band sets up." }],
    dietary: { ...emptyDietarySummary(), otherAllergies: ALLERGIES },
  };
  /** The sheet as the page asks for it, with these details on it; a refusal is the page's error screen. */
  const onTheSheet = (instructions: unknown): HallkeeperSheetV2["instructions"] =>
    HallkeeperSheetV2Schema.parse({ ...VALID_PAYLOAD, instructions: resolveInstructions({ instructions }) }).instructions;

  it("carries details that read as they are stored, and none where there are none", () => {
    expect(onTheSheet(held)).toEqual(held);
    for (const metadata of [null, {}, { instructions: null }, { instructions: emptyEventInstructions() }, { instructions: "a text" }]) {
      expect(resolveInstructions(metadata)).toBeNull();
    }
  });

  it("leaves out an address that no longer reads, and carries everything else", () => {
    const { dayOfContact } = held;
    expect(onTheSheet({ ...held, dayOfContact: { ...dayOfContact, email: "anna.Erased" } }))
      .toEqual({ ...held, dayOfContact: { ...dayOfContact, email: "" } });
  });

  it.each([
    { field: "the special instructions", most: 4000, stored: (text: string) => ({ ...held, specialInstructions: text }), read: (sheet: HallkeeperSheetV2["instructions"]) => sheet?.specialInstructions },
    { field: "the allergy note", most: 1000, stored: (text: string) => ({ ...held, dietary: { ...held.dietary, otherAllergies: text } }), read: (sheet: HallkeeperSheetV2["instructions"]) => sheet?.dietary?.otherAllergies },
  ])("carries as much of $field as fits when it is past its limit, and says that it is cut off", ({ most, stored, read }) => {
    const text = `${ALLERGIES} ${"Seat her by the door. ".repeat(300)}`.slice(0, most + 1);
    const sheet = onTheSheet(stored(text));
    const shown = read(sheet) ?? "";
    expect(shown.startsWith(ALLERGIES)).toBe(true);
    expect(shown).toMatch(/\u2026 \[cut off here, ask the planner\]$/u);
    expect(text.startsWith(shown.slice(0, shown.indexOf("\u2026")))).toBe(true);
    // The words take the place of no more than they need.
    expect(shown.length).toBeGreaterThan(most - 4);
    expect(sheet?.dayOfContact).toEqual(held.dayOfContact);
  });

  it("keeps the room's Ready by when a deadline's reason is past its limit, or its time carries a UTC offset", () => {
    const sheet = onTheSheet({ ...held, phaseDeadlines: [{ phase: "final", deadline: "2026-10-03T18:00:00+01:00", reason: "x".repeat(201) }] });
    expect(sheet?.phaseDeadlines).toEqual([{ phase: "final", deadline: "2026-10-03T17:00:00.000Z", reason: `${"x".repeat(199)}\u2026` }]);
  });
});

describe("parseStoredSnapshotPayload", () => {
  it("returns the parsed payload for a valid input", () => {
    const result = parseStoredSnapshotPayload(VALID_PAYLOAD);
    expect(result).not.toBeNull();
    expect(result?.config.name).toBe("Anderson Wedding Reception");
    expect(result?.approval).toBeNull();
  });

  it("backfills `approval: null` when the field is missing (pre-4c snapshot)", () => {
    const pre4c = { ...VALID_PAYLOAD };
    delete pre4c["approval"];
    const result = parseStoredSnapshotPayload(pre4c);
    expect(result).not.toBeNull();
    expect(result?.approval).toBeNull();
  });

  it("preserves a populated approval block", () => {
    const approved = {
      ...VALID_PAYLOAD,
      approval: {
        version: 3,
        approvedAt: "2026-04-17T14:30:00.000Z",
        approverName: "Catherine Tait",
      },
    };
    const result = parseStoredSnapshotPayload(approved);
    expect(result?.approval?.version).toBe(3);
    expect(result?.approval?.approverName).toBe("Catherine Tait");
  });

  it("normalizes legacy frozen positions without mutating the stored payload", () => {
    const legacy = {
      ...VALID_PAYLOAD,
      phases: [{
        phase: "furniture",
        zones: [{
          zone: "North wall",
          rows: [{
            key: "furniture|North wall|Table|0",
            name: "Table",
            category: "table",
            qty: 1,
            afterDepth: 0,
            isAccessory: false,
            notes: "",
            positions: [{
              objectId: "00000000-0000-4000-8000-000000000001",
              x: 12,
              z: -8,
              rotationY: 0.5,
            }],
          }],
        }],
      }],
    };

    const result = parseStoredSnapshotPayload(legacy, LEGACY_RENDER_COORDINATE_SPACE);
    const position = result?.phases[0]?.zones[0]?.rows[0]?.positions[0];
    expect(position).toMatchObject({ x: 6, z: -4, rotationY: 0.5 });
    expect(
      (legacy.phases[0]?.zones[0]?.rows[0]?.positions[0] as { x: number }).x,
    ).toBe(12);
  });

  it("returns null for a null input (malformed jsonb read)", () => {
    expect(parseStoredSnapshotPayload(null)).toBeNull();
  });

  it("returns null for a non-object input", () => {
    expect(parseStoredSnapshotPayload("not-a-payload")).toBeNull();
    expect(parseStoredSnapshotPayload(42)).toBeNull();
    expect(parseStoredSnapshotPayload(true)).toBeNull();
    expect(parseStoredSnapshotPayload([1, 2, 3])).toBeNull();
  });

  it("returns null when a required field has the wrong type (schema drift)", () => {
    const garbage = { ...VALID_PAYLOAD, phases: "not-an-array" };
    expect(parseStoredSnapshotPayload(garbage)).toBeNull();
  });

  it("returns null when the approval block is structurally invalid", () => {
    const badApproval = {
      ...VALID_PAYLOAD,
      approval: {
        version: 0, // violates min(1)
        approvedAt: "2026-04-17T14:30:00.000Z",
        approverName: "Catherine Tait",
      },
    };
    expect(parseStoredSnapshotPayload(badApproval)).toBeNull();
  });

  it("returns null when approvedAt is not a valid ISO-8601 string", () => {
    const badDate = {
      ...VALID_PAYLOAD,
      approval: {
        version: 1,
        approvedAt: "yesterday afternoon",
        approverName: "Catherine Tait",
      },
    };
    expect(parseStoredSnapshotPayload(badDate)).toBeNull();
  });

  it("returns null when approverName is empty (sheet-approval invariant)", () => {
    const emptyName = {
      ...VALID_PAYLOAD,
      approval: {
        version: 1,
        approvedAt: "2026-04-17T14:30:00.000Z",
        approverName: "",
      },
    };
    expect(parseStoredSnapshotPayload(emptyName)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// buildSheetApproval — pure unit tests for the snap+approver → SheetApproval
// step.
//
// Pinned legacy-stamp construction cases:
//   - approver row exists with displayName → uses displayName
//   - approver row exists WITHOUT displayName → falls back to name
//     (users.name is NOT NULL in schema, so name always resolves)
//   - approver row is unavailable (null) → returns null; the frozen resolver
//     retains an existing stamp or labels the historical identity unavailable
//   - approvedAt (Date) is serialized to ISO-8601 string
// ---------------------------------------------------------------------------

describe("buildSheetApproval", () => {
  const snap = {
    version: 3,
    approvedAt: new Date("2026-04-17T14:30:00.000Z"),
  };

  it("uses displayName when set", () => {
    const approval = buildSheetApproval(snap, {
      name: "catherine.tait@example.com",
      displayName: "Catherine Tait",
    });
    expect(approval).toEqual({
      version: 3,
      approvedAt: "2026-04-17T14:30:00.000Z",
      approverName: "Catherine Tait",
    });
  });

  it("falls back to `name` when displayName is null", () => {
    const approval = buildSheetApproval(snap, {
      name: "Catherine Tait",
      displayName: null,
    });
    expect(approval?.approverName).toBe("Catherine Tait");
  });

  it("returns null when the legacy approver row is unavailable", () => {
    expect(buildSheetApproval(snap, null)).toBeNull();
  });

  it("serialises approvedAt to ISO-8601", () => {
    const approval = buildSheetApproval(
      { version: 1, approvedAt: new Date("2026-06-15T09:05:30.123Z") },
      { name: "Staff User", displayName: null },
    );
    expect(approval?.approvedAt).toBe("2026-06-15T09:05:30.123Z");
  });

  it("passes the version straight through (no off-by-one drift)", () => {
    const approval = buildSheetApproval(
      { version: 42, approvedAt: new Date("2026-04-17T14:30:00.000Z") },
      { name: "Staff User", displayName: null },
    );
    expect(approval?.version).toBe(42);
  });
});


describe("resolveApprovedSnapshotPayload", () => {
  const configId = "00000000-0000-4000-8000-000000000001";
  const stamp = { version: 3, approvedAt: "2026-04-17T14:30:00.000Z", approverName: "Catherine Tait" };
  const snapshot = {
    payload: { ...VALID_PAYLOAD, approval: stamp },
    coordinateSpace: REAL_METRE_COORDINATE_SPACE,
    version: stamp.version,
    approvedAt: new Date(stamp.approvedAt),
    approver: null,
  } as const;

  // Current PostgreSQL FK/check constraints prevent deleting an approver or
  // clearing approvedBy on an approved row. These tests qualify only defensive
  // reads of older/imported evidence, not a supported account-deletion workflow.
  it("preserves a matching saved stamp even when its account cannot be resolved", () => {
    expect(resolveApprovedSnapshotPayload(configId, snapshot).approval).toEqual(stamp);
  });

  it.each(["missing", "null"])("keeps legacy %s-stamp content with an explicit unavailable historical identity", field => {
    const payload: Record<string, unknown> = { ...VALID_PAYLOAD };
    if (field === "missing") delete payload["approval"];
    const result = resolveApprovedSnapshotPayload(configId, { ...snapshot, payload });
    expect(result.config).toEqual(VALID_PAYLOAD["config"]);
    expect(result.approval).toEqual({ ...stamp, approverName: "Historical approver unavailable" });
    expect(payload["approval"]).toBe(field === "missing" ? undefined : null);
  });

  it("rejects missing evidence and an unapproved row", () => {
    expect(() => resolveApprovedSnapshotPayload(configId, null)).toThrow(ApprovedSnapshotUnavailableError);
    expect(() => resolveApprovedSnapshotPayload(configId, { ...snapshot, approvedAt: null }))
      .toThrow(ApprovedSnapshotUnavailableError);
  });
});

// ---------------------------------------------------------------------------
// deriveSheetTiming — the sheet's clock (Ship Friday gate line 20)
//
// The old rule took an enquiry's preferredDate and asserted an 18:00 UTC
// start with a 16:30 "setup by". That number agreed with nothing on the
// timetable: a 14:00 booking printed "Setup by 16:30", which is an hour a
// hallkeeper could actually set a room to, and be wrong. Times now come from
// the Diary booking that holds the room, or they do not come at all.
// ---------------------------------------------------------------------------

describe("deriveSheetTiming", () => {
  const BOOKED = new Date("2026-09-18T13:00:00.000Z");

  it("takes the event start from the booking, not from a default hour", () => {
    const timing = deriveSheetTiming(BOOKED, null, 90);
    expect(timing?.eventStart).toBe("2026-09-18T13:00:00.000Z");
    expect(timing?.eventStart.slice(11, 16)).not.toBe("18:00");
  });

  it("derives setupBy from the venue's turnaround rule", () => {
    const timing = deriveSheetTiming(BOOKED, null, 120);
    expect(timing?.setupBy).toBe("2026-09-18T11:00:00.000Z");
    expect(timing?.bufferMinutes).toBe(120);
  });

  it("says the set-up time is not set when the venue records no turnaround rule", () => {
    // The old code answered 90 minutes here. A constant and a derived value
    // look identical on a printed sheet, which is what made it dangerous.
    const timing = deriveSheetTiming(BOOKED, null, null);
    expect(timing).not.toBeNull();
    expect(timing?.eventStart).toBe("2026-09-18T13:00:00.000Z");
    expect(timing?.setupBy).toBeNull();
    expect(timing?.bufferMinutes).toBeNull();
  });

  it("prefers the earliest scheduled phase in the room over the rule", () => {
    const timing = deriveSheetTiming(BOOKED, new Date("2026-09-18T09:00:00.000Z"), 90);
    expect(timing?.setupBy).toBe("2026-09-18T09:00:00.000Z");
    // The REAL gap, never the rule's nominal value.
    expect(timing?.bufferMinutes).toBe(240);
  });

  it("ignores a phase that starts after the booking and falls to the rule", () => {
    const timing = deriveSheetTiming(BOOKED, new Date("2026-09-18T15:00:00.000Z"), 90);
    expect(timing?.setupBy).toBe("2026-09-18T11:30:00.000Z");
    expect(timing?.bufferMinutes).toBe(90);
  });

  it("falls to the honest absence when the phase is unusable and no rule exists", () => {
    const timing = deriveSheetTiming(BOOKED, new Date("2026-09-18T15:00:00.000Z"), null);
    expect(timing?.setupBy).toBeNull();
    expect(timing?.bufferMinutes).toBeNull();
  });

  it("returns null for an unparseable instant instead of freezing Invalid Date into a snapshot", () => {
    expect(deriveSheetTiming(new Date("not-a-date"), null, 90)).toBeNull();
  });

  it("gives setupBy as the START of the setup window: the crowded day's breakfast opens at 07:00 for 08:00 doors", () => {
    // setupBy is a historical name. Both of its sources start a window: the
    // room's Setup phase (the Day Board's setup start) and the booking less
    // the changeover time. The sheet's Ready by is sheetTimes(), not this.
    const day = crowdedTradesHallDay();
    const booking = day.calendar.entries.find((entry) => entry.entryType === "booking" && entry.title === "Merchants' Breakfast Briefing");
    if (booking?.entryType !== "booking") throw new Error("the crowded day has a Grand Hall breakfast");
    const setup = day.calendar.entries.find((entry) => entry.entryType === "phase" && entry.eventId === booking.eventId && entry.spaceId === booking.spaceId);
    if (setup?.entryType !== "phase") throw new Error("the breakfast has a Setup phase in its room");
    const timing = deriveSheetTiming(new Date(booking.startsAt), new Date(setup.startsAt), 60);
    expect(timing).toEqual({ eventStart: "2026-11-14T08:00:00.000Z", setupBy: "2026-11-14T07:00:00.000Z", bufferMinutes: 60 });
    expect(timing?.setupBy).toBe(setup.startsAt);
    expect(sheetTimes({ timing, instructions: null })).toMatchObject({ setupFrom: setup.startsAt, readyBy: booking.startsAt, guestsIn: booking.startsAt });
  });
});

// ---------------------------------------------------------------------------

describe("bookingTiming: a booking's start is the hire window, and guests come in at its doors phase", () => {
  // The seed's wedding: booked 09:00 to 02:00 (BST), its Setup phase in the
  // room from 09:00 for four hours, its ceremony and reception from 13:00, and
  // the room's wedding changeover time three hours. The sheet printed Setup
  // from 06:00 and guests in at 09:00.
  const WEDDING = { eventId: "wedding", startsAt: new Date("2026-09-19T08:00:00.000Z"), endsAt: new Date("2026-09-20T01:00:00.000Z") };
  const row = (eventId: string, name: string, startsAt: string, templateKey: string | null = null): SheetRoomPhaseRow =>
    ({ eventId, templateKey, name, startsAt: new Date(startsAt) });
  const WEDDING_PHASES = [row("wedding", "Setup", "2026-09-19T08:00:00.000Z"), row("wedding", "Ceremony & reception", "2026-09-19T12:00:00.000Z")];

  it("never takes Guests in from where the room's Setup ends, however long: the wedding as seeded reads as before", () => {
    expect(bookingTiming(WEDDING, WEDDING_PHASES, 180)).toEqual(deriveSheetTiming(WEDDING.startsAt, WEDDING.startsAt, 180));
    expect(bookingTiming(WEDDING, WEDDING_PHASES, 180)).toEqual({ eventStart: "2026-09-19T08:00:00.000Z", setupBy: "2026-09-19T05:00:00.000Z", bufferMinutes: 180 });
  });

  it("takes Guests in from the event's arrival phase, and Setup from at the hire's start, never a changeover time before it", () => {
    const timing = bookingTiming(WEDDING, [...WEDDING_PHASES, row("wedding", "Arrival", "2026-09-19T12:00:00.000Z", "arrival")], 180);
    expect(timing).toEqual({ eventStart: "2026-09-19T12:00:00.000Z", setupBy: "2026-09-19T08:00:00.000Z", bufferMinutes: 240 });
    expect(sheetTimes({ timing, instructions: null })).toMatchObject({
      setupFrom: "2026-09-19T08:00:00.000Z", readyBy: "2026-09-19T12:00:00.000Z", guestsIn: "2026-09-19T12:00:00.000Z",
    });
    expect(bookingTiming(WEDDING, [row("wedding", "Arrival", "2026-09-19T12:30:00.000Z", "arrival")], 180))
      .toEqual({ eventStart: "2026-09-19T12:30:00.000Z", setupBy: "2026-09-19T08:00:00.000Z", bufferMinutes: 270 });
  });

  it("never gives a booking the doors of another event linked to the same layout", () => {
    // Another event's arrival inside this booking's span is not this booking's
    // doors: the sheet reads the booking as before.
    expect(bookingTiming(WEDDING, [row("other event", "Arrival", "2026-09-19T12:00:00.000Z", "arrival")], 180))
      .toEqual(deriveSheetTiming(WEDDING.startsAt, null, 180));
  });

  it("reads a booking without doors exactly as before: the earliest room phase that day, else the changeover time", () => {
    const loadIn = row("wedding", "Load in", "2026-09-19T06:00:00.000Z");
    expect(bookingTiming(WEDDING, [loadIn], 180)).toEqual(deriveSheetTiming(WEDDING.startsAt, loadIn.startsAt, 180));
    expect(bookingTiming(WEDDING, [loadIn], 180)).toEqual({ eventStart: "2026-09-19T08:00:00.000Z", setupBy: "2026-09-19T06:00:00.000Z", bufferMinutes: 120 });
    // A phase of another linked event before the booking still opens its window, as it did.
    expect(bookingTiming(WEDDING, [row("other event", "Load in", "2026-09-19T07:00:00.000Z")], 180)?.setupBy).toBe("2026-09-19T07:00:00.000Z");
    // A phase later in the booking, or more than a day before it, does not.
    expect(bookingTiming(WEDDING, [row("wedding", "Dinner", "2026-09-19T17:00:00.000Z", "dinner")], 180))
      .toEqual({ eventStart: "2026-09-19T08:00:00.000Z", setupBy: "2026-09-19T05:00:00.000Z", bufferMinutes: 180 });
    expect(bookingTiming(WEDDING, [row("wedding", "Load in", "2026-09-18T07:00:00.000Z")], null))
      .toEqual({ eventStart: "2026-09-19T08:00:00.000Z", setupBy: null, bufferMinutes: null });
  });

  it("gives the real minutes from setup to the doors", () => {
    expect(doorsTiming({ guestsIn: "2026-09-19T12:00:00.000Z", setupFrom: "2026-09-18T19:00:00.000Z" }))
      .toEqual({ eventStart: "2026-09-19T12:00:00.000Z", setupBy: "2026-09-18T19:00:00.000Z", bufferMinutes: 1020 });
  });
});

// ---------------------------------------------------------------------------

describe("bookingForSheet", () => {
  const booking = (name: string, startsAt: string, endsAt: string) => ({ name, startsAt: new Date(startsAt), endsAt: new Date(endsAt) });
  const FRIDAY = booking("Friday", "2026-09-18T13:00:00.000Z", "2026-09-18T21:00:00.000Z");
  const SATURDAY = booking("Saturday", "2026-09-19T08:00:00.000Z", "2026-09-20T01:00:00.000Z");
  const SUNDAY = booking("Sunday", "2026-09-20T10:00:00.000Z", "2026-09-20T14:00:00.000Z");

  it("gives nothing where no booking holds the room", () => {
    expect(bookingForSheet([], new Date("2026-09-18T13:00:00.000Z"))).toBeNull();
  });

  it("keeps the only booking, before, during and after it", () => {
    for (const now of ["2026-09-01T09:00:00.000Z", "2026-09-18T15:00:00.000Z", "2026-10-01T09:00:00.000Z"]) {
      expect(bookingForSheet([FRIDAY], new Date(now)), now).toBe(FRIDAY);
    }
  });

  it.each([
    ["before all", "2026-09-01T09:00:00.000Z", FRIDAY],
    ["during the first", "2026-09-18T20:59:00.000Z", FRIDAY],
    ["at the very minute the first ends", "2026-09-18T21:00:00.000Z", SATURDAY],
    ["between the second and the third", "2026-09-20T05:00:00.000Z", SUNDAY],
    ["after all", "2026-10-01T09:00:00.000Z", SUNDAY],
  ])("gives the first booking not yet over, and the last one once all are over: %s", (_when, now, expected) => {
    expect(bookingForSheet([FRIDAY, SATURDAY, SUNDAY], new Date(now))).toBe(expected);
  });

  it("keeps a long booking that is still running, though a shorter one inside it is over", () => {
    const long = booking("long", "2026-09-19T09:00:00.000Z", "2026-09-19T23:00:00.000Z");
    const short = booking("short", "2026-09-19T12:00:00.000Z", "2026-09-19T14:00:00.000Z");
    expect(bookingForSheet([long, short], new Date("2026-09-19T15:00:00.000Z"))).toBe(long);
  });
});
