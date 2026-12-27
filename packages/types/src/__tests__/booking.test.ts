import { describe, expect, it } from "vitest";
import {
  BOOKING_EXIT_STATES,
  BOOKING_KINDS,
  BOOKING_LIVENESS_STATUSES,
  BOOKING_STATES,
  BookingSchema,
  CalendarConflictSchema,
  CalendarEntrySchema,
  CalendarQuerySchema,
  CalendarBookingEntrySchema,
  CalendarResponseSchema,
  CONTESTED_HORIZON_DAYS,
  CONTESTED_LIMIT,
  ConflictReportSchema,
  CreateBookingSchema,
  DECISIONS_DUE_HORIZON_DAYS,
  DECISIONS_DUE_LIMIT,
  NEXT_ACTIONS_DUE_HORIZON_DAYS,
  NEXT_ACTIONS_DUE_LIMIT,
  MAX_CALENDAR_RANGE_DAYS,
  TransitionBookingSchema,
  TurnaroundRuleSchema,
  UpdateBookingSchema,
  VALID_BOOKING_TRANSITIONS,
  bookingStateToColumns,
  deriveBookingState,
  isValidBookingTransition,
  type BookingState,
} from "../booking.js";

// ---------------------------------------------------------------------------
// Diary Slice 1 — booking vocabulary, structural transition matrix, and
// calendar read-model schemas (Canon §1–§4; architecture doc §1–§5).
// ---------------------------------------------------------------------------

const VENUE_ID = "00000000-0000-4000-8000-00000000000a";
const SPACE_ID = "00000000-0000-4000-8000-00000000000b";
const OWNER_ID = "00000000-0000-4000-8000-00000000000c";
const BOOKING_ID = "00000000-0000-4000-8000-00000000000d";

function validHoldInput(): Record<string, unknown> {
  return {
    venueId: VENUE_ID,
    spaceId: SPACE_ID,
    kind: "hold",
    title: "MacLeod wedding",
    startsAt: "2026-09-19T17:00:00.000Z",
    endsAt: "2026-09-19T23:30:00.000Z",
    rank: 1,
    decisionAt: "2026-08-01T12:00:00.000Z",
    ownerUserId: OWNER_ID,
    nextAction: "Call Fiona MacLeod to confirm the decision date.",
    nextActionDueAt: "2026-07-25T09:00:00.000Z",
  };
}

describe("booking vocabulary", () => {
  it("locks the four commitment kinds (Canon §2.1) and the viewing (Canon §17 gap 3, migration 0100)", () => {
    expect(BOOKING_KINDS).toEqual(["prospect", "hold", "ink", "internal_block", "viewing"]);
  });

  it("locks liveness: active plus the four exits (Canon §1)", () => {
    expect(BOOKING_LIVENESS_STATUSES).toEqual([
      "active",
      "released",
      "expired",
      "cancelled",
      "lost",
    ]);
    expect(BOOKING_EXIT_STATES).toEqual(["released", "expired", "cancelled", "lost"]);
  });

  it("derived state vocabulary is kinds followed by exits", () => {
    expect(BOOKING_STATES).toEqual([...BOOKING_KINDS, ...BOOKING_EXIT_STATES]);
  });
});

describe("derived state (kind/status split, architecture §1.1)", () => {
  it("active rows derive to their kind", () => {
    for (const kind of BOOKING_KINDS) {
      expect(deriveBookingState(kind, "active")).toBe(kind);
    }
  });

  it("exited rows derive to their exit status regardless of kind", () => {
    for (const kind of BOOKING_KINDS) {
      for (const exit of BOOKING_EXIT_STATES) {
        expect(deriveBookingState(kind, exit)).toBe(exit);
      }
    }
  });

  it("promotion targets map to an active row of the target kind", () => {
    for (const kind of BOOKING_KINDS) {
      expect(bookingStateToColumns(kind, "prospect")).toEqual({ kind, status: "active" });
    }
  });

  it("exit targets keep the current kind and set the exit status", () => {
    for (const exit of BOOKING_EXIT_STATES) {
      expect(bookingStateToColumns(exit, "hold")).toEqual({ kind: "hold", status: exit });
      expect(bookingStateToColumns(exit, "ink")).toEqual({ kind: "ink", status: exit });
    }
  });

  it("round-trips: columns → state → columns is stable", () => {
    for (const state of BOOKING_STATES) {
      const columns = bookingStateToColumns(state, "hold");
      expect(deriveBookingState(columns.kind, columns.status)).toBe(state);
    }
  });
});

describe("structural transition matrix (Canon §1/§3)", () => {
  const EXPECTED_VALID: ReadonlyArray<readonly [BookingState, BookingState]> = [
    ["prospect", "hold"],
    ["prospect", "ink"],
    ["prospect", "lost"],
    ["hold", "ink"],
    ["hold", "released"],
    ["hold", "expired"],
    ["hold", "lost"],
    ["ink", "cancelled"],
    ["internal_block", "released"],
    ["viewing", "cancelled"],
  ];

  it("permits exactly the Canon lifecycle and nothing else (exhaustive)", () => {
    const allowed = new Set(EXPECTED_VALID.map(([from, to]) => `${from}→${to}`));
    for (const from of BOOKING_STATES) {
      for (const to of BOOKING_STATES) {
        expect(isValidBookingTransition(from, to), `${from}→${to}`).toBe(
          allowed.has(`${from}→${to}`),
        );
      }
    }
  });

  it("every exit state is terminal", () => {
    for (const exit of BOOKING_EXIT_STATES) {
      expect(VALID_BOOKING_TRANSITIONS[exit]).toEqual([]);
    }
  });

  it("ink never downgrades to hold or prospect (cancel and re-book instead)", () => {
    expect(isValidBookingTransition("ink", "hold")).toBe(false);
    expect(isValidBookingTransition("ink", "prospect")).toBe(false);
    expect(isValidBookingTransition("ink", "released")).toBe(false);
  });

  it("nothing transitions into prospect, internal_block or viewing", () => {
    for (const from of BOOKING_STATES) {
      expect(isValidBookingTransition(from, "prospect")).toBe(false);
      expect(isValidBookingTransition(from, "internal_block")).toBe(false);
      expect(isValidBookingTransition(from, "viewing")).toBe(false);
    }
  });
});

describe("CreateBookingSchema — hold hygiene (Canon §3, §17 universal law)", () => {
  it("accepts a fully-hygienic hold", () => {
    const result = CreateBookingSchema.safeParse(validHoldInput());
    expect(result.success).toBe(true);
  });

  it.each(["decisionAt", "ownerUserId", "nextAction", "nextActionDueAt"] as const)(
    "rejects a hold missing %s",
    (field) => {
      const input = Object.fromEntries(
        Object.entries(validHoldInput()).filter(([key]) => key !== field),
      );
      const result = CreateBookingSchema.safeParse(input);
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues.some((issue) => issue.path.includes(field))).toBe(true);
      }
    },
  );

  it("rejects a hold with a whitespace-only next action", () => {
    const input = { ...validHoldInput(), nextAction: "   " };
    expect(CreateBookingSchema.safeParse(input).success).toBe(false);
  });

  it("accepts a prospect without hygiene fields (prospects never block)", () => {
    const result = CreateBookingSchema.safeParse({
      venueId: VENUE_ID,
      spaceId: SPACE_ID,
      kind: "prospect",
      title: "Corporate awards enquiry",
      startsAt: "2026-09-19T17:00:00.000Z",
      endsAt: "2026-09-19T23:30:00.000Z",
    });
    expect(result.success).toBe(true);
  });

  it("accepts an internal block without hygiene fields", () => {
    const result = CreateBookingSchema.safeParse({
      venueId: VENUE_ID,
      spaceId: SPACE_ID,
      kind: "internal_block",
      title: "Floor maintenance",
      startsAt: "2026-09-21T08:00:00.000Z",
      endsAt: "2026-09-21T12:00:00.000Z",
    });
    expect(result.success).toBe(true);
  });

  it("rejects endsAt at or before startsAt", () => {
    const equal = {
      ...validHoldInput(),
      startsAt: "2026-09-19T17:00:00.000Z",
      endsAt: "2026-09-19T17:00:00.000Z",
    };
    expect(CreateBookingSchema.safeParse(equal).success).toBe(false);
  });

  it("rejects a rank on a non-hold (ladder positions belong to holds)", () => {
    const input = {
      venueId: VENUE_ID,
      spaceId: SPACE_ID,
      kind: "ink",
      title: "Chamber dinner",
      startsAt: "2026-09-19T17:00:00.000Z",
      endsAt: "2026-09-19T23:30:00.000Z",
      rank: 1,
    };
    expect(CreateBookingSchema.safeParse(input).success).toBe(false);
  });

  it("rejects rank zero and negative ranks", () => {
    expect(CreateBookingSchema.safeParse({ ...validHoldInput(), rank: 0 }).success).toBe(false);
    expect(CreateBookingSchema.safeParse({ ...validHoldInput(), rank: -2 }).success).toBe(false);
  });

  it("rejects an unknown kind", () => {
    const input = { ...validHoldInput(), kind: "pencilled" };
    expect(CreateBookingSchema.safeParse(input).success).toBe(false);
  });

  it("refuses a decision date after the booking starts, at its field, and takes one at the very start", () => {
    const start = Date.parse(String(validHoldInput()["startsAt"]));
    const deciding = (ms: number) => CreateBookingSchema.safeParse({ ...validHoldInput(), decisionAt: new Date(ms).toISOString() });
    expect(deciding(start).success).toBe(true);
    const late = deciding(start + 60_000);
    expect(late.success).toBe(false);
    expect(late.error?.issues).toEqual([expect.objectContaining({
      path: ["decisionAt"], message: "The decision date is after the booking starts. Choose an earlier one.",
    })]);
    // Read as moments, not as text: 18:30 an hour ahead of UTC is 17:30.
    expect(CreateBookingSchema.safeParse({ ...validHoldInput(), startsAt: "2026-09-19T18:00:00.000Z", decisionAt: "2026-09-19T18:30:00+01:00" }).success).toBe(true);
  });

  it("asks nothing of a decision date on a booking that is not provisional", () => {
    const { rank: _rank, ...rest } = validHoldInput();
    expect(CreateBookingSchema.safeParse({ ...rest, kind: "ink", decisionAt: "2026-10-01T12:00:00.000Z" }).success).toBe(true);
  });
});

describe("UpdateBookingSchema", () => {
  it("accepts a partial time move", () => {
    const result = UpdateBookingSchema.safeParse({
      startsAt: "2026-09-19T18:00:00.000Z",
      endsAt: "2026-09-20T00:30:00.000Z",
    });
    expect(result.success).toBe(true);
  });

  it("accepts a cross-lane move (spaceId change) — the Board's room reassignment", () => {
    expect(UpdateBookingSchema.safeParse({ spaceId: SPACE_ID }).success).toBe(true);
    expect(
      UpdateBookingSchema.safeParse({
        spaceId: SPACE_ID,
        startsAt: "2026-09-19T18:00:00.000Z",
        endsAt: "2026-09-20T00:30:00.000Z",
      }).success,
    ).toBe(true);
  });

  it("rejects clearing or malforming the space — a booking always occupies a room", () => {
    expect(UpdateBookingSchema.safeParse({ spaceId: null }).success).toBe(false);
    expect(UpdateBookingSchema.safeParse({ spaceId: "not-a-uuid" }).success).toBe(false);
  });

  it("rejects kind or status changes through the edit surface", () => {
    expect(UpdateBookingSchema.safeParse({ kind: "ink" }).success).toBe(false);
    expect(UpdateBookingSchema.safeParse({ status: "released" }).success).toBe(false);
  });

  it("rejects stripping hygiene fields to null", () => {
    expect(UpdateBookingSchema.safeParse({ decisionAt: null }).success).toBe(false);
    expect(UpdateBookingSchema.safeParse({ nextAction: null }).success).toBe(false);
  });

  it("rejects an inverted time window when both bounds are supplied", () => {
    const result = UpdateBookingSchema.safeParse({
      startsAt: "2026-09-20T01:00:00.000Z",
      endsAt: "2026-09-19T23:00:00.000Z",
    });
    expect(result.success).toBe(false);
  });
});

describe("TransitionBookingSchema", () => {
  it("accepts a target state with an optional note", () => {
    expect(TransitionBookingSchema.safeParse({ toState: "ink" }).success).toBe(true);
    expect(
      TransitionBookingSchema.safeParse({ toState: "released", note: "Client chose Òran Mór" })
        .success,
    ).toBe(true);
  });

  it("rejects vocabulary outside the state list", () => {
    expect(TransitionBookingSchema.safeParse({ toState: "confirmed" }).success).toBe(false);
  });

  it("carries a hold's details only when a booking is made provisional (roadmap N3)", () => {
    const hold = {
      decisionAt: "2026-10-12T11:00:00.000Z",
      ownerUserId: "00000000-0000-4000-8000-0000000000aa",
      nextAction: "Send the menu.",
      nextActionDueAt: "2026-10-01T09:00:00.000Z",
      rank: 2,
      jointFlag: false,
    };
    expect(TransitionBookingSchema.safeParse({ toState: "hold", hold }).success).toBe(true);
    // Each detail may be left to what the booking already has.
    expect(TransitionBookingSchema.safeParse({ toState: "hold", hold: {} }).success).toBe(true);
    expect(TransitionBookingSchema.safeParse({ toState: "ink", hold }).success).toBe(false);
    for (const wrong of [{ nextAction: "  " }, { rank: 0 }, { ownerUserId: "Fiona" }, { decisionAt: "next Friday" }]) {
      expect(TransitionBookingSchema.safeParse({ toState: "hold", hold: { ...hold, ...wrong } }).success).toBe(false);
    }
  });
});

describe("BookingSchema serialization contract", () => {
  it("parses a serialized hold with derived state", () => {
    const result = BookingSchema.safeParse({
      id: "00000000-0000-4000-8000-000000000001",
      venueId: VENUE_ID,
      spaceId: SPACE_ID,
      eventId: null,
      kind: "hold",
      status: "active",
      state: "hold",
      title: "MacLeod wedding",
      eventType: "wedding",
      startsAt: "2026-09-19T17:00:00.000Z",
      endsAt: "2026-09-19T23:30:00.000Z",
      rank: 1,
      jointFlag: false,
      decisionAt: "2026-08-01T12:00:00.000Z",
      ownerUserId: OWNER_ID,
      nextAction: "Call Fiona MacLeod to confirm the decision date.",
      nextActionDueAt: "2026-07-25T09:00:00.000Z",
      seriesId: null,
      notes: null,
      createdBy: null,
      enquiryId: null,
      createdAt: "2026-07-11T10:00:00.000Z",
      updatedAt: "2026-07-11T10:00:00.000Z",
    });
    expect(result.success).toBe(true);
  });
});

describe("ConvertEnquirySchema — enquiry→hold (T-496)", () => {
  function validConvertInput(): Record<string, unknown> {
    return {
      enquiryId: "00000000-0000-4000-8000-0000000000e1",
      startsAt: "2026-09-19T17:00:00.000Z",
      endsAt: "2026-09-19T23:30:00.000Z",
      rank: 2,
      decisionAt: "2026-08-01T12:00:00.000Z",
      ownerUserId: OWNER_ID,
      nextAction: "Send the welcome pack and confirm the decision date.",
      nextActionDueAt: "2026-07-25T09:00:00.000Z",
    };
  }

  it("accepts a hygienic conversion with optional overrides", async () => {
    const { ConvertEnquirySchema } = await import("../booking.js");
    expect(ConvertEnquirySchema.safeParse(validConvertInput()).success).toBe(true);
    expect(
      ConvertEnquirySchema.safeParse({
        ...validConvertInput(),
        spaceId: SPACE_ID,
        title: "MacLeod wedding",
        eventType: "wedding",
      }).success,
    ).toBe(true);
  });

  it.each(["decisionAt", "ownerUserId", "nextAction", "nextActionDueAt"] as const)(
    "requires hold hygiene unconditionally — missing %s rejects",
    async (field) => {
      const { ConvertEnquirySchema } = await import("../booking.js");
      const input = Object.fromEntries(
        Object.entries(validConvertInput()).filter(([key]) => key !== field),
      );
      const result = ConvertEnquirySchema.safeParse(input);
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues.some((issue) => issue.path.includes(field))).toBe(true);
      }
    },
  );

  it("rejects an inverted window", async () => {
    const { ConvertEnquirySchema } = await import("../booking.js");
    expect(
      ConvertEnquirySchema.safeParse({
        ...validConvertInput(),
        startsAt: "2026-09-19T23:30:00.000Z",
        endsAt: "2026-09-19T17:00:00.000Z",
      }).success,
    ).toBe(false);
  });

  it("refuses a decision date after the booking starts, at its field", async () => {
    const { ConvertEnquirySchema } = await import("../booking.js");
    expect(ConvertEnquirySchema.safeParse({ ...validConvertInput(), decisionAt: "2026-09-19T17:00:00.000Z" }).success).toBe(true);
    const late = ConvertEnquirySchema.safeParse({ ...validConvertInput(), decisionAt: "2026-09-19T17:00:01.000Z" });
    expect(late.error?.issues.map((issue) => [issue.path, issue.message])).toEqual([
      [["decisionAt"], "The decision date is after the booking starts. Choose an earlier one."],
    ]);
  });
});

describe("TurnaroundRuleSchema", () => {
  it("parses a venue-wide rule (null space, null event type)", () => {
    const result = TurnaroundRuleSchema.safeParse({
      id: "00000000-0000-4000-8000-000000000002",
      venueId: VENUE_ID,
      spaceId: null,
      eventType: null,
      name: "House default turnaround",
      minutes: 90,
      isActive: true,
      createdAt: "2026-07-11T10:00:00.000Z",
      updatedAt: "2026-07-11T10:00:00.000Z",
    });
    expect(result.success).toBe(true);
  });

  it("rejects negative minutes", () => {
    const result = TurnaroundRuleSchema.safeParse({
      id: "00000000-0000-4000-8000-000000000002",
      venueId: VENUE_ID,
      spaceId: null,
      eventType: null,
      name: "Broken rule",
      minutes: -15,
      isActive: true,
      createdAt: "2026-07-11T10:00:00.000Z",
      updatedAt: "2026-07-11T10:00:00.000Z",
    });
    expect(result.success).toBe(false);
  });
});

describe("CalendarQuerySchema", () => {
  it("accepts a venue-scoped range with optional space filter", () => {
    const result = CalendarQuerySchema.safeParse({
      venueId: VENUE_ID,
      from: "2026-09-14T00:00:00.000Z",
      to: "2026-09-21T00:00:00.000Z",
      spaceIds: [SPACE_ID],
    });
    expect(result.success).toBe(true);
  });

  it("rejects from at or after to", () => {
    expect(
      CalendarQuerySchema.safeParse({
        venueId: VENUE_ID,
        from: "2026-09-21T00:00:00.000Z",
        to: "2026-09-14T00:00:00.000Z",
      }).success,
    ).toBe(false);
    expect(
      CalendarQuerySchema.safeParse({
        venueId: VENUE_ID,
        from: "2026-09-14T00:00:00.000Z",
        to: "2026-09-14T00:00:00.000Z",
      }).success,
    ).toBe(false);
  });

  it(`rejects a range longer than ${String(MAX_CALENDAR_RANGE_DAYS)} days`, () => {
    expect(
      CalendarQuerySchema.safeParse({
        venueId: VENUE_ID,
        from: "2026-01-01T00:00:00.000Z",
        to: "2027-01-03T00:00:00.000Z",
      }).success,
    ).toBe(false);
  });
});

describe("Calendar entries and conflicts", () => {
  it("parses a booking entry and a phase entry through the discriminated union", () => {
    const booking = CalendarEntrySchema.safeParse({
      entryType: "booking",
      id: "00000000-0000-4000-8000-000000000003",
      spaceId: SPACE_ID,
      kind: "ink",
      status: "active",
      state: "ink",
      title: "Chamber dinner",
      eventType: "dinner",
      startsAt: "2026-09-18T18:00:00.000Z",
      endsAt: "2026-09-18T23:00:00.000Z",
      rank: null,
      jointFlag: false,
      decisionAt: null,
      ownerUserId: null,
      nextAction: null,
      nextActionDueAt: null,
      eventId: null,
      seriesId: null,
    });
    expect(booking.success).toBe(true);

    const phase = CalendarEntrySchema.safeParse({
      entryType: "phase",
      id: "00000000-0000-4000-8000-000000000004",
      spaceId: SPACE_ID,
      eventId: "00000000-0000-4000-8000-000000000005",
      eventName: "Chamber dinner",
      name: "Setup",
      startsAt: "2026-09-18T15:00:00.000Z",
      endsAt: "2026-09-18T18:00:00.000Z",
      sortOrder: 0,
    });
    expect(phase.success).toBe(true);
  });

  it("carries on a phase how firmly its event is booked, and reads an older server's phase without it", () => {
    const phase = {
      entryType: "phase", id: "00000000-0000-4000-8000-000000000004", spaceId: SPACE_ID,
      eventId: "00000000-0000-4000-8000-000000000005", eventName: "Campbell–Rao wedding", name: "Setup",
      startsAt: "2026-11-13T22:00:00.000Z", endsAt: "2026-11-14T09:00:00.000Z", sortOrder: 0,
    } as const;
    for (const eventBooking of ["ink", "hold", null] as const) {
      expect(CalendarEntrySchema.safeParse({ ...phase, eventBooking }).success, String(eventBooking)).toBe(true);
    }
    // Interest only, or a house block, is never what an event is booked as.
    for (const eventBooking of ["prospect", "internal_block", "viewing", "ink "]) {
      expect(CalendarEntrySchema.safeParse({ ...phase, eventBooking }).success, eventBooking).toBe(false);
    }
    const older = CalendarEntrySchema.parse(phase);
    expect(older.entryType === "phase" ? older.eventBooking : "not a phase").toBeUndefined();
  });

  it("carries on a phase which kind it is, reads an older server's phase without it, and never fails the range for a kind it does not know", () => {
    const phase = {
      entryType: "phase", id: "00000000-0000-4000-8000-000000000004", spaceId: SPACE_ID,
      eventId: "00000000-0000-4000-8000-000000000005", eventName: "Macleod Wedding", name: "Strike and sweep",
      startsAt: "2026-09-18T22:00:00.000Z", endsAt: "2026-09-18T23:00:00.000Z", sortOrder: 9,
    };
    for (const templateKey of ["breakdown", "arrival", null, "a_kind_of_next_year"]) {
      expect(CalendarEntrySchema.parse({ ...phase, templateKey })).toMatchObject({ templateKey });
    }
    const older = CalendarEntrySchema.parse(phase);
    expect(older.entryType === "phase" ? older.templateKey : "not a phase").toBeUndefined();
    expect(CalendarEntrySchema.safeParse({ ...phase, templateKey: 7 }).success).toBe(false);
  });

  it("reads a phase of an event stored with no name, so one never fails the venue's whole range (the event-name ruling)", () => {
    const phase = {
      entryType: "phase",
      id: "00000000-0000-4000-8000-000000000004",
      spaceId: SPACE_ID,
      eventId: "00000000-0000-4000-8000-000000000005",
      eventName: "",
      name: "Setup",
      startsAt: "2026-09-18T15:00:00.000Z",
      endsAt: "2026-09-18T18:00:00.000Z",
      sortOrder: 0,
    };
    expect(CalendarEntrySchema.parse(phase)).toMatchObject({ entryType: "phase", eventName: "" });
    expect(CalendarEntrySchema.parse({ ...phase, eventName: "   " })).toMatchObject({ eventName: "" });
    expect(CalendarEntrySchema.safeParse({ ...phase, eventName: "x".repeat(201) }).success).toBe(false);
  });

  it("rejects an unknown entry type", () => {
    expect(
      CalendarEntrySchema.safeParse({ entryType: "note", id: "x" }).success,
    ).toBe(false);
  });

  it("parses a conflict with severity vocabulary and explanation", () => {
    const result = CalendarConflictSchema.safeParse({
      id: "ink_double_book:a:b",
      type: "ink_double_book",
      severity: "blocking",
      spaceId: SPACE_ID,
      entryIds: ["a", "b"],
      explanation:
        "Two confirmed bookings overlap in the Grand Hall — planning support only, human review required.",
    });
    expect(result.success).toBe(true);
  });

  it("conflict report checks never claim OK for unchecked turnaround pairs", () => {
    const report = ConflictReportSchema.safeParse({
      conflicts: [],
      checks: {
        inkDoubleBook: { status: "checked" },
        holdOverlap: { status: "checked" },
        turnaround: {
          status: "not_checked",
          uncoveredPairCount: 3,
          detail: "No active turnaround rule covers these spaces yet.",
        },
      },
    });
    expect(report.success).toBe(true);

    const invalid = ConflictReportSchema.safeParse({
      conflicts: [],
      checks: {
        inkDoubleBook: { status: "checked" },
        holdOverlap: { status: "checked" },
        turnaround: { status: "ok", uncoveredPairCount: 0, detail: "" },
      },
    });
    expect(invalid.success).toBe(false);
  });

  it("parses a full calendar response", () => {
    const result = CalendarResponseSchema.safeParse({
      venueId: VENUE_ID,
      range: { from: "2026-09-14T00:00:00.000Z", to: "2026-09-21T00:00:00.000Z" },
      rooms: [{ id: SPACE_ID, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }],
      entries: [],
      conflicts: {
        conflicts: [],
        checks: {
          inkDoubleBook: { status: "checked" },
          holdOverlap: { status: "checked" },
          turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." },
        },
      },
    });
    expect(result.success).toBe(true);
  });

  it("the card-face enrichment is optional (older servers) and nullable (event-less bookings)", () => {
    const entry = {
      entryType: "booking",
      id: BOOKING_ID,
      spaceId: SPACE_ID,
      kind: "ink",
      status: "active",
      state: "ink",
      title: "Chamber dinner",
      eventType: "dinner",
      startsAt: "2026-09-16T12:00:00.000Z",
      endsAt: "2026-09-16T16:00:00.000Z",
      rank: null,
      jointFlag: false,
      decisionAt: null,
      ownerUserId: null,
      nextAction: null,
      nextActionDueAt: null,
      eventId: null,
      seriesId: null,
    };
    // Absent: valid — an older server's response.
    expect(CalendarBookingEntrySchema.safeParse(entry).success).toBe(true);
    // Present and populated: the Command Centre card face.
    expect(
      CalendarBookingEntrySchema.safeParse({
        ...entry,
        eventName: "Chamber dinner",
        clientName: "The Hartwell Family",
        guestCount: 120,
        notes: "Client arriving early — meet at Glassford St door.",
      }).success,
    ).toBe(true);
    // Present and null: a booking with no live event.
    expect(
      CalendarBookingEntrySchema.safeParse({
        ...entry,
        eventName: null,
        clientName: null,
        guestCount: null,
        notes: null,
      }).success,
    ).toBe(true);
    // A negative guest count is not a headcount.
    expect(
      CalendarBookingEntrySchema.safeParse({ ...entry, guestCount: -1 }).success,
    ).toBe(false);
  });

  it("reads a booking stored with an empty title, so one such row never fails the venue's whole range (API-9)", () => {
    // Rows written before #350 can carry "" (a public enquiry's blank name).
    // The read model says what is stored; the writers still refuse it, so
    // the drawer's title is how the row is put right.
    const untitled = {
      entryType: "booking",
      id: BOOKING_ID,
      spaceId: SPACE_ID,
      kind: "prospect",
      status: "active",
      state: "prospect",
      title: "",
      eventType: null,
      startsAt: "2026-09-16T12:00:00.000Z",
      endsAt: "2026-09-16T16:00:00.000Z",
      rank: null,
      jointFlag: false,
      decisionAt: null,
      ownerUserId: null,
      nextAction: null,
      nextActionDueAt: null,
      eventId: null,
      seriesId: null,
    };
    expect(CalendarBookingEntrySchema.safeParse(untitled).success).toBe(true);
    expect(CalendarResponseSchema.safeParse({
      venueId: VENUE_ID,
      range: { from: "2026-09-14T00:00:00.000Z", to: "2026-09-21T00:00:00.000Z" },
      rooms: [],
      entries: [untitled, { ...untitled, id: "00000000-0000-4000-8000-00000000000e", title: "Chamber dinner" }],
      conflicts: { conflicts: [], checks: { inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "Checked" } } },
    }).success).toBe(true);
    // A write's reply carries the booking as stored too, so moving one that
    // is still untitled is not refused after it was written.
    const { entryType: _entryType, ...stored } = untitled;
    const reply = {
      ...stored, venueId: VENUE_ID, notes: null, createdBy: null, enquiryId: null,
      createdAt: "2026-09-01T09:00:00.000Z", updatedAt: "2026-09-16T08:00:00.000Z",
    };
    expect(BookingSchema.safeParse(reply).success).toBe(true);
    expect(BookingSchema.safeParse({ ...reply, title: "x".repeat(201) }).success).toBe(false);
    // Still bounded, and still never written.
    expect(CalendarBookingEntrySchema.safeParse({ ...untitled, title: "x".repeat(201) }).success).toBe(false);
    expect(UpdateBookingSchema.safeParse({ title: "" }).success).toBe(false);
    expect(UpdateBookingSchema.safeParse({ title: "   " }).success).toBe(false);
    expect(CreateBookingSchema.safeParse({
      venueId: VENUE_ID, spaceId: SPACE_ID, kind: "prospect", title: "",
      startsAt: "2026-09-16T12:00:00.000Z", endsAt: "2026-09-16T16:00:00.000Z",
    }).success).toBe(false);
  });

  it("names the owner when the server knows them, and stays valid when it does not (T-619)", () => {
    const entry = {
      entryType: "booking",
      id: BOOKING_ID,
      spaceId: SPACE_ID,
      kind: "hold",
      status: "active",
      state: "hold",
      title: "MacLeod wedding",
      eventType: "wedding",
      startsAt: "2026-11-14T15:00:00.000Z",
      endsAt: "2026-11-14T23:00:00.000Z",
      rank: 1,
      jointFlag: false,
      decisionAt: "2026-10-02T12:00:00.000Z",
      ownerUserId: "00000000-0000-4000-8000-0000000000aa",
      nextAction: "Call the couple.",
      nextActionDueAt: "2026-09-30T09:00:00.000Z",
      eventId: null,
      seriesId: null,
    };
    expect(CalendarBookingEntrySchema.parse({ ...entry, ownerName: "Fiona Coordinator" }).ownerName)
      .toBe("Fiona Coordinator");
    // Absent: an older server. Null: no owner, or the user row is gone.
    expect(CalendarBookingEntrySchema.safeParse(entry).success).toBe(true);
    expect(CalendarBookingEntrySchema.safeParse({ ...entry, ownerName: null }).success).toBe(true);
    expect(CalendarBookingEntrySchema.safeParse({ ...entry, ownerName: "x".repeat(201) }).success).toBe(false);
  });

  it("carries the venue-wide decisions list only as active holds with a decision date (T-619)", () => {
    const hold = {
      entryType: "booking",
      id: BOOKING_ID,
      spaceId: SPACE_ID,
      kind: "hold",
      status: "active",
      state: "hold",
      title: "MacLeod wedding",
      eventType: "wedding",
      startsAt: "2027-03-20T15:00:00.000Z",
      endsAt: "2027-03-20T23:00:00.000Z",
      rank: 2,
      jointFlag: false,
      decisionAt: "2026-09-25T12:00:00.000Z",
      ownerUserId: null,
      nextAction: null,
      nextActionDueAt: null,
      eventId: null,
      seriesId: null,
      ownerName: null,
    };
    const base = {
      venueId: VENUE_ID,
      range: { from: "2026-09-21T00:00:00.000Z", to: "2026-09-28T00:00:00.000Z" },
      rooms: [],
      entries: [],
      conflicts: {
        conflicts: [],
        checks: {
          inkDoubleBook: { status: "checked" },
          holdOverlap: { status: "checked" },
          turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." },
        },
      },
    };
    // Absent: an older server, which says nothing about decisions.
    expect(CalendarResponseSchema.safeParse(base).success).toBe(true);
    const parsed = CalendarResponseSchema.parse({ ...base, decisionsDue: { holds: [hold], total: 3 } });
    expect(parsed.decisionsDue?.holds[0]?.title).toBe("MacLeod wedding");
    expect(parsed.decisionsDue?.total).toBe(3);
    // A confirmed booking, a released hold or a hold with no decision date
    // has no decision due, and the contract refuses to carry one.
    for (const wrong of [
      { ...hold, kind: "ink", state: "ink", rank: null },
      { ...hold, status: "released", state: "released" },
      { ...hold, decisionAt: null },
    ]) {
      expect(CalendarResponseSchema.safeParse({ ...base, decisionsDue: { holds: [wrong], total: 1 } }).success).toBe(false);
    }
    expect(CalendarResponseSchema.safeParse({ ...base, decisionsDue: { holds: [hold], total: 0 } }).success).toBe(false);
    expect(DECISIONS_DUE_HORIZON_DAYS).toBe(7);
    expect(CalendarResponseSchema.safeParse({
      ...base,
      decisionsDue: { holds: Array.from({ length: DECISIONS_DUE_LIMIT + 1 }, () => hold), total: 60 },
    }).success).toBe(false);
  });

  it("carries the venue-wide Needs attention list only as active holds with a next action date (roadmap N3)", () => {
    const hold = {
      entryType: "booking",
      id: BOOKING_ID,
      spaceId: SPACE_ID,
      kind: "hold",
      status: "active",
      state: "hold",
      title: "Hartley wedding",
      eventType: "wedding",
      startsAt: "2027-03-20T15:00:00.000Z",
      endsAt: "2027-03-20T23:00:00.000Z",
      rank: 1,
      jointFlag: false,
      decisionAt: null,
      ownerUserId: null,
      nextAction: "Call the Hartleys about the menu.",
      nextActionDueAt: "2026-09-25T09:00:00.000Z",
      eventId: null,
      seriesId: null,
      ownerName: null,
    };
    const base = {
      venueId: VENUE_ID,
      range: { from: "2026-09-21T00:00:00.000Z", to: "2026-09-28T00:00:00.000Z" },
      rooms: [],
      entries: [],
      conflicts: {
        conflicts: [],
        checks: {
          inkDoubleBook: { status: "checked" },
          holdOverlap: { status: "checked" },
          turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." },
        },
      },
    };
    // Absent: an older server, which says nothing about next actions.
    expect(CalendarResponseSchema.safeParse(base).success).toBe(true);
    const parsed = CalendarResponseSchema.parse({ ...base, nextActionsDue: { holds: [hold], total: 2 } });
    expect(parsed.nextActionsDue?.holds[0]?.nextAction).toBe("Call the Hartleys about the menu.");
    expect(parsed.nextActionsDue?.total).toBe(2);
    // A confirmed booking, a released hold or a hold with no next action date
    // needs no attention here, and the contract refuses to carry one.
    for (const wrong of [
      { ...hold, kind: "ink", state: "ink", rank: null },
      { ...hold, status: "released", state: "released" },
      { ...hold, nextActionDueAt: null },
    ]) {
      expect(CalendarResponseSchema.safeParse({ ...base, nextActionsDue: { holds: [wrong], total: 1 } }).success).toBe(false);
    }
    expect(CalendarResponseSchema.safeParse({ ...base, nextActionsDue: { holds: [hold], total: 0 } }).success).toBe(false);
    expect(NEXT_ACTIONS_DUE_HORIZON_DAYS).toBe(7);
    expect(CalendarResponseSchema.safeParse({
      ...base,
      nextActionsDue: { holds: Array.from({ length: NEXT_ACTIONS_DUE_LIMIT + 1 }, () => hold), total: 60 },
    }).success).toBe(false);
  });

  it("contested is optional (older servers), and each date carries two or more bookings, one a hold (roadmap N3)", () => {
    const hold = {
      entryType: "booking" as const,
      id: "00000000-0000-4000-8000-0000000000c1",
      spaceId: VENUE_ID,
      kind: "hold" as const,
      status: "active" as const,
      state: "hold" as const,
      title: "MacLeod wedding",
      eventType: "wedding",
      startsAt: "2026-10-03T12:00:00.000Z",
      endsAt: "2026-10-03T22:00:00.000Z",
      rank: 1,
      jointFlag: false,
      decisionAt: null,
      ownerUserId: null,
      nextAction: null,
      nextActionDueAt: null,
      eventId: null,
      seriesId: null,
    };
    const second = { ...hold, id: "00000000-0000-4000-8000-0000000000c2", title: "Guild dinner", rank: 2 };
    const confirmed = { ...hold, id: "00000000-0000-4000-8000-0000000000c3", title: "Chamber dinner", kind: "ink" as const, state: "ink" as const, rank: null };
    const date = (bookings: readonly unknown[]) => ({ spaceId: VENUE_ID, startsAt: hold.startsAt, endsAt: hold.endsAt, bookings });
    const base = {
      venueId: VENUE_ID,
      range: { from: "2026-09-28T00:00:00.000Z", to: "2026-10-05T00:00:00.000Z" },
      rooms: [],
      entries: [],
      conflicts: {
        conflicts: [],
        checks: {
          inkDoubleBook: { status: "checked" },
          holdOverlap: { status: "checked" },
          turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." },
        },
      },
    };
    // Absent: an older server, which says nothing about contested dates.
    expect(CalendarResponseSchema.safeParse(base).success).toBe(true);
    const parsed = CalendarResponseSchema.parse({ ...base, contested: { dates: [date([hold, second]), date([confirmed, hold])], total: 5 } });
    expect(parsed.contested?.dates.map((entry) => entry.bookings.map((booking) => booking.title))).toEqual([
      ["MacLeod wedding", "Guild dinner"],
      ["Chamber dinner", "MacLeod wedding"],
    ]);
    // A lone booking, or confirmed bookings with no hold, contest nothing.
    for (const wrong of [[hold], [confirmed, { ...confirmed, id: "00000000-0000-4000-8000-0000000000c4" }]]) {
      expect(CalendarResponseSchema.safeParse({ ...base, contested: { dates: [date(wrong)], total: 1 } }).success).toBe(false);
    }
    expect(CalendarResponseSchema.safeParse({ ...base, contested: { dates: [date([hold, second])], total: 0 } }).success).toBe(false);
    expect(CONTESTED_HORIZON_DAYS).toBe(365);
    expect(CalendarResponseSchema.safeParse({
      ...base,
      contested: { dates: Array.from({ length: CONTESTED_LIMIT + 1 }, () => date([hold, second])), total: 30 },
    }).success).toBe(false);
  });

  it("turnaroundRules are optional (older servers) and carry the rule wire shape when present", () => {
    const base = {
      venueId: VENUE_ID,
      range: { from: "2026-09-14T00:00:00.000Z", to: "2026-09-21T00:00:00.000Z" },
      rooms: [],
      entries: [],
      conflicts: {
        conflicts: [],
        checks: {
          inkDoubleBook: { status: "checked" },
          holdOverlap: { status: "checked" },
          turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." },
        },
      },
    };
    // Absent: valid — a client treats this as "guidelines unavailable".
    expect(CalendarResponseSchema.safeParse(base).success).toBe(true);
    // Present: the exact rows the conflict engine resolves.
    const withRules = CalendarResponseSchema.safeParse({
      ...base,
      turnaroundRules: [
        { spaceId: null, eventType: null, name: "House default", minutes: 90, isActive: true },
        { spaceId: SPACE_ID, eventType: "wedding", name: "Grand Hall wedding", minutes: 180, isActive: true },
      ],
    });
    expect(withRules.success).toBe(true);
    // Negative minutes are not a guideline.
    const negative = CalendarResponseSchema.safeParse({
      ...base,
      turnaroundRules: [
        { spaceId: null, eventType: null, name: "House default", minutes: -30, isActive: true },
      ],
    });
    expect(negative.success).toBe(false);
  });
});
