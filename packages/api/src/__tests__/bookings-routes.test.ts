import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";

process.env["DATABASE_URL"] = "postgresql://mock:mock@localhost/mock";
process.env["JWT_SECRET"] = "test-jwt-secret-that-is-at-least-32-characters-long";

const { buildServer } = await import("../index.js");

// ---------------------------------------------------------------------------
// Booking write surface (T-487/488/491) — auth + validation boundary through
// the real server, plus source-contract pins for the invariants that need a
// live database to exercise end-to-end (constraint race mapping, transaction
// shape, venue scoping order).
// ---------------------------------------------------------------------------

let server: FastifyInstance;

const VENUE_ID = "00000000-0000-4000-8000-000000000001";
const OTHER_VENUE_ID = "00000000-0000-4000-8000-000000000002";
const BOOKING_ID = "00000000-0000-4000-8000-000000000003";
const OWNER_ID = "00000000-0000-4000-8000-000000000099";

function signToken(payload: {
  id: string;
  email: string;
  role: string;
  venueId: string | null;
}): string {
  return JSON.stringify(payload);
}

const staffToken = (venueId: string = VENUE_ID): string =>
  signToken({ id: OWNER_ID, email: "staff@test.com", role: "staff", venueId });

const hallkeeperToken = (): string =>
  signToken({ id: OWNER_ID, email: "keeper@test.com", role: "hallkeeper", venueId: VENUE_ID });

function validHoldPayload(): Record<string, unknown> {
  return {
    venueId: VENUE_ID,
    spaceId: "00000000-0000-4000-8000-000000000010",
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

beforeAll(async () => {
  server = await buildServer();
});
afterAll(async () => {
  await server.close();
});

describe("booking routes — auth and validation boundary", () => {
  it("returns 401 without auth on every surface", async () => {
    const surfaces = [
      { method: "POST" as const, url: "/bookings", payload: validHoldPayload() },
      { method: "GET" as const, url: `/bookings/${BOOKING_ID}` },
      { method: "PATCH" as const, url: `/bookings/${BOOKING_ID}`, payload: { title: "X" } },
      {
        method: "POST" as const,
        url: `/bookings/${BOOKING_ID}/transition`,
        payload: { toState: "ink" },
      },
    ];
    for (const surface of surfaces) {
      const res = await server.inject(surface);
      expect(res.statusCode, `${surface.method} ${surface.url}`).toBe(401);
    }
  });

  it("rejects an unknown kind", async () => {
    const res = await server.inject({
      method: "POST",
      url: "/bookings",
      headers: { authorization: `Bearer ${staffToken()}` },
      payload: { ...validHoldPayload(), kind: "pencilled" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("rejects a hold missing its hygiene fields, naming each", async () => {
    const payload = validHoldPayload();
    delete payload["decisionAt"];
    delete payload["nextAction"];
    const res = await server.inject({
      method: "POST",
      url: "/bookings",
      headers: { authorization: `Bearer ${staffToken()}` },
      payload,
    });
    expect(res.statusCode).toBe(400);
    const body = JSON.parse(res.body) as { code: string; details: { path: unknown[] }[] };
    expect(body.code).toBe("VALIDATION_ERROR");
    const paths = body.details.flatMap((issue) => issue.path);
    expect(paths).toContain("decisionAt");
    expect(paths).toContain("nextAction");
  });

  it("rejects a rank on a non-hold", async () => {
    const res = await server.inject({
      method: "POST",
      url: "/bookings",
      headers: { authorization: `Bearer ${staffToken()}` },
      payload: { ...validHoldPayload(), kind: "ink", rank: 1 },
    });
    expect(res.statusCode).toBe(400);
  });

  it("rejects an inverted time window", async () => {
    const res = await server.inject({
      method: "POST",
      url: "/bookings",
      headers: { authorization: `Bearer ${staffToken()}` },
      payload: {
        ...validHoldPayload(),
        startsAt: "2026-09-19T23:30:00.000Z",
        endsAt: "2026-09-19T17:00:00.000Z",
      },
    });
    expect(res.statusCode).toBe(400);
  });

  it("refuses hallkeeper writes — the diary is staff/admin territory (review P1)", async () => {
    const created = await server.inject({
      method: "POST",
      url: "/bookings",
      headers: { authorization: `Bearer ${hallkeeperToken()}` },
      payload: validHoldPayload(),
    });
    expect(created.statusCode).toBe(403);
    expect((JSON.parse(created.body) as { code: string }).code).toBe("FORBIDDEN");

    const patched = await server.inject({
      method: "PATCH",
      url: `/bookings/${BOOKING_ID}`,
      headers: { authorization: `Bearer ${hallkeeperToken()}` },
      payload: { title: "Renamed" },
    });
    expect(patched.statusCode).toBe(403);
  });

  it("keeps hallkeeper reads open (read-facing ops role)", async () => {
    const res = await server.inject({
      method: "GET",
      url: `/bookings/${BOOKING_ID}`,
      headers: { authorization: `Bearer ${hallkeeperToken()}` },
    });
    expect(res.statusCode).not.toBe(401);
    expect(res.statusCode).not.toBe(403);
  });

  it("refuses cross-venue creation before touching booking data", async () => {
    const res = await server.inject({
      method: "POST",
      url: "/bookings",
      headers: { authorization: `Bearer ${staffToken(OTHER_VENUE_ID)}` },
      payload: validHoldPayload(),
    });
    expect(res.statusCode).toBe(403);
    expect((JSON.parse(res.body) as { code: string }).code).toBe("FORBIDDEN");
  });

  it("accepts a fully-hygienic hold shape before hitting the database", async () => {
    const res = await server.inject({
      method: "POST",
      url: "/bookings",
      headers: { authorization: `Bearer ${staffToken()}` },
      payload: validHoldPayload(),
    });
    expect(res.statusCode).not.toBe(400);
    expect(res.statusCode).not.toBe(401);
    expect(res.statusCode).not.toBe(403);
  });

  it("rejects lifecycle vocabulary outside the state list on transition", async () => {
    const res = await server.inject({
      method: "POST",
      url: `/bookings/${BOOKING_ID}/transition`,
      headers: { authorization: `Bearer ${staffToken()}` },
      payload: { toState: "confirmed" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("rejects kind/status edits through PATCH", async () => {
    const res = await server.inject({
      method: "PATCH",
      url: `/bookings/${BOOKING_ID}`,
      headers: { authorization: `Bearer ${staffToken()}` },
      payload: { kind: "ink" },
    });
    expect(res.statusCode).toBe(400);
  });
});

describe("enquiry→hold conversion (T-496)", () => {
  it("returns 401 without auth", async () => {
    const res = await server.inject({
      method: "POST",
      url: "/bookings/from-enquiry",
      payload: { enquiryId: BOOKING_ID },
    });
    expect(res.statusCode).toBe(401);
  });

  it("requires the full hygiene quartet at the schema boundary", async () => {
    const res = await server.inject({
      method: "POST",
      url: "/bookings/from-enquiry",
      headers: { authorization: `Bearer ${staffToken()}` },
      payload: {
        enquiryId: "00000000-0000-4000-8000-0000000000e1",
        startsAt: "2026-09-19T17:00:00.000Z",
        endsAt: "2026-09-19T23:30:00.000Z",
        // no decisionAt / ownerUserId / nextAction / nextActionDueAt
      },
    });
    expect(res.statusCode).toBe(400);
    const body = JSON.parse(res.body) as { code: string; details: { path: unknown[] }[] };
    expect(body.code).toBe("VALIDATION_ERROR");
    const paths = body.details.flatMap((issue) => issue.path);
    expect(paths).toContain("decisionAt");
    expect(paths).toContain("nextAction");
  });

  it("accepts a hygienic conversion shape before hitting the database", async () => {
    const res = await server.inject({
      method: "POST",
      url: "/bookings/from-enquiry",
      headers: { authorization: `Bearer ${staffToken()}` },
      payload: {
        enquiryId: "00000000-0000-4000-8000-0000000000e1",
        startsAt: "2026-09-19T17:00:00.000Z",
        endsAt: "2026-09-19T23:30:00.000Z",
        rank: 1,
        decisionAt: "2026-08-01T12:00:00.000Z",
        ownerUserId: OWNER_ID,
        nextAction: "Send the welcome pack.",
        nextActionDueAt: "2026-07-25T09:00:00.000Z",
      },
    });
    expect(res.statusCode).not.toBe(400);
    expect(res.statusCode).not.toBe(401);
    expect(res.statusCode).not.toBe(403);
  });

  it("source contract: venue scope from the enquiry, hold kind, provenance link, no enquiry lifecycle change", async () => {
    const source = await readFile(resolve("src/services/enquiry-hold.ts"), "utf-8");
    expect(source).toContain("canWriteBookings(actor, enquiry.venueId)");
    expect(source).toContain('kind: "hold"');
    expect(source).toContain("enquiryId: enquiry.id");
    // Conversion must not touch the enquiry's own state machine.
    expect(source).not.toContain("update(enquiries)");
    const route = await readFile(resolve("src/routes/bookings.ts"), "utf-8");
    expect(route).toContain("holdFromEnquiryCore(");
    expect(route).not.toContain("update(enquiries)");
  });
});

describe("diary.changed emissions (T-497)", () => {
  it("every mutation publishes AFTER its write succeeds", async () => {
    const source = await readFile(resolve("src/routes/bookings.ts"), "utf-8");
    const emissions = source.match(/publishDiaryChanged\(/g) ?? [];
    // Helper definition + create + patch + transition + conversion.
    expect(emissions.length).toBeGreaterThanOrEqual(5);
    // T-537: each route publishes only after its mutation core resolved OK —
    // the core call must precede the publish in every adapter.
    for (const core of ["createBookingCore(", "updateBookingCore(", "transitionBookingCore("]) {
      const coreIndex = source.indexOf(core);
      expect(coreIndex).toBeGreaterThan(-1);
      expect(source.indexOf("publishDiaryChanged(", coreIndex)).toBeGreaterThan(coreIndex);
    }
    // Fire-and-forget bus, never awaited on the hot path.
    expect(source).not.toContain("await publishDiaryChanged");
    // The cores stay transport-neutral: publication is a transport concern,
    // so the service must not emit (each transport publishes after commit).
    const coreSource = await readFile(resolve("src/services/booking-mutations.ts"), "utf-8");
    expect(coreSource).not.toContain("publishDiaryChanged");
    expect(coreSource).not.toContain("emit(");
  });
});

describe("booking mutation cores — source contract (extracted T-537, invariants unchanged)", () => {
  it("maps the exclusion-constraint race to a calm 409 and never a stack trace", async () => {
    const source = await readFile(resolve("src/services/booking-mutations.ts"), "utf-8");
    expect(source).toContain('const PG_EXCLUSION_VIOLATION = "23P01"');
    expect(source).toContain("INK_SLOT_TAKEN");
    expect(source).toContain("first to confirm wins");
  });

  it("checks write authority before any booking write", async () => {
    const source = await readFile(resolve("src/services/booking-mutations.ts"), "utf-8");
    expect(source.indexOf("canWriteBookings(actor, input.venueId)")).toBeGreaterThan(-1);
    expect(source.indexOf("canWriteBookings(actor, input.venueId)")).toBeLessThan(
      source.indexOf(".insert(bookings)"),
    );
  });

  it("runs transition, history, and ladder resequence in one transaction", async () => {
    const source = await readFile(resolve("src/services/booking-mutations.ts"), "utf-8");
    const txStart = source.indexOf("const outcome = await conn.transaction(async (tx) =>");
    expect(txStart).toBeGreaterThan(-1);
    const txBody = source.slice(txStart);
    expect(txBody).toContain("tx.insert(bookingStatusHistory)");
    // The ladder is reckoned and written by services/hold-ladder.ts, on this transaction.
    expect(txBody).toContain("ladderAfterLeaving(");
    expect(txBody).toContain("await closeLadder(tx,");
    expect(source).toContain("bookingStateToColumns(toState, row.kind)");
  });

  it("serialises concurrent hold exits: ordered FOR UPDATE lock + compare-and-set write (review P1)", async () => {
    const source = await readFile(resolve("src/services/booking-mutations.ts"), "utf-8");
    const txStart = source.indexOf("const outcome = await conn.transaction(async (tx) =>");
    const txBody = source.slice(txStart);
    // Deterministic lock order across the space's ladder rows, for every writer.
    const ladder = await readFile(resolve("src/services/hold-ladder.ts"), "utf-8");
    expect(ladder.slice(ladder.indexOf("export async function lockLadders("))).toMatch(/orderBy\(asc\(bookings\.id\)\)\s*\.for\("update"\)/u);
    // The lock precedes the state write inside the transaction.
    expect(txBody).toContain("await lockLadders(tx, [row.spaceId])");
    expect(txBody.indexOf("lockLadders(tx,")).toBeLessThan(txBody.indexOf(".update(bookings)"));
    // CAS: the write re-asserts the kind/status the transition was derived from.
    expect(txBody).toContain("eq(bookings.kind, row.kind)");
    expect(txBody).toContain("eq(bookings.status, row.status)");
    expect(source).toContain("BOOKING_STATE_CHANGED");
  });

  it("treats exited bookings as history — PATCH refuses them (review P2)", async () => {
    const source = await readFile(resolve("src/services/booking-mutations.ts"), "utf-8");
    expect(source).toContain("BOOKING_NOT_ACTIVE");
    expect(source).toContain('row.status !== "active"');
  });

  it("validates a cross-lane move's target space against the venue (the Board)", async () => {
    const source = await readFile(resolve("src/services/booking-mutations.ts"), "utf-8");
    expect(source).toContain("patch.spaceId !== undefined");
    // The target is read live at the booking's venue, under the room's lock
    // (admin-venues-3); room-delete-writers-postgres proves the behaviour.
    expect(source).toContain("lockLiveRoom(conn, row.venueId, patch.spaceId ?? row.spaceId)");
    expect(source).toContain("spaceId: patch.spaceId ?? row.spaceId");
    const liveness = await readFile(resolve("src/services/room-liveness.ts"), "utf-8");
    expect(liveness).toContain("eq(spaces.id, spaceId), eq(spaces.venueId, venueId), isNull(spaces.deletedAt)");
  });

  it("scopes diary writes to the roles that ink the diary while reads keep the shared venue policy", async () => {
    const coreSource = await readFile(resolve("src/services/booking-mutations.ts"), "utf-8");
    // Goal 19 D2 and Blake's decision of 10 October 2026: only the office,
    // staff and admin, inks a time. Sales and manager (goal 18 §6 decision
    // 6a) lost the write with S6; the hallkeeper was never in it, so the
    // write set stays strictly narrower than the read policy below.
    expect(coreSource).toContain('new Set(["staff", "admin"])');
    expect(coreSource).not.toContain('DIARY_WRITE_ROLES: ReadonlySet<string> = new Set(["staff", "admin", "manager", "sales"])');
    // Owning a hold is not writing the Diary: the owner set keeps sales and manager.
    expect(coreSource).toContain('HOLD_OWNER_ROLES: ReadonlySet<string> = new Set([...DIARY_WRITE_ROLES, "manager", "sales"])');
    expect(coreSource).not.toContain('"hallkeeper", "sales"]);');
    expect(coreSource).toContain("canWriteBookings(actor, input.venueId)");
    // Reads use the Diary's read policy, canReadDiary: the venue floor and
    // sales, who pencils the holds (the hallkeeper stays read-facing through
    // the write gates above). Since the reviewer P2 fold-in, GET /:id routes
    // through loadAccessibleBooking, the ONE copy of the fetch + read check
    // the mutation cores already use.
    const routeSource = await readFile(resolve("src/routes/bookings.ts"), "utf-8");
    expect(routeSource).toContain("loadAccessibleBooking(db, request.user, params.data.id)");
    expect(coreSource).toContain("canReadDiary(actor, row.venueId)");
  });

  it("enforces hold hygiene on edits of live holds", async () => {
    const source = await readFile(resolve("src/services/booking-mutations.ts"), "utf-8");
    expect(source).toContain("HOLD_HYGIENE_REQUIRED");
    expect(source).toContain("holdHygieneIssues");
  });

  it("clears the ladder rank on promotion to ink", async () => {
    const source = await readFile(resolve("src/services/booking-mutations.ts"), "utf-8");
    // Ink clears the rank; a hold keeps its place, or takes the one given
    // when interest only is made provisional (roadmap N3).
    expect(source).toContain('rank: columns.kind !== "hold" ? null : place?.rank ?? current.rank');
  });

  it("carries no unsupported claim language", async () => {
    for (const file of ["src/routes/bookings.ts", "src/services/booking-mutations.ts"]) {
      const source = await readFile(resolve(file), "utf-8");
      expect(source).not.toContain("certified safe");
      expect(source).not.toContain("fire approved");
      expect(source).not.toContain("legally compliant");
    }
  });
});

// ---------------------------------------------------------------------------
// The booking → event link (`bookings.event_id`): the bind, migration 0090.
//
// Every hold and ink is written together with its event, in the booking's
// own transaction (services/event-binding.ts), and the database refuses one
// without (bookings_bound_to_event). These pins state the shape of the
// writers so the next reader does not have to infer it; the behaviour itself
// is proven on PostgreSQL in booking-event-bind-postgres.test.ts.
// ---------------------------------------------------------------------------
describe("booking → event link (bookings.event_id, the bind)", () => {
  it("rejects a malformed eventId at the schema boundary", async () => {
    const res = await server.inject({
      method: "POST",
      url: "/bookings",
      headers: { authorization: `Bearer ${staffToken()}` },
      payload: { ...validHoldPayload(), eventId: "not-a-uuid" },
    });
    expect(res.statusCode).toBe(400);
    const body = JSON.parse(res.body) as { code: string; details: { path: unknown[] }[] };
    expect(body.code).toBe("VALIDATION_ERROR");
    expect(body.details.flatMap((issue) => issue.path)).toContain("eventId");
  });

  it("create binds the event, checked to be this venue's, BEFORE inserting, in the same transaction", async () => {
    const source = await readFile(resolve("src/services/booking-mutations.ts"), "utf-8");
    const create = source.slice(source.indexOf("export async function createBookingCore"), source.indexOf("export async function updateBookingCore"));
    const transaction = create.indexOf("conn.transaction(");
    const bind = create.indexOf("bindBookingToEvent(tx,");
    const write = create.indexOf(".insert(bookings)");
    expect(transaction).toBeGreaterThan(-1);
    // Tenant safety: the venue check must precede the write, never follow it.
    expect(transaction).toBeLessThan(bind);
    expect(bind).toBeLessThan(write);
    expect(create).toContain("if (!bound.ok) return EVENT_VENUE_MISMATCH;");
    const binding = await readFile(resolve("src/services/event-binding.ts"), "utf-8");
    expect(binding).toContain("row.venueId !== seed.venueId");
  });

  it("update may move a booking to another event of its venue; a hold or ink is never parted from its event", async () => {
    const source = await readFile(resolve("src/services/booking-mutations.ts"), "utf-8");
    expect(source).toContain("if (patch.eventId === null && bookingKindNeedsEvent(row.kind)) return EVENT_REQUIRED;");
    expect(source).toContain("patch.eventId !== undefined && patch.eventId !== null && patch.eventId !== row.eventId");
    // undefined means "not supplied" (keep it); null detaches interest only.
    // `??` would collapse those two, so the `=== undefined` test is load-bearing.
    expect(source).toContain("eventId: patch.eventId === undefined ? row.eventId : patch.eventId");
  });

  it("the enquiry conversion writes its hold with the event it binds, in one transaction", async () => {
    const source = await readFile(resolve("src/services/enquiry-hold.ts"), "utf-8");
    const conversion = source.slice(source.indexOf("export async function holdFromEnquiryCore"));
    expect(conversion).not.toContain("eventId: null");
    const transaction = conversion.indexOf("conn.transaction(");
    const bind = conversion.indexOf("bindBookingToEvent(tx,");
    const write = conversion.indexOf(".insert(bookings)");
    expect(transaction).toBeGreaterThan(-1);
    expect(transaction).toBeLessThan(bind);
    expect(bind).toBeLessThan(write);
    expect(conversion).toContain('{ join: "enquiry", enquiryId: enquiry.id }');
    expect(conversion).toContain("eventId: bound.eventId");
    // Canon §1 still holds: the enquiry's own lifecycle is untouched.
    expect(source).toContain("enquiry axis stay independent");
  });

  it("the serializer carries the link, so the board sees it without a second fetch", async () => {
    const source = await readFile(resolve("src/services/booking-mutations.ts"), "utf-8");
    expect(source).toContain("eventId: row.eventId");
  });
});

describe("a hold's title from an enquiry with a blank name (blank-enquiry-name)", () => {
  it("names the hold after the enquiry's email when its stored name is blank", async () => {
    const { enquiryTitleName } = await import("../routes/bookings.js");
    const guestPhone = "07700 900123";
    expect(enquiryTitleName({ name: "", email: "ada@example.com", guestPhone })).toBe("ada@example.com");
    expect(enquiryTitleName({ name: "   ", email: "ada@example.com", guestPhone })).toBe("ada@example.com");
    expect(enquiryTitleName({ name: " Ada Lovelace ", email: "ada@example.com", guestPhone })).toBe("Ada Lovelace");
    // A caller who gave no email (T-1024): the number they rang from.
    expect(enquiryTitleName({ name: "", email: null, guestPhone })).toBe("07700 900123");
    expect(enquiryTitleName({ name: "Ada Lovelace", email: null, guestPhone })).toBe("Ada Lovelace");
  });

  it("uses that name for both the conversion and the viewing titles, kept to 200 characters", async () => {
    const source = await readFile(resolve("src/routes/bookings.ts"), "utf-8");
    const conversion = await readFile(resolve("src/services/enquiry-hold.ts"), "utf-8");
    const viewing = source.slice(source.indexOf('server.post("/viewings"'));
    // The conversion takes its default title from the one statement of the
    // naming, which titles by that name and cuts at a booking title's length
    // (event-spine-writers-postgres pins the titles it produces).
    expect(conversion).toContain("const naming = enquiryEventNaming(enquiry);");
    expect(conversion).toContain("const title = input.title ?? naming.title;");
    const naming = await readFile(resolve("src/services/enquiry-event.ts"), "utf-8");
    const { BOOKING_TITLE_LENGTH } = await import("../services/event-binding.js");
    expect(BOOKING_TITLE_LENGTH).toBe(200);
    expect(naming).toContain("const who = enquiryTitleName(enquiry);");
    expect(naming).toContain("`.slice(0, BOOKING_TITLE_LENGTH);");
    expect(viewing).toContain("email: enquiries.email");
    expect(viewing).toContain("enquiryTitleName(enquiry).slice(0, BOOKING_TITLE_LENGTH)");
    expect(source).not.toContain("enquiry.name.slice(");
  });
});
