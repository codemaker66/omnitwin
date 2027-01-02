import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { LightMyRequestResponse } from "fastify";
import { ACTIVITY_TYPES, type ActivityType } from "@omnitwin/types";
import { Client, Pool } from "pg";
import type { Database } from "../db/client.js";
import * as schema from "../db/schema.js";
import { eventRoutes } from "../routes/events.js";
import { noteRoutes } from "../routes/notes.js";
import { peopleRoutes } from "../routes/people.js";
import { proposalRoutes, proposalShareRoutes } from "../routes/proposals.js";
import { eventDayEventRoutes, eventDayOpsTaskRoutes } from "../routes/event-day-ops.js";
import { eventPlanLifecycleRoutes } from "../routes/event-plan-lifecycle.js";
import { hallkeeperSheetRoutes } from "../routes/hallkeeper-sheet.js";
import { opsHandoffRoutes } from "../routes/ops-handoff.js";
import { agreementNoticeWords } from "../services/contracts.js";
import { insertBoundBookings } from "../services/event-binding.js";
import { invitationKey } from "../services/event-invitations.js";
import { guestLeadLockKey } from "../services/guest-lead-lock.js";
import { removeLapsedPieceNotes } from "../services/piece-note-retention.js";
import { HOLD_NOTICE_ROLES } from "../services/booking-mutations.js";
import { createEventDayIssue, updateOpsTaskStatus } from "../services/event-day-ops.js";
import { writeFreedNotices, writePromotionNotices, writeTakenBackNotices, type PromotedHoldForNotice, type PromotionNotice } from "../services/hold-promotion.js";
import { approveSnapshot, createSnapshot } from "../services/sheet-snapshot.js";
import { ENQUIRY_FIELDS, ERASED_NAME, eraseLockedPerson, findEnquiryRecords, findPersonRecords, keptRecord, lastInTouch } from "../services/people-erasure.js";
import { lockPerson } from "../services/people-records.js";
import { billToDue, eraseLapsedPeople, loneEnquiryDue, PEOPLE_RETENTION_START_VARIABLE } from "../services/people-retention.js";
import { openPeopleFixture, PLATFORM_TARGET, type PeopleFixture, type PeopleFixtureUser } from "./support/people-platform-fixture.js";

// ---------------------------------------------------------------------------
// Erasing a person from the People Book (release audit people-privacy-5), on
// the migrated disposable database: what goes is spread over a dozen tables,
// and only real rows show the chain of merged records, the venue scope, an
// address two people share, and the booking or contract a venue must keep.
//
// Opt-in, disposable PostgreSQL only. Never consults DATABASE_URL or .env.
// ---------------------------------------------------------------------------

function only<T>(rows: readonly T[], what: string): T {
  const [row] = rows;
  if (row === undefined) throw new Error(`The fixture wrote no ${what}`);
  return row;
}

const deskPath = (proposalId: string): string => `/dashboard?view=proposals&proposal=${proposalId}`;

/** A step of a plan, as EXPLAIN (FORMAT JSON) gives it: a table it reads, and the name the statement gives that table. */
interface PlanStep {
  readonly "Relation Name"?: string;
  readonly Alias?: string;
  readonly Plans?: readonly PlanStep[];
}

// Thirty seconds a case: the two-connection cases wait on several locks in
// turn (each wait polls up to ten seconds), which the default ten-second case
// budget can cut short on a loaded machine.
describe.skipIf(PLATFORM_TARGET === undefined)("erasing a person on the migrated disposable database", { timeout: 30_000 }, () => {
  let f: PeopleFixture;
  let spaceId: string;
  let otherSpaceId: string;
  beforeAll(async () => {
    f = await openPeopleFixture(async (server, db) => {
      await server.register(peopleRoutes, { db, prefix: "/people" });
      await server.register(proposalShareRoutes, { db, prefix: "/proposal-share" });
      await server.register(proposalRoutes, { db, prefix: "/proposals" });
      await server.register(noteRoutes, { db, prefix: "/venues" });
      await server.register(eventRoutes, { db, prefix: "/events" });
      await server.register(eventDayEventRoutes, { db, prefix: "/events" });
      await server.register(eventPlanLifecycleRoutes, { db, prefix: "/events" });
      await server.register(opsHandoffRoutes, { db, prefix: "/ops" });
      await server.register(eventDayOpsTaskRoutes, { db, prefix: "/ops-tasks" });
      await server.register(hallkeeperSheetRoutes, { db, prefix: "/hallkeeper" });
    });
    const room = (venueId: string) => ({ id: randomUUID(), venueId, name: "TEST ONLY Saloon", slug: `saloon-${randomUUID()}`,
      widthM: "8", lengthM: "12", heightM: "4", floorPlanOutline: [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 12 }, { x: 0, y: 12 }] });
    const here = room(f.venueId);
    const there = room(f.otherVenueId);
    await f.db.insert(schema.spaces).values([here, there]);
    spaceId = here.id;
    otherSpaceId = there.id;
  }, 120_000);
  // The fixture removes its venues' people, enquiries, deals and rooms; the
  // rows this file adds beside them go first, and the venue-less ones by key.
  const receiptKeys: string[] = [];
  const leadEmails: string[] = [];
  const peopleIds: string[] = [];
  afterAll(async () => {
    if (f !== undefined) {
      const venues = [f.venueId, f.otherVenueId];
      for (const table of ["activities", "proposal_deposit_requests", "proposals", "event_plan_notifications", "bookings", "opportunities", "events", "configurations"]) {
        await f.pool.query(`DELETE FROM ${table} WHERE venue_id = ANY($1::uuid[])`, [venues]);
      }
      await f.pool.query("DELETE FROM email_sends WHERE idempotency_key = ANY($1::text[])", [receiptKeys]);
      await f.pool.query("DELETE FROM guest_leads WHERE email = ANY($1::text[])", [leadEmails]);
      await f.pool.query("DELETE FROM general_audit_log WHERE target_id = ANY($1::text[])", [peopleIds]);
      // The sheet approval and the pack compile record their actor.
      await f.pool.query("DELETE FROM general_audit_log WHERE actor_user_id = ANY($1::uuid[])", [Object.values(f.users)]);
    }
    await watcher?.end();
    await f?.close();
  });

  // The lock polls go through a client of their own, never the fixture's pool
  // of four, which a case's erasure and its writers can fill while they wait.
  let watcher: Client | undefined;
  async function watching(): Promise<Client> {
    if (watcher === undefined) {
      if (PLATFORM_TARGET === undefined) throw new Error("No platform database");
      const client = new Client({ connectionString: PLATFORM_TARGET });
      await client.connect();
      watcher = client;
    }
    return watcher;
  }

  /** Keeps a request or pass a case starts, so the case's finally can let it
   *  settle once the holder lets go: a case that fails mid-wait leaves nothing
   *  running into the next. The case still sees its rejection when it awaits it. */
  function kept<T>(inFlight: Promise<unknown>[], promise: Promise<T>): Promise<T> {
    inFlight.push(promise.catch(() => undefined));
    return promise;
  }

  function post(url: string, who: PeopleFixtureUser, payload: object = {}): Promise<LightMyRequestResponse> {
    return f.server.inject({ method: "POST", url, headers: f.bearer(who), payload });
  }

  async function enquiry(input: {
    venueId?: string; email: string | null; guestEmail?: string; phone?: string; contactId?: string | null; name?: string; createdAt?: Date;
  }): Promise<string> {
    const rows = await f.db.insert(schema.enquiries).values({
      venueId: input.venueId ?? f.venueId, spaceId: input.venueId === f.otherVenueId ? otherSpaceId : spaceId,
      name: input.name ?? "TEST ONLY guest", guestName: input.name ?? null, email: input.email, guestEmail: input.guestEmail ?? input.email,
      guestPhone: input.phone ?? null, contactId: input.contactId ?? null,
      ...(input.createdAt === undefined ? {} : { createdAt: input.createdAt, updatedAt: input.createdAt }),
    }).returning({ id: schema.enquiries.id });
    return only(rows, "enquiry").id;
  }

  async function proposal(input: {
    venueId?: string; enquiryId?: string | null; opportunityId?: string | null; title?: string; acceptedName?: string | null;
    sentAt?: Date; madeAt?: Date; layoutId?: string;
  }): Promise<string> {
    const rows = await f.db.insert(schema.proposals).values({
      venueId: input.venueId ?? f.venueId, enquiryId: input.enquiryId ?? null, opportunityId: input.opportunityId ?? null,
      title: input.title ?? "TEST ONLY proposal", acceptedName: input.acceptedName ?? null, sentAt: input.sentAt ?? null,
      configurationId: input.layoutId ?? null,
      ...(input.madeAt === undefined ? {} : { createdAt: input.madeAt, updatedAt: input.madeAt }),
    }).returning({ id: schema.proposals.id });
    return only(rows, "proposal").id;
  }

  async function comment(proposalId: string, input: {
    authorType?: "client" | "staff"; authorEmail?: string | null; authorName?: string | null; body: string; createdAt?: Date;
    kind?: "comment" | "approval_note";
  }): Promise<string> {
    const rows = await f.db.insert(schema.proposalComments).values({
      proposalId, kind: input.kind ?? "comment", authorType: input.authorType ?? "client", authorEmail: input.authorEmail ?? null,
      authorName: input.authorName ?? null, body: input.body,
      ...(input.createdAt === undefined ? {} : { createdAt: input.createdAt }),
    }).returning({ id: schema.proposalComments.id });
    return only(rows, "comment").id;
  }

  async function deal(input: { title?: string; primaryContactId?: string | null; sourceEnquiryId?: string | null; at?: Date }): Promise<string> {
    return only(await f.db.insert(schema.opportunities).values({ venueId: f.venueId, title: input.title ?? "TEST ONLY deal",
      primaryContactId: input.primaryContactId ?? null, sourceEnquiryId: input.sourceEnquiryId ?? null,
      ...(input.at === undefined ? {} : { createdAt: input.at, updatedAt: input.at }) })
      .returning({ id: schema.opportunities.id }), "deal").id;
  }

  async function shareLink(proposalId: string): Promise<void> {
    await f.pool.query("INSERT INTO proposal_share_tokens (proposal_id, token_hash, token_prefix) VALUES ($1, $2, 'TESTONLY')",
      [proposalId, randomUUID().replaceAll("-", "").padEnd(64, "0")]);
  }

  /** A change in the event's feed copying what the client wrote, with the
   *  notice it raised, as client-answer-notice writes them. */
  async function changeCopy(input: {
    eventId: string; proposalId: string; sourceKind: "proposal_comment" | "proposal_response"; sourceId: string; label: string;
  }): Promise<{ change: string; notice: string }> {
    const title = `${input.label} wrote about the proposal`;
    const summary = `Version 1. “${input.label}: our son has a nut allergy”`;
    const rows = await f.db.insert(schema.eventPlanChanges).values({
      eventId: input.eventId, venueId: f.venueId, proposalId: input.proposalId, actorRole: "client", actorLabel: input.label,
      sourceKind: input.sourceKind, sourceId: input.sourceId, title, summary, affectedSurfaces: ["comments"], audienceRoles: ["staff"],
    }).returning({ id: schema.eventPlanChanges.id });
    const change = only(rows, "change").id;
    const notices = await f.db.insert(schema.eventPlanNotifications).values({
      changeId: change, eventId: input.eventId, venueId: f.venueId, audienceRole: "staff", title, body: summary,
    }).returning({ id: schema.eventPlanNotifications.id });
    return { change, notice: only(notices, "notice").id };
  }

  /** A venue notice with no change or event behind it, as notifyCommercialTeam writes. */
  async function notice(input: { body: string; actionPath: string; createdAt?: Date }): Promise<string> {
    const rows = await f.db.insert(schema.eventPlanNotifications).values({
      venueId: f.venueId, audienceRole: "staff", title: "TEST ONLY notice", body: input.body, actionPath: input.actionPath,
      ...(input.createdAt === undefined ? {} : { createdAt: input.createdAt }),
    }).returning({ id: schema.eventPlanNotifications.id });
    return only(rows, "notice").id;
  }

  /** What a call or a note can be on, by its column. */
  interface NoteOn {
    readonly contactId?: string;
    readonly clientAccountId?: string;
    readonly enquiryId?: string;
    readonly opportunityId?: string;
    readonly eventId?: string;
    readonly bookingId?: string;
  }

  /** A call the team kept on these, as services/notes.ts writes one. */
  async function noted(on: NoteOn, body: string, options: { venueId?: string; at?: Date; kind?: ActivityType } = {}): Promise<string> {
    const type = options.kind ?? "call";
    return only(await f.db.insert(schema.activities).values({ venueId: options.venueId ?? f.venueId, ...on, type, direction: type === "call" ? "in" : null, body,
      createdBy: f.users.staff, ...(options.at === undefined ? {} : { createdAt: options.at }) }).returning({ id: schema.activities.id }), "note").id;
  }

  async function count(sql: string, params: unknown[]): Promise<number> {
    const { rows } = await f.pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${sql}`, params);
    return rows[0]?.n ?? -1;
  }

  async function value(sql: string, params: unknown[]): Promise<unknown> {
    const { rows } = await f.pool.query<{ value: unknown }>(sql, params);
    return rows[0]?.value;
  }

  async function arrivedAt(enquiryId: string): Promise<Date> {
    const at = (await f.pool.query<{ at: Date }>("SELECT created_at AS at FROM enquiries WHERE id = $1", [enquiryId])).rows[0]?.at;
    if (at === undefined) throw new Error("The enquiry has no time");
    return new Date(at.getTime() + 2000);
  }

  /** An event on its own day with one booking on it, as the Diary binds them. */
  let day = 0;
  async function bookedEvent(input: {
    clientAccountId?: string; opportunityId?: string; enquiryId?: string | null;
    kind?: "ink" | "hold"; status?: "active" | "released";
    title?: string; eventName?: string; clientName?: string;
  }): Promise<string> {
    day += 1;
    const eventId = randomUUID();
    const startsAt = new Date(Date.UTC(2027, 0, day, 18));
    const endsAt = new Date(Date.UTC(2027, 0, day, 23));
    await f.db.insert(schema.events).values({ id: eventId, venueId: f.venueId, name: input.eventName ?? "TEST ONLY event", startsAt, endsAt,
      clientName: input.clientName ?? null, clientAccountId: input.clientAccountId ?? null, opportunityId: input.opportunityId ?? null });
    await f.db.insert(schema.bookings).values({ venueId: f.venueId, spaceId, eventId, enquiryId: input.enquiryId ?? null,
      kind: input.kind ?? "ink", status: input.status ?? "active", title: input.title ?? "TEST ONLY booking", startsAt, endsAt,
      ...(input.kind === "hold"
        ? { rank: 1, decisionAt: endsAt, nextAction: "TEST ONLY follow up", nextActionDueAt: startsAt, ownerUserId: f.users.staff }
        : {}) });
    return eventId;
  }

  async function refused(person: string, code: "PERSON_HAS_BOOKING" | "PERSON_HAS_CONTRACT"): Promise<void> {
    const answer = await post(`/people/${person}/erase`, "admin");
    expect(answer.statusCode, answer.body).toBe(409);
    expect(answer.json<{ code: string }>().code).toBe(code);
    expect(await count("contacts WHERE id = $1 AND erased_at IS NULL", [person])).toBe(1);
  }

  async function merge(merged: string, survivor: string): Promise<string> {
    const answer = await post(`/people/${merged}/merge`, "staff", { survivorId: survivor });
    expect(answer.statusCode, answer.body).toBe(201);
    return answer.json<{ data: { mergeId: string } }>().data.mergeId;
  }

  /** A layout, with planner instructions when given (configurations.metadata). */
  async function layout(name: string, instructions?: Record<string, unknown>): Promise<string> {
    return only(await f.db.insert(schema.configurations).values({ venueId: f.venueId, spaceId, name, layoutStyle: "dinner-rounds",
      ...(instructions === undefined ? {} : { metadata: { instructions } }) }).returning({ id: schema.configurations.id }), "layout").id;
  }

  /** An event made from a layout, as staff link one (event_configuration_links). */
  async function laidOutFrom(eventId: string, layoutId: string): Promise<void> {
    await f.db.insert(schema.eventConfigurationLinks).values({ eventId, configurationId: layoutId, linkType: "source_configuration" });
  }

  /** A Diary entry through the bind core, as the product writes one: from an
   *  enquiry it makes the event itself, with no deal on it. In another year
   *  than bookedEvent's, since both count the same days in the one room. */
  async function bound(input: { enquiryId?: string; kind: "ink" | "hold"; title: string }): Promise<{ id: string; eventId: string }> {
    day += 1;
    const startsAt = new Date(Date.UTC(2028, 0, day, 18));
    const [row] = await insertBoundBookings(f.db, [{ venueId: f.venueId, spaceId, kind: input.kind, title: input.title,
      createdBy: f.users.staff, startsAt, endsAt: new Date(startsAt.getTime() + 5 * 3600_000),
      ...(input.enquiryId === undefined ? {} : { enquiryId: input.enquiryId }),
      ...(input.kind === "hold"
        ? { rank: 1, decisionAt: startsAt, nextAction: "TEST ONLY follow up", nextActionDueAt: startsAt, ownerUserId: f.users.staff }
        : {}) }]);
    if (row === undefined || row.eventId === null) throw new Error("The bind core made no event");
    return { id: row.id, eventId: row.eventId };
  }

  /** A client's share link to a proposal, as the desk issues one; the token. */
  async function issuedLink(proposalId: string): Promise<string> {
    const token = randomBytes(32).toString("base64url");
    await f.pool.query("INSERT INTO proposal_share_tokens (proposal_id, token_hash, token_prefix) VALUES ($1, $2, $3)",
      [proposalId, createHash("sha256").update(token, "utf8").digest("hex"), token.slice(0, 8)]);
    return token;
  }

  /** Waits until another connection is held up on a row lock in the table:
   *  a statement locking it FOR UPDATE (the erasure's ordered locks, a held
   *  proposal), or in the mode given, that waits on a lock. */
  async function waitForLockWait(table: string, mode = "for update", atLeast = 1): Promise<void> {
    await waitForStatement(`%from "${table}"%${mode}%`, `${mode} in ${table}`, atLeast);
  }

  /** Waits until at least so many statements like the pattern (ILIKE) wait on a lock. */
  async function waitForStatement(pattern: string, what: string, atLeast = 1): Promise<void> {
    const watch = await watching();
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const { rows } = await watch.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE $1`,
        [pattern]);
      if ((rows[0]?.n ?? 0) >= atLeast) return;
      await new Promise((resolve) => { setTimeout(resolve, 100); });
    }
    const { rows: waiting } = await watch.query<{ query: string }>(
      "SELECT left(query, 160) AS query FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'");
    throw new Error(`Nothing waited on a lock: ${what}; waiting instead: ${waiting.map((row) => row.query).join(" | ") || "nothing"}`);
  }

  it("erases a person and every record merged into them, every personal field, at this venue and nowhere else", async () => {
    const tag = randomUUID().slice(0, 8);
    const mainEmail = `morag.erase-${tag}@example.test`;
    const oldEmail = `m.erase-${tag}@example.test`;
    const oldestEmail = `morag.e-${tag}@example.test`;
    const person = await f.addPerson({ name: "Morag Erasable", emails: [mainEmail], phones: ["+44 7700 900111"] });
    const duplicate = await f.addPerson({ name: "M. Erasable", emails: [oldEmail], phones: ["+44 7700 900112"] });
    const oldest = await f.addPerson({ name: "Morag E.", emails: [oldestEmail] });
    // Every personal column, on the records. She has no job title, so the
    // merge fills hers from the duplicate's, and its snapshot says so.
    await f.pool.query(
      `UPDATE contacts SET given_name = 'Morag', family_name = 'Erasable', role_label = 'Erasable role',
         postal_address = '1 Erasable Lane', notes = 'Erasable notes', source_system = 'crm', source_id = $2 WHERE id = $1`,
      [person, `erasable-${tag}`],
    );
    await f.pool.query(
      `UPDATE contacts SET given_name = 'M.', family_name = 'Erasable', job_title = 'Erasable clerk', role_label = 'Erasable alias',
         postal_address = '9 Erasable Close', notes = 'Erasable duplicate notes', source_system = 'crm', source_id = $2 WHERE id = $1`,
      [duplicate, `dup-erasable-${tag}`],
    );
    const guild = await f.addOrganisation({ name: "TEST ONLY Guild", kind: "organisation" });
    const club = await f.addOrganisation({ name: "TEST ONLY Club", kind: "organisation" });
    const member = "INSERT INTO account_memberships (venue_id, contact_id, client_account_id, is_primary, role_label) VALUES ($1, $2, $3, false, $4)";
    await f.pool.query(member, [f.venueId, person, guild, "Erasable member"]);
    await f.pool.query(member, [f.venueId, duplicate, club, "Erasable alias member"]);
    // A chain two deep: the oldest record into the duplicate, the duplicate into her.
    const oldestMerge = await merge(oldest, duplicate);
    const mergeId = await merge(duplicate, person);
    expect(await value("SELECT jsonb_array_length(snapshot->'survivorFilled') AS value FROM record_merges WHERE id = $1", [mergeId]))
      .toBeGreaterThan(0);
    // A merge into her that was undone: that person is live again, and keeps their history.
    const parted = await f.addPerson({ name: "Ruth Parted", emails: [`ruth.parted-${tag}@example.test`] });
    const partedMerge = await merge(parted, person);
    const undone = await post(`/people/merges/${partedMerge}/undo`, "staff");
    expect(undone.statusCode, undone.body).toBeLessThan(300);

    const asked = await enquiry({ email: mainEmail, contactId: person });
    const elsewhere = await enquiry({ venueId: f.otherVenueId, email: oldEmail });
    const otherVenuesReceipt = `enquiry-acknowledged:${elsewhere}`;
    const receipts = [`enquiry-acknowledged:${asked}`, `enquiry-new:${asked}:${randomUUID()}`, otherVenuesReceipt];
    receiptKeys.push(...receipts);
    leadEmails.push(mainEmail, oldEmail);
    peopleIds.push(person, duplicate, oldest, parted);
    await f.db.insert(schema.emailSends).values([
      { idempotencyKey: receipts[0] ?? "", recipient: mainEmail, subject: "TEST ONLY thanks" },
      { idempotencyKey: receipts[1] ?? "", recipient: "staff@example.test", subject: "TEST ONLY new enquiry" },
      { idempotencyKey: otherVenuesReceipt, recipient: oldEmail, subject: "TEST ONLY elsewhere" },
    ]);
    await f.db.insert(schema.guestLeads).values([{ email: mainEmail, name: "Morag Erasable" }, { email: oldEmail, name: "M. Erasable" }]);

    // Sales and staff may work the People Book, not erase from it; another
    // venue's team cannot see the person at all; a merged record is erased
    // through the person it was merged into.
    expect((await post(`/people/${person}/erase`, "sales")).statusCode).toBe(403);
    expect((await post(`/people/${person}/erase`, "staff")).statusCode).toBe(403);
    expect((await post(`/people/${person}/erase`, "otherStaff")).statusCode).toBe(404);
    const tombstone = await post(`/people/${duplicate}/erase`, "admin");
    expect(tombstone.statusCode, tombstone.body).toBe(409);
    expect(tombstone.json<{ code: string; mergedIntoId: string }>()).toMatchObject({ code: "MERGED", mergedIntoId: person });
    expect(await count("contacts WHERE id = $1 AND erased_at IS NULL", [person])).toBe(1);

    const erased = await post(`/people/${person}/erase`, "admin");
    expect(erased.statusCode, erased.body).toBe(200);
    expect(erased.json<{ data: { counts: unknown } }>().data.counts).toEqual({
      people: 3, contactPoints: 5, mergeSnapshots: 2, households: 0,
      enquiries: 1, guestLeads: 1, emailReceipts: 2, comments: 0, notes: 0, changeCopies: 0, notices: 0, proposals: 0, eventPages: 0, reworded: 0,
    });

    const { rows: people } = await f.pool.query<Record<string, unknown>>(
      `SELECT name, email, phone, given_name, family_name, job_title, role_label, postal_address, notes, source_system, source_id,
              erased_at, deleted_at
         FROM contacts WHERE id = ANY($1::uuid[])`, [[person, duplicate, oldest]]);
    expect(people).toHaveLength(3);
    for (const row of people) {
      expect(row).toMatchObject({
        name: "Erased", email: null, phone: null, given_name: null, family_name: null, job_title: null, role_label: null,
        postal_address: null, notes: null, source_system: null, source_id: null,
      });
      expect(row["erased_at"]).not.toBeNull();
      expect(row["deleted_at"]).not.toBeNull();
    }
    expect(await count("contact_points WHERE contact_id = ANY($1::uuid[])", [[person, duplicate, oldest]])).toBe(0);
    expect(await count("account_memberships WHERE contact_id = ANY($1::uuid[]) AND role_label IS NOT NULL", [[person, duplicate, oldest]])).toBe(0);
    // The snapshots that copied her lose the copy: names, addresses, phones,
    // import ids, membership labels and what the merge filled in.
    const { rows: snapshots } = await f.pool.query<{ snapshot: unknown }>(
      "SELECT snapshot FROM record_merges WHERE id = ANY($1::uuid[])", [[mergeId, oldestMerge]]);
    expect(snapshots).toHaveLength(2);
    // The phones by their whole number: a bare "7700" also matched timestamps (".877000Z") and ids, at random.
    expect(JSON.stringify(snapshots)).not.toMatch(/erasable|erase-|morag|(?:\+?44|0) ?7700 ?90011[12]|M\.|crm/iu);
    // The undone merge copied someone live again: it is theirs, untouched.
    expect(JSON.stringify(await value("SELECT snapshot AS value FROM record_merges WHERE id = $1", [partedMerge]))).toMatch(/Ruth Parted/u);
    expect(await count("contacts WHERE id = $1 AND erased_at IS NULL AND name = 'Ruth Parted'", [parted])).toBe(1);

    expect(await count("enquiries WHERE id = $1", [asked])).toBe(0);
    expect(await count("enquiries WHERE id = $1", [elsewhere])).toBe(1);
    expect(await count("email_sends WHERE idempotency_key LIKE $1", [`%${asked}%`])).toBe(0);
    expect(await count("email_sends WHERE idempotency_key = $1", [otherVenuesReceipt])).toBe(1);
    // The old address still has another venue's enquiry, so its lead stays.
    expect(await count("guest_leads WHERE email = $1", [mainEmail])).toBe(0);
    expect(await count("guest_leads WHERE email = $1", [oldEmail])).toBe(1);

    const { rows: audit } = await f.pool.query<{ action: string; metadata: unknown }>(
      "SELECT action, metadata FROM general_audit_log WHERE target_id = $1", [person]);
    expect(audit.map((row) => row.action)).toEqual(["people.erased"]);
    expect(JSON.stringify(audit)).not.toMatch(/Erasable|erase-/u);

    // Gone from the People Book, never erased twice, and the merge stays done.
    const read = await f.server.inject({ method: "GET", url: `/people/${person}`, headers: f.bearer("admin") });
    expect(read.statusCode).toBe(404);
    expect((await post(`/people/${person}/erase`, "admin")).statusCode).toBe(404);
    const undo = await post(`/people/merges/${mergeId}/undo`, "staff");
    expect(undo.statusCode, undo.body).toBe(409);
    expect(undo.json<{ code: string }>().code).toBe("ERASED");
  });

  it("refuses a person with a booking the venue keeps, and changes nothing", async () => {
    const email = `kept-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name: "Isla Booked", emails: [email] });
    peopleIds.push(person);
    const asked = await enquiry({ email, contactId: person });
    await bookedEvent({ enquiryId: asked });

    const answer = await post(`/people/${person}/erase`, "manager");
    expect(answer.statusCode, answer.body).toBe(409);
    expect(answer.json<{ code: string }>().code).toBe("PERSON_HAS_BOOKING");
    expect(await count("contacts WHERE id = $1 AND erased_at IS NULL AND email = $2", [person, email])).toBe(1);
    expect(await count("contact_points WHERE contact_id = $1", [person])).toBe(1);
    expect(await count("enquiries WHERE id = $1", [asked])).toBe(1);
    expect(await count("general_audit_log WHERE target_id = $1", [person])).toBe(0);
  });

  it("erases a person whose only hold was released: a released hold is not a booking", async () => {
    const email = `released-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name: "Kirsty Released", emails: [email] });
    peopleIds.push(person);
    // Sent through a venue form, its reply address hers: the notice opens with that.
    const asked = await enquiry({ email: `form-${randomUUID().slice(0, 8)}@example.test`, guestEmail: email, contactId: person });
    const formNotice = await notice({ body: `${email} enquired about TEST ONLY Saloon. Open Enquiries to respond.`,
      actionPath: "/dashboard?view=enquiries", createdAt: await arrivedAt(asked) });
    const hold = await bookedEvent({ enquiryId: asked, kind: "hold", status: "released" });
    // The note staff typed when they released it names her.
    await f.pool.query("INSERT INTO booking_status_history (booking_id, from_state, to_state, note) SELECT id, 'hold', 'released', $2 FROM bookings WHERE event_id = $1",
      [hold, "Released: Kirsty Released chose June elsewhere"]);
    const erased = await post(`/people/${person}/erase`, "admin");
    expect(erased.statusCode, erased.body).toBe(200);
    expect(await count("enquiries WHERE id = $1", [asked])).toBe(0);
    expect(await count("event_plan_notifications WHERE id = $1", [formNotice])).toBe(0);
    expect(await value("SELECT h.note AS value FROM booking_status_history AS h JOIN bookings AS b ON b.id = h.booking_id WHERE b.event_id = $1", [hold]))
      .toBe("Released: Erased chose June elsewhere");
  });

  describe("the Diary's notices, which name one booking and link to another or to a day", () => {
    const startsAt = new Date("2029-03-10T18:00:00.000Z");
    const endsAt = new Date("2029-03-10T23:00:00.000Z");

    /** Somebody whose only booking was let go, so that they may be erased, and
     *  the title it was filed under. */
    async function letGo(name: string): Promise<{ person: string; title: string }> {
      const email = `${name.toLowerCase().replace(/ /gu, ".")}-${randomUUID().slice(0, 8)}@example.test`;
      const person = await f.addPerson({ name, emails: [email] });
      peopleIds.push(person);
      const title = `Wedding, ${name}`;
      await bookedEvent({ enquiryId: await enquiry({ email, contactId: person, name }), kind: "hold", status: "released", title });
      return { person, title };
    }

    const held = (title: string): PromotedHoldForNotice => ({ id: randomUUID(), title, ownerUserId: f.users.staff, jointFlag: false, startsAt, endsAt });

    async function erase(person: string): Promise<void> {
      const erased = await post(`/people/${person}/erase`, "admin");
      expect(erased.statusCode, erased.body).toBe(200);
    }

    async function wordsOf(written: readonly PromotionNotice[]): Promise<unknown> {
      return value("SELECT body AS value FROM event_plan_notifications WHERE id = $1", [only(written, "notice").notificationIds[0]]);
    }

    const scope = () => ({ venueId: f.venueId, spaceId, actorUserId: f.users.staff, roles: HOLD_NOTICE_ROLES });

    it("take out the client of a confirmed booking that went, where the notice is about the hold under it", async () => {
      const gone = await letGo("Una Confirmed");
      const written = await writeFreedNotices(f.db, { ...scope(), exit: "cancelled", gone, holds: [held("Dinner, Colin Waiting")] });
      expect(await wordsOf(written)).toContain("Wedding, Una Confirmed was");

      await erase(gone.person);
      const words = await wordsOf(written);
      expect(words).toContain("Wedding, Erased was");
      expect(words).toContain("over Dinner, Colin Waiting any more");
    });

    it("take out each of the two clients of a hold that was moved back, one after the other", async () => {
      const back = await letGo("Una Returning");
      const behind = await letGo("Colin Overtaken");
      const written = await writeTakenBackNotices(f.db, { ...scope(), back, holds: [{ ...held(behind.title), rank: 2 }] });
      expect(await wordsOf(written)).toMatch(/^Wedding, Una Returning was moved back.*, so Wedding, Colin Overtaken is 2nd option again\./u);

      await erase(back.person);
      expect(await wordsOf(written)).toMatch(/^Wedding, Erased was moved back.*, so Wedding, Colin Overtaken is 2nd option again\./u);
      await erase(behind.person);
      expect(await wordsOf(written)).toMatch(/^Wedding, Erased was moved back.*, so Wedding, Erased is 2nd option again\./u);
    });

    it("take out the client of a confirmed booking that stood over a hold when it moved up", async () => {
      const over = await letGo("Una Standing");
      const confirmed = only(await f.db.insert(schema.bookings).values({ venueId: f.venueId, spaceId, kind: "ink", title: over.title, startsAt, endsAt,
        eventId: only(await f.db.insert(schema.events).values({ venueId: f.venueId, name: "TEST ONLY event", startsAt, endsAt }).returning({ id: schema.events.id }), "event").id,
      }).returning({ id: schema.bookings.id }), "booking").id;
      const written = await writePromotionNotices(f.db, { ...scope(), exit: "released", promoted: [held("Dinner, Colin Rising")] });
      await f.pool.query("UPDATE bookings SET status = 'cancelled' WHERE id = $1", [confirmed]);
      expect(await wordsOf(written)).toContain("Wedding, Una Standing is confirmed for some or all of that time");

      await erase(over.person);
      const words = await wordsOf(written);
      expect(words).toContain("Wedding, Erased is confirmed for some or all of that time");
      expect(words).toContain("Dinner, Colin Rising has moved up");
    });

    it("stay as they are at another venue, where only part of the name stands, and where the link is not the Diary's", async () => {
      const gone = await letGo("Una Elsewhere");
      const there = await writeFreedNotices(f.db, { ...scope(), venueId: f.otherVenueId, spaceId: otherSpaceId, exit: "cancelled", gone, holds: [held("Dinner")] });
      const longer = await writeFreedNotices(f.db, { ...scope(), exit: "cancelled", gone: { title: "Wedding, Una Elsewhereson" }, holds: [held("Dinner")] });
      const stock = await notice({ body: "Una Elsewhere counted the chairs.", actionPath: "/dashboard?view=inventory" });

      await erase(gone.person);
      expect(await wordsOf(there)).toContain("Wedding, Una Elsewhere was");
      expect(await wordsOf(longer)).toContain("Wedding, Una Elsewhereson was");
      expect(await value("SELECT body AS value FROM event_plan_notifications WHERE id = $1", [stock])).toBe("Una Elsewhere counted the chairs.");
    });
  });

  it("takes their name out of a supplier's contact and the office's note on their booking, and keeps the supplier and the door's marks", async () => {
    const email = `supplier-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name: "Morag Erasable", emails: [email] });
    peopleIds.push(person);
    const asked = await enquiry({ email, contactId: person });
    const hold = await bookedEvent({ enquiryId: asked, kind: "hold", status: "released" });
    // Before the hold was released the office planned the florist, writing
    // her name into the supplier's contact and its note; the floor marked
    // them in (the staff member's name is the door's record).
    const arrival = await f.pool.query<{ id: string }>(
      `INSERT INTO booking_supplier_arrivals (venue_id, booking_id, supplier_name, arrives_at, contact, note, arrived_at, arrived_by_name)
       SELECT venue_id, id, 'Thistle & Fern Flowers', starts_at - interval '3 hours', 'Morag Erasable', $2, starts_at - interval '3 hours', 'Jamie Floor'
       FROM bookings WHERE event_id = $1 RETURNING id`,
      [hold, "Morag Erasable's sister brings the vases"],
    );
    const arrivalId = arrival.rows[0]?.id ?? "";
    await f.pool.query(
      `INSERT INTO booking_supplier_arrival_events (venue_id, booking_id, arrival_id, supplier_name, action, actor_name)
       SELECT venue_id, booking_id, id, supplier_name, 'arrived', 'Jamie Floor' FROM booking_supplier_arrivals WHERE id = $1`,
      [arrivalId],
    );
    const erased = await post(`/people/${person}/erase`, "admin");
    expect(erased.statusCode, erased.body).toBe(200);
    const row = (await f.pool.query<{ contact: string | null; note: string | null; supplier_name: string; arrived_by_name: string | null; revision: number }>(
      "SELECT contact, note, supplier_name, arrived_by_name, revision FROM booking_supplier_arrivals WHERE id = $1", [arrivalId],
    )).rows[0];
    // Her name leaves the office's words; the revision moves, so a form opened
    // before cannot save them back. The supplier and who marked them in stay.
    expect(row).toEqual({
      contact: "Erased", note: "Erased's sister brings the vases", supplier_name: "Thistle & Fern Flowers", arrived_by_name: "Jamie Floor", revision: 2,
    });
    expect(await value("SELECT actor_name AS value FROM booking_supplier_arrival_events WHERE arrival_id = $1", [arrivalId])).toBe("Jamie Floor");
  });

  it("signs what they asked the house for, and the steps they took of it, Erased, and leaves everybody else's name on a request", async () => {
    const email = `asked-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name: "Iona Erasable", emails: [email] });
    peopleIds.push(person);
    const asked = await enquiry({ email, contactId: person });
    const eventId = await bookedEvent({ enquiryId: asked, kind: "hold", status: "released" });
    const bookingId = await value("SELECT id AS value FROM bookings WHERE event_id = $1", [eventId]);
    // What each asked for about her booking or her event, as the request keeps who asked, and its first step.
    const wanted = async (by: { name: string; role: string }, about: "booking" | "event"): Promise<string> => {
      const { rows } = await f.pool.query<{ id: string }>(
        `INSERT INTO requests (venue_id, booking_id, event_id, room_id, kind, urgency, detail, requested_by_name, requested_by_role, audience_roles, idempotency_key)
         VALUES ($1, $2, $3, $4, 'chairs', 'soon', 'TEST ONLY ten more', $5, $6, '["staff"]'::jsonb, $7) RETURNING id`,
        [f.venueId, about === "booking" ? bookingId : null, about === "event" ? eventId : null, spaceId, by.name, by.role, randomUUID()]);
      const id = rows[0]?.id ?? "";
      await step(id, "sent", by);
      return id;
    };
    const step = async (request: string, state: string, by: { name: string; role: string }): Promise<void> => {
      await f.pool.query(`INSERT INTO request_status_history (request_id, to_state, actor_name, actor_role, at)
        VALUES ($1, $2, $3, $4, clock_timestamp())`, [request, state, by.name, by.role]);
    };
    const signed = async (request: string): Promise<unknown> => value(
      `SELECT json_build_object('asked', requested_by_name, 'words', detail, 'steps',
         (SELECT json_agg(actor_name ORDER BY at) FROM request_status_history WHERE request_id = requests.id)) AS value FROM requests WHERE id = $1`, [request]);
    // Her account writes her name in its own way; her planner asks too, and a colleague at the venue has her very name.
    const her = { name: "iona  ERASABLE", role: "client" };
    const planner = { name: "Pat Planner", role: "planner" };
    const namesake = { name: "Iona Erasable", role: "staff" };
    const hers = await wanted(her, "booking");
    await step(hers, "resolved", namesake);
    await step(hers, "reopened", her);
    const herOther = await wanted({ name: "Iona Erasable", role: "planner" }, "event");
    const planners = await wanted(planner, "event");
    const colleagues = await wanted(namesake, "booking");
    await step(colleagues, "reopened", her);

    const erased = await post(`/people/${person}/erase`, "admin");
    expect(erased.statusCode, erased.body).toBe(200);
    expect(await signed(hers)).toEqual({ asked: "Erased", words: "TEST ONLY ten more", steps: ["Erased", "Iona Erasable", "Erased"] });
    expect(await signed(herOther)).toEqual({ asked: "Erased", words: "TEST ONLY ten more", steps: ["Erased"] });
    expect(await signed(planners)).toEqual({ asked: "Pat Planner", words: "TEST ONLY ten more", steps: ["Pat Planner"] });
    expect(await signed(colleagues)).toEqual({ asked: "Iona Erasable", words: "TEST ONLY ten more", steps: ["Iona Erasable", "Erased"] });
  });

  it("takes their name out of every night the venue closed, and lets go of the photographs of their own booking alone", async () => {
    const email = `night-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name: "Isla Nightowl", emails: [email] });
    peopleIds.push(person);
    const asked = await enquiry({ email, contactId: person });
    const hold = await bookedEvent({ enquiryId: asked, kind: "hold", status: "released" });
    const bookingId = await value("SELECT id AS value FROM bookings WHERE event_id = $1", [hold]);
    // Her enquiry became another live person's evening: its photographs are of that person's things.
    const director = await f.addPerson({ name: "Brodie Director", emails: [`brodie.night-${randomUUID().slice(0, 8)}@example.test`] });
    peopleIds.push(director);
    const his = await bookedEvent({ enquiryId: asked, opportunityId: await deal({ primaryContactId: director, sourceEnquiryId: asked }) });
    const hisBookingId = await value("SELECT id AS value FROM bookings WHERE event_id = $1", [his]);
    const [own, theirs, other] = [randomUUID(), randomUUID(), randomUUID()];
    const [ownPhoto, theirPhoto, otherPhoto] = [randomUUID(), randomUUID(), randomUUID()];
    try {
      // Three nights: her own, his, and one long after both, where a porter wrote her name against no booking.
      for (const [night, day, item, words, booking, photo] of [
        [randomUUID(), "2027-03-06", own, "Isla Nightowl's cousin broke a chair", bookingId, ownPhoto],
        [randomUUID(), "2027-04-10", theirs, "Lamp knocked over", hisBookingId, theirPhoto],
        [randomUUID(), "2027-09-18", other, "Umbrella left behind, Isla Nightowl may ask for it", null, otherPhoto],
      ] as const) {
        await f.pool.query("INSERT INTO venue_nights (id, venue_id, board_day) VALUES ($1, $2, $3)", [night, f.venueId, day]);
        await f.pool.query(
          `INSERT INTO venue_night_items (id, venue_id, night_id, kind, words, booking_id, written_at, written_by_name)
           VALUES ($1, $2, $3, 'damage', $4, $5, now(), 'Jamie Floor')`, [item, f.venueId, night, words, booking]);
        await f.pool.query(
          `INSERT INTO files (id, file_key, filename, content_type, context, context_id, visibility, uploaded_by)
           VALUES ($1, $2, 'chair.jpg', 'image/jpeg', 'night_close', $3, 'private', $4)`,
          [photo, `private/venues/${f.venueId}/night-close/${photo}.jpg`, f.venueId, f.users.hallkeeper]);
        await f.pool.query("INSERT INTO venue_night_item_photos (file_id, venue_id, item_id) VALUES ($1, $2, $3)", [photo, f.venueId, item]);
      }
      const erased = await post(`/people/${person}/erase`, "admin");
      expect(erased.statusCode, erased.body).toBe(200);
      // The two lines that named her are counted in what the erasure says it reworded.
      expect(erased.json<{ data: { counts: unknown } }>().data.counts).toMatchObject({ reworded: 2 });
      const items = await f.pool.query<Record<string, unknown>>(
        `SELECT i.words, i.revision, i.written_by_name, i.photos_gone_at IS NOT NULL AS photos_gone,
                (SELECT count(*)::int FROM venue_night_item_photos AS p WHERE p.item_id = i.id) AS photos
           FROM venue_night_items AS i WHERE i.id = ANY($1::uuid[]) ORDER BY i.words`, [[own, theirs, other]]);
      expect(items.rows).toEqual([
        { words: "Erased's cousin broke a chair", revision: 3, written_by_name: "Jamie Floor", photos_gone: true, photos: 0 },
        { words: "Lamp knocked over", revision: 1, written_by_name: "Jamie Floor", photos_gone: false, photos: 1 },
        { words: "Umbrella left behind, Erased may ask for it", revision: 2, written_by_name: "Jamie Floor", photos_gone: false, photos: 1 },
      ]);
    } finally {
      await f.pool.query("DELETE FROM venue_nights WHERE venue_id = $1", [f.venueId]);
      await f.pool.query("DELETE FROM files WHERE id = ANY($1::uuid[])", [[ownPhoto, theirPhoto, otherPhoto]]);
    }
  });

  /** A thing damaged on a night of its own, written against the event's booking and kept with one photograph while
   *  `work` runs; what is left of it afterwards. */
  async function picturedOn(eventId: string, boardDay: string, words: string, work: () => Promise<void>): Promise<unknown> {
    const [night, item, photo] = [randomUUID(), randomUUID(), randomUUID()];
    const bookingId = await value("SELECT id AS value FROM bookings WHERE event_id = $1", [eventId]);
    try {
      await f.pool.query("INSERT INTO venue_nights (id, venue_id, board_day) VALUES ($1, $2, $3)", [night, f.venueId, boardDay]);
      await f.pool.query(
        `INSERT INTO venue_night_items (id, venue_id, night_id, kind, words, booking_id, written_at, written_by_name)
         VALUES ($1, $2, $3, 'damage', $4, $5, now(), 'Jamie Floor')`, [item, f.venueId, night, words, bookingId]);
      await f.pool.query(
        `INSERT INTO files (id, file_key, filename, content_type, context, context_id, visibility, uploaded_by)
         VALUES ($1, $2, 'chair.jpg', 'image/jpeg', 'night_close', $3, 'private', $4)`,
        [photo, `private/venues/${f.venueId}/night-close/${photo}.jpg`, f.venueId, f.users.hallkeeper]);
      await f.pool.query("INSERT INTO venue_night_item_photos (file_id, venue_id, item_id) VALUES ($1, $2, $3)", [photo, f.venueId, item]);
      await work();
      return (await f.pool.query<Record<string, unknown>>(
        `SELECT i.words, i.photos_gone_at IS NOT NULL AS photos_gone,
                (SELECT count(*)::int FROM venue_night_item_photos AS p WHERE p.item_id = i.id) AS photos
           FROM venue_night_items AS i WHERE i.id = $1`, [item])).rows[0];
    } finally {
      await f.pool.query("DELETE FROM venue_nights WHERE id = $1", [night]);
      await f.pool.query("DELETE FROM files WHERE id = $1", [photo]);
    }
  }

  it("lets go of the photographs of their own booking also when they are filed under one word, which is looked for in no text", async () => {
    const person = await f.addPerson({ name: "Morag", phones: ["0141 496 0604"] });
    peopleIds.push(person);
    const asked = await enquiry({ email: null, phone: "0141 496 0604", name: "Morag", contactId: person });
    const hold = await bookedEvent({ enquiryId: asked, kind: "hold", status: "released" });
    const left = await picturedOn(hold, "2027-05-08", "Chair broken by Morag's uncle", async () => {
      const erased = await post(`/people/${person}/erase`, "admin");
      expect(erased.statusCode, erased.body).toBe(200);
    });
    // A first name alone stays in the words, as in every other kept note.
    expect(left).toEqual({ words: "Chair broken by Morag's uncle", photos_gone: true, photos: 0 });
  });

  it("leaves the photographs of somebody the venue keeps, when an old enquiry of theirs that became no booking goes", async () => {
    // The oldest of all, so that the one person this night may look at is them.
    const long = new Date("1998-01-01T12:00:00Z");
    const email = `kept.long-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name: "Isla Keptlong", emails: [email] });
    peopleIds.push(person);
    const booked = await bookedEvent({ enquiryId: await enquiry({ email, contactId: person, createdAt: long }) });
    const spare = await enquiry({ email, contactId: person, createdAt: long });
    const released = await bookedEvent({ enquiryId: spare, kind: "hold", status: "released" });
    await f.pool.query("UPDATE bookings SET created_at = $2, updated_at = $2 WHERE event_id = ANY($1::uuid[])", [[booked, released], long]);
    await f.pool.query("UPDATE contacts SET created_at = $2, updated_at = $2, last_contact_at = $2 WHERE id = $1", [person, long]);
    const left = await picturedOn(released, "2027-05-15", "Lamp knocked over", async () => {
      expect(await eraseLapsedPeople(f.db, { now: new Date("2024-03-01T12:00:00Z"), startsOn: new Date("2024-03-01T00:00:00Z"),
        limits: { people: 1, enquiries: 0, examined: 1 } })).toMatchObject({ people: 0, enquiries: 1, failed: 0 });
    });
    expect(await count("enquiries WHERE id = $1", [spare])).toBe(0);
    expect(left).toEqual({ words: "Lamp knocked over", photos_gone: false, photos: 1 });
  });

  it("reaches a call or a note by whatever it is on: about them alone it goes, and on what the venue keeps it stays without their name", async () => {
    const tag = randomUUID().slice(0, 8);
    const email = `morag.noted-${tag}@example.test`;
    const household = await f.addOrganisation({ name: "TEST ONLY household", kind: "household" });
    const guild = await f.addOrganisation({ name: "TEST ONLY Noted Guild", kind: "organisation" });
    const club = await f.addOrganisation({ name: "TEST ONLY Noted Club", kind: "organisation" });
    const person = await f.addPerson({ name: "Morag Noted", emails: [email], organisations: [household, guild, club] });
    // She leads the guild; of the club she is only a member.
    await f.pool.query("UPDATE client_accounts SET primary_contact_id = $1 WHERE id = $2", [person, guild]);
    const other = await f.addPerson({ name: "Brodie Colleague", emails: [`brodie.colleague-${tag}@example.test`] });
    const duplicate = await f.addPerson({ name: "M. Noted", emails: [`m.noted-${tag}@example.test`] });
    peopleIds.push(person, other, duplicate);
    const onDuplicate = await noted({ contactId: duplicate }, "Morag Noted rang from her work number");
    await merge(duplicate, person);
    const asked = await enquiry({ email, contactId: person });
    const dealId = await deal({ primaryContactId: person, sourceEnquiryId: asked });
    const hold = await bound({ enquiryId: asked, kind: "hold", title: "TEST ONLY released hold" });
    await f.pool.query("UPDATE bookings SET status = 'released' WHERE id = $1", [hold.id]);

    const said = "Morag Noted rang about the menus";
    // About her and what goes with her, and nothing else.
    const gone = [
      onDuplicate,
      await noted({ contactId: person }, said),
      await noted({ enquiryId: asked }, said),
      await noted({ clientAccountId: household }, said),
      await noted({ contactId: person, enquiryId: asked, clientAccountId: household }, said),
    ];
    // On something the venue keeps, whatever else it is on.
    const kept = {
      deal: await noted({ opportunityId: dealId }, said),
      event: await noted({ eventId: hold.eventId }, said),
      booking: await noted({ bookingId: hold.id }, said),
      guild: await noted({ clientAccountId: guild }, said),
      herAndTheDeal: await noted({ contactId: person, enquiryId: asked, opportunityId: dealId }, said),
      colleague: await noted({ contactId: other, enquiryId: asked }, said),
    };
    // On nothing of hers, and her full name is in the words.
    const named = {
      onlyAColleague: await noted({ contactId: other }, said),
      club: await noted({ clientAccountId: club }, said),
    };
    // What the venue wrote of somebody else, and what another venue wrote.
    const elsewhere = {
      somebodyElse: await noted({ contactId: other }, "Morag Notedale rang about the menus"),
      otherVenue: await noted({ contactId: await f.addPerson({ name: "Morag Noted", venueId: f.otherVenueId }) }, said, { venueId: f.otherVenueId }),
    };

    const erased = await post(`/people/${person}/erase`, "admin");
    expect(erased.statusCode, erased.body).toBe(200);
    expect(erased.json<{ data: { counts: unknown } }>().data.counts).toMatchObject({ people: 2, enquiries: 1, notes: gone.length, reworded: Object.keys({ ...kept, ...named }).length });
    expect(await count("activities WHERE id = ANY($1::uuid[])", [gone])).toBe(0);
    for (const [on, id] of Object.entries({ ...kept, ...named })) {
      expect(await value("SELECT body AS value FROM activities WHERE id = $1", [id]), on).toBe("Erased rang about the menus");
    }
    for (const [on, id] of Object.entries(elsewhere)) {
      expect(await value("SELECT body AS value FROM activities WHERE id = $1", [id]), on).toBe(on === "otherVenue" ? said : "Morag Notedale rang about the menus");
    }
    // The enquiry went, and the notes that were also on something else are still on that.
    expect(await count("enquiries WHERE id = $1", [asked])).toBe(0);
    expect(await value("SELECT row_to_json(a) AS value FROM (SELECT contact_id, enquiry_id, opportunity_id FROM activities WHERE id = $1) a", [kept.herAndTheDeal]))
      .toEqual({ contact_id: person, enquiry_id: null, opportunity_id: dealId });
    expect(await value("SELECT row_to_json(a) AS value FROM (SELECT contact_id, enquiry_id FROM activities WHERE id = $1) a", [kept.colleague]))
      .toEqual({ contact_id: other, enquiry_id: null });
  });

  it("keeps no call or note on them or their enquiry that was written while they were being erased", async () => {
    const email = `morag.meanwhile-${randomUUID().slice(0, 8)}@example.test`;
    // An organisation she leads, not her household: the erasure holds every household of theirs early on for another
    // reason (ownHouseholds), so a note on one would wait whether or not the rest are held for the notes.
    const society = await f.addOrganisation({ name: "TEST ONLY Meanwhile Society", kind: "organisation" });
    const person = await f.addPerson({ name: "Morag Meanwhile", emails: [email], organisations: [society] });
    await f.pool.query("UPDATE client_accounts SET primary_contact_id = $1 WHERE id = $2", [person, society]);
    peopleIds.push(person);
    leadEmails.push(email);
    const asked = await enquiry({ email, contactId: person });
    if (PLATFORM_TARGET === undefined) throw new Error("No platform database");
    const holder = new Client({ connectionString: PLATFORM_TARGET });
    await holder.connect();
    const inFlight: Promise<unknown>[] = [];
    try {
      // Her address's lead lock is held, so the erasure stops with everything
      // of hers locked; the notes then wait for what they are on.
      await holder.query("BEGIN");
      await holder.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [guestLeadLockKey(email)]);
      const erasing = kept(inFlight, post(`/people/${person}/erase`, "admin"));
      await waitForStatement("%pg_advisory_xact_lock%", "the erasure at her address's lead lock");
      const writing = [{ contact: person }, { enquiry: asked }, { organisation: society }]
        .map((links) => kept(inFlight, post(`/venues/${f.venueId}/notes`, "staff", { kind: "note", words: "Morag Meanwhile rang", links })));
      for (const table of ["contacts", "enquiries", "client_accounts"]) await waitForLockWait(table, "for key share");
      await holder.query("COMMIT");
      expect((await erasing).statusCode).toBe(200);
      const answers = await Promise.all(writing);
      // She and her enquiry are gone. The society she led keeps its row, so a
      // note written on it afterwards is a new one, on the society.
      expect(answers.map((answer) => answer.statusCode), answers.map((answer) => answer.body).join("\n")).toEqual([404, 404, 201]);
    } finally {
      await holder.query("ROLLBACK").catch(() => undefined);
      await Promise.allSettled(inFlight);
      await holder.end();
    }
    expect(await count("activities WHERE contact_id = $1 OR enquiry_id = $2", [person, asked])).toBe(0);
    // It says what was typed: the runbook has the notes made on their things in those minutes read by hand.
    expect(await value("SELECT body AS value FROM activities WHERE client_account_id = $1", [society])).toBe("Morag Meanwhile rang");
  });

  it("refuses a person whose event was inked straight onto it after their enquiry's hold was released", async () => {
    // The hold that came from the enquiry is gone; the date was confirmed on
    // the event itself, so the confirmed booking carries no enquiry at all.
    const email = `inked-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name: "Ruaridh Inked", emails: [email] });
    peopleIds.push(person);
    const asked = await enquiry({ email, contactId: person });
    const eventId = await bookedEvent({ enquiryId: asked, kind: "hold", status: "released" });
    day += 1;
    const startsAt = new Date(Date.UTC(2027, 0, day, 18));
    await f.db.insert(schema.bookings).values({ venueId: f.venueId, spaceId, eventId, kind: "ink", title: "TEST ONLY inked",
      startsAt, endsAt: new Date(startsAt.getTime() + 5 * 3600_000) });
    await refused(person, "PERSON_HAS_BOOKING");
  });

  it("refuses the main contact of a booked deal or organisation, and a member of a booked household", async () => {
    const dealContact = await f.addPerson({ name: "Ailsa Deal", emails: [`deal-${randomUUID().slice(0, 8)}@example.test`] });
    await bookedEvent({ opportunityId: await deal({ primaryContactId: dealContact }) });

    const organisation = await f.addOrganisation({ name: "TEST ONLY Guild", kind: "organisation" });
    const organisationContact = await f.addPerson({ name: "Callum Lead", organisations: [organisation] });
    await f.pool.query("UPDATE client_accounts SET primary_contact_id = $1 WHERE id = $2", [organisationContact, organisation]);
    await bookedEvent({ clientAccountId: organisation });

    const household = await f.addOrganisation({ name: "TEST ONLY Household", kind: "household" });
    const householdMember = await f.addPerson({ name: "Morven Home", organisations: [household] });
    await bookedEvent({ clientAccountId: household, kind: "hold" });

    peopleIds.push(dealContact, organisationContact, householdMember);
    for (const person of [dealContact, organisationContact, householdMember]) await refused(person, "PERSON_HAS_BOOKING");
  });

  it("still erases an organisation's other members: the booking is the organisation's, not theirs", async () => {
    const organisation = await f.addOrganisation({ name: "TEST ONLY Lodge", kind: "organisation" });
    const member = await f.addPerson({ name: "Euan Member", organisations: [organisation] });
    peopleIds.push(member);
    await bookedEvent({ clientAccountId: organisation });
    const erased = await post(`/people/${member}/erase`, "admin");
    expect(erased.statusCode, erased.body).toBe(200);
    expect(await count("contacts WHERE id = $1 AND erased_at IS NOT NULL", [member])).toBe(1);
  });

  it("counts an event reached only through their proposal's layout as theirs: its booking keeps them, its name loses them", async () => {
    const email = `fergus.layout-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name: "Fergus Layout", emails: [email] });
    peopleIds.push(person);
    leadEmails.push(email);
    const asked = await enquiry({ email, contactId: person, name: "Fergus Layout" });
    const layout = only(await f.db.insert(schema.configurations).values({ venueId: f.venueId, spaceId, name: "TEST ONLY layout",
      layoutStyle: "dinner-rounds" }).returning({ id: schema.configurations.id }), "layout").id;
    await proposal({ enquiryId: asked, layoutId: layout });
    // Made by staff from the layout: no deal, and no enquiry on its booking.
    const eventId = await bookedEvent({ eventName: "Fergus Layout — Dinner", clientName: "Fergus Layout" });
    await f.db.insert(schema.eventConfigurationLinks).values({ eventId, configurationId: layout, linkType: "source_configuration" });
    await refused(person, "PERSON_HAS_BOOKING");

    // A confirmed booking taken out of the Diary is no longer one the venue keeps.
    await f.pool.query("UPDATE bookings SET deleted_at = now() WHERE event_id = $1", [eventId]);
    const erased = await post(`/people/${person}/erase`, "admin");
    expect(erased.statusCode, erased.body).toBe(200);
    expect(await value("SELECT row_to_json(e) AS value FROM (SELECT name, client_name FROM events WHERE id = $1) e", [eventId]))
      .toEqual({ name: "Erased — Dinner", client_name: "Erased" });
  });

  it("refuses a person with a deposit requested or a contract prepared on a proposal of theirs, even with the hold released", async () => {
    const depositEmail = `deposit-${randomUUID().slice(0, 8)}@example.test`;
    const depositor = await f.addPerson({ name: "Fiona Deposit", emails: [depositEmail] });
    peopleIds.push(depositor);
    const asked = await enquiry({ email: depositEmail, contactId: depositor });
    await bookedEvent({ enquiryId: asked, kind: "hold", status: "released" });
    const offered = await proposal({ enquiryId: asked });
    await f.db.insert(schema.proposalDepositRequests).values({ venueId: f.venueId, proposalId: offered, proposalVersion: 1,
      proposalVersionHash: "a".repeat(64), basis: "amount", quoteTotalMinor: 100_000, amountMinor: 25_000, currency: "GBP" });
    await refused(depositor, "PERSON_HAS_CONTRACT");
    expect(await count("enquiries WHERE id = $1", [asked])).toBe(1);

    // A signed contract can never be removed, so it is written and the
    // erasure tried inside one transaction that is then rolled back.
    const signerEmail = `signed-${randomUUID().slice(0, 8)}@example.test`;
    const signer = await f.addPerson({ name: "Graham Signed", emails: [signerEmail] });
    peopleIds.push(signer);
    const signedEnquiry = await enquiry({ email: signerEmail, contactId: signer });
    await bookedEvent({ enquiryId: signedEnquiry, kind: "hold", status: "released" });
    const signedProposal = await proposal({ enquiryId: signedEnquiry });
    class RolledBack extends Error {}
    const seen: { outcome: unknown } = { outcome: undefined };
    await expect(f.db.transaction(async (tx) => {
      const version = only(await tx.insert(schema.proposalContractVersions).values({
        venueId: f.venueId, proposalId: signedProposal, version: 1, proposalVersion: 1, proposalVersionHash: "b".repeat(64),
        document: { client: { name: "Graham Signed", email: signerEmail } }, documentHash: "c".repeat(64),
      }).returning({ id: schema.proposalContractVersions.id }), "contract version");
      await tx.insert(schema.proposalContractSignatures).values({ venueId: f.venueId, contractVersionId: version.id,
        documentHash: "c".repeat(64), signerName: "Graham Signed", signerEmail, consentStatement: "TEST ONLY I agree" });
      const lock = await lockPerson(tx, f.venueId, signer);
      if (lock.state !== "live") throw new Error("The signer is not live");
      seen.outcome = await eraseLockedPerson(tx, lock.row, { actorUserId: f.users.admin, now: new Date() });
      throw new RolledBack();
    })).rejects.toBeInstanceOf(RolledBack);
    expect(seen.outcome).toEqual({ ok: false, refusal: "has_contract" });
    expect(await count("proposal_contract_versions WHERE proposal_id = $1", [signedProposal])).toBe(0);
  });

  it("keeps a person with a payment on record on a proposal of theirs, also one taken back since", async () => {
    // A payment is never removed (migration 0125), so it is written and the
    // erasure tried inside one transaction that is then rolled back.
    class RolledBack extends Error {}
    for (const takenBack of [false, true]) {
      const email = `paid-${randomUUID().slice(0, 8)}@example.test`;
      const payer = await f.addPerson({ name: "Morven Paid", emails: [email] });
      peopleIds.push(payer);
      const asked = await enquiry({ email, contactId: payer });
      await bookedEvent({ enquiryId: asked, kind: "hold", status: "released" });
      const offered = await proposal({ enquiryId: asked });
      const seen: { outcome: unknown } = { outcome: undefined };
      await expect(f.db.transaction(async (tx) => {
        const paid = only(await tx.insert(schema.payments).values({ venueId: f.venueId, proposalId: offered, kind: "received", amountMinor: 25_000,
          currency: "GBP", method: "cash", paidOn: "2026-12-01", idempotencyKey: randomUUID(), recordedBy: f.users.staff })
          .returning({ id: schema.payments.id }), "payment");
        if (takenBack) {
          await tx.insert(schema.payments).values({ venueId: f.venueId, proposalId: offered, kind: "reversal", amountMinor: 25_000, currency: "GBP",
            reversesId: paid.id, reversesKind: "received", reason: "wrong_booking", idempotencyKey: randomUUID(), recordedBy: f.users.staff });
        }
        const lock = await lockPerson(tx, f.venueId, payer);
        if (lock.state !== "live") throw new Error("The payer is not live");
        seen.outcome = await eraseLockedPerson(tx, lock.row, { actorUserId: f.users.admin, now: new Date() });
        throw new RolledBack();
      })).rejects.toBeInstanceOf(RolledBack);
      expect(seen.outcome).toEqual({ ok: false, refusal: "has_contract" });
      expect(await count("payments WHERE proposal_id = $1", [offered])).toBe(0);
    }
  });

  it("takes the free words that name them off another client's payment, whole, and leaves the money and every other word", async () => {
    const email = `morna.pa-${randomUUID().slice(0, 8)}@example.test`;
    const assistant = await f.addPerson({ name: "Morna Treasurer", emails: [email] });
    const director = await f.addPerson({ name: "Brodie Director", emails: [`brodie.director-${randomUUID().slice(0, 8)}@example.test`] });
    peopleIds.push(assistant, director);
    // Her enquiry; his deal and his proposal, which keep nothing of hers but her name.
    const asked = await enquiry({ email, contactId: assistant, name: "Morna Treasurer" });
    await enquiry({ email, contactId: assistant, name: "Mòrna Treasurer" });
    const his = await deal({ title: "TEST ONLY dinner", primaryContactId: director, sourceEnquiryId: asked });
    const offered = await proposal({ enquiryId: asked, opportunityId: his, acceptedName: "Brodie Director" });
    // The version he paid on stays as it was sent, as one with a deposit asked for does; one nobody paid on loses her name.
    const unpaid = await proposal({ enquiryId: asked, opportunityId: his });
    // A friend's dinner that she only paid for: nothing else of hers leads to it. And a proposal at another venue.
    const friendsEmail = `una.friend-${randomUUID().slice(0, 8)}@example.test`;
    const friend = await f.addPerson({ name: "Una Friend", emails: [friendsEmail] });
    peopleIds.push(friend);
    const friends = await proposal({ enquiryId: await enquiry({ email: friendsEmail, contactId: friend, name: "Una Friend" }) });
    const elsewhere = await proposal({ venueId: f.otherVenueId });
    const sent = { title: "TEST ONLY dinner", clientMessage: "Morna Treasurer will send the numbers" };
    for (const proposalId of [offered, unpaid]) {
      await f.pool.query("INSERT INTO proposal_versions (proposal_id, version, payload, source_hash) VALUES ($1, 1, $2::jsonb, $3)",
        [proposalId, JSON.stringify(sent), "e".repeat(64)]);
    }
    class RolledBack extends Error {}
    const seen: { outcome: unknown; rows: unknown; versions: unknown } = { outcome: undefined, rows: undefined, versions: undefined };
    await expect(f.db.transaction(async (tx) => {
      const pay = async (amountMinor: number, reference: string | null, note: string | null, proposalId = offered, venueId = f.venueId): Promise<void> => {
        await tx.insert(schema.payments).values({ venueId, proposalId, kind: "received", amountMinor, currency: "GBP",
          method: "bank_transfer", paidOn: "2026-12-01", reference, note, idempotencyKey: randomUUID(), recordedBy: f.users.staff });
      };
      await pay(100, "MORNA TREASURER DINNER", "TEST ONLY rang to say it was sent");
      await pay(200, "BD-1042", "TEST ONLY sent by Morna Treasurer for him");
      await pay(300, "BD-1043", "TEST ONLY the balance");
      await pay(400, null, null);
      await pay(500, "dinner morna treasurer", null);
      await pay(600, "MORNA TREASURER DEPOSIT", "TEST ONLY for her friend", friends);
      await pay(700, null, `TEST ONLY receipt to ${email.toUpperCase()}`, friends);
      await pay(800, "BD-1044", "TEST ONLY Una Friend paid the rest", friends);
      await pay(850, "MÒRNA TREASURER DEPOSIT", null, friends);
      await pay(900, "MORNA TREASURER DEPOSIT", null, elsewhere, f.otherVenueId);
      const lock = await lockPerson(tx, f.venueId, assistant);
      if (lock.state !== "live") throw new Error("The assistant is not live");
      seen.outcome = await eraseLockedPerson(tx, lock.row, { actorUserId: f.users.admin, now: new Date() });
      seen.rows = (await tx.execute(sql`select amount_minor, reference, note, words_removed_at is not null as removed
        from payments where proposal_id in (${offered}, ${friends}, ${elsewhere}) order by amount_minor`)).rows;
      seen.versions = (await tx.execute(sql`select proposal_id, payload, source_hash = repeat('e', 64) as as_sent
        from proposal_versions where proposal_id in (${offered}, ${unpaid})`)).rows;
      throw new RolledBack();
    })).rejects.toBeInstanceOf(RolledBack);
    expect(seen.outcome).toMatchObject({ ok: true });
    expect(seen.rows).toEqual([
      { amount_minor: 100, reference: null, note: null, removed: true },
      { amount_minor: 200, reference: null, note: null, removed: true },
      { amount_minor: 300, reference: "BD-1043", note: "TEST ONLY the balance", removed: false },
      { amount_minor: 400, reference: null, note: null, removed: false },
      { amount_minor: 500, reference: null, note: null, removed: true },
      { amount_minor: 600, reference: null, note: null, removed: true },
      { amount_minor: 700, reference: null, note: null, removed: true },
      { amount_minor: 800, reference: "BD-1044", note: "TEST ONLY Una Friend paid the rest", removed: false },
      { amount_minor: 850, reference: null, note: null, removed: true },
      { amount_minor: 900, reference: "MORNA TREASURER DEPOSIT", note: null, removed: false },
    ]);
    expect(seen.versions).toHaveLength(2);
    expect(seen.versions).toEqual(expect.arrayContaining([
      { proposal_id: offered, payload: sent, as_sent: true },
      { proposal_id: unpaid, payload: { ...sent, clientMessage: "Erased will send the numbers" }, as_sent: false },
    ]));
  });

  it("takes the free words that name them off a signature written down on another client's agreement, and off one taken back", async () => {
    const assistant = await f.addPerson({ name: "Marsali Courier", emails: [`marsali-${randomUUID().slice(0, 8)}@example.test`] });
    peopleIds.push(assistant);
    // A friend's supper: nothing of hers leads to it but the words. And another venue's.
    const friends = await proposal({ title: "TEST ONLY a friend's supper" });
    const elsewhere = await proposal({ venueId: f.otherVenueId });
    // Neither a signature nor its words can be removed (migration 0128): written, erased and read in one transaction that is then rolled back.
    class RolledBack extends Error {}
    const seen: { outcome: unknown; notes: unknown; takenBack: unknown; signers: unknown } = { outcome: undefined, notes: undefined, takenBack: undefined, signers: undefined };
    await expect(f.db.transaction(async (tx) => {
      const agreementOn = async (proposalId: string, venueId: string): Promise<string> => only(await tx.insert(schema.proposalContractVersions).values({
        venueId, proposalId, version: 1, proposalVersion: 1, proposalVersionHash: "b".repeat(64),
        document: { client: { name: "Una Friend", email: null } }, documentHash: "c".repeat(64),
      }).returning({ id: schema.proposalContractVersions.id }), "agreement").id;
      const signed = async (contractVersionId: string, venueId: string, signerName: string, note: string, followsId: string | null = null): Promise<string> => {
        const id = only(await tx.insert(schema.proposalContractSignatures).values({ venueId, contractVersionId, documentHash: "c".repeat(64), signerName,
          given: "recorded", how: "paper", signedOn: "2026-12-01", recordedBy: f.users.staff, idempotencyKey: randomUUID(), followsId })
          .returning({ id: schema.proposalContractSignatures.id }), "signature").id;
        await tx.insert(schema.proposalContractSignatureNotes).values({ signatureId: id, contractVersionId, venueId, note });
        return id;
      };
      const back = async (signatureId: string, contractVersionId: string, note: string): Promise<void> => {
        await tx.insert(schema.proposalContractSignatureWithdrawals).values({ signatureId, contractVersionId, venueId: f.venueId, reason: "other", note,
          recordedBy: f.users.staff, idempotencyKey: randomUUID() });
      };
      const agreement = await agreementOn(friends, f.venueId);
      const first = await signed(agreement, f.venueId, "Una Friend", "1 brought in by MARSALI COURIER");
      await back(first, agreement, "1 Marsali Courier rang to say it was a draft");
      const second = await signed(agreement, f.venueId, "Una Friend", "2 by post", first);
      await back(second, agreement, "2 the wrong year");
      await signed(agreement, f.venueId, "Una Friend", "3 Una Friend came in", second);
      await signed(await agreementOn(elsewhere, f.otherVenueId), f.otherVenueId, "Una Friend", "4 brought in by Marsali Courier");
      const lock = await lockPerson(tx, f.venueId, assistant);
      if (lock.state !== "live") throw new Error("The assistant is not live");
      seen.outcome = await eraseLockedPerson(tx, lock.row, { actorUserId: f.users.admin, now: new Date() });
      seen.notes = (await tx.execute(sql`select n.note, n.words_removed_at is not null as removed from proposal_contract_signature_notes n
        join proposal_contract_versions v on v.id = n.contract_version_id where v.proposal_id in (${friends}, ${elsewhere}) order by n.note nulls first`)).rows;
      seen.takenBack = (await tx.execute(sql`select w.reason, w.note, w.words_removed_at is not null as removed from proposal_contract_signature_withdrawals w
        join proposal_contract_versions v on v.id = w.contract_version_id where v.proposal_id = ${friends} order by w.note nulls first`)).rows;
      seen.signers = (await tx.execute(sql`select count(*)::int as n from proposal_contract_signatures s
        join proposal_contract_versions v on v.id = s.contract_version_id where v.proposal_id = ${friends} and s.signer_name = 'Una Friend'`)).rows;
      throw new RolledBack();
    })).rejects.toBeInstanceOf(RolledBack);
    // One signature lost its words in two places, and is counted once.
    expect(seen.outcome).toMatchObject({ ok: true });
    expect(seen.notes).toEqual([
      { note: null, removed: true }, { note: "2 by post", removed: false }, { note: "3 Una Friend came in", removed: false },
      { note: "4 brought in by Marsali Courier", removed: false },
    ]);
    expect(seen.takenBack).toEqual([{ reason: "other", note: null, removed: true }, { reason: "other", note: "2 the wrong year", removed: false }]);
    expect(seen.signers).toEqual([{ n: 3 }]);
  });

  /** Whom a proposal's invoices are made out to, as the client's page or the desk keeps it. */
  async function madeOutTo(proposalId: string, name: string, address: string, over: { reference?: string; by?: string; venueId?: string; at?: Date } = {}): Promise<void> {
    await f.db.insert(schema.proposalBillTo).values({ proposalId, venueId: over.venueId ?? f.venueId, name, address, reference: over.reference ?? null,
      givenBy: over.by === undefined ? "client" : "venue", updatedBy: over.by ?? null, revision: 3, updatedAt: over.at ?? new Date("2026-12-01T09:00:00Z") });
  }

  /** What is on record for these proposals' invoices, by the proposal: those of which any word is left. */
  async function madeOutOn(proposalIds: readonly string[]): Promise<ReadonlyMap<string, { words: unknown; revision: number; at: Date; by: string }>> {
    const { rows } = await f.pool.query<{ id: string; words: unknown; revision: number; at: Date; by: string }>(
      `SELECT proposal_id AS id, jsonb_build_array(name, address, reference) AS words, revision, updated_at AS at, given_by AS by
       FROM proposal_bill_to WHERE proposal_id = ANY($1::uuid[]) AND name IS NOT NULL`, [proposalIds]);
    return new Map(rows.map((row) => [row.id, row]));
  }

  /** The whole of a row, as the table keeps it. */
  async function rowOf(proposalId: string): Promise<Record<string, unknown> | undefined> {
    return (await f.pool.query<{ row: Record<string, unknown> }>("SELECT to_jsonb(b) - 'proposal_id' - 'venue_id' AS row FROM proposal_bill_to b WHERE proposal_id = $1", [proposalId])).rows[0]?.row;
  }

  /** What an erasure answers of the proposals whose invoices it touched. */
  const answeredOf = (answer: LightMyRequestResponse): Record<string, unknown> | undefined => answer.json<{ data?: { billTo?: Record<string, unknown> } }>().data?.billTo;

  /** Somebody in the People Book who then asks to be erased, with what each row then holds: "goes", or its reference as it reads then. */
  async function erasedAmong(inTheBook: string, was: readonly (readonly [string, string, string?])[], over: { givenName?: string; familyName?: string } = {}): Promise<readonly (readonly [string, string, string])[]> {
    const person = await f.addPerson({ name: inTheBook, emails: [`book-${randomUUID().slice(0, 8)}@example.test`] });
    peopleIds.push(person);
    if (over.givenName !== undefined) await f.pool.query("UPDATE contacts SET given_name = $2, family_name = $3 WHERE id = $1", [person, over.givenName, over.familyName]);
    const ids: string[] = [];
    for (const [name, address, reference] of was) {
      const id = await proposal({ title: "TEST ONLY a friend's supper" });
      await madeOutTo(id, name, address, reference === undefined ? {} : { reference });
      ids.push(id);
    }
    const answer = await post(`/people/${person}/erase`, "admin");
    expect(answer.statusCode, answer.body).toBe(200);
    const kept = await madeOutOn(ids);
    return was.map(([name, address, reference], at) => {
      const words = kept.get(ids[at] ?? "")?.words;
      if (words === undefined) return [name, address, "goes"] as const;
      const [stillName, stillAddress, then] = words as readonly (string | null)[];
      expect([stillName, stillAddress]).toEqual([name, address]);
      return [name, address, then === (reference ?? null) ? "stays" : then ?? ""] as const;
    });
  }

  it("empties whom their own invoices were to be made out to, and anybody else's that names them in the name or the address", async () => {
    const email = `effie-${randomUUID().slice(0, 8)}@example.test`;
    const payer = await f.addPerson({ name: "Effie Paymaster", emails: [email] });
    peopleIds.push(payer);
    // Their own proposal, made out to their firm by the office: nothing in it names them, and it goes with the rest of theirs.
    const own = await proposal({ enquiryId: await enquiry({ email, contactId: payer, name: "Effie Paymaster" }), acceptedName: "Effie Paymaster" });
    await madeOutTo(own, "TEST ONLY Bakers Ltd", "1 Sample Street\nExampletown", { by: f.users.staff });
    // Friends', which nothing of theirs leads to: `then` is the reference as it reads afterwards, or null where the whole of it goes.
    const cases: readonly { readonly was: readonly [string, string, string?]; readonly then: string | null }[] = [
      // The name, however it is written.
      ...["effie  paymaster", "EFFIE PAYMASTER", "Dr Effie Paymaster", "Dr. Effie Paymaster", "Mrs Effie Paymaster", "Effie Paymaster MBE", "Ms. Effie Paymaster M.B.E.", "Effie Paymaster.",
        "(Effie Paymaster)", "Effie Paymaster (mother of the bride)", "Effie Paymaster, mother of the bride", "Paymaster, Effie", "Paymaster, Mrs Effie", "Paymaster Effie", "F.A.O. Effie Paymaster",
        "c/o Effie Paymaster", "\u00C9ffie Paym\u00E4ster", "PAYMASTER (Mrs Effie)", `Effie Paymaster, ${email}`, email.toUpperCase(),
        // Together with somebody else.
        "Una Friend and Effie Paymaster", "UNA FRIEND AND EFFIE PAYMASTER", "Effie Paymaster & Una Friend", "Una Friend / Effie Paymaster", "Una Friend + Effie Paymaster", "Effie and Tom Paymaster",
        "Mrs Effie & Mr Tom Paymaster", "Mr and Mrs Effie Paymaster", "UNA FRIEND, T. AND E. FRIEND, EFFIE & TOM PAYMASTER",
      ].map((name) => ({ was: [name, "2 Sample Road\nExampletown", "PO 2"] as const, then: null })),
      // The address: a line of it, or what stands between two commas, is their name.
      { was: ["Una Friend", "c/o Effie Paymaster\n3 Sample Road\nExampletown"], then: null },
      { was: ["Una Friend", "Mrs E. Paymaster c/o Effie Paymaster, 3 Sample Road"], then: null },
      { was: ["TEST ONLY Bakers Ltd", "5 Sample Road\nPAYMASTER, EFFIE\nExampletown"], then: null },
      { was: ["TEST ONLY Bakers Ltd", `5 Sample Road\n${email}`], then: null },
      // The reference alone: the name goes from it, and the rest stays.
      { was: ["Una Friend", "6 Sample Road", "for Effie Paymaster"], then: "for Erased" },
      { was: ["Una Friend", "7 Sample Road", "for EFFIE PAYMASTER, PO 7"], then: "for Erased, PO 7" },
      { was: ["Una Friend", "8 Sample Road", "PO 8, Paymaster, Effie"], then: "PO 8, Erased" },
      { was: ["Una Friend", "9 Sample Road", `ask ${email.toUpperCase()}`], then: "ask Erased" },
      // Somebody else's: one word of the name, its words in two fields, on two lines or of two people, and a firm that carries it.
      ...([["Una Friend", "10 Sample Road\nPaymaster Place", "PO 10"], ["Tom Paymaster", "11 Sample Road", "Effie"], ["Effie Friend", "12 Paymaster Road"], ["Effie Paymasters Ltd", "13 Sample Road"],
        ["Una Friend", "4 Sample Road, Effie\nPaymaster House"], ["Effie Friend and Tom Paymaster", "14 Sample Road", "Paymaster/Effie"], ["Effie Paymaster & Sons", "15 Sample Road"],
        ["Una Friend", "16 Effie Paymaster Road\nExampletown"], ["Mary Effie Paymaster", "17 Sample Road", "for Mary Effie Paymaster"]] as const).map((was) => ({ was, then: was[2] ?? "" })),
    ];
    const friends: string[] = [];
    for (const { was: [name, address, reference] } of cases) {
      const id = await proposal({ title: "TEST ONLY a friend's supper" });
      await madeOutTo(id, name, address, reference === undefined ? {} : { reference });
      friends.push(id);
    }
    const elsewhere = await proposal({ venueId: f.otherVenueId });
    await madeOutTo(elsewhere, "Effie Paymaster", "14 Sample Road", { venueId: f.otherVenueId });

    const answer = await post(`/people/${payer}/erase`, "admin");
    expect(answer.statusCode, answer.body).toBe(200);
    const kept = await madeOutOn([own, elsewhere, ...friends]);
    const became = cases.map(({ was }, at) => ({ was, then: kept.get(friends[at] ?? "")?.words ?? null }));
    expect(became).toEqual(cases.map(({ was, then }) => ({ was, then: then === null ? null : [was[0], was[1], then === "" ? null : then] })));
    expect(kept.has(own)).toBe(false);
    expect(kept.get(elsewhere)?.words).toEqual(["Effie Paymaster", "14 Sample Road", null]);
    // The answer counts what changed on other people's records.
    const unchanged = cases.filter(({ was, then }) => then === (was[2] ?? ""));
    expect(unchanged).toHaveLength(9);
    expect(answer.json<{ data: { counts: unknown } }>().data.counts).toMatchObject({ people: 1, reworded: cases.length - unchanged.length });
    // A page still open cannot put the words back unasked; when and by whom they were given stays true.
    for (const [at, one] of cases.entries()) {
      const row = kept.get(friends[at] ?? "");
      if (row !== undefined) expect([one.was, row.revision, row.at.toISOString(), row.by]).toEqual([one.was, unchanged.includes(one) ? 3 : 4, "2026-12-01T09:00:00.000Z", "client"]);
    }
  });

  it("takes nothing of anybody else's: a street and a town, two people in one name, a longer name, a firm or a place", async () => {
    const stay = async (inTheBook: string, was: readonly (readonly [string, string, string?])[]): Promise<void> => {
      expect([inTheBook, await erasedAmong(inTheBook, was)]).toEqual([inTheBook, was.map(([name, address]) => [name, address, "stays"])]);
    };
    await stay("John Hamilton", [["Una Friend", "14 John Street\nHamilton ML3 0ZZ"], ["TEST ONLY Bakers Ltd", "2 St John's Road\nHamilton Business Park\nExampletown"],
      ["TEST ONLY Bakers Ltd", "Hamilton House\n3 John Street\nGlasgow"], ["Hamilton Bakers Ltd", "4 John Street\nExampletown"], ["Una Friend", "5 Johns Lane\nHamilton"], ["Una Friend", "6 John Street, Hamilton"]]);
    await stay("John Smith", [["John Brown and Mary Smith", "5 Sample Road"], ["Mary Smith & John Brown", "5 Sample Road"], ["Smith and Sons, for John Brown", "6 Sample Road"],
      ["St John's Church, Mrs Smith", "7 Sample Road"], ["Johnny Smith", "8 Sample Road"], ["John Smith-Brown", "8 Sample Road"], ["Smith, John and Mary Brown", "8 Sample Road"]]);
    await stay("Ann Smith", [["Mary Ann Smith", "9 Sample Road"], ["Ann-Marie Smith", "10 Sample Road"], ["Ann Marie Jones-Smith", "11 Sample Road"], ["Ann J Smith", "11 Sample Road"]]);
    await stay("Mr Smith", [["Mr Tom Smith", "12 Sample Road"], ["Mr and Mrs Smith", "13 Sample Road"], ["Mr Adam Brown, Smith & Co", "14 Sample Road"], ["Tom Smith", "15 Sample Road"],
      ["Una Friend", "c/o Mr Brown, 3 Smith Street"], ["Mrs Smith", "15 Sample Road"]]);
    await stay("Mrs Paymaster", [["Mrs Una Paymaster", "16 Sample Road"], ["Mr and Mrs Tom Paymaster", "17 Sample Road"], ["Paymaster, Una", "17 Sample Road"]]);
    await stay("Glasgow University", [["TEST ONLY Finance Office", "TEST ONLY University Avenue\nGlasgow G00 0ZZ"], ["Una Friend", "4 University Gardens\nGlasgow G00 0ZZ"], ["Una Friend", "University Avenue\nGlasgow"],
      ["University of Glasgow Chapel Choir", "1 Sample Road"]]);
    await stay("George Hamilton", [["Una Friend", "10 George Street\nHamilton ML0 0ZZ"], ["Una Friend and Tom Friend", "Flat 2, 5 Hamilton Terrace\n3 George Square\nGlasgow"], ["Una Friend", "3 George Hamilton House"]]);
    await stay("Mary Brown", [["John Brown and Mary Campbell", "8 Sample Road"], ["Mary Campbell & John Brown", "8 Sample Road"], ["Mr John Brown and Miss Mary Campbell", "8 Sample Road"]]);
    await stay("Mark Paid", [["Una Friend", "please mark it paid\n8 Sample Road"]]);
    await stay("Rose Hill", [["Una Friend", "4 Rose Hill\nExampletown"], ["Una Friend", "Flat 2, Rose Hill, Exampletown"]]);
    await stay("Will Green", [["Una Friend", "8 Sample Road", "Green Room, will collect"], ["TEST ONLY Bakers Ltd", "9 Sample Road", "PO 7 Will/Green"], ["Una Friend", "9 Sample Road", "Will, about the green"]]);
  }, 120_000);

  it("finds them by the name as the Book has it: an initial and a middle name left out, one word only by itself, whatever its marks", async () => {
    const home = "77 Sample Road\nExampletown";
    const found = async (inTheBook: string, names: Readonly<Record<string, "goes" | "stays">>, over: { givenName?: string; familyName?: string } = {}): Promise<void> => {
      expect([inTheBook, await erasedAmong(inTheBook, Object.keys(names).map((name) => [name, home] as const), over)]).toEqual([inTheBook, Object.entries(names).map(([name, then]) => [name, home, then])]);
    };
    await found("Effie J Paymaster", { "Effie J Paymaster": "goes", "Effie Paymaster": "goes", "Mrs Effie J. Paymaster": "goes", "Paymaster, Effie J.": "goes", "Effie K Paymaster": "stays", "E Paymaster": "stays" });
    await found("Effie J. Paymaster", { "Effie Paymaster": "goes" }, { givenName: "Effie J", familyName: "Paymaster" });
    await found("Una O Neill", { "Una O Neill": "goes", "Una O'Neill": "goes", "ONEILL, UNA": "goes", "Una Neilly": "stays" });
    await found("Effie Mary Paymaster", { "Effie Mary Paymaster": "goes", "Effie Paymaster": "goes", "Effie M. Paymaster": "goes", "Mary Paymaster": "stays", "Effie Mary": "stays" });
    await found("Mrs Zo\u00EB O\u2019Neill-M\u00F8ller", { "ZOE ONEILL MOLLER": "goes", "O'Neill M\u00F6ller, Zo\u00EB": "goes", "Zo\u00E9 o neill moller": "goes", "Zoe O'Neill": "stays", "Mrs O'Neill": "stays" });
    // One word is found where it is the whole field, or the whole of one person's part, and as it was written.
    await found("Rosalind", { Rosalind: "goes", ROSALIND: "goes", "Una Friend and Rosalind": "goes", "Rosalind (the bride's mother)": "goes", "Rosalind Friend": "stays", "Rosalind and Tom Friend": "stays", "Friend, Rosalind": "stays" });
    await found("Mr Smithson", { "Mr Smithson": "goes", "MR. SMITHSON": "goes", Smithson: "stays", "Mr and Mrs Smithson": "stays" });
    await found("\u738B\u5C0F\u660E", { "\u738B\u5C0F\u660E": "goes", "\u738B\u5C0F": "stays" });
    await found("\u041E\u043B\u044C\u0433\u0430 \u0418\u0432\u0430\u043D\u043E\u0432\u0430", { "\u0418\u0412\u0410\u041D\u041E\u0412\u0410 \u041E\u041B\u042C\u0413\u0410": "goes" });
    // Marks that nobody sees, and the letters that two hands write differently.
    await found("Effie Paymaster", { "Effie Pay\u00ADmaster": "goes", "Effie\u200B Paymaster": "goes", "Ef\u200Bfie Paymaster": "goes", "Effie\u2060Paymaster": "goes", "Effie\u00A0Paymaster": "goes" });
    await found("J\u00FCrgen Wei\u00DF", { "J\u00DCRGEN WEISS": "goes", "Jurgen Weiss": "goes", "J\u00FCrgen Wei\u1E9E": "goes", "Juergen Weiss": "stays" });
    await found("I\u015F\u0131k \u00C6r\u00F8", { "I\u015EIK \u00C6R\u00D8": "goes", "Isik Aero": "goes" });
    // Two people filed as one are found as they are filed.
    await found("Effie and Tom Paymaster", { "Effie & Tom Paymaster": "goes", "Tom Paymaster": "stays" });
  }, 120_000);

  it("leaves a row where another living person in the Book has the very name, and says which proposal it is on", async () => {
    // Ann goes; Mary Ann Porter is a client of her own, and another Ann Porter stands in the Book beside her.
    const [ann, maryAnn] = [await f.addPerson({ name: "Ann Porter", emails: [`ann-${randomUUID().slice(0, 8)}@example.test`] }), await f.addPerson({ name: "Mary Ann Porter" })];
    const hers = await proposal({ enquiryId: await enquiry({ email: `mary-ann-${randomUUID().slice(0, 8)}@example.test`, contactId: maryAnn, name: "Mary Ann Porter" }) });
    await madeOutTo(hers, "Mary Ann Porter", "20 Sample Road\nExampletown", { reference: "for Mary Ann Porter" });
    const [named, referred, alone] = [await proposal({}), await proposal({}), await proposal({})];
    await madeOutTo(named, "Mrs Ann Porter", "21 Sample Road");
    await madeOutTo(referred, "TEST ONLY Bakers Ltd", "22 Sample Road", { reference: "for Ann Porter" });
    await madeOutTo(alone, "Mary Ann Porter", "23 Sample Road\nc/o Ann Porter");
    const namesake = await f.addPerson({ name: "Mrs Ann J Porter" });
    peopleIds.push(ann, maryAnn, namesake);
    const answer = await post(`/people/${ann}/erase`, "admin");
    expect(answer.statusCode, answer.body).toBe(200);
    const kept = await madeOutOn([hers, named, referred, alone]);
    expect([hers, named, referred, alone].map((id) => kept.get(id)?.words)).toEqual([["Mary Ann Porter", "20 Sample Road\nExampletown", "for Mary Ann Porter"],
      ["Mrs Ann Porter", "21 Sample Road", null], ["TEST ONLY Bakers Ltd", "22 Sample Road", "for Ann Porter"], ["Mary Ann Porter", "23 Sample Road\nc/o Ann Porter", null]]);
    expect(answeredOf(answer)).toEqual({ emptied: [], reworded: [], leftToNamesakes: [named, referred, alone].sort(), leftWhileOn: [] });
    // Once nobody else has the name it goes.
    expect((await post(`/people/${namesake}/erase`, "admin")).statusCode).toBe(200);
    expect([...(await madeOutOn([hers, named, referred, alone])).keys()].sort()).toEqual([hers, referred].sort());
    expect((await madeOutOn([referred])).get(referred)?.words).toEqual(["TEST ONLY Bakers Ltd", "22 Sample Road", "for Erased"]);
  });

  it("leaves what another living client has given of themselves, whose name is that name turned round or a couple filed as one", async () => {
    const played: { readonly goes: string; readonly living: string; readonly name: string; readonly address?: string; readonly reference?: string }[] = [
      { goes: "Craig Stuart", living: "Stuart Craig", name: "Stuart Craig", reference: "PO 1" },
      { goes: "Ross Cameron", living: "Cameron Ross", name: "Mr Cameron Ross" },
      { goes: "Sarah Smithers", living: "Sarah & James Smithers", name: "Sarah and James Smithers" },
      { goes: "Sarah Smythe", living: "Sarah and James Smythe", name: "Sarah & James Smythe", reference: "PO 2" },
      // The address and the reference are read as the name is.
      { goes: "Thomas Jameson", living: "Anna & Thomas Jameson", name: "TEST ONLY Bakers Ltd", address: "c/o Anna and Thomas Jameson\n4 Sample Road", reference: "PO 3" },
      { goes: "Keith Gordon", living: "Gordon Keith", name: "TEST ONLY Bakers Ltd", reference: "for Gordon Keith" },
      { goes: "Keith Gordonson", living: "Moira & Keith Gordonson", name: "TEST ONLY Bakers Ltd", reference: "for Moira and Keith Gordonson" },
      // One of the two, for one person gives the yes; the two the other way round; and with their two surnames.
      { goes: "James Fairlie", living: "Sarah & James Fairlie", name: "James Fairlie", reference: "PO 4" },
      { goes: "Sarah Fairley", living: "Sarah & James Fairley", name: "Mrs Sarah Fairley" },
      { goes: "Sarah Fairlee", living: "Sarah & James Fairlee", name: "James & Sarah Fairlee" },
      { goes: "James Farley", living: "Sarah Browning & James Farley", name: "James Farley & Sarah Browning" },
      { goes: "Sarah Farleigh", living: "Farleigh, Sarah and James", name: "Sarah & James Farleigh, bride and groom" },
      { goes: "Sarah Fairlea", living: "Sarah & James Fairlea", name: "TEST ONLY Bakers Ltd", address: "c/o Sarah Fairlea\n4 Sample Road" },
      { goes: "James Fairleigh", living: "Sarah & James Fairleigh", name: "TEST ONLY Bakers Ltd", reference: "for James Fairleigh, PO 5" },
    ];
    for (const { goes, living, name, address = "40 Sample Road\nExampletown", reference } of played) {
      const client = await f.addPerson({ name: living });
      peopleIds.push(client);
      const theirs = await proposal({ enquiryId: await enquiry({ email: `living-${randomUUID().slice(0, 8)}@example.test`, contactId: client, name: living }) });
      await madeOutTo(theirs, name, address, reference === undefined ? {} : { reference });
      const person = await f.addPerson({ name: goes, emails: [`goes-${randomUUID().slice(0, 8)}@example.test`] });
      peopleIds.push(person);
      const answer = await post(`/people/${person}/erase`, "admin");
      expect(answer.statusCode, answer.body).toBe(200);
      expect([goes, (await madeOutOn([theirs])).get(theirs)?.words]).toEqual([goes, [name, address, reference ?? null]]);
      expect([goes, answeredOf(answer)]).toEqual([goes, { emptied: [], reworded: [], leftToNamesakes: [theirs], leftWhileOn: [] }]);
      // Once they ask themselves it goes with everything else of theirs.
      expect((await post(`/people/${client}/erase`, "admin")).statusCode).toBe(200);
      expect((await madeOutOn([theirs])).has(theirs)).toBe(false);
    }
  }, 120_000);

  it("leaves a mark where it took one, tells which proposals they are on, and never the name", async () => {
    const email = `mark-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name: "Morna Takenoff", emails: [email] });
    peopleIds.push(person);
    const own = await proposal({ enquiryId: await enquiry({ email, contactId: person, name: "Morna Takenoff" }) });
    const [friends, mentioned, nobodys] = [await proposal({}), await proposal({}), await proposal({ enquiryId: await enquiry({ email, contactId: person, name: "Morna Takenoff" }) })];
    await madeOutTo(own, "Morna Takenoff", "31 Sample Road", { by: f.users.staff, reference: "PO 31" });
    await madeOutTo(friends, "Una Friend and Morna Takenoff", "32 Sample Road");
    await madeOutTo(mentioned, "Una Friend", "33 Sample Road", { reference: "for Morna Takenoff" });
    const before = Date.now();
    const answer = await post(`/people/${person}/erase`, "admin");
    const told = { emptied: [own, friends].sort(), reworded: [mentioned], leftToNamesakes: [], leftWhileOn: [] };
    expect([answer.statusCode, answeredOf(answer)]).toEqual([200, told]);
    for (const id of [own, friends]) {
      const row = await rowOf(id);
      expect(row).toMatchObject({ name: null, address: null, reference: null, given_by: null, updated_by: null, cleared_for: "erasure", revision: 4 });
      expect(Math.abs(Date.parse(String(row?.["cleared_at"])) - before)).toBeLessThan(60_000);
    }
    expect(await rowOf(mentioned)).toMatchObject({ name: "Una Friend", reference: "for Erased", cleared_at: null, cleared_for: null, given_by: "client" });
    // Where nothing was ever said there is no mark either.
    expect(await rowOf(nobodys)).toBeUndefined();
    const { rows: [trace] } = await f.pool.query<{ metadata: Record<string, unknown> }>("SELECT metadata FROM general_audit_log WHERE action = 'people.erased' AND target_id = $1", [person]);
    expect(trace?.metadata["billTo"]).toEqual(told);
    expect(answer.body + JSON.stringify(trace)).not.toMatch(/Morna|Takenoff|Sample|Una/u);
    // A second erasure finds nothing to empty there, and the mark stays the first one's.
    const marks = await Promise.all([own, friends].map(rowOf));
    const again = await f.addPerson({ name: "Morna Takenoff" });
    peopleIds.push(again);
    expect(answeredOf(await post(`/people/${again}/erase`, "admin"))).toEqual({ emptied: [], reworded: [], leftToNamesakes: [], leftWhileOn: [] });
    expect(await Promise.all([own, friends].map(rowOf))).toEqual(marks);
  });

  it("lets nobody stay past the 24 months for whom their invoices were to be made out to, and takes it with them", async () => {
    const [now, longAgo] = [new Date("2028-03-01T12:00:00Z"), new Date("2026-02-01T12:00:00Z")];
    const email = `lapsed-payer-${randomUUID().slice(0, 8)}@example.test`;
    leadEmails.push(email);
    const person = await f.addPerson({ name: "Innes Longago", emails: [email] });
    peopleIds.push(person);
    await f.pool.query("UPDATE contacts SET created_at = $2, updated_at = $2, last_contact_at = $2 WHERE id = $1", [person, longAgo]);
    const theirs = await proposal({ enquiryId: await enquiry({ email, contactId: person, createdAt: longAgo }), madeAt: longAgo });
    const nobodys = await proposal({ enquiryId: await enquiry({ email: `lone-${randomUUID().slice(0, 8)}@example.test`, createdAt: longAgo }), madeAt: longAgo });
    const due = async () => (await eraseLapsedPeople(f.db, { now, dryRun: true, limits: { people: 0, enquiries: 0 } })).deferred;
    const before = await due();
    // Saved last week, by the client and by the office.
    await madeOutTo(theirs, "Innes Longago", "1 Sample Road", { at: new Date("2028-02-23T12:00:00Z") });
    await madeOutTo(nobodys, "TEST ONLY Bakers Ltd", "2 Sample Road", { by: f.users.staff, at: new Date("2028-02-23T12:00:00Z") });
    expect(await due()).toEqual(before);
    const night = await eraseLapsedPeople(f.db, { now, startsOn: new Date("2028-03-01T00:00:00Z") });
    expect(night.failed).toBe(0);
    expect(night.billToWithPeople).toBeGreaterThanOrEqual(2);
    expect(await count("contacts WHERE id = $1 AND erased_at IS NOT NULL", [person])).toBe(1);
    expect(await count("proposals WHERE id = ANY($1::uuid[])", [[theirs, nobodys]])).toBe(2);
    for (const id of [theirs, nobodys]) expect(await rowOf(id)).toMatchObject({ name: null, address: null, revision: 4, cleared_for: "time", cleared_at: "2028-03-01T12:00:00+00:00" });
  });

  describe("a night, and another client's proposal whose invoices go to somebody who has lapsed", () => {
    const [night, firstDay, longAgo, lastWeek] = [new Date("2028-03-01T12:00:00Z"), new Date("2028-03-01T00:00:00Z"), new Date("2026-02-01T12:00:00Z"), new Date("2028-02-23T12:00:00Z")];

    async function lastSeen(name: string, at: Date): Promise<string> {
      const id = await f.addPerson({ name, emails: [`seen-${randomUUID().slice(0, 8)}@example.test`] });
      await f.pool.query("UPDATE contacts SET created_at = $2, updated_at = $2, last_contact_at = $2 WHERE id = $1", [id, at]);
      peopleIds.push(id);
      return id;
    }
    /** The bride's proposal, all of it as old as `at`, for an event on `eventDay` with a booking on it. */
    async function wedding(bride: string, name: string, over: { at?: Date; eventDay?: string; booking?: "live" | "cancelled"; deposit?: boolean; linked?: boolean } = {}): Promise<string> {
      const at = over.at ?? lastWeek;
      const day = over.eventDay ?? "2028-06-10";
      const asked = await enquiry({ email: `u-${randomUUID().slice(0, 8)}@example.test`, contactId: bride, name: "Una Bridewell", createdAt: at });
      const id = await proposal({ enquiryId: asked, madeAt: at, acceptedName: "Una Bridewell" });
      const eventId = await bookedEvent({ enquiryId: asked, kind: "ink", status: "active" });
      await f.pool.query("UPDATE events SET starts_at = $2, ends_at = $3 WHERE id = $1", [eventId, new Date(`${day}T12:00:00Z`), new Date(`${day}T23:00:00Z`)]);
      await f.pool.query("UPDATE bookings SET created_at = $2, updated_at = $2, deleted_at = $3 WHERE event_id = $1", [eventId, at, over.booking === "cancelled" ? at : null]);
      await f.pool.query("UPDATE proposals SET event_id = $2, status = 'accepted', sent_at = $3 WHERE id = $1", [id, over.linked === false ? null : eventId, at]);
      if (over.deposit === true) {
        await f.db.insert(schema.proposalDepositRequests).values({ venueId: f.venueId, proposalId: id, proposalVersion: 1, proposalVersionHash: "a".repeat(64),
          basis: "amount", quoteTotalMinor: 100_000, amountMinor: 25_000, currency: "GBP" });
      }
      await madeOutTo(id, name, "2 Sample Road\nExampletown", { reference: "PO 44", at });
      return id;
    }

    it("stays with a wedding that is still on, and goes only when the proposal has been quiet for the 24 months itself", async () => {
      const [mother, bride] = [await lastSeen("Effie Grieveson", longAgo), await lastSeen("Una Bridewell", lastWeek)];
      const stays = {
        booked: await wedding(bride, "Effie Grieveson"), withADeposit: await wedding(bride, "Effie Grieveson", { deposit: true }),
        // Its booking was cancelled last week, and its deposit was not; or nothing else stands there.
        cancelledWithADeposit: await wedding(bride, "Effie Grieveson", { booking: "cancelled", deposit: true }), cancelled: await wedding(bride, "Effie Grieveson", { booking: "cancelled" }),
        // Quiet for longer than that, for an event that is still to come; or booked.
        ahead: await wedding(bride, "Effie Grieveson", { at: longAgo, booking: "cancelled" }), oldAndBooked: await wedding(bride, "Effie Grieveson", { at: longAgo, eventDay: "2026-02-10" }),
        // The proposal itself points at no event: her enquiry's booking leads to it.
        bookedByHerEnquiry: await wedding(bride, "Effie Grieveson", { at: longAgo, eventDay: "2026-02-10", linked: false }),
        brides: await wedding(bride, "Una Bridewell"),
      };
      const over = await wedding(bride, "Effie Grieveson", { at: longAgo, eventDay: "2026-02-10", booking: "cancelled" });
      const passed = await eraseLapsedPeople(f.db, { now: night, startsOn: firstDay });
      expect(passed.failed).toBe(0);
      expect((await f.pool.query("SELECT id FROM contacts WHERE id = ANY($1::uuid[]) AND erased_at IS NOT NULL", [[mother, bride]])).rows).toEqual([{ id: mother }]);
      const left = await madeOutOn(Object.values(stays));
      expect(Object.entries(stays).filter(([, id]) => !left.has(id)).map(([what]) => what)).toEqual([]);
      expect(await rowOf(over)).toMatchObject({ name: null, cleared_for: "time", revision: 4 });
      // The log and the night's report say it, by the proposals and by their number.
      const { rows: [trace] } = await f.pool.query<{ metadata: Record<string, unknown> }>("SELECT metadata FROM general_audit_log WHERE action = 'people.erased' AND target_id = $1", [mother]);
      const on = Object.entries(stays).filter(([what]) => what !== "brides").map(([, id]) => id).sort();
      expect(trace?.metadata["billTo"]).toEqual({ emptied: [over], reworded: [], leftToNamesakes: [], leftWhileOn: on });
      expect(passed).toMatchObject({ billToWithPeople: 1, billToLeft: on.length });
    });

    it("goes at once where the person asks to be erased, whatever stands on the other's proposal", async () => {
      const bride = await lastSeen("Una Bridewell", lastWeek);
      const booked = await wedding(bride, "Iona Paysfor", { deposit: true });
      const payer = await lastSeen("Iona Paysfor", lastWeek);
      expect(answeredOf(await post(`/people/${payer}/erase`, "admin"))).toEqual({ emptied: [booked], reworded: [], leftToNamesakes: [], leftWhileOn: [] });
      expect(await rowOf(booked)).toMatchObject({ name: null, cleared_for: "erasure" });
    });

    it("never takes the row of a living client with a longer name", async () => {
      await lastSeen("Ann Weaver", longAgo);
      const living = await lastSeen("Mary Ann Weaver", lastWeek);
      const hers = await wedding(living, "Mary Ann Weaver", { at: longAgo, eventDay: "2026-02-10", booking: "cancelled" });
      expect((await eraseLapsedPeople(f.db, { now: night, startsOn: firstDay })).failed).toBe(0);
      expect((await madeOutOn([hers])).get(hers)?.words).toEqual(["Mary Ann Weaver", "2 Sample Road\nExampletown", "PO 44"]);
    });
  });

  describe("whom the invoices of a proposal of nobody's are made out to", () => {
    // The night of 1 March 2028: what last happened before noon on 1 March 2026 has had its 24 months.
    const night = new Date("2028-03-01T12:00:00Z");
    const firstDay = new Date("2028-03-01T00:00:00Z");
    const [over, dayShort] = [new Date("2026-03-01T11:59:59Z"), new Date("2026-03-02T11:59:59Z")];
    /** Only these rows: nobody and nothing else is taken by the nights of this block. */
    const alone = { people: 0, enquiries: 0, eventPages: 0 };

    /** A proposal of nobody's that has been quiet since `at`, and whom its invoices are made out to. */
    async function quiet(at: Date = over, of: { venueId?: string; enquiryId?: string; opportunityId?: string } = {}): Promise<string> {
      const id = await proposal({ ...of, madeAt: at });
      await madeOutTo(id, "TEST ONLY Bakers Ltd", "1 Sample Road", { at, ...(of.venueId === undefined ? {} : { venueId: of.venueId }) });
      return id;
    }
    /** An event of the proposal's own, with a booking on it, all of it as old as the rest. */
    async function eventOf(proposalId: string, kind: "ink" | "hold", status: "active" | "released", at: Date = over): Promise<string> {
      const eventId = await bookedEvent({ kind, status });
      await f.pool.query("UPDATE bookings SET created_at = $2, updated_at = $2 WHERE event_id = $1", [eventId, at]);
      await f.pool.query("UPDATE proposals SET event_id = $2 WHERE id = $1", [proposalId, eventId]);
      return eventId;
    }
    const on = async (rows: Readonly<Record<string, string>>): Promise<string[]> => {
      const there = await madeOutOn(Object.values(rows));
      return Object.entries(rows).filter(([, id]) => there.has(id)).map(([what]) => what).sort();
    };

    it("goes 24 months after the last that happened on it, and the proposal stays as it is", async () => {
      const goes = {
        quiet: await quiet(), elsewhere: await quiet(over, { venueId: f.otherVenueId }), deleted: await quiet(), released: await quiet(), calledOff: await quiet(),
        // A deal with nobody on it is nobody's: one opened by itself, one of a firm's, and one whose person is erased.
        dealt: await quiet(over, { opportunityId: await deal({ at: over }) }), dealtToAFirm: await quiet(over, { opportunityId: await deal({ at: over }) }),
        dealtToTheErased: await quiet(over, { opportunityId: await deal({ at: over }) }),
      };
      await f.pool.query("UPDATE proposals SET deleted_at = $2 WHERE id = $1", [goes.deleted, over]);
      await eventOf(goes.released, "hold", "released");
      const onDeal = (proposalId: string, change: string, to: string): Promise<unknown> =>
        f.pool.query(`UPDATE opportunities SET ${change} = $2 WHERE id = (SELECT opportunity_id FROM proposals WHERE id = $1)`, [proposalId, to]);
      await onDeal(goes.dealtToAFirm, "client_account_id", await f.addOrganisation({ name: "TEST ONLY Bakers Ltd", kind: "organisation" }));
      const erased = await f.addPerson({ name: "Una Goneby" });
      peopleIds.push(erased);
      await onDeal(goes.dealtToTheErased, "primary_contact_id", erased);
      expect((await post(`/people/${erased}/erase`, "admin")).statusCode).toBe(200);
      await onDeal(goes.dealtToTheErased, "updated_at", over.toISOString());
      // Their erasure took what was there. This was written down on that deal since.
      expect(await rowOf(goes.dealtToTheErased)).toMatchObject({ name: null, cleared_for: "erasure" });
      await f.pool.query(`UPDATE proposal_bill_to SET name = 'TEST ONLY Bakers Ltd', address = '1 Sample Road', given_by = 'venue', updated_by = $3, updated_at = $2, revision = 3,
        cleared_at = NULL, cleared_for = NULL WHERE proposal_id = $1`, [goes.dealtToTheErased, over, f.users.staff]);
      // An event that is still to come keeps it, unless that event is off.
      const setFor = async (proposalId: string, day: string, status?: string): Promise<void> => {
        const eventId = await eventOf(proposalId, "hold", "released");
        await f.pool.query("UPDATE events SET starts_at = $2, ends_at = $3, status = coalesce($4, status) WHERE id = $1", [eventId, new Date(`${day}T12:00:00Z`), new Date(`${day}T23:00:00Z`), status ?? null]);
      };
      await setFor(goes.calledOff, "2028-06-10", "cancelled");
      const stays: Record<string, string> = { made: await quiet(dayShort) };
      // Each of these happened on it a day short of the 24 months.
      for (const [what, statement] of Object.entries({
        changed: "UPDATE proposals SET updated_at = $2 WHERE id = $1",
        sent: "UPDATE proposals SET sent_at = $2 WHERE id = $1",
        writtenTo: "INSERT INTO proposal_comments (proposal_id, author_type, body, created_at) VALUES ($1, 'client', 'TEST ONLY', $2)",
        moved: "INSERT INTO proposal_status_history (proposal_id, from_status, to_status, created_at) VALUES ($1, 'draft', 'sent', $2)",
        givenAgain: "UPDATE proposal_bill_to SET updated_at = $2 WHERE proposal_id = $1",
      })) {
        const id = await quiet();
        await f.pool.query(statement, [id, dayShort]);
        stays[what] = id;
      }
      stays["heldSince"] = await quiet();
      await eventOf(stays["heldSince"], "hold", "released", dayShort);
      stays["rangSince"] = await quiet();
      await f.pool.query("UPDATE proposals SET event_id = $2 WHERE id = $1", [stays["rangSince"], only(await f.db.insert(schema.events)
        .values({ venueId: f.venueId, name: "TEST ONLY event" }).returning({ id: schema.events.id }), "event").id]);
      await noted({ eventId: String(await value("SELECT event_id AS value FROM proposals WHERE id = $1", [stays["rangSince"]])) }, "TEST ONLY rang", { at: dayShort });
      // A call kept on a booking of the event's, on the deal, and a change of the deal are something that happened too.
      stays["rangOnItsBooking"] = await quiet();
      const rung = await eventOf(stays["rangOnItsBooking"], "hold", "released");
      await noted({ bookingId: String(await value("SELECT id AS value FROM bookings WHERE event_id = $1", [rung])) }, "TEST ONLY rang", { at: dayShort });
      stays["dealtSince"] = await quiet(over, { opportunityId: await deal({ at: dayShort }) });
      const rungDeal = await deal({ at: over });
      stays["rangOnItsDeal"] = await quiet(over, { opportunityId: rungDeal });
      await noted({ opportunityId: rungDeal }, "TEST ONLY rang", { at: dayShort });
      await f.pool.query("UPDATE opportunities SET updated_at = $2 WHERE id = $1", [rungDeal, over]);
      // Nothing goes before its event is over: by the event's own day, or by the day that the deal is for.
      stays["ahead"] = await quiet();
      await setFor(stays["ahead"], "2028-06-10");
      stays["onNow"] = await quiet();
      await setFor(stays["onNow"], "2028-03-01");
      stays["dealtForADayAhead"] = await quiet(over, { opportunityId: await deal({ at: over }) });
      await onDeal(stays["dealtForADayAhead"], "preferred_date", "2028-06-10");
      await onDeal(stays["dealtForADayAhead"], "updated_at", over.toISOString());
      // A booking is the venue's to keep, and an enquiry or a deal with somebody on it is theirs: it goes with them.
      stays["booked"] = await quiet();
      await eventOf(stays["booked"], "ink", "active");
      stays["held"] = await quiet();
      await eventOf(stays["held"], "hold", "active");
      // Booked for an event that was laid out from its layout, or made for it.
      const [drawn, made] = [await quiet(), await quiet()];
      const plan = await layout("TEST ONLY its layout");
      await f.pool.query("UPDATE proposals SET configuration_id = $2, updated_at = $3 WHERE id = $1", [drawn, plan, over]);
      for (const booked of [drawn, made]) {
        const eventId = await bookedEvent({ kind: "ink" });
        await f.pool.query("UPDATE bookings SET created_at = $2, updated_at = $2 WHERE event_id = $1", [eventId, over]);
        if (booked === drawn) await laidOutFrom(eventId, plan);
        else await f.pool.query("UPDATE events SET made_for_kind = 'proposal', made_for_id = $2 WHERE id = $1", [eventId, made]);
      }
      stays["laidOut"] = drawn;
      stays["madeFor"] = made;
      const inTouch = new Date("2028-02-01T12:00:00Z");
      stays["asked"] = await quiet(over, { enquiryId: await enquiry({ email: `asked-${randomUUID().slice(0, 8)}@example.test`, createdAt: inTouch }) });
      const ofTheDeal = await deal({ at: over });
      stays["bookedOnItsDeal"] = await quiet(over, { opportunityId: ofTheDeal });
      const bookedForIt = await bookedEvent({ opportunityId: ofTheDeal, kind: "ink" });
      await f.pool.query("UPDATE bookings SET created_at = $2, updated_at = $2 WHERE event_id = $1", [bookedForIt, over]);
      await f.pool.query("UPDATE opportunities SET updated_at = $2 WHERE id = $1", [ofTheDeal, over]);
      stays["dealtToSomebody"] = await quiet(over, { opportunityId: await deal({ at: over, primaryContactId: await f.addPerson({ name: "Una Friend" }) }) });
      stays["dealtFromAnEnquiry"] = await quiet(over, { opportunityId: await deal({ at: over,
        sourceEnquiryId: await enquiry({ email: `dealt-${randomUUID().slice(0, 8)}@example.test`, createdAt: inTouch }) }) });
      const all = { ...goes, ...stays };
      const everyRow = Object.keys(all).sort();

      // Said first, and nothing done; and nothing before the first day that the owner names.
      const said = await eraseLapsedPeople(f.db, { now: night, dryRun: true, limits: alone });
      expect(said).toMatchObject({ failed: 0, billTo: Object.keys(goes).length, deferred: { billTo: 0 } });
      expect(await eraseLapsedPeople(f.db, { now: night, startsOn: new Date("2028-03-02T00:00:00Z"), limits: alone })).toMatchObject({ off: true, billTo: 0 });
      expect(await on(all)).toEqual(everyRow);

      // A night's limits, or its time, leave the rest for the next and say so; the longest quiet goes first.
      const [oldest, older] = [await quiet(new Date("2001-01-10T12:00:00Z")), await quiet(new Date("2001-01-11T12:00:00Z"))];
      expect(await eraseLapsedPeople(f.db, { now: night, startsOn: firstDay, limits: { ...alone, billTo: 1 } }))
        .toMatchObject({ failed: 0, billTo: 1, looked: 1, outOfTime: false, deferred: { billTo: said.billTo + 1 } });
      expect(await on({ ...all, oldest, older })).toEqual([...everyRow, "older"].sort());
      expect(await eraseLapsedPeople(f.db, { now: night, startsOn: firstDay, limits: { ...alone, examined: 1 } }))
        .toMatchObject({ billTo: 1, looked: 1, deferred: { billTo: said.billTo } });
      expect(await eraseLapsedPeople(f.db, { now: night, startsOn: firstDay, limits: alone, budgetMs: 0 }))
        .toMatchObject({ billTo: 0, looked: 0, outOfTime: true, deferred: { billTo: said.billTo } });
      expect(await on({ ...all, oldest, older })).toEqual(everyRow);

      expect(await eraseLapsedPeople(f.db, { now: night, startsOn: firstDay, limits: alone }))
        .toMatchObject({ failed: 0, billTo: said.billTo, looked: said.billTo, deferred: { billTo: 0 } });
      expect(await on(all)).toEqual(Object.keys(stays).sort());
      // Only the words: the proposal, and what was written on it, stays, and the row says that they went and when.
      for (const id of Object.values(goes)) expect(await rowOf(id)).toMatchObject({ name: null, address: null, reference: null, given_by: null, revision: 4, cleared_for: "time", cleared_at: "2028-03-01T12:00:00+00:00" });
      expect(await count("proposals WHERE id = ANY($1::uuid[])", [Object.values(goes)])).toBe(Object.keys(goes).length);
      expect(await eraseLapsedPeople(f.db, { now: night, startsOn: firstDay, limits: alone })).toMatchObject({ failed: 0, billTo: 0, deferred: { billTo: 0 } });
    }, 240_000);

    it("stays with an agreement, a payment or a deposit, taken back or not", async () => {
      class RolledBack extends Error {}
      const [agreed, paid, asked, none] = [await quiet(), await quiet(), await quiet(), await quiet()];
      const mine = [agreed, paid, asked, none];
      const cutoff = new Date(over.getTime() + 1000);
      const seen: { due: readonly string[] } = { due: [] };
      // Neither an agreement nor a payment can be removed: written and read in one transaction that is then rolled back.
      await expect(f.db.transaction(async (tx) => {
        await tx.insert(schema.proposalContractVersions).values({ venueId: f.venueId, proposalId: agreed, version: 1, proposalVersion: 1,
          proposalVersionHash: "b".repeat(64), document: { client: { name: "Una Friend", email: null } }, documentHash: "c".repeat(64), createdAt: over });
        await tx.insert(schema.payments).values({ venueId: f.venueId, proposalId: paid, kind: "received", amountMinor: 100, currency: "GBP",
          method: "cash", paidOn: "2026-02-01", idempotencyKey: randomUUID(), recordedBy: f.users.staff });
        // Asked for and called off again.
        await tx.insert(schema.proposalDepositRequests).values({ venueId: f.venueId, proposalId: asked, proposalVersion: 1, proposalVersionHash: "a".repeat(64),
          basis: "amount", quoteTotalMinor: 1000, amountMinor: 100, currency: "GBP", createdAt: over, cancelledAt: over });
        seen.due = (await tx.select({ id: schema.proposalBillTo.proposalId }).from(schema.proposalBillTo)
          .innerJoin(schema.proposals, sql`${schema.proposals.id} = ${schema.proposalBillTo.proposalId}`)
          .where(and(inArray(schema.proposalBillTo.proposalId, mine), billToDue(cutoff, over)))).map(({ id }) => id);
        throw new RolledBack();
      })).rejects.toBeInstanceOf(RolledBack);
      expect(seen.due).toEqual([none]);
      const now = (await f.db.select({ id: schema.proposalBillTo.proposalId }).from(schema.proposalBillTo)
        .innerJoin(schema.proposals, sql`${schema.proposals.id} = ${schema.proposalBillTo.proposalId}`)
        .where(and(inArray(schema.proposalBillTo.proposalId, mine), billToDue(cutoff, over)))).map(({ id }) => id);
      expect([...now].sort()).toEqual([...mine].sort());
    });

    it("goes for the others when one of them fails, and that one is tried again the next night", async () => {
      const [first, stuck, last] = [await quiet(new Date("2001-02-01T12:00:00Z")), await quiet(new Date("2001-02-02T12:00:00Z")), await quiet(new Date("2001-02-03T12:00:00Z"))];
      const name = `stuck_${randomUUID().slice(0, 8)}`;
      await f.pool.query(`CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $fn$
        BEGIN IF OLD.proposal_id = '${stuck}'::uuid THEN RAISE EXCEPTION 'TEST ONLY stuck' USING ERRCODE = '55P03'; END IF; RETURN NEW; END $fn$`);
      try {
        await f.pool.query(`CREATE TRIGGER ${name} BEFORE UPDATE ON proposal_bill_to FOR EACH ROW EXECUTE FUNCTION ${name}()`);
        const pass = await eraseLapsedPeople(f.db, { now: night, startsOn: firstDay, limits: alone });
        expect(pass).toMatchObject({ failed: 1, failedStates: ["55P03"] });
        expect(pass.billTo).toBeGreaterThanOrEqual(2);
        expect(await on({ first, stuck, last })).toEqual(["stuck"]);
      } finally {
        await f.pool.query(`DROP TRIGGER IF EXISTS ${name} ON proposal_bill_to`);
        await f.pool.query(`DROP FUNCTION IF EXISTS ${name}()`);
      }
      expect(await eraseLapsedPeople(f.db, { now: night, startsOn: firstDay, limits: alone })).toMatchObject({ failed: 0, billTo: 1 });
      expect(await on({ first, stuck, last })).toEqual([]);
    }, 120_000);

    it("stays when something happens on the proposal as the night reaches it", async () => {
      const id = await quiet(new Date("2001-03-01T12:00:00Z"));
      const holder = await f.pool.connect();
      const inFlight: Promise<unknown>[] = [];
      try {
        await holder.query("BEGIN");
        await holder.query("UPDATE proposals SET updated_at = $2 WHERE id = $1", [id, night]);
        const pass = kept(inFlight, eraseLapsedPeople(f.db, { now: night, startsOn: firstDay, limits: alone }));
        await waitForLockWait("proposals");
        await holder.query("COMMIT");
        expect(await pass).toMatchObject({ failed: 0, billTo: 0 });
        expect((await madeOutOn([id])).has(id)).toBe(true);
      } finally {
        await holder.query("ROLLBACK").catch(() => undefined);
        holder.release();
        await Promise.all(inFlight);
      }
    }, 60_000);
  });

  it("keeps a person whose agreement the venue recorded as signed, also when that was taken back", async () => {
    class RolledBack extends Error {}
    const email = `recorded-${randomUUID().slice(0, 8)}@example.test`;
    const signer = await f.addPerson({ name: "Graham Onpaper", emails: [email] });
    peopleIds.push(signer);
    const asked = await enquiry({ email, contactId: signer });
    await bookedEvent({ enquiryId: asked, kind: "hold", status: "released" });
    const offered = await proposal({ enquiryId: asked });
    for (const takenBack of [false, true]) {
      const seen: { outcome: unknown } = { outcome: undefined };
      await expect(f.db.transaction(async (tx) => {
        const agreement = only(await tx.insert(schema.proposalContractVersions).values({
          venueId: f.venueId, proposalId: offered, version: 1, proposalVersion: 1, proposalVersionHash: "b".repeat(64),
          document: { client: { name: "Graham Onpaper", email } }, documentHash: "c".repeat(64),
        }).returning({ id: schema.proposalContractVersions.id }), "agreement").id;
        const signature = only(await tx.insert(schema.proposalContractSignatures).values({ venueId: f.venueId, contractVersionId: agreement, documentHash: "c".repeat(64),
          signerName: "Graham Onpaper", given: "recorded", how: "email", signedOn: "2026-12-01", recordedBy: f.users.staff, idempotencyKey: randomUUID() })
          .returning({ id: schema.proposalContractSignatures.id }), "signature").id;
        if (takenBack) {
          await tx.insert(schema.proposalContractSignatureWithdrawals).values({ signatureId: signature, contractVersionId: agreement, venueId: f.venueId,
            reason: "not_signed", recordedBy: f.users.staff, idempotencyKey: randomUUID() });
        }
        const lock = await lockPerson(tx, f.venueId, signer);
        if (lock.state !== "live") throw new Error("The signer is not live");
        seen.outcome = await eraseLockedPerson(tx, lock.row, { actorUserId: f.users.admin, now: new Date() });
        throw new RolledBack();
      })).rejects.toBeInstanceOf(RolledBack);
      expect(seen.outcome).toEqual({ ok: false, refusal: "has_contract" });
    }
  });

  it("leaves no name behind from an acceptance the venue wrote down, in its note either, on a proposal with no agreement", async () => {
    const email = `accepted-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name: "Isobel Byphone", emails: [email] });
    peopleIds.push(person);
    const offered = await proposal({ enquiryId: await enquiry({ email, contactId: person, name: "Isobel Byphone" }), acceptedName: "Isobel Byphone" });
    await f.db.insert(schema.proposalStatusHistory).values({ proposalId: offered, fromStatus: "sent", toStatus: "accepted", changedBy: f.users.staff,
      note: "Isobel Byphone rang at noon", acceptedHow: "phone", acceptedOn: "2026-12-01" });
    expect((await post(`/people/${person}/erase`, "admin")).statusCode).toBe(200);
    expect(await value("SELECT accepted_name AS value FROM proposals WHERE id = $1", [offered])).toBeNull();
    expect(await value("SELECT note AS value FROM proposal_status_history WHERE proposal_id = $1", [offered])).toBe("Erased rang at noon");
    expect(await value("SELECT accepted_how AS value FROM proposal_status_history WHERE proposal_id = $1", [offered])).toBe("phone");
  });

  it("erases two people named in one payment in the same moment: the second waits, and finds its words gone", async () => {
    // On a proposal that is neither's, which neither erasure holds: only the payment itself makes one wait for the other.
    const people = await Promise.all(["Elspeth Twofold", "Rory Twofold"].map((name) => f.addPerson({ name })));
    peopleIds.push(...people);
    const proposalId = await proposal({ title: "TEST ONLY a friend's dinner" });
    if (PLATFORM_TARGET === undefined) throw new Error("No platform database");
    const holder = new Client({ connectionString: PLATFORM_TARGET });
    await holder.connect();
    const inFlight: Promise<unknown>[] = [];
    try {
      await f.db.insert(schema.payments).values({ venueId: f.venueId, proposalId, kind: "received", amountMinor: 25_000, currency: "GBP",
        method: "bank_transfer", paidOn: "2026-12-01", reference: "ELSPETH TWOFOLD AND RORY TWOFOLD", idempotencyKey: randomUUID(), recordedBy: f.users.staff });
      await holder.query("BEGIN");
      await holder.query("SELECT id FROM payments WHERE proposal_id = $1 FOR NO KEY UPDATE", [proposalId]);
      const erasing = people.map((person) => kept(inFlight, post(`/people/${person}/erase`, "admin")));
      await waitForLockWait("payments", "for no key update", 2);
      await holder.query("COMMIT");
      const answers = await Promise.all(erasing);
      expect(answers.map((answer) => answer.statusCode), answers.map((answer) => answer.body).join("\n")).toEqual([200, 200]);
      expect(answers.map((answer) => answer.json<{ data: { counts: { reworded: number } } }>().data.counts.reworded).sort()).toEqual([0, 1]);
      expect(await count("payments WHERE proposal_id = $1 AND reference IS NULL AND words_removed_at IS NOT NULL", [proposalId])).toBe(1);
    } finally {
      await holder.query("ROLLBACK").catch(() => undefined);
      await Promise.allSettled(inFlight);
      // No code path removes a payment: this throwaway database lets go of it with its triggers off, for this connection alone.
      await holder.query("SET session_replication_role = replica");
      await holder.query("DELETE FROM payments WHERE proposal_id = $1", [proposalId]);
      await holder.end();
    }
  });

  it("erases the reason given for a decision on their booking, the one thing a decision lets go of", async () => {
    // Decisions are kept for good (migration 0108), so the decision is
    // written and the erasure run inside one transaction that is rolled back.
    const email = `nessa.decided-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name: "Nessa Decided", emails: [email] });
    peopleIds.push(person);
    const asked = await enquiry({ email, contactId: person, name: "Nessa Decided" });
    const eventId = await bookedEvent({ enquiryId: asked, kind: "hold", status: "released" });
    const hold = only((await f.pool.query<{ id: string }>("SELECT id FROM bookings WHERE event_id = $1", [eventId])).rows, "hold").id;
    const director = await f.addPerson({ name: "Ross Director", emails: [`ross.director-${randomUUID().slice(0, 8)}@example.test`] });
    peopleIds.push(director);
    // His deal, made from her enquiry; his proposal's layout; the event staff
    // made from it, inked through the bind core, with no deal on the event.
    const directorsLayout = await layout("TEST ONLY director's layout");
    await proposal({ enquiryId: asked, opportunityId: await deal({ primaryContactId: director, sourceEnquiryId: asked }), layoutId: directorsLayout });
    const directorsBooking = await bound({ kind: "ink", title: "TEST ONLY director's dinner" });
    await laidOutFrom(directorsBooking.eventId, directorsLayout);
    const directorsInk = directorsBooking.id;
    class RolledBack extends Error {}
    const seen: { outcome: unknown; reason: unknown; directors: unknown } = { outcome: undefined, reason: "unread", directors: "unread" };
    await expect(f.db.transaction(async (tx) => {
      const decide = (booking: string, reason: string) => tx.execute(sql`insert into decisions
        (venue_id, action_class, subject_kind, subject_id, body, reason, prepared_by, expires_at)
        values (${f.venueId}, 'booking_time_move', 'booking', ${booking}, '{}'::jsonb, ${reason}, ${f.users.staff}, now() + interval '1 day')`);
      // On the hold from her enquiry, the reason goes whatever it says.
      await decide(hold, "TEST ONLY Nessa wants to start later");
      // On the director's deal made from her enquiry, only a reason naming her.
      await decide(directorsInk, "TEST ONLY Nessa Decided asked for this");
      await decide(directorsInk, "TEST ONLY the band arrives late");
      const lock = await lockPerson(tx, f.venueId, person);
      if (lock.state !== "live") throw new Error("The person is not live");
      seen.outcome = await eraseLockedPerson(tx, lock.row, { actorUserId: f.users.admin, now: new Date() });
      seen.reason = (await tx.execute(sql`select reason from decisions where subject_id = ${hold}`)).rows[0]?.["reason"];
      seen.directors = (await tx.execute(sql`select reason from decisions where subject_id = ${directorsInk} order by reason nulls first`)).rows
        .map((row) => row["reason"]);
      throw new RolledBack();
    })).rejects.toBeInstanceOf(RolledBack);
    expect(seen.outcome).toMatchObject({ ok: true, counts: { reworded: 2 } });
    expect(seen.reason).toBeNull();
    expect(seen.directors).toEqual([null, "TEST ONLY the band arrives late"]);
  });

  it("takes out why a booking was confirmed without all the venue asks for: on their own let-go booking whatever it says, elsewhere where it names them", async () => {
    // What a booking was confirmed on is kept for good (migration 0129), so it
    // is written and the erasure run inside one transaction that is rolled back.
    const email = `senga.reason-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name: "Senga Reasoned", emails: [email] });
    peopleIds.push(person);
    const asked = await enquiry({ email, contactId: person, name: "Senga Reasoned" });
    // Confirmed once, made provisional again, and released: it keeps nobody.
    const letGo = await bookedEvent({ enquiryId: asked, kind: "hold", status: "released" });
    const strangers = await bookedEvent({ title: "TEST ONLY a stranger's dinner" });
    const bookingOf = async (eventId: string): Promise<string> =>
      only((await f.pool.query<{ id: string }>("SELECT id FROM bookings WHERE event_id = $1", [eventId])).rows, "booking").id;
    const [hers, theirs] = [await bookingOf(letGo), await bookingOf(strangers)];
    const basis = { accepted: { state: "missing", proposalId: null, version: null, at: null } };
    class RolledBack extends Error {}
    const seen: { outcome: unknown; rows: unknown } = { outcome: undefined, rows: undefined };
    await expect(f.db.transaction(async (tx) => {
      const keep = (bookingId: string, told: number, reason: string | null) => tx.execute(sql`insert into booking_confirmations
        (venue_id, booking_id, needs_accepted, needs_signed, needs_deposit, allows_exception, rule_revision, basis, is_exception, exception_reason, told, confirmed_by)
        values (${f.venueId}, ${bookingId}, true, false, false, true, 1, ${JSON.stringify(basis)}::jsonb, ${reason !== null}, ${reason}, ${told}, ${f.users.staff})`);
      await keep(hers, 1, "TEST ONLY she rang to say the letter is in the post");
      await keep(hers, 2, null);
      await keep(theirs, 3, "TEST ONLY agreed with SENGA REASONED, who pays for it");
      await keep(theirs, 4, "TEST ONLY a client of twenty years");
      const lock = await lockPerson(tx, f.venueId, person);
      if (lock.state !== "live") throw new Error("The person is not live");
      seen.outcome = await eraseLockedPerson(tx, lock.row, { actorUserId: f.users.admin, now: new Date() });
      seen.rows = (await tx.execute(sql`select told, exception_reason as reason, reason_removed_at is not null as removed, is_exception as exception,
        basis = ${JSON.stringify(basis)}::jsonb as same from booking_confirmations where booking_id in (${hers}, ${theirs}) order by told`)).rows;
      throw new RolledBack();
    })).rejects.toBeInstanceOf(RolledBack);
    expect(seen.outcome).toMatchObject({ ok: true });
    expect(seen.rows).toEqual([
      { told: 1, reason: null, removed: true, exception: true, same: true },
      { told: 2, reason: null, removed: false, exception: false, same: true },
      { told: 3, reason: null, removed: true, exception: true, same: true },
      { told: 4, reason: "TEST ONLY a client of twenty years", removed: false, exception: true, same: true },
    ]);
  });

  it("takes their name out of the notices that a booking is ready, and that another is confirmed over a hold", async () => {
    const email = `isbel.noticed-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name: "Isbel Noticed", emails: [email] });
    peopleIds.push(person);
    const asked = await enquiry({ email, contactId: person, name: "Isbel Noticed" });
    const event = await bookedEvent({ enquiryId: asked, kind: "hold", status: "released", title: "Isbel Noticed — Wedding" });
    const booking = only((await f.pool.query<{ id: string }>("SELECT id FROM bookings WHERE event_id = $1", [event])).rows, "booking").id;
    const path = `/diary?goto=2027-01-09&booking=${booking}`;
    await f.pool.query(
      `INSERT INTO event_plan_notifications (venue_id, audience_role, title, body, severity, action_path) VALUES
        ($1, 'staff', 'Ready to confirm: Isbel Noticed — Wedding', 'It is on record for Isbel Noticed — Wedding.', 'info', $2),
        ($1, 'sales', 'Another booking is confirmed: Saturday 9 January 2027, Grand Hall', 'Some or all of the time that Isbel Noticed — Wedding holds.', 'attention', $2)`,
      [f.venueId, path]);
    expect((await post(`/people/${person}/erase`, "admin")).statusCode).toBe(200);
    const { rows } = await f.pool.query<{ title: string; body: string }>("SELECT title, body FROM event_plan_notifications WHERE action_path = $1", [path]);
    expect(rows).toHaveLength(2);
    expect(JSON.stringify(rows)).not.toContain("Isbel");
  });

  it("leaves a partner who shares the address alone: their enquiry, comment, live hold, notice and the lead", async () => {
    const shared = `couple-${randomUUID().slice(0, 8)}@example.test`;
    const ownAddress = `ailsa-${randomUUID().slice(0, 8)}@example.test`;
    const partner = await f.addPerson({ name: "Ailsa Partner", emails: [shared, ownAddress] });
    const other = await f.addPerson({ name: "Brodie Partner", emails: [shared] });
    await f.keepApart(partner, other);
    peopleIds.push(partner, other);
    leadEmails.push(shared, ownAddress);
    const ofPartner = await enquiry({ email: shared, contactId: partner });
    const ofOther = await enquiry({ email: shared, contactId: other });
    const unlinked = await enquiry({ email: shared });
    // Sent from an address only the partner holds, but filed under the other:
    // an enquiry linked to someone is theirs, whatever its address.
    const filedUnderOther = await enquiry({ email: ownAddress, contactId: other });
    // A deleted duplicate holding her own address is nobody to share it with,
    // and neither is a record merged away that still holds it.
    const deletedDuplicate = await f.addPerson({ name: "Ailsa Duplicate", emails: [ownAddress] });
    await f.pool.query("UPDATE contacts SET deleted_at = now() WHERE id = $1", [deletedDuplicate]);
    const mergedAway = await f.addPerson({ name: "Ailsa Merged", emails: [ownAddress] });
    await f.pool.query("UPDATE contacts SET merged_into_id = $2 WHERE id = $1", [mergedAway, other]);
    peopleIds.push(deletedDuplicate, mergedAway);
    const unlinkedOwn = await enquiry({ email: ownAddress });
    // Sent through a form whose reply address is hers: hers by its guest email.
    const byGuestEmail = await enquiry({ email: `venue-form-${randomUUID().slice(0, 8)}@example.test`, guestEmail: ownAddress });
    // The other's live hold is theirs, not the partner's: it does not hold the erasure back.
    await bookedEvent({ enquiryId: ofOther, kind: "hold" });
    const offered = await proposal({ enquiryId: ofOther });
    const theirWords = await comment(offered, { authorEmail: shared, body: "TEST ONLY a question of Brodie's" });
    await f.db.insert(schema.guestLeads).values({ email: shared, name: "TEST ONLY partners" });
    // The notice of her enquiry from the shared inbox could equally be the
    // other's, sent from it in the same minutes: it stays.
    const sharedNotice = await notice({ body: `${shared} enquired about TEST ONLY Saloon. Open Enquiries to respond.`,
      actionPath: "/dashboard?view=enquiries", createdAt: await arrivedAt(ofPartner) });

    const erased = await post(`/people/${partner}/erase`, "admin");
    expect(erased.statusCode, erased.body).toBe(200);
    expect(erased.json<{ data: { counts: { enquiries: number; comments: number; guestLeads: number; notices: number } } }>().data.counts)
      .toMatchObject({ enquiries: 3, comments: 0, guestLeads: 0, notices: 0 });
    expect(await count("enquiries WHERE id = ANY($1::uuid[])", [[ofPartner, unlinkedOwn, byGuestEmail]])).toBe(0);
    expect(await count("enquiries WHERE id = ANY($1::uuid[])", [[ofOther, unlinked, filedUnderOther]])).toBe(3);
    expect(await count("proposal_comments WHERE id = $1", [theirWords])).toBe(1);
    expect(await count("contacts WHERE id = $1 AND erased_at IS NULL AND email = $2", [other, shared])).toBe(1);
    expect(await count("guest_leads WHERE email = $1", [shared])).toBe(1);
    expect(await count("event_plan_notifications WHERE id = $1", [sharedNotice])).toBe(1);
  });

  // T-1024: a caller who gave no address and, here, no name. Their number is
  // all there is to find them by, and it stands where a name would.
  it("erases a caller known only by a number: every enquiry from it alone, its notice, and the number where it stands for a name", async () => {
    const caller = await f.addPerson({ name: "0141 496 0601", phones: ["0141 496 0601"] });
    peopleIds.push(caller);
    const linked = await enquiry({ email: null, phone: "0141 496 0601", name: "0141 496 0601", contactId: caller });
    const unlinked = await enquiry({ email: null, phone: "+44 141 496 0601", name: "Rang again" });
    // A call as it is kept when no name was given: only the number says whose it is.
    const nameless = await enquiry({ email: null, phone: "0141 4960601", contactId: caller });
    // Somebody else's address beside that number: an enquiry with an address
    // is only ever found by the address.
    const withAnAddress = await enquiry({ email: `beside-${randomUUID().slice(0, 8)}@example.test`, phone: "0141 496 0601" });
    const dealId = await deal({ title: "Wedding — 0141 496 0601", primaryContactId: caller, sourceEnquiryId: linked });
    const told = await notice({ body: "0141 496 0601 enquired by phone for a wedding. People Book staff took the call. Open Enquiries to read it.",
      actionPath: "/dashboard?view=enquiries", createdAt: await arrivedAt(linked) });
    const toldNameless = await notice({ body: "0141 4960601 enquired by phone. People Book staff took the call. Open Enquiries to read it.",
      actionPath: "/dashboard?view=enquiries", createdAt: await arrivedAt(nameless) });

    const erased = await post(`/people/${caller}/erase`, "admin");
    expect(erased.statusCode, erased.body).toBe(200);
    expect(erased.json<{ data: { counts: { enquiries: number; notices: number } } }>().data.counts).toMatchObject({ enquiries: 3, notices: 2 });
    expect(await count("enquiries WHERE id = ANY($1::uuid[])", [[linked, unlinked, nameless]])).toBe(0);
    expect(await count("enquiries WHERE id = $1", [withAnAddress])).toBe(1);
    expect(await count("event_plan_notifications WHERE id = ANY($1::uuid[])", [[told, toldNameless]])).toBe(0);
    expect(await value("SELECT title AS value FROM opportunities WHERE id = $1", [dealId])).toBe("Wedding — Erased");
    expect(await count("contacts WHERE venue_id = $1 AND name LIKE '%496 0601%'", [f.venueId])).toBe(0);
    expect(await count("contact_points WHERE contact_id = $1", [caller])).toBe(0);
  });

  it("leaves the notice of a call that another caller, kept under the same number, could equally have made", async () => {
    // Filed under somebody else at the desk, so theirs, though it holds only the number she rang from too.
    const caller = await f.addPerson({ name: "0141 496 0603", phones: ["0141 496 0603"] });
    const other = await f.addPerson({ name: "Brodie Borrowed Phone", emails: [`borrowed-${randomUUID().slice(0, 8)}@example.test`] });
    peopleIds.push(caller, other);
    const hers = await enquiry({ email: null, phone: "0141 496 0603", contactId: caller });
    const theirs = await enquiry({ email: null, phone: "0141 496 0603", contactId: other });
    const told = await notice({ body: "0141 496 0603 enquired by phone. People Book staff took the call. Open Enquiries to read it.",
      actionPath: "/dashboard?view=enquiries", createdAt: await arrivedAt(hers) });

    const erased = await post(`/people/${caller}/erase`, "admin");
    expect(erased.statusCode, erased.body).toBe(200);
    expect(erased.json<{ data: { counts: { enquiries: number; notices: number } } }>().data.counts).toMatchObject({ enquiries: 1, notices: 0 });
    expect(await count("enquiries WHERE id = $1", [theirs])).toBe(1);
    expect(await count("event_plan_notifications WHERE id = $1", [told])).toBe(1);
  });

  it("leaves what came from a number another live person holds: it may be theirs", async () => {
    // Filed under the number itself, which is the other's too.
    const leaving = await f.addPerson({ name: "0141 496 0602", phones: ["0141 496 0602"] });
    const staying = await f.addPerson({ name: "Brodie Landline", phones: ["(0141) 496 0602"] });
    await f.keepApart(leaving, staying);
    peopleIds.push(leaving, staying);
    const either = await enquiry({ email: null, phone: "0141 496 0602", name: "0141 496 0602" });
    const dealId = await deal({ title: "Dinner — 0141 496 0602", primaryContactId: staying, sourceEnquiryId: either });
    // The other's deal too, though it was made from a call filed under the one who goes: the number in its title is still theirs.
    const filed = await enquiry({ email: null, phone: "0141 496 0602", name: "0141 496 0602", contactId: leaving });
    const fromTheirCall = await deal({ title: "Lunch — 0141 496 0602", primaryContactId: staying, sourceEnquiryId: filed });

    const erased = await post(`/people/${leaving}/erase`, "admin");
    expect(erased.statusCode, erased.body).toBe(200);
    expect(await count("enquiries WHERE id = $1 AND guest_phone = '0141 496 0602'", [either])).toBe(1);
    expect(await count("enquiries WHERE id = $1", [filed])).toBe(0);
    expect(await value("SELECT title AS value FROM opportunities WHERE id = $1", [dealId])).toBe("Dinner — 0141 496 0602");
    expect(await value("SELECT title AS value FROM opportunities WHERE id = $1", [fromTheirCall])).toBe("Lunch — 0141 496 0602");
    expect(await count("contact_points WHERE contact_id = $1", [staying])).toBe(1);
  });

  it("hands a household shared with a live partner over to them, taking only the erased person's name out of it", async () => {
    const household = await f.addOrganisation({ name: "Ailsa Hearth's household", kind: "household" });
    await f.pool.query("UPDATE client_accounts SET address = '3 Shared Wynd', notes = 'TEST ONLY Ailsa Hearth prefers mornings' WHERE id = $1",
      [household]);
    const leaving = await f.addPerson({ name: "Ailsa Hearth", emails: [`ailsa.hearth-${randomUUID().slice(0, 8)}@example.test`], organisations: [household] });
    const staying = await f.addPerson({ name: "Brodie Hearth", emails: [`brodie.hearth-${randomUUID().slice(0, 8)}@example.test`], organisations: [household] });
    await f.pool.query("UPDATE client_accounts SET primary_contact_id = $1 WHERE id = $2", [leaving, household]);
    // One she belongs to without leading it stays its lead's, without her name.
    const theirs = await f.addOrganisation({ name: "Brodie Hearth and Ailsa Hearth", kind: "household" });
    await f.pool.query("INSERT INTO account_memberships (venue_id, contact_id, client_account_id, is_primary) VALUES ($1, $2, $3, false), ($1, $4, $3, false)",
      [f.venueId, leaving, theirs, staying]);
    await f.pool.query("UPDATE client_accounts SET primary_contact_id = $1 WHERE id = $2", [staying, theirs]);
    peopleIds.push(leaving, staying);

    const erased = await post(`/people/${leaving}/erase`, "admin");
    expect(erased.statusCode, erased.body).toBe(200);
    expect(erased.json<{ data: { counts: { households: number } } }>().data.counts.households).toBe(1);
    expect(await value(`SELECT row_to_json(a) AS value FROM (SELECT name, address, notes, primary_contact_id FROM client_accounts WHERE id = $1) a`,
      [household])).toEqual({ name: "Erased's household", address: "3 Shared Wynd", notes: "TEST ONLY Erased prefers mornings", primary_contact_id: staying });
    expect(await value("SELECT row_to_json(a) AS value FROM (SELECT name, primary_contact_id FROM client_accounts WHERE id = $1) a", [theirs]))
      .toEqual({ name: "Brodie Hearth and Erased", primary_contact_id: staying });
    expect(await count("contacts WHERE id = $1 AND erased_at IS NULL", [staying])).toBe(1);
  });

  // T-1162: a venue that is one person has that person's own name and address on its invoices.
  it("leaves the venue's own billing details, and where its clients pay, as they are when a client with the owner's name goes, by request or by the pass", async () => {
    await f.pool.query(
      `INSERT INTO venue_billing_details (venue_id, legal_name, billing_address, bill_contact, vat_basis, vat_number, usual_vat_treatment, updated_by)
       VALUES ($1, 'Morven Soletrader', $2, 'morven.soletrader@example.test', 'included', 'GB123456789', 'standard', $3)`,
      [f.venueId, "Morven Soletrader\n1 Example Street", f.users.admin]);
    await f.pool.query(
      `INSERT INTO venue_pay_to (venue_id, account_name, sort_code, account_number, updated_by) VALUES ($1, 'Morven Soletrader', '123456', '12345678', $2)`,
      [f.venueId, f.users.admin]);
    await f.pool.query(
      `INSERT INTO venue_pay_to_revisions (venue_id, revision, account_name, sort_code, account_number, changed_by) VALUES ($1, 1, 'Morven Soletrader', '123456', '12345670', $2)`,
      [f.venueId, f.users.admin]);
    const row = async (): Promise<string> => String(await value(
      "SELECT jsonb_build_array(d, p, r)::text AS value FROM venue_billing_details d JOIN venue_pay_to p USING (venue_id) JOIN venue_pay_to_revisions r USING (venue_id) WHERE venue_id = $1", [f.venueId]));
    const before = await row();
    const asks = await f.addPerson({ name: "Morven Soletrader", emails: [`morven-${randomUUID().slice(0, 8)}@example.test`] });
    const erased = await post(`/people/${asks}/erase`, "admin");
    expect(erased.statusCode, erased.body).toBe(200);
    // The oldest of all, so that the one person this night may look at is them.
    const long = new Date("1997-01-01T12:00:00Z");
    const lapsed = await f.addPerson({ name: "Morven Soletrader", emails: [`morven-${randomUUID().slice(0, 8)}@example.test`] });
    peopleIds.push(asks, lapsed);
    await f.pool.query("UPDATE contacts SET created_at = $2, updated_at = $2, last_contact_at = $2 WHERE id = $1", [lapsed, long]);
    expect(await eraseLapsedPeople(f.db, { now: new Date("2024-03-01T12:00:00Z"), startsOn: new Date("2024-03-01T00:00:00Z"),
      limits: { people: 1, enquiries: 0, examined: 1 } })).toMatchObject({ people: 1, failed: 0 });
    expect(await count("contacts WHERE id = ANY($1::uuid[]) AND name = 'Morven Soletrader'", [[asks, lapsed]])).toBe(0);
    const after = await row();
    // No code path removes what stood there: this throwaway database lets go of it with its triggers off, for this transaction alone.
    await f.db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`);
      await tx.execute(sql`DELETE FROM venue_pay_to_revisions WHERE venue_id = ${f.venueId}`);
    });
    expect(after).toBe(before);
    for (const number of ["12345678", "12345670"]) expect(before).toContain(`"account_number": "${number}"`);
  });

  it("leaves a full name another live person at the venue goes by: that text may be theirs", async () => {
    const tag = randomUUID().slice(0, 8);
    const email = `jo.namesake-${tag}@example.test`;
    const person = await f.addPerson({ name: "Jo Namesake", emails: [email] });
    const namesake = await f.addPerson({ name: "Jo Namesake", emails: [`jo.other-${tag}@example.test`] });
    await f.keepApart(person, namesake);
    peopleIds.push(person, namesake);
    leadEmails.push(email);
    const asked = await enquiry({ email, contactId: person, name: "Jo Namesake" });
    const dealId = await deal({ title: `Jo Namesake — ${email}`, primaryContactId: person, sourceEnquiryId: asked });

    const erased = await post(`/people/${person}/erase`, "admin");
    expect(erased.statusCode, erased.body).toBe(200);
    // Her address leaves the deal; the name, which is also the other's, stays.
    expect(await value("SELECT title AS value FROM opportunities WHERE id = $1", [dealId])).toBe("Jo Namesake — Erased");
    expect(await count("contacts WHERE id = $1 AND erased_at IS NULL AND name = 'Jo Namesake'", [namesake])).toBe(1);
  });

  it("leaves a deal made from their enquiry to the live person who now leads it: only their name leaves it", async () => {
    // A PA enquired; her director became the deal's main contact and accepted.
    const tag = randomUUID().slice(0, 8);
    const assistantEmail = `ailsa.pa-${tag}@example.test`;
    const assistant = await f.addPerson({ name: "Ailsa Assistant", emails: [assistantEmail] });
    const director = await f.addPerson({ name: "Brodie Director", emails: [`brodie.director-${tag}@example.test`] });
    peopleIds.push(assistant, director);
    leadEmails.push(assistantEmail);
    const asked = await enquiry({ email: assistantEmail, contactId: assistant, name: "Ailsa Assistant" });
    const his = await deal({ title: "Dinner — Ailsa Assistant", primaryContactId: director, sourceEnquiryId: asked });
    const hisLayout = await layout("TEST ONLY Brodie's dinner layout");
    const offered = await proposal({ enquiryId: asked, opportunityId: his, title: "Ailsa Assistant's dinner for Brodie Director",
      acceptedName: "Brodie Director", layoutId: hisLayout });
    await shareLink(offered);
    const hisWords = await comment(offered, { authorName: "Brodie Director", body: "TEST ONLY Ailsa Assistant will confirm numbers" });
    await f.db.insert(schema.proposalStatusHistory).values({ proposalId: offered, fromStatus: "sent", toStatus: "accepted", changedBy: null,
      note: "TEST ONLY his note" });
    // His deposit makes the version sent its identity: it stays as sent.
    const sentVersion = { title: "Ailsa Assistant's dinner for Brodie Director", clientMessage: "Dear Brodie Director" };
    await f.pool.query("INSERT INTO proposal_versions (proposal_id, version, payload, source_hash) VALUES ($1, 1, $2::jsonb, $3)",
      [offered, JSON.stringify(sentVersion), "e".repeat(64)]);
    await f.db.insert(schema.proposalDepositRequests).values({ venueId: f.venueId, proposalId: offered, proposalVersion: 1,
      proposalVersionHash: "e".repeat(64), basis: "amount", quoteTotalMinor: 100_000, amountMinor: 25_000, currency: "GBP" });
    // She accepted his drinks proposal for him, typing her own name, from no address.
    const drinks = await proposal({ enquiryId: asked, opportunityId: his, title: "TEST ONLY drinks", acceptedName: "Ailsa Assistant" });
    await f.pool.query("INSERT INTO proposal_versions (proposal_id, version, payload, source_hash) VALUES ($1, 1, $2::jsonb, $3)",
      [drinks, JSON.stringify({ title: "TEST ONLY drinks", clientMessage: "Thank you, Ailsa Assistant" }), "f".repeat(64)]);
    const approval = await comment(drinks, { kind: "approval_note", authorName: "Ailsa Assistant", body: "TEST ONLY approved for Brodie" });
    // His date: pencilled from her enquiry through the bind core (which makes
    // the event, with no deal on it), linked to his proposal's layout, inked.
    // His, not hers to keep.
    const hisBooking = await bound({ enquiryId: asked, kind: "ink", title: "Ailsa Assistant — Dinner" });
    await laidOutFrom(hisBooking.eventId, hisLayout);
    const hisEvent = hisBooking.eventId;
    expect(await value("SELECT opportunity_id AS value FROM events WHERE id = $1", [hisEvent])).toBeNull();
    // The office line she enquired from is his too. Staff linked a seating
    // plan to his event alone, with him as the day-of contact on that line.
    await f.pool.query("UPDATE enquiries SET guest_phone = '+44 141 496 0123' WHERE id = $1", [asked]);
    await f.pool.query("UPDATE contacts SET phone = '0141 496 0123' WHERE id = $1", [director]);
    const seating = await layout("TEST ONLY Ailsa Assistant's seating for Brodie", { dayOfContact: { name: "Brodie Director", role: "",
      phone: "0141 496 0123", email: "" }, specialInstructions: "", accessNotes: "" });
    await laidOutFrom(hisEvent, seating);

    const erased = await post(`/people/${assistant}/erase`, "admin");
    expect(erased.statusCode, erased.body).toBe(200);
    expect(erased.json<{ data: { counts: { enquiries: number; comments: number } } }>().data.counts)
      .toMatchObject({ enquiries: 1, comments: 0 });
    expect(await count("enquiries WHERE id = $1", [asked])).toBe(0);
    expect(await value("SELECT row_to_json(d) AS value FROM (SELECT title, primary_contact_id FROM opportunities WHERE id = $1) d", [his]))
      .toEqual({ title: "Dinner — Erased", primary_contact_id: director });
    expect(await value("SELECT row_to_json(p) AS value FROM (SELECT title, accepted_name FROM proposals WHERE id = $1) p", [offered]))
      .toEqual({ title: "Erased's dinner for Brodie Director", accepted_name: "Brodie Director" });
    // His comment stays his, without her name.
    expect(await value("SELECT row_to_json(c) AS value FROM (SELECT author_name, body FROM proposal_comments WHERE id = $1) c", [hisWords]))
      .toEqual({ author_name: "Brodie Director", body: "TEST ONLY Erased will confirm numbers" });
    expect(await value("SELECT note AS value FROM proposal_status_history WHERE proposal_id = $1", [offered])).toBe("TEST ONLY his note");
    expect(await count("proposal_share_tokens WHERE proposal_id = $1 AND revoked_at IS NULL", [offered])).toBe(1);
    expect(await value("SELECT row_to_json(v) AS value FROM (SELECT payload, source_hash FROM proposal_versions WHERE proposal_id = $1) v", [offered]))
      .toEqual({ payload: sentVersion, source_hash: "e".repeat(64) });
    expect(await value("SELECT accepted_name AS value FROM proposals WHERE id = $1", [drinks])).toBe("Erased");
    expect(await value("SELECT row_to_json(c) AS value FROM (SELECT author_name, body FROM proposal_comments WHERE id = $1) c", [approval]))
      .toEqual({ author_name: "Erased", body: "TEST ONLY approved for Brodie" });
    expect(await value("SELECT row_to_json(v) AS value FROM (SELECT payload, source_hash <> repeat('f', 64) AS rehashed FROM proposal_versions WHERE proposal_id = $1) v", [drinks]))
      .toEqual({ payload: { title: "TEST ONLY drinks", clientMessage: "Thank you, Erased" }, rehashed: true });
    expect(await value("SELECT row_to_json(b) AS value FROM (SELECT title, kind, status FROM bookings WHERE event_id = $1) b", [hisEvent]))
      .toEqual({ title: "Erased — Dinner", kind: "ink", status: "active" });
    // Reached through his event alone: her name leaves the plan; the number
    // they share identifies nobody, so his contact stays.
    expect(await value(`SELECT row_to_json(c) AS value FROM (SELECT name, metadata->'instructions'->'dayOfContact'->>'name' AS contact
      FROM configurations WHERE id = $1) c`, [seating])).toEqual({ name: "TEST ONLY Erased's seating for Brodie", contact: "Brodie Director" });
  });

  it("takes their typed name off someone else's quote with no event that they accepted through its link", async () => {
    // Brodie's quote has no layout yet, so accepting it writes nothing to an
    // event's change feed: only the accepted name, the approval note (the
    // share page sends a name and no address) and the team's notice.
    const email = `ailsa.typed-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name: "Ailsa Typed", emails: [email] });
    peopleIds.push(person);
    leadEmails.push(email);
    await enquiry({ email, contactId: person, name: "Ailsa Typed" });
    const quote = await proposal({ title: "TEST ONLY Brodie's quote" });
    await f.pool.query("UPDATE proposals SET status = 'sent', current_version = 1, sent_version = 1, sent_at = now() WHERE id = $1", [quote]);
    await f.pool.query("INSERT INTO proposal_versions (proposal_id, version, payload, source_hash) VALUES ($1, 1, $2::jsonb, $3)",
      [quote, JSON.stringify({ title: "TEST ONLY Brodie's quote", clientMessage: null }), "9".repeat(64)]);
    // An older acceptance in her name, with no note left beside it.
    const older = await proposal({ title: "TEST ONLY Brodie's older quote", acceptedName: "Ailsa Typed" });
    const token = await issuedLink(quote);
    const accepted = await f.server.inject({ method: "POST", url: `/proposal-share/${token}/approve`, payload: { authorName: "ailsa  typed", version: 1 } });
    expect(accepted.statusCode, accepted.body).toBe(200);
    const desk = deskPath(quote);
    const named = "event_plan_notifications WHERE action_path = $1 AND (title ILIKE '%ailsa%typed%' OR body ILIKE '%ailsa%typed%')";
    expect(await value("SELECT accepted_name AS value FROM proposals WHERE id = $1", [quote])).toBe("ailsa  typed");
    expect(await count("proposal_comments WHERE proposal_id = $1 AND author_name = 'ailsa  typed' AND author_email IS NULL", [quote])).toBe(1);
    expect(await count("event_plan_changes WHERE proposal_id = $1", [quote])).toBe(0);
    expect(await count(named, [desk])).toBeGreaterThan(0);

    const erased = await post(`/people/${person}/erase`, "admin");
    expect(erased.statusCode, erased.body).toBe(200);
    expect(await value("SELECT accepted_name AS value FROM proposals WHERE id = $1", [quote])).toBe("Erased");
    expect(await count("proposal_comments WHERE proposal_id = $1 AND author_name = 'Erased'", [quote])).toBe(1);
    expect(await value("SELECT accepted_name AS value FROM proposals WHERE id = $1", [older])).toBe("Erased");
    expect(await count(named, [desk])).toBe(0);
    // Brodie's link still opens his quote.
    expect(await count("proposal_share_tokens WHERE proposal_id = $1 AND revoked_at IS NULL", [quote])).toBe(1);
  });

  it("refuses a client's answer that waited on their erasure: the link it came through was revoked meanwhile", async () => {
    const email = `isla.waiting-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name: "Isla Waiting", emails: [email] });
    peopleIds.push(person);
    leadEmails.push(email);
    const asked = await enquiry({ email, contactId: person, name: "Isla Waiting" });
    const offered = await proposal({ enquiryId: asked, title: "TEST ONLY her quote" });
    await f.pool.query("UPDATE proposals SET status = 'sent', current_version = 1, sent_version = 1, sent_at = now() WHERE id = $1", [offered]);
    await f.pool.query("INSERT INTO proposal_versions (proposal_id, version, payload, source_hash) VALUES ($1, 1, $2::jsonb, $3)",
      [offered, JSON.stringify({ title: "TEST ONLY her quote", clientMessage: null }), "8".repeat(64)]);
    const token = await issuedLink(offered);
    // Her comment arrives while the erasure holds her proposal: it waits on
    // the lock, then finds her link revoked and writes nothing.
    const holder = await f.pool.connect();
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT id FROM proposals WHERE id = $1 FOR UPDATE", [offered]);
      const pending = f.server.inject({ method: "POST", url: `/proposal-share/${token}/comment`,
        payload: { body: "TEST ONLY Isla Waiting would like a later start", kind: "comment", authorName: "Isla Waiting" } });
      await waitForLockWait("proposals");
      await holder.query("UPDATE proposal_share_tokens SET revoked_at = now() WHERE proposal_id = $1", [offered]);
      await holder.query("COMMIT");
      const answer = await pending;
      expect(answer.statusCode, answer.body).toBe(404);
    } finally {
      holder.release();
    }
    expect(await count("proposal_comments WHERE proposal_id = $1", [offered])).toBe(0);
  });

  it("takes the Diary's locks in the order its own writers do, so a transition beside an erasure never deadlocks", async () => {
    // A Diary transition locks its booking, then its event. The erasure locks
    // bookings before events, so it waits on the booking and leaves the event
    // to the transition; the other way round, both would wait for ever and
    // PostgreSQL would roll one back.
    const email = `nessa.locked-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name: "Nessa Locked", emails: [email] });
    peopleIds.push(person);
    const asked = await enquiry({ email, contactId: person });
    const hold = await bound({ enquiryId: asked, kind: "hold", title: "TEST ONLY Nessa's hold" });
    const transition = await f.pool.connect();
    try {
      await transition.query("BEGIN");
      await transition.query("SET LOCAL lock_timeout = '10s'");
      await transition.query("SELECT id FROM bookings WHERE id = $1 FOR UPDATE", [hold.id]);
      const pending = post(`/people/${person}/erase`, "admin");
      await waitForLockWait("bookings");
      // The transition now asks for the event: it must get it at once.
      await transition.query("SELECT id FROM events WHERE id = $1 FOR NO KEY UPDATE", [hold.eventId]);
      await transition.query("COMMIT");
      const answer = await pending;
      expect(answer.statusCode, answer.body).toBe(409);
      expect(answer.json<{ code: string }>().code).toBe("PERSON_HAS_BOOKING");
    } finally {
      transition.release();
    }
  });

  /** Runs the writer's side of a two-connection case: `first` before the
   *  erasure starts, `then` once the erasure waits on a lock in `table`.
   *  `then` must get its locks at once, so lock_timeout makes a wait fail. */
  async function beside(input: {
    first: (writer: import("pg").PoolClient) => Promise<void>;
    erase: () => Promise<unknown>;
    table: string;
    then: (writer: import("pg").PoolClient) => Promise<void>;
  }): Promise<unknown> {
    const writer = await f.pool.connect();
    try {
      await writer.query("BEGIN");
      await writer.query("SET LOCAL lock_timeout = '5s'");
      await input.first(writer);
      const erasing = input.erase();
      await waitForLockWait(input.table);
      await input.then(writer);
      await writer.query("COMMIT");
      return await erasing;
    } finally {
      await writer.query("ROLLBACK").catch(() => undefined);
      writer.release();
    }
  }

  it("takes a decision before its booking, as an approval does: an approval beside an erasure never deadlocks", async () => {
    // Decisions are kept for good and restrict their venue, so this case
    // uses a venue of its own that stays in the disposable database.
    const tag = randomUUID().slice(0, 8);
    const venue = only((await f.pool.query<{ id: string }>(
      "INSERT INTO venues (name, slug, address) VALUES ('TEST ONLY decisions venue', $1, 'TEST ONLY') RETURNING id", [`decided-${tag}`])).rows, "venue").id;
    const user = only((await f.pool.query<{ id: string }>(
      "INSERT INTO users (email, name, role, venue_id) VALUES ($1, 'TEST ONLY approver', 'admin', $2) RETURNING id",
      [`approver-${tag}@example.test`, venue])).rows, "user").id;
    const room = only(await f.db.insert(schema.spaces).values({ venueId: venue, name: "TEST ONLY Saloon", slug: `decided-saloon-${tag}`,
      widthM: "8", lengthM: "12", heightM: "4", floorPlanOutline: [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 12 }, { x: 0, y: 12 }] })
      .returning({ id: schema.spaces.id }), "room").id;
    const person = only((await f.pool.query<{ id: string }>("INSERT INTO contacts (venue_id, name) VALUES ($1, 'Nessa Approved') RETURNING id",
      [venue])).rows, "person").id;
    const asked = only(await f.db.insert(schema.enquiries).values({ venueId: venue, spaceId: room, name: "Nessa Approved",
      email: `nessa.approved-${tag}@example.test`, contactId: person }).returning({ id: schema.enquiries.id }), "enquiry").id;
    const startsAt = new Date(Date.UTC(2027, 3, 1, 18));
    const [hold] = await insertBoundBookings(f.db, [{ venueId: venue, spaceId: room, kind: "hold", title: "TEST ONLY Nessa's hold",
      createdBy: user, startsAt, endsAt: new Date(startsAt.getTime() + 5 * 3600_000), enquiryId: asked, rank: 1, decisionAt: startsAt,
      nextAction: "TEST ONLY follow up", nextActionDueAt: startsAt, ownerUserId: user }]);
    if (hold === undefined || hold.eventId === null) throw new Error("No hold");
    const decision = only((await f.pool.query<{ id: string }>(
      `INSERT INTO decisions (venue_id, action_class, subject_kind, subject_id, body, prepared_by, expires_at)
       VALUES ($1, 'booking_time_move', 'booking', $2, '{}'::jsonb, $3, now() + interval '1 day') RETURNING id`,
      [venue, hold.id, user])).rows, "decision").id;
    const outcome = await beside({
      // The approval holds its decision...
      first: async (writer) => { await writer.query("SELECT id FROM decisions WHERE id = $1 FOR UPDATE", [decision]); },
      erase: () => f.db.transaction(async (tx) => {
        const lock = await lockPerson(tx, venue, person);
        if (lock.state !== "live") throw new Error("Not live");
        return eraseLockedPerson(tx, lock.row, { actorUserId: null, now: new Date() });
      }),
      table: "decisions",
      // ...then takes the booking and its event, which the erasure has not.
      then: async (writer) => {
        await writer.query("SELECT id FROM bookings WHERE id = $1 FOR UPDATE", [hold.id]);
        await writer.query("SELECT id FROM events WHERE id = $1 FOR NO KEY UPDATE", [hold.eventId]);
      },
    });
    expect(outcome).toEqual({ ok: false, refusal: "has_booking" });
  });

  it("takes a proposal before its enquiry, as a send does: a first proposal sent beside an erasure never deadlocks", async () => {
    const email = `isla.sent-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name: "Isla Sent", emails: [email] });
    peopleIds.push(person);
    leadEmails.push(email);
    const asked = await enquiry({ email, contactId: person });
    const offered = await proposal({ enquiryId: asked });
    const answer = await beside({
      // The send holds the proposal...
      first: async (writer) => { await writer.query("SELECT id FROM proposals WHERE id = $1 FOR UPDATE", [offered]); },
      erase: () => post(`/people/${person}/erase`, "admin"),
      table: "proposals",
      // ...then stamps the enquiry's first reply, which the erasure has not taken.
      then: async (writer) => { await writer.query("UPDATE enquiries SET updated_at = now() WHERE id = $1", [asked]); },
    }) as LightMyRequestResponse;
    expect(answer.statusCode, answer.body).toBe(200);
  });

  it("takes an event before its layout, as a layout link does: a link made beside an erasure never deadlocks", async () => {
    const email = `isla.linked-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name: "Isla Linked", emails: [email] });
    peopleIds.push(person);
    leadEmails.push(email);
    const asked = await enquiry({ email, contactId: person });
    const sketch = await layout("TEST ONLY linked sketch");
    await proposal({ enquiryId: asked, layoutId: sketch });
    const hold = await bound({ enquiryId: asked, kind: "hold", title: "TEST ONLY Isla's hold" });
    await f.pool.query("UPDATE bookings SET status = 'released' WHERE id = $1", [hold.id]);
    const answer = await beside({
      // The link route holds the event first (routes/events.ts)...
      first: async (writer) => { await writer.query("SELECT id FROM events WHERE id = $1 FOR KEY SHARE", [hold.eventId]); },
      erase: () => post(`/people/${person}/erase`, "admin"),
      table: "events",
      // ...then the layout, and links it, before the erasure reaches layouts.
      then: async (writer) => {
        await writer.query("SELECT id FROM configurations WHERE id = $1 FOR SHARE", [sketch]);
        await writer.query("INSERT INTO event_configuration_links (event_id, configuration_id, link_type) VALUES ($1, $2, 'variant_configuration')",
          [hold.eventId, sketch]);
      },
    }) as LightMyRequestResponse;
    expect(answer.statusCode, answer.body).toBe(200);
  });

  it("refuses an acceptance that waited on the erasure itself: it finds her link revoked and writes nothing", async () => {
    const email = `isla.accepting-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name: "Isla Accepting", emails: [email] });
    peopleIds.push(person);
    leadEmails.push(email);
    const asked = await enquiry({ email, contactId: person, name: "Isla Accepting" });
    const offered = await proposal({ enquiryId: asked, title: "TEST ONLY her quote to accept" });
    await f.pool.query("UPDATE proposals SET status = 'sent', current_version = 1, sent_version = 1, sent_at = now() WHERE id = $1", [offered]);
    await f.pool.query("INSERT INTO proposal_versions (proposal_id, version, payload, source_hash) VALUES ($1, 1, $2::jsonb, $3)",
      [offered, JSON.stringify({ title: "TEST ONLY her quote to accept", clientMessage: null }), "6".repeat(64)]);
    const token = await issuedLink(offered);
    const hold = await bound({ enquiryId: asked, kind: "hold", title: "TEST ONLY Isla's released hold" });
    await f.pool.query("UPDATE bookings SET status = 'released' WHERE id = $1", [hold.id]);
    // Something holds her event, so the erasure stops there holding her
    // proposal; her acceptance arrives and waits on it.
    const holder = await f.pool.connect();
    let accepting: Promise<LightMyRequestResponse> | undefined;
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT id FROM events WHERE id = $1 FOR KEY SHARE", [hold.eventId]);
      const erasing = post(`/people/${person}/erase`, "admin");
      await waitForLockWait("events");
      accepting = f.server.inject({ method: "POST", url: `/proposal-share/${token}/approve`, payload: { authorName: "Isla Accepting", version: 1 } });
      await waitForLockWait("proposals");
      await holder.query("COMMIT");
      const erased = await erasing;
      expect(erased.statusCode, erased.body).toBe(200);
    } finally {
      holder.release();
    }
    const answer = await accepting;
    expect(answer.statusCode, answer.body).toBe(404);
    expect(await value("SELECT row_to_json(p) AS value FROM (SELECT status, accepted_name FROM proposals WHERE id = $1) p", [offered]))
      .toEqual({ status: "sent", accepted_name: null });
    expect(await count("proposal_comments WHERE proposal_id = $1", [offered])).toBe(0);
  });

  /** An answer commits (hers through her link, or a manager's), and its
   *  announcement is held back until her erasure holds the proposal: the
   *  deal move that comes before it waits on something holding the deal;
   *  the erasure starts and is stopped at a row it locks later (stopAt),
   *  after the proposal; the deal is let go. The announcement must then
   *  wait on the proposal (FOR KEY SHARE) until the erasure has committed. */
  function approve(token: string, payload: object): Promise<LightMyRequestResponse> {
    return f.server.inject({ method: "POST", url: `/proposal-share/${token}/approve`, payload });
  }

  async function answeredJustBefore(input: {
    answer: () => Promise<LightMyRequestResponse>; dealId: string; person: string; erasureFirstWaitsOn: string;
    stopAt: { table: "events" | "configurations"; id: string };
  }): Promise<LightMyRequestResponse> {
    // Connections of their own: the fixture's pool (four) serves the route,
    // the erasure, the deal move or copy, and the waits.
    if (PLATFORM_TARGET === undefined) throw new Error("No platform database");
    const dealHolder = new Client({ connectionString: PLATFORM_TARGET });
    const stopper = new Client({ connectionString: PLATFORM_TARGET });
    await dealHolder.connect();
    await stopper.connect();
    try {
      await dealHolder.query("BEGIN");
      await dealHolder.query("SELECT id FROM opportunities WHERE id = $1 FOR UPDATE", [input.dealId]);
      const accepting = input.answer();
      await waitForStatement('%update "opportunities"%', "the deal moving with the acceptance");
      await stopper.query("BEGIN");
      await stopper.query(`SELECT id FROM ${input.stopAt.table} WHERE id = $1 FOR SHARE`, [input.stopAt.id]);
      const erasing = post(`/people/${input.person}/erase`, "admin");
      await waitForLockWait(input.erasureFirstWaitsOn);
      await dealHolder.query("COMMIT");
      await waitForLockWait(input.stopAt.table);
      await waitForLockWait("proposals", "for key share");
      await stopper.query("COMMIT");
      const erased = await erasing;
      expect(erased.statusCode, erased.body).toBe(200);
      return await accepting;
    } finally {
      await dealHolder.query("ROLLBACK").catch(() => undefined);
      await stopper.query("ROLLBACK").catch(() => undefined);
      await dealHolder.end();
      await stopper.end();
    }
  }

  it("copies nothing of an acceptance that committed just before her erasure: the copy waits on her proposal, then finds it erased", async () => {
    const email = `isla.racing-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name: "Isla Racing", emails: [email] });
    peopleIds.push(person);
    leadEmails.push(email);
    const asked = await enquiry({ email, contactId: person, name: "Isla Racing" });
    const hers = await deal({ title: "TEST ONLY her deal", primaryContactId: person, sourceEnquiryId: asked });
    const plan = await layout("TEST ONLY her layout");
    const offered = await proposal({ enquiryId: asked, opportunityId: hers, layoutId: plan, title: "TEST ONLY her quote" });
    await f.pool.query("UPDATE proposals SET status = 'sent', current_version = 1, sent_version = 1, sent_at = now() WHERE id = $1", [offered]);
    await f.pool.query("INSERT INTO proposal_versions (proposal_id, version, payload, source_hash) VALUES ($1, 1, $2::jsonb, $3)",
      [offered, JSON.stringify({ title: "TEST ONLY her quote", clientMessage: null }), "5".repeat(64)]);
    const token = await issuedLink(offered);
    const hold = await bound({ enquiryId: asked, kind: "hold", title: "TEST ONLY Isla's released hold" });
    await f.pool.query("UPDATE bookings SET status = 'released' WHERE id = $1", [hold.id]);
    await laidOutFrom(hold.eventId, plan);
    // The erasure takes her proposal, waits on her deal behind the deal move,
    // then holds her event and stops at her layout; the copy's change would
    // land on that event.
    const answer = await answeredJustBefore({ answer: () => approve(token, { authorName: "Isla Racing", body: "TEST ONLY Isla Racing says yes", version: 1 }),
      dealId: hers, person, erasureFirstWaitsOn: "opportunities", stopAt: { table: "configurations", id: plan } });
    expect(answer.statusCode, answer.body).toBe(200);
    expect(await value("SELECT row_to_json(p) AS value FROM (SELECT status, accepted_name FROM proposals WHERE id = $1) p", [offered]))
      .toEqual({ status: "accepted", accepted_name: null });
    expect(await value("SELECT stage AS value FROM opportunities WHERE id = $1", [hers])).toBe("won");
    expect(await count("event_plan_changes WHERE event_id = $1 AND actor_role = 'client'", [hold.eventId])).toBe(0);
    expect(await count("event_plan_notifications WHERE venue_id = $1 AND (title ILIKE '%Isla Racing%' OR body ILIKE '%Isla Racing%')",
      [f.venueId])).toBe(0);
  });

  it("copies nothing of her acceptance of someone else's quote once her erasure has taken her name out of it", async () => {
    const email = `isla.answering-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name: "Isla Answering", emails: [email] });
    peopleIds.push(person);
    leadEmails.push(email);
    const asked = await enquiry({ email, contactId: person, name: "Isla Answering" });
    const hold = await bound({ enquiryId: asked, kind: "hold", title: "TEST ONLY Isla's released hold beside his quote" });
    await f.pool.query("UPDATE bookings SET status = 'released' WHERE id = $1", [hold.id]);
    // Her director's deal and quote; she accepts it through his link, by name.
    const director = await f.addPerson({ name: "Duncan Director", emails: [`duncan.director-${randomUUID().slice(0, 8)}@example.test`] });
    peopleIds.push(director);
    const his = await deal({ title: "TEST ONLY his deal", primaryContactId: director });
    const quote = await proposal({ opportunityId: his, title: "TEST ONLY his quote" });
    await f.pool.query("UPDATE proposals SET status = 'sent', current_version = 1, sent_version = 1, sent_at = now() WHERE id = $1", [quote]);
    await f.pool.query("INSERT INTO proposal_versions (proposal_id, version, payload, source_hash) VALUES ($1, 1, $2::jsonb, $3)",
      [quote, JSON.stringify({ title: "TEST ONLY his quote", clientMessage: null }), "4".repeat(64)]);
    const token = await issuedLink(quote);
    // The erasure finds his quote by the name she typed and holds it, then
    // stops at her event. His link stays open: only what she wrote shows the
    // erasure has been.
    const answer = await answeredJustBefore({ answer: () => approve(token, { authorName: "Isla Answering", version: 1 }),
      dealId: his, person, erasureFirstWaitsOn: "events", stopAt: { table: "events", id: hold.eventId } });
    expect(answer.statusCode, answer.body).toBe(200);
    expect(await value("SELECT row_to_json(p) AS value FROM (SELECT status, accepted_name FROM proposals WHERE id = $1) p", [quote]))
      .toEqual({ status: "accepted", accepted_name: "Erased" });
    expect(await value("SELECT stage AS value FROM opportunities WHERE id = $1", [his])).toBe("won");
    expect(await count("event_plan_notifications WHERE venue_id = $1 AND (title ILIKE '%Isla Answering%' OR body ILIKE '%Isla Answering%')",
      [f.venueId])).toBe(0);
  });

  it("announces a manager's answer that committed just before her erasure after it, with the proposal's title as it now reads", async () => {
    const email = `isla.staffed-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name: "Isla Staffed", emails: [email] });
    peopleIds.push(person);
    leadEmails.push(email);
    const asked = await enquiry({ email, contactId: person, name: "Isla Staffed" });
    const hers = await deal({ title: "TEST ONLY her deal", primaryContactId: person, sourceEnquiryId: asked });
    const plan = await layout("TEST ONLY her layout");
    const offered = await proposal({ enquiryId: asked, opportunityId: hers, layoutId: plan, title: "Isla Staffed's wedding" });
    await f.pool.query("UPDATE proposals SET status = 'sent', current_version = 1, sent_version = 1, sent_at = now() WHERE id = $1", [offered]);
    const hold = await bound({ enquiryId: asked, kind: "hold", title: "TEST ONLY Isla's released hold" });
    await f.pool.query("UPDATE bookings SET status = 'released' WHERE id = $1", [hold.id]);
    await laidOutFrom(hold.eventId, plan);
    // Her deal and her proposal are on the event her enquiry is on, as their writers put them.
    await f.pool.query("UPDATE opportunities SET event_id = $2 WHERE id = $1", [hers, hold.eventId]);
    await f.pool.query("UPDATE proposals SET event_id = $2 WHERE id = $1", [offered, hold.eventId]);
    // A manager marks it accepted: the deal moves, then the change is
    // announced on her event. Its foreign keys would take the event first.
    const answer = await answeredJustBefore({ answer: () => post(`/proposals/${offered}/transition`, "admin", { status: "accepted" }),
      dealId: hers, person, erasureFirstWaitsOn: "opportunities", stopAt: { table: "configurations", id: plan } });
    expect(answer.statusCode, answer.body).toBe(200);
    expect(await value("SELECT summary AS value FROM event_plan_changes WHERE event_id = $1 AND source_kind = 'proposal'", [hold.eventId]))
      .toBe(`Erased's wedding moved from sent to accepted. ${agreementNoticeWords({ state: "none", why: "no_terms" })}`);
    expect(await count("event_plan_notifications WHERE venue_id = $1 AND (title ILIKE '%Isla Staffed%' OR body ILIKE '%Isla Staffed%')",
      [f.venueId])).toBe(0);
  });

  it("takes a layout before its sheets, as an approval does: a sheet written beside her erasure never waits on it", async () => {
    const email = `isla.sheeted-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name: "Isla Sheeted", emails: [email] });
    peopleIds.push(person);
    leadEmails.push(email);
    const asked = await enquiry({ email, contactId: person, name: "Isla Sheeted" });
    const plan = await layout("TEST ONLY Isla Sheeted's layout");
    await proposal({ enquiryId: asked, layoutId: plan, title: "TEST ONLY her quote" });
    const sheet = only(await f.db.insert(schema.configurationSheetSnapshots).values({ configurationId: plan, version: 1,
      payload: { config: { name: "TEST ONLY Isla Sheeted's layout" } }, sourceHash: "3".repeat(64) })
      .returning({ id: schema.configurationSheetSnapshots.id }), "sheet").id;
    const outcome = await beside({
      // The approval holds the layout...
      first: async (writer) => { await writer.query("SELECT id FROM configurations WHERE id = $1 FOR UPDATE", [plan]); },
      erase: () => post(`/people/${person}/erase`, "admin"),
      table: "configurations",
      // ...then writes its sheet, which the erasure has not taken.
      then: async (writer) => { await writer.query("UPDATE configuration_sheet_snapshots SET payload = payload WHERE id = $1", [sheet]); },
    }) as LightMyRequestResponse;
    expect(outcome.statusCode, outcome.body).toBe(200);
    expect(await value("SELECT payload->'config'->>'name' AS value FROM configuration_sheet_snapshots WHERE id = $1", [sheet]))
      .toBe("TEST ONLY Erased's layout");
  });

  it("answers RETRY when a hold is pencilled from her enquiry between its reads and its locks, and changes nothing", async () => {
    const email = `isla.pencilled-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name: "Isla Pencilled", emails: [email] });
    peopleIds.push(person);
    leadEmails.push(email);
    const asked = await enquiry({ email, contactId: person, name: "Isla Pencilled" });
    const released = await bound({ enquiryId: asked, kind: "hold", title: "TEST ONLY Isla's released hold" });
    await f.pool.query("UPDATE bookings SET status = 'released' WHERE id = $1", [released.id]);
    let pencilled = "";
    const outcome = await beside({
      // Something holds the hold it read, so it stops at the bookings...
      first: async (writer) => { await writer.query("SELECT id FROM bookings WHERE id = $1 FOR UPDATE", [released.id]); },
      erase: () => post(`/people/${person}/erase`, "admin"),
      table: "bookings",
      // ...while a new hold is pencilled from her enquiry, which it has not
      // locked yet, and committed.
      then: async () => { pencilled = (await bound({ enquiryId: asked, kind: "hold", title: "TEST ONLY Isla's new hold" })).id; },
    }) as LightMyRequestResponse;
    expect(outcome.statusCode, outcome.body).toBe(409);
    expect(outcome.json<{ code: string }>().code).toBe("RETRY");
    expect(await count("contacts WHERE id = $1 AND erased_at IS NULL", [person])).toBe(1);
    expect(await value("SELECT row_to_json(b) AS value FROM (SELECT title, enquiry_id FROM bookings WHERE id = $1) b", [pencilled]))
      .toEqual({ title: "TEST ONLY Isla's new hold", enquiry_id: asked });
    // Tried again, it sees the live hold and refuses.
    await refused(person, "PERSON_HAS_BOOKING");
  });

  it.each([
    ["a layout is linked to her event", "event"],
    ["her proposal's layout is linked to another event", "layout"],
  ])("answers RETRY when %s between its reads and its locks, changes nothing, and leaves her name on neither when tried again", async (_what, hers) => {
    const name = "Isla Latelink";
    const email = `isla.latelink-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name, emails: [email] });
    peopleIds.push(person);
    leadEmails.push(email);
    const asked = await enquiry({ email, contactId: person, name });
    const released = await bound({ enquiryId: asked, kind: "hold", title: "TEST ONLY Isla's released hold" });
    await f.pool.query("UPDATE bookings SET status = 'released' WHERE id = $1", [released.id]);
    // Nothing leads from her to this layout, or to this event, until the link is made.
    const plan = await layout("TEST ONLY round tables", { specialInstructions: "TEST ONLY quiet corner", dayOfContact: { name, role: "Client", phone: null, email } });
    if (hers === "layout") await proposal({ enquiryId: asked, layoutId: plan, title: "TEST ONLY her quote" });
    const eventId = hers === "event" ? released.eventId : await bookedEvent({ kind: "hold", status: "released", eventName: `TEST ONLY ${name} tasting` });
    let link: LightMyRequestResponse | undefined;
    const outcome = await beside({
      // Something holds the hold it read, so it stops at the bookings...
      first: async (writer) => { await writer.query("SELECT id FROM bookings WHERE id = $1 FOR UPDATE", [released.id]); },
      erase: () => post(`/people/${person}/erase`, "admin"),
      table: "bookings",
      // ...while a colleague links the layout to the event, and is told it is done.
      then: async () => { link = await post(`/events/${eventId}/configuration-links`, "admin", { configurationId: plan }); },
    }) as LightMyRequestResponse;
    expect(link?.statusCode, link?.body).toBe(201);
    expect(outcome.statusCode, outcome.body).toBe(409);
    expect(outcome.json<{ code: string }>().code).toBe("RETRY");
    expect(await count("contacts WHERE id = $1 AND erased_at IS NULL", [person])).toBe(1);

    const again = await post(`/people/${person}/erase`, "admin");
    expect(again.statusCode, again.body).toBe(200);
    expect(await count("configurations WHERE id = $1 AND metadata::text NOT ILIKE '%latelink%'", [plan])).toBe(1);
    expect(await count("events WHERE id = $1 AND name NOT ILIKE '%latelink%'", [eventId])).toBe(1);
    // The link itself, and the words that are not hers, stay.
    expect(await count("event_configuration_links WHERE event_id = $1 AND configuration_id = $2", [eventId, plan])).toBe(1);
    expect(await value("SELECT metadata->'instructions'->>'specialInstructions' AS value FROM configurations WHERE id = $1", [plan])).toBe("TEST ONLY quiet corner");
  });

  it("leaves the reason of a decision prepared while the erasure waits: only the decisions it locked lose theirs", async () => {
    // Decisions are kept for good and restrict their venue, so this case
    // uses a venue of its own that stays in the disposable database.
    const tag = randomUUID().slice(0, 8);
    const venue = only((await f.pool.query<{ id: string }>(
      "INSERT INTO venues (name, slug, address) VALUES ('TEST ONLY late decision venue', $1, 'TEST ONLY') RETURNING id", [`late-${tag}`])).rows,
      "venue").id;
    const user = only((await f.pool.query<{ id: string }>(
      "INSERT INTO users (email, name, role, venue_id) VALUES ($1, 'TEST ONLY approver', 'admin', $2) RETURNING id",
      [`late-approver-${tag}@example.test`, venue])).rows, "user").id;
    const room = only(await f.db.insert(schema.spaces).values({ venueId: venue, name: "TEST ONLY Saloon", slug: `late-saloon-${tag}`,
      widthM: "8", lengthM: "12", heightM: "4", floorPlanOutline: [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 12 }, { x: 0, y: 12 }] })
      .returning({ id: schema.spaces.id }), "room").id;
    const person = only((await f.pool.query<{ id: string }>("INSERT INTO contacts (venue_id, name) VALUES ($1, 'Nessa Late') RETURNING id",
      [venue])).rows, "person").id;
    const asked = only(await f.db.insert(schema.enquiries).values({ venueId: venue, spaceId: room, name: "Nessa Late",
      email: `nessa.late-${tag}@example.test`, contactId: person }).returning({ id: schema.enquiries.id }), "enquiry").id;
    const startsAt = new Date(Date.UTC(2027, 4, 1, 18));
    const [hold] = await insertBoundBookings(f.db, [{ venueId: venue, spaceId: room, kind: "hold", title: "TEST ONLY Nessa's hold",
      createdBy: user, startsAt, endsAt: new Date(startsAt.getTime() + 5 * 3600_000), enquiryId: asked, rank: 1, decisionAt: startsAt,
      nextAction: "TEST ONLY follow up", nextActionDueAt: startsAt, ownerUserId: user }]);
    if (hold === undefined) throw new Error("No hold");
    await f.pool.query("UPDATE bookings SET status = 'released' WHERE id = $1", [hold.id]);
    let decision = "";
    const outcome = await beside({
      // The erasure has read her decisions (none) and stops at her hold...
      first: async (writer) => { await writer.query("SELECT id FROM bookings WHERE id = $1 FOR UPDATE", [hold.id]); },
      erase: () => f.db.transaction(async (tx) => {
        const lock = await lockPerson(tx, venue, person);
        if (lock.state !== "live") throw new Error("Not live");
        return eraseLockedPerson(tx, lock.row, { actorUserId: null, now: new Date() });
      }),
      table: "bookings",
      // ...while a time move is prepared on that hold, naming her.
      then: async (writer) => {
        decision = only((await writer.query<{ id: string }>(
          `INSERT INTO decisions (venue_id, action_class, subject_kind, subject_id, body, prepared_by, expires_at, reason)
           VALUES ($1, 'booking_time_move', 'booking', $2, '{}'::jsonb, $3, now() + interval '1 day', 'TEST ONLY Nessa Late asked to move')
           RETURNING id`, [venue, hold.id, user])).rows, "decision").id;
      },
    });
    expect(outcome).toMatchObject({ ok: true });
    expect(await value("SELECT reason AS value FROM decisions WHERE id = $1", [decision])).toBe("TEST ONLY Nessa Late asked to move");
  });

  it("takes the event before the layout, as a link made beside her erasure does: the link waits on the event, never in a circle", async () => {
    const email = `isla.linked-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name: "Isla Linked", emails: [email] });
    peopleIds.push(person);
    leadEmails.push(email);
    const asked = await enquiry({ email, contactId: person, name: "Isla Linked" });
    const hold = await bound({ enquiryId: asked, kind: "hold", title: "TEST ONLY Isla's released hold" });
    await f.pool.query("UPDATE bookings SET status = 'released' WHERE id = $1", [hold.id]);
    // Two layouts of hers: the erasure stops at the one it locks first (by
    // id), holding her event; the link is made to the other, not yet taken.
    const [stopAt, linked] = [await layout("TEST ONLY her first plan"), await layout("TEST ONLY her second plan")].sort() as [string, string];
    await proposal({ enquiryId: asked, layoutId: stopAt, title: "TEST ONLY her quote" });
    await proposal({ enquiryId: asked, layoutId: linked, title: "TEST ONLY her other quote" });
    if (PLATFORM_TARGET === undefined) throw new Error("No platform database");
    const stopper = new Client({ connectionString: PLATFORM_TARGET });
    await stopper.connect();
    try {
      await stopper.query("BEGIN");
      await stopper.query("SELECT id FROM configurations WHERE id = $1 FOR SHARE", [stopAt]);
      const erasing = post(`/people/${person}/erase`, "admin");
      await waitForLockWait("configurations");
      const linking = post(`/events/${hold.eventId}/configuration-links`, "admin", { configurationId: linked });
      await waitForLockWait("events", "for key share");
      await stopper.query("COMMIT");
      const erased = await erasing;
      expect(erased.statusCode, erased.body).toBe(200);
      const link = await linking;
      expect(link.statusCode, link.body).toBe(201);
    } finally {
      await stopper.query("ROLLBACK").catch(() => undefined);
      await stopper.end();
    }
  });

  /** An approved layout, a table and two chairs, with planner notes, and a
   *  note on the table and what it is dressed with when they are given (both
   *  reach the setup task's detail). */
  async function approvedPlan(name: string, specialInstructions: string, tableNote?: string, dressedWith: object = {}): Promise<string> {
    const plan = await layout(name, { specialInstructions, dayOfContact: null, phaseDeadlines: [],
      accessNotes: "TEST ONLY deliveries by the service entrance", accessibility: null,
      dietary: { vegetarian: 0, vegan: 0, glutenFree: 0, nutFree: 0, halal: 0, kosher: 0, otherAllergies: "" }, doorSchedule: null });
    const [table, chair] = await f.db.insert(schema.assetDefinitions).values([
      { name: "TEST ONLY round table", category: "table", widthM: "1.8", depthM: "1.8", heightM: "0.76", collisionType: "cylinder" },
      { name: "TEST ONLY chair", category: "chair", widthM: "0.45", depthM: "0.45", heightM: "0.9", collisionType: "box" },
    ]).returning({ id: schema.assetDefinitions.id });
    if (table === undefined || chair === undefined) throw new Error("No assets");
    const tableId = randomUUID();
    await f.db.insert(schema.placedObjects).values([
      { id: tableId, configurationId: plan, assetDefinitionId: table.id, positionX: "1", positionY: "0", positionZ: "1",
        metadata: { groupId: tableId, ...(tableNote === undefined ? {} : { notes: tableNote }), ...dressedWith } },
      { configurationId: plan, assetDefinitionId: chair.id, positionX: "1", positionY: "0", positionZ: "0", metadata: { groupId: tableId } },
      { configurationId: plan, assetDefinitionId: chair.id, positionX: "1", positionY: "0", positionZ: "2", metadata: { groupId: tableId } },
    ].map((piece) => ({ ...piece, coordinateSpace: "real_m_v1" as const, coordinateWriteToken: randomUUID() })));
    const created = await createSnapshot(f.db, { configId: plan, createdBy: f.users.admin, baseUrl: "http://localhost:3009" });
    await approveSnapshot(f.db, created.snapshot.id, f.users.admin);
    return plan;
  }

  it("compiles a handoff pack beside her erasure in the house order: the compile waits on her event, never in a circle", async () => {
    const email = `isla.compiled-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name: "Isla Compiled", emails: [email] });
    peopleIds.push(person);
    leadEmails.push(email);
    const asked = await enquiry({ email, contactId: person, name: "Isla Compiled" });
    const hold = await bound({ enquiryId: asked, kind: "hold", title: "TEST ONLY Isla's released hold" });
    await f.pool.query("UPDATE bookings SET status = 'released' WHERE id = $1", [hold.id]);
    // Her approved layout, named for her with notes naming her (her table's
    // note reaches the setup task), linked to her event, which is named for
    // her too: all of it is what a pack copies.
    await f.pool.query("UPDATE events SET name = 'Isla Compiled — Dinner' WHERE id = $1", [hold.eventId]);
    const plan = await approvedPlan("Isla Compiled's dinner plan", "Isla Compiled arrives at six", "TEST ONLY Isla Compiled sits here");
    await laidOutFrom(hold.eventId, plan);
    // Something holds her layout, so the erasure stops there holding her
    // event; the compile for that event arrives and must wait on the event.
    if (PLATFORM_TARGET === undefined) throw new Error("No platform database");
    const stopper = new Client({ connectionString: PLATFORM_TARGET });
    await stopper.connect();
    const inFlight: Promise<unknown>[] = [];
    try {
      await stopper.query("BEGIN");
      await stopper.query("SELECT id FROM configurations WHERE id = $1 FOR SHARE", [plan]);
      const erasing = kept(inFlight, post(`/people/${person}/erase`, "admin"));
      await waitForLockWait("configurations");
      const compiling = kept(inFlight, post(`/ops/handoff-packs/from-configuration/${plan}`, "admin", { eventId: hold.eventId }));
      await waitForLockWait("events", "for key share");
      await stopper.query("COMMIT");
      const erased = await erasing;
      expect(erased.statusCode, erased.body).toBe(200);
      const compiled = await compiling;
      expect(compiled.statusCode, compiled.body).toBe(201);
    } finally {
      await stopper.query("ROLLBACK").catch(() => undefined);
      await Promise.allSettled(inFlight);
      await stopper.end();
    }
    // The pack was compiled from what the erasure left: its BEO and its tasks
    // carry none of her name, and say "Erased" where they did.
    const pack = only((await f.pool.query<{ id: string }>(
      "SELECT id FROM handoff_packs WHERE config_id = $1 ORDER BY version DESC LIMIT 1", [plan])).rows, "pack").id;
    expect(await count("beo_documents WHERE handoff_pack_id = $1 AND (title ILIKE '%Isla Compiled%' OR body ILIKE '%Isla Compiled%')", [pack]))
      .toBe(0);
    expect(await count("beo_documents WHERE handoff_pack_id = $1 AND title ILIKE '%Erased%' AND body ILIKE '%Erased%'", [pack]))
      .toBeGreaterThan(0);
    expect(await count("ops_tasks WHERE handoff_pack_id = $1 AND (title ILIKE '%Isla Compiled%' OR detail ILIKE '%Isla Compiled%')", [pack]))
      .toBe(0);
    expect(await count("ops_tasks WHERE handoff_pack_id = $1 AND kind = 'setup' AND detail LIKE '%Notes: TEST ONLY Erased sits here%'", [pack]))
      .toBeGreaterThan(0);
  });

  // Staff type a chair style and a centrepiece, and either can hold a name.
  it("takes her name out of what a table is dressed with, on the approved sheet and in the pack made from it", async () => {
    const email = `isla.rosebowl-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name: "Isla Rosebowl", emails: [email] });
    peopleIds.push(person);
    leadEmails.push(email);
    const asked = await enquiry({ email, contactId: person, name: "Isla Rosebowl" });
    const hold = await bound({ enquiryId: asked, kind: "hold", title: "TEST ONLY Isla's released hold" });
    await f.pool.query("UPDATE bookings SET status = 'released' WHERE id = $1", [hold.id]);
    const plan = await approvedPlan("TEST ONLY her plan", "TEST ONLY nothing to note", undefined,
      { clothed: true, clothStyle: "white", chairStyle: "Isla Rosebowl's own", centerpiece: "Roses for Isla Rosebowl" });
    await laidOutFrom(hold.eventId, plan);
    const packed = await post(`/ops/handoff-packs/from-configuration/${plan}`, "admin", { eventId: hold.eventId });
    expect(packed.statusCode, packed.body).toBe(201);
    const said = async (): Promise<unknown> => ({
      sheet: await value("SELECT jsonb_path_query_array(payload, '$.phases[*].zones[*].rows[*].dressing[*].words') AS value FROM configuration_sheet_snapshots WHERE configuration_id = $1", [plan]),
      task: await value(`SELECT substring(t.detail FROM 'White linen.*$') AS value FROM ops_tasks t JOIN handoff_packs p ON p.id = t.handoff_pack_id
        WHERE p.config_id = $1 AND t.kind = 'setup' AND t.title LIKE '%with 2 chairs'`, [plan]),
      cloth: await value(`SELECT t.title AS value FROM ops_tasks t JOIN handoff_packs p ON p.id = t.handoff_pack_id
        WHERE p.config_id = $1 AND t.kind = 'setup' AND t.title NOT LIKE '%with 2 chairs'`, [plan]),
    });
    const cloth = "Set 1 x White linen (TEST ONLY round table)";
    expect(await said()).toEqual({
      sheet: ["White linen", "Chairs: Isla Rosebowl's own", "Centrepiece: Roses for Isla Rosebowl"],
      task: "White linen \u00b7 Chairs: Isla Rosebowl's own \u00b7 Centrepiece: Roses for Isla Rosebowl.", cloth,
    });
    const erased = await post(`/people/${person}/erase`, "admin");
    expect(erased.statusCode, erased.body).toBe(200);
    expect(await said()).toEqual({
      sheet: ["White linen", "Chairs: Erased's own", "Centrepiece: Roses for Erased"],
      task: "White linen \u00b7 Chairs: Erased's own \u00b7 Centrepiece: Roses for Erased.", cloth,
    });
  });

  it("compiles a layout's pack with no event beside her erasure: the compile waits on her layout, never in a circle", async () => {
    const email = `isla.planned-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name: "Isla Planned", emails: [email] });
    peopleIds.push(person);
    leadEmails.push(email);
    const asked = await enquiry({ email, contactId: person, name: "Isla Planned" });
    const plan = await approvedPlan("TEST ONLY her plan", "TEST ONLY nothing to note");
    await proposal({ enquiryId: asked, layoutId: plan, title: "TEST ONLY her quote" });
    const sheet = only((await f.pool.query<{ id: string }>(
      "SELECT id FROM configuration_sheet_snapshots WHERE configuration_id = $1 ORDER BY version DESC LIMIT 1", [plan])).rows, "sheet").id;
    // Something holds her approved sheet, so the erasure stops there holding
    // her layout; a compile of that layout with no event must wait on it.
    if (PLATFORM_TARGET === undefined) throw new Error("No platform database");
    const stopper = new Client({ connectionString: PLATFORM_TARGET });
    await stopper.connect();
    const inFlight: Promise<unknown>[] = [];
    try {
      await stopper.query("BEGIN");
      await stopper.query("SELECT id FROM configuration_sheet_snapshots WHERE id = $1 FOR SHARE", [sheet]);
      const erasing = kept(inFlight, post(`/people/${person}/erase`, "admin"));
      await waitForLockWait("configuration_sheet_snapshots");
      const compiling = kept(inFlight, post(`/ops/handoff-packs/from-configuration/${plan}`, "admin", {}));
      await waitForLockWait("configurations", "for key share");
      await stopper.query("COMMIT");
      const erased = await erasing;
      expect(erased.statusCode, erased.body).toBe(200);
      const compiled = await compiling;
      expect(compiled.statusCode, compiled.body).toBe(201);
    } finally {
      await stopper.query("ROLLBACK").catch(() => undefined);
      await Promise.allSettled(inFlight);
      await stopper.end();
    }
  });

  it("ticks her sheet and her pack's task beside her erasure: each waits on her event, never in a circle", async () => {
    const email = `isla.ticked-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name: "Isla Ticked", emails: [email] });
    peopleIds.push(person);
    leadEmails.push(email);
    const asked = await enquiry({ email, contactId: person, name: "Isla Ticked" });
    const hold = await bound({ enquiryId: asked, kind: "hold", title: "TEST ONLY Isla's released hold" });
    await f.pool.query("UPDATE bookings SET status = 'released' WHERE id = $1", [hold.id]);
    const plan = await approvedPlan("TEST ONLY her plan", "TEST ONLY nothing to note");
    await laidOutFrom(hold.eventId, plan);
    const packed = await post(`/ops/handoff-packs/from-configuration/${plan}`, "admin", { eventId: hold.eventId });
    expect(packed.statusCode, packed.body).toBe(201);
    const task = only((await f.pool.query<{ id: string }>(`SELECT t.id FROM ops_tasks t JOIN handoff_packs p ON p.id = t.handoff_pack_id
      WHERE p.config_id = $1 AND t.status = 'todo' LIMIT 1`, [plan])).rows, "task").id;
    // The task is named for her, so its tick's status line quotes her name
    // unless it quotes the title as the erasure left it.
    await f.pool.query("UPDATE ops_tasks SET title = 'Isla Ticked''s place cards' WHERE id = $1", [task]);
    // Something holds her layout, so the erasure stops there holding her
    // event; a tick of her sheet and one of her task arrive and must each
    // wait on the event, before any row of theirs is touched.
    if (PLATFORM_TARGET === undefined) throw new Error("No platform database");
    const stopper = new Client({ connectionString: PLATFORM_TARGET });
    await stopper.connect();
    const inFlight: Promise<unknown>[] = [];
    try {
      await stopper.query("BEGIN");
      await stopper.query("SELECT id FROM configurations WHERE id = $1 FOR SHARE", [plan]);
      const erasing = kept(inFlight, post(`/people/${person}/erase`, "admin"));
      await waitForLockWait("configurations");
      const ticking = kept(inFlight, f.server.inject({ method: "PATCH", url: `/hallkeeper/${plan}/progress?eventId=${hold.eventId}`,
        headers: f.bearer("admin"), payload: { rowKey: "TEST ONLY row 1", checked: true } }));
      await waitForLockWait("events", "for key share");
      const doing = kept(inFlight, f.server.inject({ method: "PATCH", url: `/ops-tasks/${task}/status`,
        headers: f.bearer("admin"), payload: { status: "in_progress" } }));
      await waitForLockWait("events", "for key share", 2);
      await stopper.query("COMMIT");
      const erased = await erasing;
      expect(erased.statusCode, erased.body).toBe(200);
      const ticked = await ticking;
      expect(ticked.statusCode, ticked.body).toBe(200);
      const done = await doing;
      expect(done.statusCode, done.body).toBe(200);
    } finally {
      await stopper.query("ROLLBACK").catch(() => undefined);
      await Promise.allSettled(inFlight);
      await stopper.end();
    }
    expect(await count("hallkeeper_progress WHERE config_id = $1 AND event_id = $2", [plan, hold.eventId])).toBe(1);
    expect(await value("SELECT row_to_json(t) AS value FROM (SELECT title, status FROM ops_tasks WHERE id = $1) t", [task]))
      .toEqual({ title: "Erased's place cards", status: "in_progress" });
    expect(await value("SELECT message AS value FROM ops_status_updates WHERE event_id = $1 AND message LIKE 'Task %'", [hold.eventId]))
      .toBe("Task \"Erased's place cards\" moved from todo to in_progress.");
    // The change feed's copy quotes the title as the tick read it after the
    // event lock, as its status line does.
    expect(await value("SELECT summary AS value FROM event_plan_changes WHERE event_id = $1 AND source_kind = 'ops_task'", [hold.eventId]))
      .toBe("Task \"Erased's place cards\" moved from todo to in_progress.");
  });

  /** Pauses every change-feed row written for this event before the row goes
   *  in, until `holder` lets go: a test-only trigger that waits on an advisory
   *  lock `holder` takes. The pause holds nothing on the event, so it sits
   *  where a writer that recorded its copy after committing would sit between
   *  the two. Returns the drop for the case's finally. */
  async function pauseChangeFeed(eventId: string, holder: Client): Promise<() => Promise<void>> {
    if (!/^[0-9a-f-]{36}$/u.test(eventId)) throw new Error("Not an event id");
    const key = `test-change-feed-pause:${eventId}`;
    const name = `test_change_feed_pause_${eventId.replace(/-/gu, "")}`;
    await holder.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [key]);
    await f.pool.query(`CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $fn$
      BEGIN
        IF NEW.event_id = '${eventId}'::uuid THEN
          PERFORM pg_advisory_xact_lock(hashtextextended('${key}', 0));
        END IF;
        RETURN NEW;
      END
      $fn$`);
    const drop = async (): Promise<void> => {
      await f.pool.query(`DROP TRIGGER IF EXISTS ${name} ON event_plan_changes`);
      await f.pool.query(`DROP FUNCTION IF EXISTS ${name}()`);
    };
    try {
      await f.pool.query(`CREATE TRIGGER ${name} BEFORE INSERT ON event_plan_changes FOR EACH ROW EXECUTE FUNCTION ${name}()`);
    } catch (error) {
      await drop();
      throw error;
    }
    return drop;
  }

  /** Starts the erasure while a writer's change-feed copy is paused, and says
   *  whether it then waited on her event (the writer still holds it) or ran to
   *  its end (the writer had committed before writing its copy). */
  async function erasureBesidePausedCopy(inFlight: Promise<unknown>[], person: string): Promise<{
    readonly erasing: Promise<LightMyRequestResponse>;
    readonly met: "waited on her event" | "ran to its end";
  }> {
    const erasing = kept(inFlight, post(`/people/${person}/erase`, "admin"));
    const met = await Promise.race([
      erasing.then(() => "ran to its end" as const),
      waitForLockWait("events").then(() => "waited on her event" as const, () => "ran to its end" as const),
    ]);
    return { erasing, met };
  }

  /** A tick of her pack's task (`payload` picks the write path) whose
   *  change-feed copy is paused before its row goes in, with her erasure
   *  started then. Written in the tick's transaction, the copy keeps her event
   *  held, so the erasure waits and then finds the copy; written after the tick
   *  committed, the erasure would end first and the copy keep her name. */
  async function tickWithItsCopyPaused(name: string, payload: Record<string, unknown>): Promise<void> {
    const email = `${name.toLowerCase().replace(/\s+/gu, ".")}-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name, emails: [email] });
    peopleIds.push(person);
    leadEmails.push(email);
    const asked = await enquiry({ email, contactId: person, name });
    const hold = await bound({ enquiryId: asked, kind: "hold", title: "TEST ONLY Isla's released hold" });
    await f.pool.query("UPDATE bookings SET status = 'released' WHERE id = $1", [hold.id]);
    const plan = await approvedPlan("TEST ONLY her plan", "TEST ONLY nothing to note");
    await laidOutFrom(hold.eventId, plan);
    const packed = await post(`/ops/handoff-packs/from-configuration/${plan}`, "admin", { eventId: hold.eventId });
    expect(packed.statusCode, packed.body).toBe(201);
    const task = only((await f.pool.query<{ id: string }>(`SELECT t.id FROM ops_tasks t JOIN handoff_packs p ON p.id = t.handoff_pack_id
      WHERE p.config_id = $1 AND t.status = 'todo' LIMIT 1`, [plan])).rows, "task").id;
    await f.pool.query("UPDATE ops_tasks SET title = $2 WHERE id = $1", [task, `${name}'s place cards`]);
    if (PLATFORM_TARGET === undefined) throw new Error("No platform database");
    const holder = new Client({ connectionString: PLATFORM_TARGET });
    await holder.connect();
    const inFlight: Promise<unknown>[] = [];
    let unpause: (() => Promise<void>) | undefined;
    try {
      await holder.query("BEGIN");
      unpause = await pauseChangeFeed(hold.eventId, holder);
      const doing = kept(inFlight, f.server.inject({ method: "PATCH", url: `/ops-tasks/${task}/status`,
        headers: f.bearer("admin"), payload }));
      await waitForStatement("%insert into \"event_plan_changes\"%", "the tick's copy, paused");
      const { erasing, met } = await erasureBesidePausedCopy(inFlight, person);
      expect(met).toBe("waited on her event");
      await holder.query("COMMIT");
      const erased = await erasing;
      expect(erased.statusCode, erased.body).toBe(200);
      const done = await doing;
      expect(done.statusCode, done.body).toBe(200);
    } finally {
      await holder.query("ROLLBACK").catch(() => undefined);
      await Promise.allSettled(inFlight);
      // The trigger goes before the client, so a failing end() cannot leave it.
      try { await unpause?.(); } finally { await holder.end(); }
    }
    expect(await value("SELECT summary AS value FROM event_plan_changes WHERE event_id = $1 AND source_kind = 'ops_task'", [hold.eventId]))
      .toBe("Task \"Erased's place cards\" moved from todo to in_progress.");
    expect(await count("event_plan_notifications WHERE event_id = $1 AND body ILIKE $2", [hold.eventId, `%${name}%`])).toBe(0);
  }

  it("writes a task tick's change-feed copy with the tick: an erasure after the tick finds the copy too", async () => {
    await tickWithItsCopyPaused("Isla Recorded", { status: "in_progress" });
  });

  it("writes a replayed tick's change-feed copy with the tick, as a live press does", async () => {
    await tickWithItsCopyPaused("Isla Replayed", { status: "in_progress", expectedStatus: "todo" });
  });

  it("writes a logged issue's change-feed copy with the issue: an erasure after the issue finds the copy too", async () => {
    const email = `isla.logged-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name: "Isla Logged", emails: [email] });
    peopleIds.push(person);
    leadEmails.push(email);
    const asked = await enquiry({ email, contactId: person, name: "Isla Logged" });
    const hold = await bound({ enquiryId: asked, kind: "hold", title: "TEST ONLY Isla's released hold" });
    await f.pool.query("UPDATE bookings SET status = 'released' WHERE id = $1", [hold.id]);
    if (PLATFORM_TARGET === undefined) throw new Error("No platform database");
    const holder = new Client({ connectionString: PLATFORM_TARGET });
    await holder.connect();
    const inFlight: Promise<unknown>[] = [];
    let unpause: (() => Promise<void>) | undefined;
    try {
      await holder.query("BEGIN");
      unpause = await pauseChangeFeed(hold.eventId, holder);
      const logging = kept(inFlight, post(`/events/${hold.eventId}/issues`, "admin", {
        title: "Isla Logged's cake is late", detail: "TEST ONLY Isla Logged is waiting at the door", severity: "attention" }));
      await waitForStatement("%insert into \"event_plan_changes\"%", "the issue's copy, paused");
      const { erasing, met } = await erasureBesidePausedCopy(inFlight, person);
      expect(met).toBe("waited on her event");
      await holder.query("COMMIT");
      const erased = await erasing;
      expect(erased.statusCode, erased.body).toBe(200);
      const logged = await logging;
      expect(logged.statusCode, logged.body).toBe(201);
    } finally {
      await holder.query("ROLLBACK").catch(() => undefined);
      await Promise.allSettled(inFlight);
      // The trigger goes before the client, so a failing end() cannot leave it.
      try { await unpause?.(); } finally { await holder.end(); }
    }
    expect(await value("SELECT row_to_json(i) AS value FROM (SELECT title, detail FROM event_day_issues WHERE event_id = $1) i", [hold.eventId]))
      .toEqual({ title: "Erased's cake is late", detail: "TEST ONLY Erased is waiting at the door" });
    expect(await value("SELECT summary AS value FROM event_plan_changes WHERE event_id = $1 AND source_kind = 'ops_issue'", [hold.eventId]))
      .toBe("Erased's cake is late: TEST ONLY Erased is waiting at the door");
    expect(await count("event_plan_notifications WHERE event_id = $1 AND body ILIKE '%Isla Logged%'", [hold.eventId])).toBe(0);
  });

  it("replays a queued tick beside her erasure: it waits on her event, and its copy quotes the task as the erasure left it", async () => {
    const email = `isla.queued-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name: "Isla Queued", emails: [email] });
    peopleIds.push(person);
    leadEmails.push(email);
    const asked = await enquiry({ email, contactId: person, name: "Isla Queued" });
    const hold = await bound({ enquiryId: asked, kind: "hold", title: "TEST ONLY Isla's released hold" });
    await f.pool.query("UPDATE bookings SET status = 'released' WHERE id = $1", [hold.id]);
    const plan = await approvedPlan("TEST ONLY her plan", "TEST ONLY nothing to note");
    await laidOutFrom(hold.eventId, plan);
    const packed = await post(`/ops/handoff-packs/from-configuration/${plan}`, "admin", { eventId: hold.eventId });
    expect(packed.statusCode, packed.body).toBe(201);
    const task = only((await f.pool.query<{ id: string }>(`SELECT t.id FROM ops_tasks t JOIN handoff_packs p ON p.id = t.handoff_pack_id
      WHERE p.config_id = $1 AND t.status = 'todo' LIMIT 1`, [plan])).rows, "task").id;
    await f.pool.query("UPDATE ops_tasks SET title = 'Isla Queued''s place cards' WHERE id = $1", [task]);
    // Something holds her layout, so the erasure stops there holding her
    // event; a tick the board queued while the task was still to do is then
    // replayed (#418's path) and must wait on the event, so it reads the task,
    // and quotes it, as the erasure left it.
    if (PLATFORM_TARGET === undefined) throw new Error("No platform database");
    const stopper = new Client({ connectionString: PLATFORM_TARGET });
    await stopper.connect();
    const inFlight: Promise<unknown>[] = [];
    try {
      await stopper.query("BEGIN");
      await stopper.query("SELECT id FROM configurations WHERE id = $1 FOR SHARE", [plan]);
      const erasing = kept(inFlight, post(`/people/${person}/erase`, "admin"));
      await waitForLockWait("configurations");
      const replaying = kept(inFlight, f.server.inject({ method: "PATCH", url: `/ops-tasks/${task}/status`,
        headers: f.bearer("admin"), payload: { status: "in_progress", expectedStatus: "todo" } }));
      await waitForLockWait("events", "for key share");
      await stopper.query("COMMIT");
      const erased = await erasing;
      expect(erased.statusCode, erased.body).toBe(200);
      const replayed = await replaying;
      expect(replayed.statusCode, replayed.body).toBe(200);
    } finally {
      await stopper.query("ROLLBACK").catch(() => undefined);
      await Promise.allSettled(inFlight);
      await stopper.end();
    }
    expect(await value("SELECT row_to_json(t) AS value FROM (SELECT title, status FROM ops_tasks WHERE id = $1) t", [task]))
      .toEqual({ title: "Erased's place cards", status: "in_progress" });
    expect(await value("SELECT summary AS value FROM event_plan_changes WHERE event_id = $1 AND source_kind = 'ops_task'", [hold.eventId]))
      .toBe("Task \"Erased's place cards\" moved from todo to in_progress.");
    expect(await count("event_plan_notifications WHERE event_id = $1 AND body ILIKE '%Isla Queued%'", [hold.eventId])).toBe(0);
  });

  it("keeps a tick and a logged issue when the signed-in label is longer than the change feed holds: the copy's label is clipped", async () => {
    const hold = await bound({ kind: "hold", title: "TEST ONLY a long-label event" });
    const plan = await approvedPlan("TEST ONLY a long-label plan", "TEST ONLY nothing to note");
    await laidOutFrom(hold.eventId, plan);
    const packed = await post(`/ops/handoff-packs/from-configuration/${plan}`, "admin", { eventId: hold.eventId });
    expect(packed.statusCode, packed.body).toBe(201);
    const task = only((await f.pool.query<{ id: string }>(`SELECT t.id FROM ops_tasks t JOIN handoff_packs p ON p.id = t.handoff_pack_id
      WHERE p.config_id = $1 AND t.status = 'todo' LIMIT 1`, [plan])).rows, "task").id;
    // A sign-in email can run to 255 characters; the change feed's label holds 160.
    const changeActor = { actorRole: "staff" as const, actorLabel: `${"a".repeat(170)}@example.test` };
    const ticked = await updateOpsTaskStatus(f.db, { opsTaskId: task, status: "in_progress", actorUserId: f.users.admin, changeActor });
    expect(ticked.completionEvent?.toStatus).toBe("in_progress");
    const issue = await createEventDayIssue(f.db, { eventId: hold.eventId, title: "TEST ONLY a long-label issue",
      detail: "TEST ONLY it is still logged", severity: "info", actorUserId: f.users.admin, changeActor });
    expect(issue.title).toBe("TEST ONLY a long-label issue");
    const labels = (await f.pool.query<{ kind: string; label: string }>(
      "SELECT source_kind AS kind, actor_label AS label FROM event_plan_changes WHERE event_id = $1 ORDER BY source_kind", [hold.eventId])).rows;
    expect(labels.map((row) => row.kind)).toEqual(["ops_issue", "ops_task"]);
    for (const row of labels) {
      expect(row.label.length).toBeLessThanOrEqual(160);
      expect(row.label.startsWith("aaaa")).toBe(true);
    }
  });

  it("acknowledges a change her erasure deletes: the acknowledgement waits on her event, then finds the change gone", async () => {
    const email = `isla.acknowledged-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name: "Isla Acknowledged", emails: [email] });
    peopleIds.push(person);
    leadEmails.push(email);
    const asked = await enquiry({ email, contactId: person, name: "Isla Acknowledged" });
    const hold = await bound({ enquiryId: asked, kind: "hold", title: "TEST ONLY Isla's released hold" });
    await f.pool.query("UPDATE bookings SET status = 'released' WHERE id = $1", [hold.id]);
    const plan = await layout("TEST ONLY her plan");
    const quote = await proposal({ enquiryId: asked, layoutId: plan, title: "TEST ONLY her quote" });
    // Her answer to the quote, copied onto her event for the hallkeeper to
    // acknowledge: a copy the erasure deletes.
    const change = only(await f.db.insert(schema.eventPlanChanges).values({ eventId: hold.eventId, venueId: f.venueId, proposalId: quote,
      actorRole: "client", actorLabel: "Isla Acknowledged", sourceKind: "proposal_response", sourceId: quote,
      title: "TEST ONLY her answer", summary: "TEST ONLY accepted", affectedSurfaces: ["proposal"], audienceRoles: ["hallkeeper"],
      requiresHallkeeperAcknowledgement: true }).returning({ id: schema.eventPlanChanges.id }), "change").id;
    // Something holds her layout, so the erasure stops there holding her
    // event, before it deletes the copy.
    if (PLATFORM_TARGET === undefined) throw new Error("No platform database");
    const stopper = new Client({ connectionString: PLATFORM_TARGET });
    await stopper.connect();
    const inFlight: Promise<unknown>[] = [];
    try {
      await stopper.query("BEGIN");
      await stopper.query("SELECT id FROM configurations WHERE id = $1 FOR SHARE", [plan]);
      const erasing = kept(inFlight, post(`/people/${person}/erase`, "admin"));
      await waitForLockWait("configurations");
      const acknowledging = kept(inFlight, post(`/events/${hold.eventId}/change-acknowledgements`, "hallkeeper", { changeId: change }));
      await waitForLockWait("events", "for key share");
      await stopper.query("COMMIT");
      const erased = await erasing;
      expect(erased.statusCode, erased.body).toBe(200);
      const acknowledged = await acknowledging;
      expect(acknowledged.statusCode, acknowledged.body).toBe(404);
    } finally {
      await stopper.query("ROLLBACK").catch(() => undefined);
      await Promise.allSettled(inFlight);
      await stopper.end();
    }
    expect(await count("event_plan_changes WHERE id = $1", [change])).toBe(0);
    expect(await count("event_plan_change_acknowledgements WHERE change_id = $1", [change])).toBe(0);
  });

  it("rewords a revision saved while her erasure waited for her layout: pieces and revisions are found once it is held", async () => {
    // Her name holds double quotes, which a revision's JSON text escapes: the
    // erasure finds it only by searching for the name as JSON writes it.
    const name = "Isla \"Izzy\" Saved";
    const email = `isla.saved-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name, emails: [email] });
    peopleIds.push(person);
    leadEmails.push(email);
    const asked = await enquiry({ email, contactId: person, name });
    const plan = await layout("TEST ONLY her plan");
    await proposal({ enquiryId: asked, layoutId: plan, title: "TEST ONLY her quote" });
    if (PLATFORM_TARGET === undefined) throw new Error("No platform database");
    const stopper = new Client({ connectionString: PLATFORM_TARGET });
    await stopper.connect();
    const inFlight: Promise<unknown>[] = [];
    let revision = "";
    try {
      await stopper.query("BEGIN");
      await stopper.query("SELECT id FROM configurations WHERE id = $1 FOR SHARE", [plan]);
      const erasing = kept(inFlight, post(`/people/${person}/erase`, "admin"));
      await waitForLockWait("configurations");
      // The autosave commits a revision holding every piece, one labelled for
      // her, while the erasure waits for the layout.
      revision = only((await f.pool.query<{ id: string }>(`INSERT INTO configuration_layout_revisions (configuration_id, revision, source, payload)
        VALUES ($1, 1, 'authenticated_batch', $2::jsonb) RETURNING id`,
        [plan, JSON.stringify({ objects: [{ metadata: { displayLabel: `Table for ${name}` } }] })])).rows, "revision").id;
      await stopper.query("COMMIT");
      const erased = await erasing;
      expect(erased.statusCode, erased.body).toBe(200);
    } finally {
      await stopper.query("ROLLBACK").catch(() => undefined);
      await Promise.allSettled(inFlight);
      await stopper.end();
    }
    expect(await value("SELECT payload AS value FROM configuration_layout_revisions WHERE id = $1", [revision]))
      .toEqual({ objects: [{ metadata: { displayLabel: "Table for Erased" } }] });
  });

  it("leaves the piece-note retention nothing of hers to write back: it holds her layout before it reads", async () => {
    const email = `isla.retained-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name: "Isla Retained", emails: [email] });
    peopleIds.push(person);
    leadEmails.push(email);
    const asked = await enquiry({ email, contactId: person, name: "Isla Retained" });
    const plan = await layout("TEST ONLY her plan");
    await proposal({ enquiryId: asked, layoutId: plan, title: "TEST ONLY her quote" });
    // A sheet with a piece's allergy note (the retention's) and her as the
    // day-of contact (the erasure's).
    const sheet = only(await f.db.insert(schema.configurationSheetSnapshots).values({ configurationId: plan, version: 1,
      payload: { config: { name: "TEST ONLY her plan" },
        instructions: { dayOfContact: { name: "Isla Retained", role: "", phone: "", email: "" }, specialInstructions: "", accessNotes: "" },
        floorPlan: { objects: [{ note: "TEST ONLY nut allergy at table 1" }] } },
      sourceHash: "1".repeat(64) }).returning({ id: schema.configurationSheetSnapshots.id }), "sheet").id;
    // Her address's lead lock is held, so the erasure stops after rewording
    // and before it commits; the retention for her layout must wait on it.
    if (PLATFORM_TARGET === undefined) throw new Error("No platform database");
    const holder = new Client({ connectionString: PLATFORM_TARGET });
    await holder.connect();
    const inFlight: Promise<unknown>[] = [];
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [guestLeadLockKey(email)]);
      const erasing = kept(inFlight, post(`/people/${person}/erase`, "admin"));
      await waitForStatement("%pg_advisory_xact_lock%", "the erasure at her address's lead lock");
      const removing = kept(inFlight, removeLapsedPieceNotes(f.db, [plan], false));
      await waitForLockWait("configurations", "for no key update");
      await holder.query("COMMIT");
      const erased = await erasing;
      expect(erased.statusCode, erased.body).toBe(200);
      expect(await removing).toMatchObject({ sheets: 1 });
    } finally {
      await holder.query("ROLLBACK").catch(() => undefined);
      await Promise.allSettled(inFlight);
      await holder.end();
    }
    expect(await value(`SELECT row_to_json(s) AS value FROM (SELECT payload->'instructions'->'dayOfContact' AS contact,
      payload->'floorPlan'->'objects'->0 AS piece FROM configuration_sheet_snapshots WHERE id = $1) s`, [sheet]))
      .toEqual({ contact: null, piece: {} });
  });

  it("compiles a pack beside the piece-note retention from the sheet as the retention leaves it: it reads the sheet in the statement that locks it", async () => {
    // A layout whose table carries an allergy note, compiled once already:
    // that pack's setup task copies the note.
    const plan = await approvedPlan("TEST ONLY a lapsed plan", "TEST ONLY nothing to note", "TEST ONLY nut allergy at this table");
    const first = await post(`/ops/handoff-packs/from-configuration/${plan}`, "admin", {});
    expect(first.statusCode, first.body).toBe(201);
    const noted = only((await f.pool.query<{ id: string }>(`SELECT t.id FROM ops_tasks t JOIN handoff_packs p ON p.id = t.handoff_pack_id
      WHERE p.config_id = $1 AND t.kind = 'setup' AND t.detail LIKE '%nut allergy%' LIMIT 1`, [plan])).rows, "noted task").id;
    // Something holds that task, so the retention stops after taking the note
    // out of the sheet and before it commits; a compile arrives, waits for the
    // sheet, and must then read it as the retention left it.
    if (PLATFORM_TARGET === undefined) throw new Error("No platform database");
    const holder = new Client({ connectionString: PLATFORM_TARGET });
    await holder.connect();
    const inFlight: Promise<unknown>[] = [];
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT id FROM ops_tasks WHERE id = $1 FOR UPDATE", [noted]);
      const removing = kept(inFlight, removeLapsedPieceNotes(f.db, [plan], false));
      await waitForStatement("%update \"ops_tasks\"%", "the retention at the first pack's task");
      const compiling = kept(inFlight, post(`/ops/handoff-packs/from-configuration/${plan}`, "admin", {}));
      await waitForLockWait("configuration_sheet_snapshots", "for no key update");
      await holder.query("COMMIT");
      expect(await removing).toMatchObject({ sheets: 1, opsTasks: 1 });
      // The sheet as the retention left it compiles to what the retention
      // made of the first pack, so the compile hands that back (200); one
      // that compiled the note would have written a second pack (201).
      const compiled = await compiling;
      expect([200, 201], compiled.body).toContain(compiled.statusCode);
    } finally {
      await holder.query("ROLLBACK").catch(() => undefined);
      await Promise.allSettled(inFlight);
      await holder.end();
    }
    expect(await count("ops_tasks t JOIN handoff_packs p ON p.id = t.handoff_pack_id WHERE p.config_id = $1 AND t.detail LIKE '%nut allergy%'", [plan]))
      .toBe(0);
  });

  it("keeps an issue reworded when its update waited on her erasure: the update writes only what it names", async () => {
    const email = `isla.issued-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name: "Isla Issued", emails: [email] });
    peopleIds.push(person);
    leadEmails.push(email);
    const asked = await enquiry({ email, contactId: person, name: "Isla Issued" });
    const hold = await bound({ enquiryId: asked, kind: "hold", title: "TEST ONLY Isla's released hold" });
    await f.pool.query("UPDATE bookings SET status = 'released' WHERE id = $1", [hold.id]);
    const issue = only(await f.db.insert(schema.eventDayIssues).values({ eventId: hold.eventId, title: "Isla Issued's cake is late",
      detail: "TEST ONLY Isla Issued is waiting at the door", escalationNote: "TEST ONLY told Isla Issued's mother" })
      .returning({ id: schema.eventDayIssues.id }), "issue").id;
    // Her address's lead lock is held, so the erasure stops after rewording
    // the issue and before it commits; the hallkeeper's update then reads the
    // old text and waits on her event.
    if (PLATFORM_TARGET === undefined) throw new Error("No platform database");
    const holder = new Client({ connectionString: PLATFORM_TARGET });
    await holder.connect();
    const inFlight: Promise<unknown>[] = [];
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [guestLeadLockKey(email)]);
      const erasing = kept(inFlight, post(`/people/${person}/erase`, "admin"));
      await waitForStatement("%pg_advisory_xact_lock%", "the erasure at her address's lead lock");
      const patching = kept(inFlight, f.server.inject({ method: "PATCH", url: `/events/${hold.eventId}/issues/${issue}`,
        headers: f.bearer("admin"), payload: { status: "resolved" } }));
      // The update takes her event first, as the erasure did: it waits there.
      await waitForLockWait("events", "for key share");
      await holder.query("COMMIT");
      const erased = await erasing;
      expect(erased.statusCode, erased.body).toBe(200);
      const patched = await patching;
      expect(patched.statusCode, patched.body).toBe(200);
    } finally {
      await holder.query("ROLLBACK").catch(() => undefined);
      await Promise.allSettled(inFlight);
      await holder.end();
    }
    expect(await value("SELECT row_to_json(i) AS value FROM (SELECT title, detail, escalation_note, status FROM event_day_issues WHERE id = $1) i",
      [issue])).toEqual({ title: "Erased's cake is late", detail: "TEST ONLY Erased is waiting at the door",
      escalation_note: "TEST ONLY told Erased's mother", status: "resolved" });
    expect(await value("SELECT message AS value FROM ops_status_updates WHERE event_id = $1", [hold.eventId]))
      .toBe("Issue \"Erased's cake is late\" updated to resolved.");
  });

  it("takes a layout's pieces before its sheets, as the piece-note retention does: a sheet written after a piece never waits", async () => {
    const email = `isla.pieced-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name: "Isla Pieced", emails: [email] });
    peopleIds.push(person);
    leadEmails.push(email);
    const asked = await enquiry({ email, contactId: person, name: "Isla Pieced" });
    const plan = await layout("TEST ONLY her plan");
    await proposal({ enquiryId: asked, layoutId: plan, title: "TEST ONLY her quote" });
    const piece = only((await f.pool.query<{ id: string }>(`INSERT INTO placed_objects (configuration_id, asset_definition_id, position_x,
      position_y, position_z, coordinate_write_token, metadata)
      VALUES ($1, (SELECT id FROM asset_definitions ORDER BY id LIMIT 1), 1, 0, 1, $2, $3::jsonb) RETURNING id`,
      [plan, randomUUID(), JSON.stringify({ notes: "Isla Pieced's grandparents" })])).rows, "piece").id;
    const sheet = only(await f.db.insert(schema.configurationSheetSnapshots).values({ configurationId: plan, version: 1,
      payload: { config: { name: "TEST ONLY her plan" } }, sourceHash: "2".repeat(64) })
      .returning({ id: schema.configurationSheetSnapshots.id }), "sheet").id;
    const outcome = await beside({
      // The retention updates the noted piece...
      first: async (writer) => { await writer.query("UPDATE placed_objects SET metadata = metadata WHERE id = $1", [piece]); },
      erase: () => post(`/people/${person}/erase`, "admin"),
      table: "placed_objects",
      // ...then the layout's sheet, which the erasure has not taken.
      then: async (writer) => { await writer.query("UPDATE configuration_sheet_snapshots SET payload = payload WHERE id = $1", [sheet]); },
    }) as LightMyRequestResponse;
    expect(outcome.statusCode, outcome.body).toBe(200);
    expect(await value("SELECT metadata AS value FROM placed_objects WHERE id = $1", [piece])).toEqual({ notes: "Erased's grandparents" });
  });

  it("takes the person out of what the venue keeps: household, deal, proposal, Diary, change feed and notices", async () => {
    const tag = randomUUID().slice(0, 8);
    const current = `isla.now-${tag}@example.test`;
    const old = `isla.old-${tag}@example.test`;
    const inbox = `erasable.home-${tag}@example.test`;
    const household = await f.addOrganisation({ name: "Isla Erasable", kind: "household" });
    await f.pool.query("UPDATE client_accounts SET address = '2 Erasable Road', notes = 'TEST ONLY Isla prefers calls', vat_number = 'GB000' WHERE id = $1",
      [household]);
    const person = await f.addPerson({ name: "Isla Erasable", emails: [current], phones: ["+44 7700 900444"], organisations: [household] });
    await f.pool.query("UPDATE contacts SET given_name = 'Isla', family_name = 'Erasable' WHERE id = $1", [person]);
    // Her partner, at the venue on his own record, with the inbox they share.
    const partner = await f.addPerson({ name: "Brodie Erasable", emails: [inbox] });
    peopleIds.push(person, partner);
    leadEmails.push(current, old);
    // Her first enquiry came from an address she has since replaced, typed
    // in lower case: its lead and what she signed with it go too.
    const asked = await enquiry({ email: old, contactId: person, name: "isla erasable" });
    // The sketch she drew with it names her mother as the day-of contact, on
    // her own mobile, written another way.
    const sketch = await layout("TEST ONLY sketch", { dayOfContact: { name: "TEST ONLY Mum", role: "", phone: "07700 900444", email: "" },
      specialInstructions: "", accessNotes: "" });
    await f.pool.query("UPDATE enquiries SET configuration_id = $2 WHERE id = $1", [asked, sketch]);
    await f.db.insert(schema.guestLeads).values({ email: old, name: "Isla Erasable", phone: "+44 7700 900222" });

    const dealId = await deal({ title: "Wedding — Isla Erasable", primaryContactId: person, sourceEnquiryId: asked });
    await f.pool.query("UPDATE opportunities SET next_action = 'Call Isla Erasable about the menus' WHERE id = $1", [dealId]);
    await f.db.insert(schema.activities).values({ venueId: f.venueId, opportunityId: dealId, body: "Isla Erasable asked about the Saloon", createdBy: f.users.staff });
    await f.db.insert(schema.opportunityStatusHistory).values({ opportunityId: dealId, fromStage: "proposal", toStage: "lost",
      changedBy: f.users.staff, note: "Isla Erasable chose another date" });
    // Her wedding layout names her as the day-of contact and in its notes, and
    // the sheet issued from it froze a copy.
    const weddingInstructions = { dayOfContact: { name: "Isla Erasable", role: "Bride", phone: "", email: "" },
      specialInstructions: "Isla Erasable arrives at four", accessNotes: "Side door for Isla Erasable's florist",
      phaseDeadlines: [{ phase: "dinner", reason: "Isla Erasable's speech at nine" }],
      accessibility: { notes: "Wheelchair space beside Isla Erasable's grandmother" } };
    const weddingLayout = await layout("Isla Erasable's wedding layout", weddingInstructions);
    const sheet = only(await f.db.insert(schema.configurationSheetSnapshots).values({ configurationId: weddingLayout, version: 1,
      payload: { config: { name: "Isla Erasable's wedding layout" }, instructions: weddingInstructions }, sourceHash: "7".repeat(64),
      pdfUrl: "https://example.test/legacy-sheet.pdf" }).returning({ id: schema.configurationSheetSnapshots.id }), "sheet").id;
    const offered = await proposal({ opportunityId: dealId, title: "Isla Erasable's wedding", acceptedName: "Isla Erasable", layoutId: weddingLayout });
    await f.pool.query("INSERT INTO proposal_versions (proposal_id, version, payload, source_hash) VALUES ($1, 1, $2::jsonb, $3)",
      [offered, JSON.stringify({ title: "Isla Erasable's wedding", clientMessage: "Dear Isla Erasable, here is your proposal.",
        capacityNote: "Room for Isla Erasable's 80 guests" }), "d".repeat(64)]);
    await shareLink(offered);
    const fromLink = await comment(offered, { authorEmail: current, authorName: "Isla Erasable", body: "Our son has a nut allergy" });
    const unsigned = await comment(offered, { authorName: "Isla", body: "Could we move the date?" });
    const staffWords = await comment(offered, { authorType: "staff", authorName: "TEST ONLY staff", body: "Spoke to Isla Erasable on the phone" });
    // Signed from the inbox her partner holds: his, kept, without her name.
    const fromInbox = await comment(offered, { authorEmail: inbox, authorName: "Isla Erasable", body: "TEST ONLY can Isla Erasable bring the cake?" });
    await f.db.insert(schema.proposalStatusHistory).values([
      { proposalId: offered, fromStatus: "sent", toStatus: "changes_requested", changedBy: null, note: "Our son has a nut allergy" },
      { proposalId: offered, fromStatus: "draft", toStatus: "sent", changedBy: f.users.staff, note: "Sent to Isla Erasable" },
    ]);

    const eventId = await bookedEvent({ enquiryId: asked, opportunityId: dealId, kind: "hold", status: "released",
      title: "isla erasable — Wedding", eventName: "Isla Erasable — Wedding", clientName: "Isla Erasable" });
    const hold = only((await f.pool.query<{ id: string }>("SELECT id FROM bookings WHERE event_id = $1", [eventId])).rows, "hold");
    // The team's conversation about her hold, and a request on it.
    const thread = only(await f.db.insert(schema.threads).values({ venueId: f.venueId, audience: "staff-private", subject: "booking",
      bookingId: hold.id, title: "Isla Erasable called" }).returning({ id: schema.threads.id }), "thread").id;
    const message = only(await f.db.insert(schema.messages).values({ threadId: thread, venueId: f.venueId, kind: "text",
      authorUserId: f.users.staff, idempotencyKey: randomUUID(), authorName: "TEST ONLY staff", authorRole: "staff",
      body: "Isla Erasable called about the menu" }).returning({ id: schema.messages.id }), "message").id;
    const herMessage = only(await f.db.insert(schema.messages).values({ threadId: thread, venueId: f.venueId, kind: "text",
      authorUserId: f.users.staff, idempotencyKey: randomUUID(), authorName: "ISLA ERASABLE", authorRole: "staff",
      body: "TEST ONLY passed on by phone" }).returning({ id: schema.messages.id }), "her message").id;
    const asking = only(await f.db.insert(schema.requests).values({ venueId: f.venueId, bookingId: hold.id, roomId: spaceId, kind: "other",
      urgency: "routine", requestedByName: "TEST ONLY staff", requestedByRole: "staff", audienceRoles: ["staff"], idempotencyKey: randomUUID(),
      detail: "Isla Erasable wants a later start" }).returning({ id: schema.requests.id }), "request").id;
    // On the day: an issue logged on her event, and a staff change the
    // hallkeeper acknowledged with a note.
    const issue = only(await f.db.insert(schema.eventDayIssues).values({ eventId, title: "Isla Erasable's mother fell at the door",
      detail: "TEST ONLY Isla Erasable called the hallkeeper" }).returning({ id: schema.eventDayIssues.id }), "issue").id;
    const staffChange = only(await f.db.insert(schema.eventPlanChanges).values({ eventId, venueId: f.venueId, proposalId: offered,
      actorRole: "staff", actorLabel: "TEST ONLY staff", sourceKind: "proposal", sourceId: offered, title: "TEST ONLY moved for Isla Erasable",
      summary: "TEST ONLY", affectedSurfaces: ["proposal"], audienceRoles: ["hallkeeper"] }).returning({ id: schema.eventPlanChanges.id }), "change").id;
    const acknowledged = only(await f.db.insert(schema.eventPlanChangeAcknowledgements).values({ changeId: staffChange, eventId,
      acknowledgedBy: f.users.staff, acknowledgedByRole: "hallkeeper", note: "TEST ONLY Isla Erasable saw it" })
      .returning({ id: schema.eventPlanChangeAcknowledgements.id }), "acknowledgement").id;
    // The handoff pack compiled for her event from the sheet, and its BEO.
    const pack = only(await f.db.insert(schema.handoffPacks).values({ eventId, configId: weddingLayout, snapshotId: sheet, snapshotHash: "7".repeat(64),
      sourceLabel: "TEST ONLY Isla Erasable's sheet", summary: "Pack for Isla Erasable" }).returning({ id: schema.handoffPacks.id }), "pack").id;
    const beo = only(await f.db.insert(schema.beoDocuments).values({ handoffPackId: pack, title: "BEO — Isla Erasable",
      body: "Event: Wedding — Isla Erasable", sourceSnapshotHash: "7".repeat(64) }).returning({ id: schema.beoDocuments.id }), "beo").id;
    // The rest the day keeps about her: the request's resolve note, a task
    // on her pack with its tick and its status line, the pack's diff, the
    // issue's escalation, a pack compiled from her layout with no event, a
    // variant of her event, a piece's note and label on the layout and its
    // saved revision, and her name in capitals as the event's client.
    await f.pool.query(`INSERT INTO request_status_history (request_id, to_state, actor_name, actor_role, note)
      VALUES ($1, 'resolved', 'TEST ONLY staff', 'staff', 'Isla Erasable agreed')`, [asking]);
    const task = only((await f.pool.query<{ id: string }>(`INSERT INTO ops_tasks (handoff_pack_id, kind, title, detail)
      VALUES ($1, 'setup', 'Chairs for Isla Erasable', 'Isla Erasable wants the aisle wide') RETURNING id`, [pack])).rows, "task").id;
    await f.pool.query(`INSERT INTO task_completion_events (ops_task_id, event_id, from_status, to_status, note)
      VALUES ($1, $2, 'todo', 'done', 'TEST ONLY done for Isla Erasable')`, [task, eventId]);
    await f.pool.query("INSERT INTO ops_status_updates (event_id, message) VALUES ($1, 'Task \"Chairs for Isla Erasable\" moved from todo to done.')",
      [eventId]);
    await f.pool.query(`INSERT INTO snapshot_diffs (handoff_pack_id, current_snapshot_hash, summary, payload)
      VALUES ($1, $2, 'Isla Erasable added a table', '{}'::jsonb)`, [pack, "7".repeat(64)]);
    await f.pool.query("UPDATE event_day_issues SET escalation_note = 'Isla Erasable''s brother was told' WHERE id = $1", [issue]);
    const layoutPack = only(await f.db.insert(schema.handoffPacks).values({ configId: weddingLayout, snapshotId: sheet, version: 2,
      snapshotHash: "7".repeat(64), sourceLabel: "TEST ONLY layout only", summary: "Draft pack for Isla Erasable" })
      .returning({ id: schema.handoffPacks.id }), "layout pack").id;
    const variant = only((await f.pool.query<{ id: string }>(
      "INSERT INTO layout_variants (event_id, name, notes) VALUES ($1, 'Isla Erasable final seating', 'Isla Erasable sits nearest the door') RETURNING id",
      [eventId])).rows, "variant").id;
    const piece = only((await f.pool.query<{ id: string }>(`INSERT INTO placed_objects (configuration_id, asset_definition_id, position_x,
      position_y, position_z, coordinate_write_token, metadata)
      VALUES ($1, (SELECT id FROM asset_definitions ORDER BY id LIMIT 1), 1, 0, 1, $2, $3::jsonb) RETURNING id`,
      [weddingLayout, randomUUID(), JSON.stringify({ notes: "Isla Erasable's grandparents", displayLabel: "Table for Isla Erasable" })])).rows,
      "piece").id;
    const revision = only((await f.pool.query<{ id: string }>(`INSERT INTO configuration_layout_revisions (configuration_id, revision, source, payload)
      VALUES ($1, 1, 'authenticated_batch', $2::jsonb) RETURNING id`,
      [weddingLayout, JSON.stringify({ objects: [{ notes: "Isla Erasable's grandparents" }] })])).rows, "revision").id;
    await f.pool.query("UPDATE events SET client_name = 'ISLA  ERASABLE' WHERE id = $1", [eventId]);
    // A layout staff linked to her event only, its day-of contact on the
    // number she gave on the enquiry form, written another way.
    const eventPlan = await layout("TEST ONLY event plan", { dayOfContact: { name: "TEST ONLY Planner", role: "", phone: "07700 900555", email: "" },
      specialInstructions: "", accessNotes: "" });
    await laidOutFrom(eventId, eventPlan);
    await f.pool.query("UPDATE enquiries SET guest_phone = '+44 7700 900555' WHERE id = $1", [asked]);
    await f.db.insert(schema.eventPhases).values({ eventId, name: "TEST ONLY ceremony", sortOrder: 1, notes: "Isla Erasable walks in first" });
    await changeCopy({ eventId, proposalId: offered, sourceKind: "proposal_comment", sourceId: fromLink, label: "Isla Erasable" });
    await changeCopy({ eventId, proposalId: offered, sourceKind: "proposal_response", sourceId: offered, label: "Isla Erasable" });
    const proposalNotice = await notice({ body: "Isla Erasable wrote about Isla Erasable's wedding", actionPath: deskPath(offered) });
    const arrived = await arrivedAt(asked);
    const enquiryNotice = await notice({ body: "isla erasable enquired about TEST ONLY Saloon for a wedding. Open Enquiries to respond.",
      actionPath: "/dashboard?view=enquiries", createdAt: arrived });
    const someoneElse = await notice({ body: "Ruth Kept enquired about TEST ONLY Saloon. Open Enquiries to respond.",
      actionPath: "/dashboard?view=enquiries", createdAt: arrived });
    // Another enquirer whose name begins with hers is not her.
    const longerName = await notice({ body: "isla erasable Brown enquired about TEST ONLY Saloon. Open Enquiries to respond.",
      actionPath: "/dashboard?view=enquiries", createdAt: arrived });
    const promotion = await notice({ body: "Isla Erasable — Wedding has moved up to first in line.",
      actionPath: `/dashboard?view=diary&day=2027-01-01&booking=${hold.id}` });

    // On someone else's proposal: what she signed from her old address, and
    // an acceptance she typed her name into. That client's record, with every
    // copy, kept without her.
    const otherEvent = await bookedEvent({ title: "TEST ONLY someone else's booking" });
    const otherOffer = await proposal({ title: "TEST ONLY someone else's proposal" });
    const fromOldAddress = await comment(otherOffer, { authorEmail: old, authorName: "Isla Erasable", body: "TEST ONLY Isla Erasable agrees to the change" });
    const oldCopy = await changeCopy({ eventId: otherEvent, proposalId: otherOffer, sourceKind: "proposal_comment", sourceId: fromOldAddress,
      label: "Isla Erasable" });
    const deskNotice = await notice({ body: "Isla Erasable asked for changes to TEST ONLY someone else's proposal", actionPath: deskPath(otherOffer) });
    const acceptOffer = await proposal({ title: "TEST ONLY a director's proposal", acceptedName: "Isla Erasable" });
    const acceptCopy = await changeCopy({ eventId: otherEvent, proposalId: acceptOffer, sourceKind: "proposal_response", sourceId: acceptOffer,
      label: "Isla Erasable" });
    const acceptNote = await comment(acceptOffer, { kind: "approval_note", authorName: "Isla Erasable", body: "Client approved the proposal." });
    // An acceptance withdrawn since: no name on the proposal any more, only its copy in the feed.
    const withdrawn = await proposal({ title: "TEST ONLY a withdrawn proposal" });
    const withdrawnCopy = await changeCopy({ eventId: otherEvent, proposalId: withdrawn, sourceKind: "proposal_response", sourceId: withdrawn,
      label: "Isla Erasable" });
    const elsewhereOffer = await proposal({ venueId: f.otherVenueId, title: "TEST ONLY another venue's proposal" });
    const elsewhereWords = await comment(elsewhereOffer, { authorEmail: current, body: "TEST ONLY another venue's to erase" });

    const erased = await post(`/people/${person}/erase`, "admin");
    expect(erased.statusCode, erased.body).toBe(200);
    expect(erased.json<{ data: { counts: unknown } }>().data.counts).toEqual({
      people: 1, contactPoints: 2, mergeSnapshots: 0, households: 1,
      enquiries: 1, guestLeads: 1, emailReceipts: 0, comments: 2, notes: 0, changeCopies: 2, notices: 2, proposals: 2, eventPages: 0, reworded: 43,
    });

    // Her household keeps its row, without her.
    expect(await value("SELECT row_to_json(a) AS value FROM (SELECT name, address, notes, vat_number FROM client_accounts WHERE id = $1) a", [household]))
      .toEqual({ name: "Erased", address: null, notes: null, vat_number: null });
    // The venue's own records keep their rows and lose her name.
    expect(await value("SELECT row_to_json(d) AS value FROM (SELECT title, next_action FROM opportunities WHERE id = $1) d", [dealId]))
      .toEqual({ title: "Wedding — Erased", next_action: "Call Erased about the menus" });
    expect(await value("SELECT body AS value FROM activities WHERE opportunity_id = $1", [dealId])).toBe("Erased asked about the Saloon");
    expect(await value("SELECT note AS value FROM opportunity_status_history WHERE opportunity_id = $1", [dealId])).toBe("Erased chose another date");
    expect(await value("SELECT row_to_json(p) AS value FROM (SELECT title, accepted_name FROM proposals WHERE id = $1) p", [offered]))
      .toEqual({ title: "Erased's wedding", accepted_name: null });
    // The version the client was sent loses her name, its digest made again;
    // her link no longer opens it.
    expect(await value("SELECT row_to_json(v) AS value FROM (SELECT payload, source_hash <> repeat('d', 64) AS rehashed FROM proposal_versions WHERE proposal_id = $1) v", [offered]))
      .toEqual({ payload: { title: "Erased's wedding", clientMessage: "Dear Erased, here is your proposal.",
        capacityNote: "Room for Erased's 80 guests" }, rehashed: true });
    // Her layouts and the sheet frozen from one: the day-of contact who is her
    // (by name, or by her number written another way) is cleared, her name
    // leaves the notes; the sheet keeps its source hash.
    const clearedInstructions = { dayOfContact: null, specialInstructions: "Erased arrives at four", accessNotes: "Side door for Erased's florist",
      phaseDeadlines: [{ phase: "dinner", reason: "Erased's speech at nine" }], accessibility: { notes: "Wheelchair space beside Erased's grandmother" } };
    expect(await value("SELECT row_to_json(c) AS value FROM (SELECT name, metadata->'instructions' AS instructions FROM configurations WHERE id = $1) c",
      [weddingLayout])).toEqual({ name: "Erased's wedding layout", instructions: clearedInstructions });
    expect(await value("SELECT row_to_json(s) AS value FROM (SELECT payload->'config'->>'name' AS layout, payload->'instructions' AS instructions, source_hash, pdf_url FROM configuration_sheet_snapshots WHERE id = $1) s",
      [sheet])).toEqual({ layout: "Erased's wedding layout", instructions: clearedInstructions, source_hash: "7".repeat(64), pdf_url: null });
    expect(await value("SELECT metadata->'instructions'->'dayOfContact' AS value FROM configurations WHERE id = $1", [eventPlan])).toBeNull();
    expect(await value("SELECT metadata->'instructions'->'dayOfContact' AS value FROM configurations WHERE id = $1", [sketch])).toBeNull();
    // The team's conversation and request about her hold.
    expect(await value("SELECT title AS value FROM threads WHERE id = $1", [thread])).toBe("Erased called");
    expect(await value("SELECT body AS value FROM messages WHERE id = $1", [message])).toBe("Erased called about the menu");
    expect(await value("SELECT author_name AS value FROM messages WHERE id = $1", [herMessage])).toBe("Erased");
    expect(await value("SELECT detail AS value FROM requests WHERE id = $1", [asking])).toBe("Erased wants a later start");
    expect(await value("SELECT row_to_json(i) AS value FROM (SELECT title, detail FROM event_day_issues WHERE id = $1) i", [issue]))
      .toEqual({ title: "Erased's mother fell at the door", detail: "TEST ONLY Erased called the hallkeeper" });
    expect(await value("SELECT note AS value FROM event_plan_change_acknowledgements WHERE id = $1", [acknowledged])).toBe("TEST ONLY Erased saw it");
    expect(await value("SELECT row_to_json(h) AS value FROM (SELECT summary, source_label FROM handoff_packs WHERE id = $1) h", [pack]))
      .toEqual({ summary: "Pack for Erased", source_label: "TEST ONLY Erased's sheet" });
    expect(await value("SELECT row_to_json(b) AS value FROM (SELECT title, body FROM beo_documents WHERE id = $1) b", [beo]))
      .toEqual({ title: "BEO — Erased", body: "Event: Wedding — Erased" });
    expect(await value("SELECT note AS value FROM request_status_history WHERE request_id = $1", [asking])).toBe("Erased agreed");
    expect(await value("SELECT row_to_json(t) AS value FROM (SELECT title, detail FROM ops_tasks WHERE id = $1) t", [task]))
      .toEqual({ title: "Chairs for Erased", detail: "Erased wants the aisle wide" });
    expect(await value("SELECT note AS value FROM task_completion_events WHERE ops_task_id = $1", [task])).toBe("TEST ONLY done for Erased");
    expect(await value("SELECT message AS value FROM ops_status_updates WHERE event_id = $1", [eventId]))
      .toBe("Task \"Chairs for Erased\" moved from todo to done.");
    expect(await value("SELECT summary AS value FROM snapshot_diffs WHERE handoff_pack_id = $1", [pack])).toBe("Erased added a table");
    expect(await value("SELECT escalation_note AS value FROM event_day_issues WHERE id = $1", [issue])).toBe("Erased's brother was told");
    expect(await value("SELECT summary AS value FROM handoff_packs WHERE id = $1", [layoutPack])).toBe("Draft pack for Erased");
    expect(await value("SELECT row_to_json(v) AS value FROM (SELECT name, notes FROM layout_variants WHERE id = $1) v", [variant]))
      .toEqual({ name: "Erased final seating", notes: "Erased sits nearest the door" });
    expect(await value("SELECT metadata AS value FROM placed_objects WHERE id = $1", [piece]))
      .toEqual({ notes: "Erased's grandparents", displayLabel: "Table for Erased" });
    expect(await value("SELECT payload AS value FROM configuration_layout_revisions WHERE id = $1", [revision]))
      .toEqual({ objects: [{ notes: "Erased's grandparents" }] });
    expect(await count("proposal_share_tokens WHERE proposal_id = $1 AND revoked_at IS NULL", [offered])).toBe(0);
    expect(await value("SELECT row_to_json(c) AS value FROM (SELECT author_name, author_email, body FROM proposal_comments WHERE id = $1) c", [fromInbox]))
      .toEqual({ author_name: "Erased", author_email: inbox, body: "TEST ONLY can Erased bring the cake?" });
    // The lower-case copy of her name, typed into the enquiry, leaves the hold made from it.
    expect(await value("SELECT title AS value FROM bookings WHERE id = $1", [hold.id])).toBe("Erased — Wedding");
    expect(await value("SELECT row_to_json(e) AS value FROM (SELECT name, client_name FROM events WHERE id = $1) e", [eventId]))
      .toEqual({ name: "Erased — Wedding", client_name: "Erased" });
    expect(await value("SELECT notes AS value FROM event_phases WHERE event_id = $1", [eventId])).toBe("Erased walks in first");
    expect(await value("SELECT body AS value FROM proposal_comments WHERE id = $1", [staffWords])).toBe("Spoke to Erased on the phone");
    const { rows: notes } = await f.pool.query<{ note: string | null }>(
      "SELECT note FROM proposal_status_history WHERE proposal_id = $1 ORDER BY changed_by NULLS FIRST", [offered]);
    expect(notes.map((row) => row.note)).toEqual([null, "Sent to Erased"]);
    expect(await value("SELECT body AS value FROM event_plan_notifications WHERE id = $1", [promotion]))
      .toBe("Erased — Wedding has moved up to first in line.");

    // Someone else's proposal keeps what she wrote and accepted, and every copy, without her.
    expect(await value("SELECT row_to_json(c) AS value FROM (SELECT author_name, author_email, body FROM proposal_comments WHERE id = $1) c", [fromOldAddress]))
      .toEqual({ author_name: null, author_email: null, body: "TEST ONLY Erased agrees to the change" });
    expect(await value("SELECT accepted_name AS value FROM proposals WHERE id = $1", [acceptOffer])).toBe("Erased");
    expect(await value("SELECT author_name AS value FROM proposal_comments WHERE id = $1", [acceptNote])).toBe("Erased");
    expect(await value("SELECT actor_label AS value FROM event_plan_changes WHERE id = $1", [withdrawnCopy.change])).toBe("Erased");
    const { rows: copies } = await f.pool.query<{ actor_label: string; title: string; summary: string }>(
      "SELECT actor_label, title, summary FROM event_plan_changes WHERE id = ANY($1::uuid[])", [[oldCopy.change, acceptCopy.change]]);
    expect(copies).toHaveLength(2);
    for (const copy of copies) {
      expect(copy).toEqual({ actor_label: "Erased", title: "Erased wrote about the proposal", summary: "Version 1. “Erased: our son has a nut allergy”" });
    }
    const { rows: copiedNotices } = await f.pool.query<{ title: string; body: string }>(
      "SELECT title, body FROM event_plan_notifications WHERE id = ANY($1::uuid[]) ORDER BY title", [[oldCopy.notice, acceptCopy.notice, deskNotice]]);
    expect(copiedNotices).toEqual([
      { title: "Erased wrote about the proposal", body: "Version 1. “Erased: our son has a nut allergy”" },
      { title: "Erased wrote about the proposal", body: "Version 1. “Erased: our son has a nut allergy”" },
      { title: "TEST ONLY notice", body: "Erased asked for changes to TEST ONLY someone else's proposal" },
    ]);
    expect(await value("SELECT name AS value FROM events WHERE id = $1", [otherEvent])).toBe("TEST ONLY event");

    // What she wrote on her own proposal, and every copy of it, is gone;
    // another venue's is not ours to erase.
    expect(await count("proposal_comments WHERE id = ANY($1::uuid[])", [[fromLink, unsigned]])).toBe(0);
    expect(await count("proposal_comments WHERE id = $1", [elsewhereWords])).toBe(1);
    expect(await count("event_plan_changes WHERE event_id = $1 AND actor_role = 'client'", [eventId])).toBe(0);
    expect(await count("event_plan_notifications WHERE event_id = $1", [eventId])).toBe(0);
    expect(await count("event_plan_notifications WHERE id = ANY($1::uuid[])", [[proposalNotice, enquiryNotice]])).toBe(0);
    expect(await count("event_plan_notifications WHERE id = ANY($1::uuid[])", [[someoneElse, longerName]])).toBe(2);
    expect(await count("enquiries WHERE id = $1", [asked])).toBe(0);
    expect(await count("guest_leads WHERE email = $1", [old])).toBe(0);
    expect(await count("contacts WHERE id = $1 AND erased_at IS NULL", [partner])).toBe(1);
  });

  it("sends nothing of the 24-month pass outside a transaction that turns PostgreSQL's compiler off first", async () => {
    // Each connection's own statements, in the order it was sent them.
    const sent: string[][] = [];
    const pool = new Pool({ connectionString: PLATFORM_TARGET, max: 3 });
    pool.on("connect", (client) => {
      const mine: string[] = [];
      sent.push(mine);
      const query = client.query.bind(client) as (...args: unknown[]) => unknown;
      Object.assign(client, { query: (...args: unknown[]): unknown => {
        const [first] = args;
        mine.push((typeof first === "string" ? first : (first as { readonly text: string }).text).replace(/\s+/gu, " ").trim().toLowerCase());
        return query(...args);
      } });
    });
    const db: Database = drizzle(pool, { schema });
    // The oldest of all, so that the one step of each kind this night may take is theirs.
    const long = new Date("1999-01-01T12:00:00Z");
    const email = `long.gone-${randomUUID().slice(0, 8)}@example.test`;
    const person = await f.addPerson({ name: "Long Gone", emails: [email] });
    peopleIds.push(person);
    const theirs = await enquiry({ email, contactId: person });
    const lone = await enquiry({ email: `long.gone.lone-${randomUUID().slice(0, 8)}@example.test` });
    leadEmails.push(email);
    const party = randomUUID();
    await f.db.insert(schema.events).values({ id: party, venueId: f.venueId, name: "TEST ONLY long gone", status: "in_planning", startsAt: long });
    await f.db.insert(schema.eventParticipants).values({ eventId: party, venueId: f.venueId, email: `long.gone.guest-${randomUUID().slice(0, 8)}@example.test`, part: "client" });
    await f.pool.query("UPDATE contacts SET created_at = $2, updated_at = $2, last_contact_at = $2 WHERE id = $1", [person, long]);
    await f.pool.query("UPDATE enquiries SET created_at = $2, updated_at = $2 WHERE id = ANY($1::uuid[])", [[theirs, lone], long]);
    const night = { now: new Date("2024-03-01T12:00:00Z"), startsOn: new Date("2024-03-01T00:00:00Z"), limits: { people: 1, enquiries: 1, examined: 1 } };
    try {
      expect(await eraseLapsedPeople(db, { ...night, dryRun: true })).toMatchObject({ people: 1, enquiries: 2, eventPages: 1, failed: 0 });
      expect(await eraseLapsedPeople(db, night)).toMatchObject({ people: 1, enquiries: 2, eventPages: 1, failed: 0 });
    } finally {
      await pool.end();
    }
    const wrong: string[] = [];
    let transactions = 0;
    // The cutoff is a sum that reads no table, so there is nothing in it to compile: it alone is asked plainly.
    const cutoff = "select (extract(epoch from ($1::timestamptz - $2::int * interval '1 month')) * 1000)::float8 as ms";
    let cutoffs = 0;
    for (const statements of sent) {
      let open = false;
      for (const [at, statement] of statements.entries()) {
        if (/^begin\b/u.test(statement)) {
          open = true;
          transactions += 1;
          if (statements[at + 1] !== "set local jit = off") wrong.push(`first after begin: ${String(statements[at + 1]).slice(0, 90)}`);
        } else if (!open && statement === cutoff) cutoffs += 1;
        else if (!open) wrong.push(`outside a transaction: ${statement.slice(0, 90)}`);
        else if (/^(?:commit|rollback)$/u.test(statement)) open = false;
        else if (statement.startsWith("set ") && statement !== "set local jit = off") wrong.push(`a setting that outlasts it: ${statement}`);
      }
    }
    expect(wrong).toEqual([]);
    // A rehearsal is one transaction; a real night commits the four reads and
    // each of its three steps on its own. Each asks its cutoff once before.
    expect(transactions).toBe(1 + 7);
    expect(cutoffs).toBe(2);
    // The two reads the pass takes its candidates from are among them.
    expect(sent.flat().filter((statement) => statement.startsWith('select c."id", c."venue_id" as "venueid"'))).toHaveLength(2);
  });

  it("reads each table at no more places than the 24-month pass's search of people names it", async () => {
    // PostgreSQL may put a side query in place of every mention of it, and then reads its tables again at
    // each: more than a thousand places for the hundred names in this search. A plan keeps the name the search
    // gives a table (u, then u_1, u_2), so what is counted is places, whatever the venue holds: no time, and an
    // index changes how a place is read, never how many.
    const sent: { readonly text: string; readonly values: unknown[] }[] = [];
    const db: Database = drizzle(f.pool, { schema, logger: { logQuery: (text, values) => { sent.push({ text, values }); } } });
    // A night so long ago that nobody is due: the search is sent, and has nobody to look up.
    expect(await eraseLapsedPeople(db, { now: new Date("1990-01-01T12:00:00Z"), dryRun: true })).toMatchObject({ people: 0, failed: 0 });
    const search = sent.find(({ text }) => text.trimStart().startsWith('select c."id", c."venue_id" as "venueId"'));
    if (search === undefined) throw new Error("the search of people was not sent");
    const explained = await f.pool.query<{ "QUERY PLAN": readonly { readonly Plan: PlanStep }[] }>(`explain (format json) ${search.text}`, search.values);
    const named = new Map<string, number>();
    for (const [, table = "", name = ""] of search.text.matchAll(/"(\w+)"\s+as\s+"?(\w+)"?/gu)) {
      named.set(`${table} ${name}`, (named.get(`${table} ${name}`) ?? 0) + 1);
    }
    const read = new Map<string, number>();
    const steps = explained.rows.flatMap((row) => row["QUERY PLAN"].map((one) => one.Plan));
    for (let step = steps.pop(); step !== undefined; step = steps.pop()) {
      const table = step["Relation Name"];
      if (table !== undefined) {
        const place = `${table} ${(step.Alias ?? table).replace(/_\d+$/u, "")}`;
        read.set(place, (read.get(place) ?? 0) + 1);
      }
      steps.push(...(step.Plans ?? []));
    }
    // Whether another person leads a deal is asked by both filters that sort the deals: one row by its key.
    const leader = "contacts ol";
    const tooOften = [...read].filter(([place, times]) => times > (named.get(place) ?? 0) + (place === leader ? 1 : 0))
      .map(([place, times]) => `${place}: read at ${String(times)} places, named ${String(named.get(place) ?? 0)} times`);
    expect(tooOften).toEqual([]);
    // The names are the search's own, so nothing was missed for being called something else.
    expect([...read.keys()].filter((place) => !named.has(place))).toEqual([]);
    expect(read.get("enquiries u")).toBe(1);
  });

  it("erases people and lone enquiries 24 months after the last contact of any kind, and rehearses it exactly", async () => {
    // A fixed night: 24 calendar months before 1 March 2028 is 1 March 2026,
    // 731 days, across 29 February 2028. Exactly at the cutoff is still in
    // touch; a day earlier is not. A rule of 730 or 732 days fails here.
    const now = new Date("2028-03-01T12:00:00Z");
    const dayMs = 86_400_000;
    const lapsedAt = new Date(now.getTime() - 732 * dayMs);
    const boundaryAt = new Date(now.getTime() - 731 * dayMs);
    const freshAt = new Date(now.getTime() - 7 * dayMs);
    async function aged(table: "contacts" | "enquiries" | "opportunities" | "proposals", id: string, at: Date): Promise<void> {
      const lastContact = table === "contacts" ? ", last_contact_at = $2" : "";
      await f.pool.query(`UPDATE ${table} SET created_at = $2, updated_at = $2${lastContact} WHERE id = $1`, [id, at]);
    }
    async function agedBookings(eventId: string, at: Date): Promise<void> {
      await f.pool.query("UPDATE bookings SET created_at = $2, updated_at = $2 WHERE event_id = $1", [eventId, at]);
    }
    async function personWithEnquiry(name: string, at: Date, extraEmails: readonly string[] = []): Promise<{ person: string; asked: string; email: string }> {
      const email = `${name.toLowerCase()}-${randomUUID().slice(0, 8)}@example.test`;
      const person = await f.addPerson({ name, emails: [email, ...extraEmails] });
      peopleIds.push(person);
      leadEmails.push(email, ...extraEmails);
      const asked = await enquiry({ email, contactId: person });
      await aged("contacts", person, at);
      await aged("enquiries", asked, at);
      return { person, asked, email };
    }

    const lapsed = await personWithEnquiry("Lapsed", lapsedAt);
    // An old enquiry from her address that nobody linked goes with her, once.
    const lapsedUnlinked = await enquiry({ email: lapsed.email });
    await aged("enquiries", lapsedUnlinked, lapsedAt);
    const boundary = await personWithEnquiry("Boundary", boundaryAt);
    // Old records the team is still working with: a note on their deal, a proposal sent last week.
    const working = await personWithEnquiry("Working", lapsedAt);
    const workingDeal = await deal({ primaryContactId: working.person, sourceEnquiryId: working.asked, at: lapsedAt });
    await f.db.insert(schema.activities).values({ venueId: f.venueId, opportunityId: workingDeal, body: "TEST ONLY called yesterday", createdAt: freshAt });
    const proposed = await personWithEnquiry("Proposed", lapsedAt);
    await proposal({ enquiryId: proposed.asked, sentAt: freshAt, madeAt: lapsedAt });
    // Every other sign of contact keeps a person: a new enquiry linked to
    // them, a new one from their address that nobody linked, a client's
    // answer, a booking changed, their deal changed.
    const newLinked = await personWithEnquiry("NewLinked", lapsedAt);
    await enquiry({ email: newLinked.email, contactId: newLinked.person, createdAt: freshAt });
    const newUnlinked = await personWithEnquiry("NewUnlinked", lapsedAt);
    await enquiry({ email: newUnlinked.email, createdAt: freshAt });
    const answered = await personWithEnquiry("Answered", lapsedAt);
    await comment(await proposal({ enquiryId: answered.asked, madeAt: lapsedAt }), { authorEmail: answered.email, body: "TEST ONLY yes", createdAt: freshAt });
    const rebooked = await personWithEnquiry("Rebooked", lapsedAt);
    const rebookedEvent = await bookedEvent({ enquiryId: rebooked.asked, kind: "hold", status: "released" });
    await agedBookings(rebookedEvent, lapsedAt);
    await f.pool.query("UPDATE bookings SET updated_at = $2 WHERE event_id = $1", [rebookedEvent, freshAt]);
    const dealt = await personWithEnquiry("Dealt", lapsedAt);
    await deal({ primaryContactId: dealt.person, at: freshAt });
    // A call kept last week, on any one thing of theirs.
    const noteworthy: (typeof lapsed)[] = [];
    for (const on of ["person", "enquiry", "event", "booking", "organisation"] as const) {
      const rang = await personWithEnquiry(`Rang${on}`, lapsedAt);
      noteworthy.push(rang);
      if (on === "person") await noted({ contactId: rang.person }, "TEST ONLY rang", { at: freshAt });
      else if (on === "enquiry") await noted({ enquiryId: rang.asked }, "TEST ONLY rang", { at: freshAt });
      else if (on === "organisation") {
        const led = await f.addOrganisation({ name: "TEST ONLY their society", kind: "organisation" });
        await f.pool.query("UPDATE client_accounts SET primary_contact_id = $1 WHERE id = $2", [rang.person, led]);
        await noted({ clientAccountId: led }, "TEST ONLY rang", { at: freshAt });
      } else {
        const eventId = await bookedEvent({ enquiryId: rang.asked, kind: "hold", status: "released" });
        await agedBookings(eventId, lapsedAt);
        const bookingId = String(await value("SELECT id AS value FROM bookings WHERE event_id = $1", [eventId]));
        await noted(on === "event" ? { eventId } : { bookingId }, "TEST ONLY rang", { at: freshAt });
      }
    }
    // Notes as old as everything else of theirs go with them.
    const oldNotes = [
      await noted({ contactId: lapsed.person }, "TEST ONLY rang once", { at: lapsedAt }),
      await noted({ enquiryId: lapsed.asked }, "TEST ONLY rang once", { at: lapsedAt }),
    ];
    // In touch only through a record merged into them: looked at, found in touch by the full check.
    const chained = await personWithEnquiry("Chained", lapsedAt);
    const chainedOld = await f.addPerson({ name: "Chained Old", emails: [`chained.old-${randomUUID().slice(0, 8)}@example.test`] });
    peopleIds.push(chainedOld);
    await merge(chainedOld, chained.person);
    await aged("contacts", chained.person, lapsedAt);
    await f.pool.query("UPDATE contacts SET created_at = $2, last_contact_at = $3 WHERE id = $1", [chainedOld, lapsedAt, freshAt]);

    // Kept for a booking, which never ends: their enquiries that never became one still go,
    // linked or not, with what they wrote on its proposal; the lead of an address they still hold stays.
    const secondEmail = `booked.second-${randomUUID().slice(0, 8)}@example.test`;
    const booked = await personWithEnquiry("Booked", lapsedAt, [secondEmail]);
    await agedBookings(await bookedEvent({ enquiryId: booked.asked }), lapsedAt);
    const bookedSpare = await enquiry({ email: booked.email, contactId: booked.person });
    await aged("enquiries", bookedSpare, lapsedAt);
    // What the team wrote about that enquiry alone goes with it; about them too, it stays with them.
    oldNotes.push(await noted({ enquiryId: bookedSpare }, "TEST ONLY asked for a second date", { at: lapsedAt }));
    const bookedNote = await noted({ enquiryId: bookedSpare, contactId: booked.person }, "TEST ONLY prefers mornings", { at: lapsedAt });
    const bookedUnlinked = await enquiry({ email: secondEmail });
    await aged("enquiries", bookedUnlinked, lapsedAt);
    const spareOffer = await proposal({ enquiryId: bookedUnlinked, madeAt: lapsedAt });
    const spareWords = await comment(spareOffer, { authorEmail: secondEmail, body: "TEST ONLY our dates", createdAt: lapsedAt });
    await f.db.insert(schema.guestLeads).values({ email: secondEmail, name: "TEST ONLY booked" });
    // Kept for a booking with only an unlinked spare enquiry from their own
    // address: looked at for it, then listed.
    const onlyUnlinkedEmail = `kept.unlinked-${randomUUID().slice(0, 8)}@example.test`;
    const keptUnlinked = await personWithEnquiry("KeptUnlinked", lapsedAt, [onlyUnlinkedEmail]);
    await agedBookings(await bookedEvent({ enquiryId: keptUnlinked.asked }), lapsedAt);
    const keptUnlinkedSpare = await enquiry({ email: onlyUnlinkedEmail });
    await aged("enquiries", keptUnlinkedSpare, lapsedAt);
    // Kept for a booking, with spare enquiries that became deals they lead: the
    // one without a deposit goes with their words on its proposal; the one
    // whose proposal asked for a deposit is kept with it.
    const keptDealer = await personWithEnquiry("KeptDealer", lapsedAt);
    await agedBookings(await bookedEvent({ enquiryId: keptDealer.asked }), lapsedAt);
    const dealtSpare = await enquiry({ email: keptDealer.email, contactId: keptDealer.person });
    await aged("enquiries", dealtSpare, lapsedAt);
    const dealtOffer = await proposal({ enquiryId: dealtSpare, madeAt: lapsedAt,
      opportunityId: await deal({ primaryContactId: keptDealer.person, sourceEnquiryId: dealtSpare, at: lapsedAt }) });
    const dealerWords = await comment(dealtOffer, { authorEmail: keptDealer.email, body: "TEST ONLY our menu", createdAt: lapsedAt });
    const depositSpare = await enquiry({ email: keptDealer.email, contactId: keptDealer.person });
    await aged("enquiries", depositSpare, lapsedAt);
    const depositOffer = await proposal({ enquiryId: depositSpare, madeAt: lapsedAt,
      opportunityId: await deal({ primaryContactId: keptDealer.person, sourceEnquiryId: depositSpare, at: lapsedAt }) });
    await f.db.insert(schema.proposalDepositRequests).values({ venueId: f.venueId, proposalId: depositOffer, proposalVersion: 1,
      proposalVersionHash: "a".repeat(64), basis: "amount", quoteTotalMinor: 100_000, amountMinor: 25_000, currency: "GBP" });
    // Kept only by an ink on the event staff made from their proposal's
    // layout: nothing left to remove, so listed and never looked at.
    const layoutKept = await personWithEnquiry("LayoutKept", lapsedAt);
    const keptLayout = await layout("TEST ONLY kept layout");
    await proposal({ enquiryId: layoutKept.asked, layoutId: keptLayout, madeAt: lapsedAt });
    const layoutEvent = await bookedEvent({ title: "TEST ONLY staff's event" });
    await laidOutFrom(layoutEvent, keptLayout);
    await agedBookings(layoutEvent, lapsedAt);
    // Kept for a booking with nothing left to remove, and older than everyone:
    // listed, never looked at, so it cannot hold the queue up.
    const longKeptAt = new Date(lapsedAt.getTime() - 30 * dayMs);
    const longKept = await personWithEnquiry("LongKept", longKeptAt);
    await agedBookings(await bookedEvent({ enquiryId: longKept.asked }), longKeptAt);
    // A record merged into a recent person is never taken on its own.
    const recent = await personWithEnquiry("Recent", freshAt);
    const tombstone = await f.addPerson({ name: "Old Tombstone", emails: [`tomb-${randomUUID().slice(0, 8)}@example.test`] });
    peopleIds.push(tombstone);
    await merge(tombstone, recent.person);
    await aged("contacts", tombstone, lapsedAt);
    await aged("contacts", recent.person, freshAt);
    // Two lapsed people sharing an inbox, and an old enquiry from it nobody
    // linked: theirs only once the first of them is erased, so a rehearsal
    // that ran each step apart would count differently from the night.
    const inbox = `pair-${randomUUID().slice(0, 8)}@example.test`;
    leadEmails.push(inbox);
    const pairOne = await personWithEnquiry("PairOne", lapsedAt, [inbox]);
    const pairTwo = await personWithEnquiry("PairTwo", lapsedAt, [inbox]);
    await f.keepApart(pairOne.person, pairTwo.person);
    const pairEnquiry = await enquiry({ email: inbox });
    await aged("enquiries", pairEnquiry, lapsedAt);

    // Enquiries nobody holds: lapsed (with its lead and receipt), recent, and booked.
    const loneEmail = `lone-${randomUUID().slice(0, 8)}@example.test`;
    leadEmails.push(loneEmail);
    const lone = await enquiry({ email: loneEmail });
    await aged("enquiries", lone, lapsedAt);
    await f.db.insert(schema.guestLeads).values({ email: loneEmail, name: "TEST ONLY lone", phone: "+44 7700 900333", firstEnquiryId: lone });
    const loneReceipt = `enquiry-acknowledged:${lone}`;
    receiptKeys.push(loneReceipt);
    await f.db.insert(schema.emailSends).values({ idempotencyKey: loneReceipt, recipient: loneEmail, subject: "TEST ONLY thanks" });
    const loneRecent = await enquiry({ email: `lone-recent-${randomUUID().slice(0, 8)}@example.test`, createdAt: freshAt });
    const loneBooked = await enquiry({ email: `lone-booked-${randomUUID().slice(0, 8)}@example.test` });
    await aged("enquiries", loneBooked, lapsedAt);
    await agedBookings(await bookedEvent({ enquiryId: loneBooked }), lapsedAt);
    // A call kept last week on a lone enquiry, or on a hold it once had, is contact too.
    const loneRang = await enquiry({ email: `lone-rang-${randomUUID().slice(0, 8)}@example.test` });
    const loneHeld = await enquiry({ email: `lone-held-${randomUUID().slice(0, 8)}@example.test` });
    for (const id of [loneRang, loneHeld]) await aged("enquiries", id, lapsedAt);
    const loneHold = await bookedEvent({ enquiryId: loneHeld, kind: "hold", status: "released" });
    await agedBookings(loneHold, lapsedAt);
    // Each call takes its enquiry off the night's list. Asked of the list itself: the step looks again before it
    // deletes, so it would keep the enquiry though the list had missed the call.
    const listed = async (): Promise<number> =>
      (await eraseLapsedPeople(f.db, { now, dryRun: true, limits: { people: 0, enquiries: 0 } })).deferred.enquiries;
    const listedBefore = await listed();
    await noted({ enquiryId: loneRang }, "TEST ONLY rang", { at: freshAt });
    await noted({ bookingId: String(await value("SELECT id AS value FROM bookings WHERE event_id = $1", [loneHold])) }, "TEST ONLY rang", { at: freshAt });
    expect(await listed()).toBe(listedBefore - 2);
    oldNotes.push(await noted({ enquiryId: lone }, "TEST ONLY rang once", { at: lapsedAt }));
    // Lone enquiries the full check keeps: a deal made from one is still
    // being worked; another deal's event holds a booking the venue keeps.
    const loneWorked = await enquiry({ email: `lone-worked-${randomUUID().slice(0, 8)}@example.test` });
    await aged("enquiries", loneWorked, lapsedAt);
    await deal({ sourceEnquiryId: loneWorked, at: freshAt });
    // A lone enquiry whose deal a live person now leads and works: in touch through it.
    const leader = await f.addPerson({ name: "Lone Leader", emails: [`lone.leader-${randomUUID().slice(0, 8)}@example.test`] });
    peopleIds.push(leader);
    const loneLed = await enquiry({ email: `lone-led-${randomUUID().slice(0, 8)}@example.test` });
    await aged("enquiries", loneLed, lapsedAt);
    await deal({ primaryContactId: leader, sourceEnquiryId: loneLed, at: freshAt });
    // A lone enquiry whose address only a deleted record holds: nobody live holds it, so it goes.
    const deletedHolderEmail = `lone-deleted-${randomUUID().slice(0, 8)}@example.test`;
    leadEmails.push(deletedHolderEmail);
    const deletedHolder = await f.addPerson({ name: "TEST ONLY Deleted Holder", emails: [deletedHolderEmail] });
    peopleIds.push(deletedHolder);
    await f.pool.query("UPDATE contacts SET deleted_at = now() WHERE id = $1", [deletedHolder]);
    const loneOfDeleted = await enquiry({ email: deletedHolderEmail });
    await aged("enquiries", loneOfDeleted, lapsedAt);
    const loneDealBooked = await enquiry({ email: `lone-dealt-${randomUUID().slice(0, 8)}@example.test` });
    await aged("enquiries", loneDealBooked, lapsedAt);
    const loneDeal = await deal({ sourceEnquiryId: loneDealBooked, at: lapsedAt });
    await agedBookings(await bookedEvent({ opportunityId: loneDeal }), lapsedAt);

    // A night's limits, or its time, leave the rest for the next night, and say so.
    const capped = await eraseLapsedPeople(f.db, { now, dryRun: true, limits: { people: 0, enquiries: 0 } });
    expect(capped).toMatchObject({ people: 0, enquiries: 0, failed: 0, looked: 0, outOfTime: false });
    // Those in touch through their own records are never candidates; the
    // lapsed, the pair, the chained, the booked two with something to remove, and the two lone ones that go wait.
    expect(capped.deferred.people).toBeGreaterThanOrEqual(6);
    expect(capped.deferred.enquiries).toBeGreaterThanOrEqual(2);
    expect(capped.kept).toContainEqual({ venueId: f.venueId, personId: longKept.person });
    expect(capped.kept).toContainEqual({ venueId: f.venueId, personId: layoutKept.person });
    expect(capped.kept).not.toContainEqual({ venueId: f.venueId, personId: keptUnlinked.person });
    const timed = await eraseLapsedPeople(f.db, { now, dryRun: true, budgetMs: 0 });
    expect(timed).toMatchObject({ people: 0, enquiries: 0, looked: 0, outOfTime: true, deferred: capped.deferred });
    // One look tonight goes to a candidate, never to the person kept already.
    const narrow = await eraseLapsedPeople(f.db, { now, dryRun: true, limits: { people: 1, enquiries: 0, examined: 1 } });
    expect(narrow.deferred.people).toBe(capped.deferred.people - 1);
    expect(narrow.looked).toBe(1);
    expect(narrow.kept).toContainEqual({ venueId: f.venueId, personId: longKept.person });

    // The rehearsal changes nothing at all.
    const rehearsal = await eraseLapsedPeople(f.db, { now, dryRun: true });
    expect(rehearsal.dryRun).toBe(true);
    expect(rehearsal.failed).toBe(0);
    // Only the chained person is looked at and found in touch: everyone in
    // touch by their own records (a new unlinked enquiry from their address
    // among them) is never looked at.
    expect(rehearsal.inTouch).toBe(1);
    expect(await count("contacts WHERE id = $1 AND erased_at IS NULL", [lapsed.person])).toBe(1);
    expect(await count("contact_points WHERE contact_id = $1", [lapsed.person])).toBe(1);
    const goes = [lapsed.asked, lapsedUnlinked, lone, bookedSpare, bookedUnlinked, keptUnlinkedSpare, pairEnquiry, dealtSpare, loneOfDeleted];
    expect(await count("enquiries WHERE id = ANY($1::uuid[])", [goes])).toBe(goes.length);
    expect(await count("activities WHERE id = ANY($1::uuid[])", [oldNotes])).toBe(oldNotes.length);
    expect(await count("guest_leads WHERE email = $1", [loneEmail])).toBe(1);
    expect(await count("email_sends WHERE idempotency_key = $1", [loneReceipt])).toBe(1);
    expect(await count("general_audit_log WHERE target_id = $1", [lapsed.person])).toBe(0);

    // The night does exactly what the rehearsal said.
    // The switch (Blake, 18 Nov 2026): with no first day named, the default,
    // or one still ahead, a real run reads nothing and changes nothing.
    const named = process.env[PEOPLE_RETENTION_START_VARIABLE];
    Reflect.deleteProperty(process.env, PEOPLE_RETENTION_START_VARIABLE);
    try {
      expect(await eraseLapsedPeople(f.db, { now }))
        .toMatchObject({ off: true, people: 0, enquiries: 0, keptForBooking: 0, deferred: { people: 0, enquiries: 0 } });
    } finally {
      if (named !== undefined) process.env[PEOPLE_RETENTION_START_VARIABLE] = named;
    }
    expect(await eraseLapsedPeople(f.db, { now, startsOn: new Date("2028-03-02T00:00:00Z") })).toMatchObject({ off: true, people: 0 });
    expect(await count("contacts WHERE id = $1 AND erased_at IS NULL", [lapsed.person])).toBe(1);
    // From its first day (the run's own day here), it erases.
    const pass = await eraseLapsedPeople(f.db, { now, startsOn: new Date("2028-03-01T00:00:00Z") });
    expect({ ...pass, dryRun: true }).toEqual(rehearsal);
    expect(pass.kept).toEqual(expect.arrayContaining([
      { venueId: f.venueId, personId: booked.person },
      { venueId: f.venueId, personId: keptUnlinked.person },
      { venueId: f.venueId, personId: longKept.person },
    ]));

    expect(await count("contacts WHERE id = ANY($1::uuid[]) AND erased_at IS NOT NULL AND email IS NULL",
      [[lapsed.person, pairOne.person, pairTwo.person]])).toBe(3);
    expect(await count("enquiries WHERE id = ANY($1::uuid[])", [goes])).toBe(0);
    expect(await count("guest_leads WHERE email = $1", [loneEmail])).toBe(0);
    expect(await count("email_sends WHERE idempotency_key = $1", [loneReceipt])).toBe(0);
    expect(await count("activities WHERE id = ANY($1::uuid[])", [oldNotes])).toBe(0);
    expect(await value("SELECT row_to_json(a) AS value FROM (SELECT contact_id, enquiry_id, body FROM activities WHERE id = $1) a", [bookedNote]))
      .toEqual({ contact_id: booked.person, enquiry_id: null, body: "TEST ONLY prefers mornings" });
    // The booked person's words on the spare enquiry's proposal went with it;
    // the lead of the address they still hold stays.
    expect(await count("proposal_comments WHERE id = ANY($1::uuid[])", [[spareWords, dealerWords]])).toBe(0);
    expect(await count("guest_leads WHERE email = $1", [secondEmail])).toBe(1);
    // Inside the 24 months, in touch by any sign, or kept for a booking:
    // nothing of theirs goes beyond what never became a booking.
    const stay = [boundary, working, proposed, newLinked, newUnlinked, answered, rebooked, dealt, ...noteworthy, chained, booked, keptUnlinked, keptDealer,
      layoutKept, longKept, recent];
    expect(await count("contacts WHERE id = ANY($1::uuid[]) AND erased_at IS NULL",
      [[...stay.map((row) => row.person), tombstone, chainedOld]])).toBe(stay.length + 2);
    expect(await count("enquiries WHERE id = ANY($1::uuid[])",
      [[...stay.map((row) => row.asked), loneRecent, loneBooked, loneWorked, loneRang, loneHeld, loneDealBooked, loneLed, depositSpare]])).toBe(stay.length + 8);

    // A second night finds nothing more of theirs: still one audit row. The
    // kept people, with nothing left to remove, are listed and not looked at.
    const again = await eraseLapsedPeople(f.db, { now, startsOn: new Date("2028-03-01T00:00:00Z"), limits: { examined: 0 } });
    expect(again.failed).toBe(0);
    expect(again.kept).toEqual(expect.arrayContaining([
      { venueId: f.venueId, personId: booked.person },
      { venueId: f.venueId, personId: keptUnlinked.person },
    ]));
    expect(await count("general_audit_log WHERE target_id = $1", [lapsed.person])).toBe(1);
  });

  it("a remark of last week holds nobody who was last in touch 25 months ago; a call, an email or a meeting does, and so does any note on a deal", async () => {
    const now = new Date("2028-03-01T12:00:00Z");
    const longAgo = new Date("2026-02-01T12:00:00Z");
    const lastWeek = new Date("2028-02-23T12:00:00Z");
    /** Something of theirs as old as they are, and a hold on it released as long ago. */
    async function hold(enquiryId: string): Promise<{ eventId: string; bookingId: string }> {
      const eventId = await bookedEvent({ enquiryId, kind: "hold", status: "released" });
      await f.pool.query("UPDATE bookings SET created_at = $2, updated_at = $2 WHERE event_id = $1", [eventId, longAgo]);
      return { eventId, bookingId: String(await value("SELECT id AS value FROM bookings WHERE event_id = $1", [eventId])) };
    }
    const email = `quiet-${randomUUID().slice(0, 8)}@example.test`;
    leadEmails.push(email);
    const person = await f.addPerson({ name: "Quinn Quiet", emails: [email] });
    peopleIds.push(person);
    await f.pool.query("UPDATE contacts SET created_at = $2, updated_at = $2, last_contact_at = $2 WHERE id = $1", [person, longAgo]);
    const asked = await enquiry({ email, contactId: person, createdAt: longAgo });
    const led = await f.addOrganisation({ name: "TEST ONLY their quiet society", kind: "organisation" });
    await f.pool.query("UPDATE client_accounts SET primary_contact_id = $1 WHERE id = $2", [person, led]);
    const theirDeal = await deal({ primaryContactId: person, at: longAgo });
    const lone = await enquiry({ email: `quiet-lone-${randomUUID().slice(0, 8)}@example.test`, createdAt: longAgo });
    const held = await hold(asked);
    const loneHeld = await hold(lone);

    // Who the night would look at, and what the step then reads of this person, each asked by itself.
    const due = async () => (await eraseLapsedPeople(f.db, { now, dryRun: true, limits: { people: 0, enquiries: 0 } })).deferred;
    const last = async (): Promise<Date | null> => f.db.transaction(async (tx) => {
      const row = only(await tx.select().from(schema.contacts).where(sql`${schema.contacts.id} = ${person}::uuid`), "person");
      return lastInTouch(tx, await findPersonRecords(tx, row));
    });
    const quiet = await due();
    expect(await last()).toEqual(longAgo);

    // Every kind on the person; on anything else a remark and a call.
    const contact: readonly ActivityType[] = ["call", "email", "meeting"];
    const things: readonly [NoteOn, "people" | "enquiries"][] = [
      [{ contactId: person }, "people"], [{ enquiryId: asked }, "people"], [{ clientAccountId: led }, "people"],
      [{ eventId: held.eventId }, "people"], [{ bookingId: held.bookingId }, "people"], [{ opportunityId: theirDeal }, "people"],
      [{ enquiryId: lone }, "enquiries"], [{ eventId: loneHeld.eventId }, "enquiries"], [{ bookingId: loneHeld.bookingId }, "enquiries"],
    ];
    for (const [on, whose] of things) {
      for (const kind of "contactId" in on ? ACTIVITY_TYPES : ["note", "call"] as const) {
        const kept = await noted(on, "TEST ONLY prefers the side door", { at: lastWeek, kind });
        const holds = "opportunityId" in on || contact.includes(kind);
        const which = `${kind} on ${Object.keys(on).join()}`;
        expect(await due(), which).toEqual(holds ? { ...quiet, [whose]: quiet[whose] - 1 } : quiet);
        if (whose === "people") expect(await last(), which).toEqual(holds ? lastWeek : longAgo);
        await f.pool.query("DELETE FROM activities WHERE id = $1", [kept]);
      }
    }
  });

  it("a payment on record keeps a person past the 24 months, and an old enquiry of nobody's or of somebody kept for a booking", async () => {
    const now = new Date("2028-03-01T12:00:00Z");
    const longAgo = new Date("2026-02-01T12:00:00Z");
    const lapsed = async (name: string): Promise<{ person: string; asked: string; email: string }> => {
      const email = `${name.toLowerCase()}-${randomUUID().slice(0, 8)}@example.test`;
      leadEmails.push(email);
      const person = await f.addPerson({ name: `Payer ${name}`, emails: [email] });
      peopleIds.push(person);
      await f.pool.query("UPDATE contacts SET created_at = $2, updated_at = $2, last_contact_at = $2 WHERE id = $1", [person, longAgo]);
      return { person, email, asked: await enquiry({ email, contactId: person, createdAt: longAgo }) };
    };
    const payer = await lapsed("Alone");
    const payers = await proposal({ enquiryId: payer.asked, madeAt: longAgo });
    // Kept for a booking already, with a second enquiry that never became one.
    const booked = await lapsed("Booked");
    const event = await bookedEvent({ enquiryId: booked.asked });
    await f.pool.query("UPDATE bookings SET created_at = $2, updated_at = $2 WHERE event_id = $1", [event, longAgo]);
    const spares = await proposal({ enquiryId: await enquiry({ email: booked.email, contactId: booked.person, createdAt: longAgo }), madeAt: longAgo });
    const nobodys = await proposal({ enquiryId: await enquiry({ email: `lone-${randomUUID().slice(0, 8)}@example.test`, createdAt: longAgo }), madeAt: longAgo });

    const due = async () => (await eraseLapsedPeople(f.db, { now, dryRun: true, limits: { people: 0, enquiries: 0 } })).deferred;
    const before = await due();
    try {
      for (const [proposalId, whose] of [[payers, "people"], [spares, "people"], [nobodys, "enquiries"]] as const) {
        const was = await due();
        await f.db.insert(schema.payments).values({ venueId: f.venueId, proposalId, kind: "received", amountMinor: 25_000, currency: "GBP",
          method: "cheque", paidOn: "2026-12-01", idempotencyKey: randomUUID(), recordedBy: f.users.staff });
        expect(await due(), `${whose}, ${proposalId}`).toEqual({ ...was, [whose]: was[whose] - 1 });
      }
    } finally {
      // No code path removes a payment: this throwaway database lets go of them with its triggers off.
      const client = await f.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SET LOCAL session_replication_role = replica");
        await client.query("DELETE FROM payments WHERE proposal_id = ANY($1::uuid[])", [[payers, spares, nobodys]]);
        await client.query("COMMIT");
      } finally {
        client.release();
      }
    }
    expect(await due()).toEqual(before);
  });

  // The list of lone enquiries (loneEnquiryDue) and the step that deletes one.
  // The step asks the list again before it acts, so an enquiry the list leaves
  // out without need is never deleted and counted nowhere, and one it takes in
  // without need takes one of the night's looks from a newer one, every night.
  describe("which lone enquiries a night looks at", () => {
    const now = new Date("2028-03-01T12:00:00Z");
    const cutoff = new Date("2026-03-01T12:00:00Z");
    const longAgo = new Date("2026-02-01T12:00:00Z");
    const lastWeek = new Date("2028-02-23T12:00:00Z");
    const night = { now, startsOn: new Date("2028-03-01T00:00:00Z") };
    const contracted: string[] = [], paid: string[] = [];
    let later = 0;
    afterAll(async () => {
      // A contract or a payment can never be removed (migrations 0104 and 0125), nor an event link once made, and the file's own clean-up takes
      // events and layouts before the enquiries that point at them; this throwaway database lets the file take its own away.
      await f.db.transaction(async (tx) => {
        await tx.execute(sql`set local session_replication_role = replica`);
        for (const id of contracted) await tx.execute(sql`delete from "proposal_contract_versions" where "proposal_id" = ${id}`);
        for (const id of paid) await tx.execute(sql`delete from "payments" where "proposal_id" = ${id}`);
        await tx.execute(sql`update "enquiries" set "event_id" = null, "configuration_id" = null where "venue_id" = ${f.venueId}`);
      });
    });

    const asks = (at: Date = longAgo): Promise<string> => enquiry({ email: `behind-${randomUUID().slice(0, 8)}@example.test`, createdAt: at });
    async function someoneLive(): Promise<{ person: string; email: string }> {
      const email = `leads-${randomUUID().slice(0, 8)}@example.test`;
      leadEmails.push(email);
      const person = await f.addPerson({ name: "Lena Leads", emails: [email] });
      peopleIds.push(person);
      return { person, email };
    }
    /** An event of long ago with one booking on it, confirmed unless told otherwise, in years no other case books. */
    async function event(input: { opportunityId?: string | null; enquiryId?: string; kind?: "ink" | "hold"; status?: "active" | "released" | "expired"; at?: Date } = {}):
    Promise<{ eventId: string; bookingId: string }> {
      later += 1;
      const eventId = randomUUID(), bookingId = randomUUID();
      const startsAt = new Date(Date.UTC(2031, 0, later, 18)), endsAt = new Date(Date.UTC(2031, 0, later, 23));
      await f.db.insert(schema.events).values({ id: eventId, venueId: f.venueId, name: "TEST ONLY event", startsAt, endsAt, opportunityId: input.opportunityId ?? null });
      await f.db.insert(schema.bookings).values({ id: bookingId, venueId: f.venueId, spaceId, eventId, enquiryId: input.enquiryId ?? null,
        kind: input.kind ?? "ink", status: input.status ?? "active", title: "TEST ONLY booking", startsAt, endsAt, createdAt: longAgo, updatedAt: input.at ?? longAgo,
        ...(input.kind === "hold" ? { rank: 1, decisionAt: endsAt, nextAction: "TEST ONLY follow up", nextActionDueAt: startsAt, ownerUserId: f.users.staff } : {}) });
      return { eventId, bookingId };
    }
    async function depositOn(proposalId: string, eventId: string | null = null): Promise<void> {
      await f.db.insert(schema.proposalDepositRequests).values({ venueId: f.venueId, proposalId, eventId, proposalVersion: 1,
        proposalVersionHash: "a".repeat(64), basis: "amount", quoteTotalMinor: 100_000, amountMinor: 25_000, currency: "GBP" });
    }
    async function contractOn(proposalId: string): Promise<void> {
      contracted.push(proposalId);
      await f.db.insert(schema.proposalContractVersions).values({ venueId: f.venueId, proposalId, version: 1, proposalVersion: 1,
        proposalVersionHash: "b".repeat(64), document: { client: { name: "TEST ONLY guest" } }, documentHash: "c".repeat(64) });
    }
    async function paymentOn(proposalId: string): Promise<void> {
      paid.push(proposalId);
      await f.db.insert(schema.payments).values({ venueId: f.venueId, proposalId, kind: "received", amountMinor: 25_000, currency: "GBP",
        method: "bank_transfer", paidOn: "2026-01-20", idempotencyKey: randomUUID(), recordedBy: f.users.staff });
    }
    /** Points a record at something, without touching when it was last changed. */
    async function point(table: "enquiries" | "opportunities" | "proposals", id: string, column: "event_id" | "configuration_id", to: string): Promise<void> {
      await f.pool.query(`UPDATE ${table} SET ${column} = $2 WHERE id = $1`, [id, to]);
    }
    async function madeFor(eventId: string, kind: "enquiry" | "opportunity" | "proposal", id: string): Promise<void> {
      await f.pool.query("UPDATE events SET made_for_kind = $2, made_for_id = $3 WHERE id = $1", [eventId, kind, id]);
    }

    /** How an enquiry comes to an event: `deal` is the one the event is made of, when it is somebody's. */
    const ROADS: Readonly<Record<string, (asked: string, eventId: string, deal: string | null) => Promise<void>>> = {
      "its own link": (asked, eventId) => point("enquiries", asked, "event_id", eventId),
      "its deal": async (asked, eventId, ofDeal) => {
        if (ofDeal === null) await f.pool.query("UPDATE events SET opportunity_id = $2 WHERE id = $1", [eventId, await deal({ sourceEnquiryId: asked, at: longAgo })]);
      },
      "its deal's link": async (asked, eventId) => point("opportunities", await deal({ sourceEnquiryId: asked, at: longAgo }), "event_id", eventId),
      "being made for it": (asked, eventId) => madeFor(eventId, "enquiry", asked),
      "being made for its deal": async (asked, eventId) => madeFor(eventId, "opportunity", await deal({ sourceEnquiryId: asked, at: longAgo })),
      "its proposal's link": async (asked, eventId) => point("proposals", await proposal({ enquiryId: asked, madeAt: longAgo }), "event_id", eventId),
      "its proposal's layout": async (asked, eventId) => {
        const from = await layout("TEST ONLY proposed layout");
        await proposal({ enquiryId: asked, layoutId: from, madeAt: longAgo });
        await laidOutFrom(eventId, from);
      },
      "its own layout": async (asked, eventId) => {
        const from = await layout("TEST ONLY their layout");
        await point("enquiries", asked, "configuration_id", from);
        await laidOutFrom(eventId, from);
      },
      "a booking of its own": async (asked, eventId) => {
        const { bookingId } = await event({ enquiryId: asked, kind: "hold", status: "released" });
        await f.pool.query("UPDATE bookings SET event_id = $2 WHERE id = $1", [bookingId, eventId]);
      },
    };
    interface Standing { readonly asked: string; readonly eventId: string; readonly bookingId: string; readonly deal: string | null }
    /** What stands on the event, or on a proposal of the deal it is made of. */
    const STANDS: Readonly<Record<string, { readonly booking?: Parameters<typeof event>[0]; readonly own?: true; readonly then?: (on: Standing) => Promise<unknown> }>> = {
      "nothing": { then: (on) => f.pool.query("DELETE FROM bookings WHERE id = $1", [on.bookingId]) },
      "a confirmed booking": {},
      "a live hold": { booking: { kind: "hold" } },
      "a hold that ran out": { booking: { kind: "hold", status: "expired" } },
      "a booking since deleted": { then: (on) => f.pool.query("UPDATE bookings SET deleted_at = $2 WHERE id = $1", [on.bookingId, longAgo]) },
      "a confirmed booking of its own": { own: true },
      "a hold of its own, let go": { own: true, booking: { kind: "hold", status: "released" } },
      "a contract on its proposal": { booking: { kind: "hold", status: "released" },
        then: async (on) => contractOn(await proposal({ enquiryId: on.asked, opportunityId: on.deal, madeAt: longAgo })) },
      "a deposit on its proposal": { booking: { kind: "hold", status: "released" },
        then: async (on) => depositOn(await proposal({ enquiryId: on.asked, opportunityId: on.deal, madeAt: longAgo })) },
      "a payment on its proposal": { booking: { kind: "hold", status: "released" },
        then: async (on) => paymentOn(await proposal({ enquiryId: on.asked, opportunityId: on.deal, madeAt: longAgo })) },
      "a deposit on the event": { booking: { kind: "hold", status: "released" }, then: async (on) => depositOn(await proposal({ madeAt: longAgo }), on.eventId) },
      "a hold let go last week": { booking: { kind: "hold", status: "released", at: lastWeek } },
      "a call of last week": { booking: { kind: "hold", status: "released" }, then: (on) => noted({ eventId: on.eventId }, "TEST ONLY rang", { at: lastWeek, kind: "call" }) },
      "a call of last week on its booking": { booking: { kind: "hold", status: "released" },
        then: (on) => noted({ bookingId: on.bookingId }, "TEST ONLY rang", { at: lastWeek, kind: "call" }) },
      "a remark of last week": { booking: { kind: "hold", status: "released" }, then: (on) => noted({ eventId: on.eventId }, "TEST ONLY side door", { at: lastWeek, kind: "note" }) },
    };
    /** Whose the event is besides: the deal it is made of, and whatever else points at it. */
    const WHOSE: Readonly<Record<string, (asked: string) => Promise<{ readonly deal: string | null; readonly tie?: (eventId: string) => Promise<void> }>>> = {
      "nobody else's": () => Promise.resolve({ deal: null }),
      "of a deal another live person leads": async (asked) => ({ deal: await deal({ primaryContactId: (await someoneLive()).person, sourceEnquiryId: asked, at: longAgo }) }),
      "of a deal a deleted person led": async (asked) => {
        const { person } = await someoneLive();
        await f.pool.query("UPDATE contacts SET deleted_at = now() WHERE id = $1", [person]);
        return { deal: await deal({ primaryContactId: person, sourceEnquiryId: asked, at: longAgo }) };
      },
      "pointed at by another live person's enquiry too": async () => {
        const { person, email } = await someoneLive();
        const theirs = await enquiry({ email, contactId: person, createdAt: longAgo });
        return { deal: null, tie: (eventId) => point("enquiries", theirs, "event_id", eventId) };
      },
      "laid out from another live person's proposal": async (asked) => {
        const from = await layout("TEST ONLY layout for somebody else");
        const theirs = await deal({ primaryContactId: (await someoneLive()).person, sourceEnquiryId: asked, at: longAgo });
        await proposal({ enquiryId: asked, opportunityId: theirs, layoutId: from, madeAt: longAgo });
        return { deal: null, tie: (eventId) => laidOutFrom(eventId, from) };
      },
    };

    it("puts one on the list exactly when the step would delete it: by every road to an event, whatever stands there and whoever's it is", async () => {
      const cells: { readonly id: string; readonly road: string; readonly stands: string; readonly whose: string; readonly goes: boolean }[] = [];
      for (const [whose, whoseIs] of Object.entries(WHOSE)) {
        for (const [road, leads] of Object.entries(ROADS)) {
          for (const [stands, what] of Object.entries(STANDS)) {
            const id = await asks();
            const besides = await whoseIs(id);
            const at = await event({ ...what.booking, opportunityId: besides.deal, ...(what.own === true ? { enquiryId: id } : {}) });
            await leads(id, at.eventId, besides.deal);
            await besides.tie?.(at.eventId);
            await what.then?.({ asked: id, ...at, deal: besides.deal });
            // The step's own reading of it (the night's list not asked).
            const goes = await f.db.transaction(async (tx) => {
              const row = only(await tx.select(ENQUIRY_FIELDS).from(schema.enquiries).where(sql`${schema.enquiries.id} = ${id}::uuid`), "enquiry");
              const records = await findEnquiryRecords(tx, row, { reword: true, lock: false });
              const last = await lastInTouch(tx, records);
              return last !== null && last < cutoff && (await keptRecord(tx, records)) === null;
            });
            cells.push({ id, road, stands, whose, goes });
          }
        }
      }
      const ids = cells.map((cell) => cell.id);
      const listed = new Set((await f.db.transaction(async (tx) => {
        await tx.execute(sql`set local jit = off`); // as the pass reads it
        return tx.select({ id: schema.enquiries.id }).from(schema.enquiries).where(and(inArray(schema.enquiries.id, ids), loneEnquiryDue(cutoff)));
      })).map((row) => row.id));
      // Out of the way of the nights below, which count what is due.
      await f.pool.query("UPDATE enquiries SET updated_at = $2 WHERE id = ANY($1::uuid[])", [ids, lastWeek]);
      expect(cells.filter((cell) => cell.goes !== listed.has(cell.id))
        .map((cell) => `${cell.goes ? "left out, and the step would delete it" : "on the list, and the step keeps it"}: by ${cell.road}, ${cell.stands}, ${cell.whose}`)).toEqual([]);

      // What the two agree on, said once by hand, so that they cannot be wrong together.
      const goes = (stands: string, whose: string, road?: string): readonly boolean[] => [...new Set(cells
        .filter((cell) => cell.stands === stands && cell.whose === whose && (road === undefined || cell.road === road)).map((cell) => cell.goes))];
      for (const whose of Object.keys(WHOSE)) {
        for (const none of ["nothing", "a hold that ran out", "a booking since deleted", "a hold of its own, let go", "a remark of last week"]) expect(goes(none, whose), `${none}, ${whose}`).toEqual([true]);
        for (const contact of ["a hold let go last week", "a call of last week", "a call of last week on its booking"]) expect(goes(contact, whose), `${contact}, ${whose}`).toEqual([false]);
      }
      const holds = ["a confirmed booking", "a live hold", "a confirmed booking of its own", "a contract on its proposal", "a deposit on its proposal", "a payment on its proposal",
        "a deposit on the event"];
      for (const held of holds) {
        expect(goes(held, "nobody else's"), held).toEqual([false]);
        expect(goes(held, "of a deal a deleted person led"), held).toEqual([false]);
        // Another live person's booking, contract and deposit are that person's, a booking made from this enquiry among them.
        expect(goes(held, "of a deal another live person leads", "its own link"), held).toEqual([true]);
      }
      expect(goes("a confirmed booking", "laid out from another live person's proposal", "its own link")).toEqual([true]);
      expect(goes("a contract on its proposal", "laid out from another live person's proposal", "its own link")).toEqual([false]);
      // Where only a record of somebody else's points at it too, a booking of its own, or its own deal, still keeps it.
      expect(goes("a confirmed booking", "pointed at by another live person's enquiry too", "its own link")).toEqual([true]);
      expect(goes("a confirmed booking of its own", "pointed at by another live person's enquiry too", "its own link")).toEqual([false]);
      expect(goes("a confirmed booking", "pointed at by another live person's enquiry too", "its deal")).toEqual([false]);
    }, 600_000);

    it("spends no night's look on one the step keeps, so the newer one behind them goes that night", async () => {
      const due = async (): Promise<number> => (await eraseLapsedPeople(f.db, { now, dryRun: true, limits: { people: 0, enquiries: 0 } })).deferred.enquiries;
      const dealFrom = (asked: string, at: Date = longAgo): Promise<string> => deal({ sourceEnquiryId: asked, at });
      const keeps: Readonly<Record<string, (asked: string) => Promise<unknown>>> = {
        "its deal's event is booked": async (asked) => event({ opportunityId: await dealFrom(asked) }),
        "a deposit was asked for on its deal's proposal": async (asked) => depositOn(await proposal({ opportunityId: await dealFrom(asked), madeAt: longAgo })),
        "a contract was prepared on its deal's proposal": async (asked) => contractOn(await proposal({ opportunityId: await dealFrom(asked), madeAt: longAgo })),
        "a payment was written down on its deal's proposal": async (asked) => paymentOn(await proposal({ opportunityId: await dealFrom(asked), madeAt: longAgo })),
        "its deal was worked on last week": (asked) => dealFrom(asked, lastWeek),
        "a remark was kept on its deal last week": async (asked) =>
          noted({ opportunityId: await dealFrom(asked) }, "TEST ONLY still deciding", { at: lastWeek, kind: "note" }),
        "its deal's proposal was sent last week": async (asked) => proposal({ opportunityId: await dealFrom(asked), madeAt: longAgo, sentAt: lastWeek }),
        "the client wrote on its deal's proposal last week": async (asked) =>
          comment(await proposal({ opportunityId: await dealFrom(asked), madeAt: longAgo }), { body: "TEST ONLY our menu", createdAt: lastWeek }),
        "another live person's deal made from it was worked on last week": async (asked) =>
          deal({ primaryContactId: (await someoneLive()).person, sourceEnquiryId: asked, at: lastWeek }),
        "a proposal on such a deal was sent last week": async (asked) => proposal({ madeAt: longAgo, sentAt: lastWeek,
          opportunityId: await deal({ primaryContactId: (await someoneLive()).person, sourceEnquiryId: asked, at: longAgo }) }),
        "somebody rang about it last week": (asked) => noted({ enquiryId: asked }, "TEST ONLY rang", { at: lastWeek, kind: "call" }),
      };
      // Full nights first: nothing that should go is left over from the cases above.
      expect((await eraseLapsedPeople(f.db, { ...night, limits: { people: 0, enquiries: 10_000, examined: 10_000 }, budgetMs: 600_000 })).failed).toBe(0);
      expect(await due()).toBe(0);
      const stay: string[] = [];
      for (const [why, keep] of Object.entries(keeps)) {
        const asked = await asks();
        expect(await due(), `before ${why}`).toBe(1);
        await keep(asked);
        expect(await due(), why).toBe(0);
        stay.push(asked);
      }
      // The night's one look goes to the newer enquiry, though every one of those is older.
      const newer = await asks(new Date("2026-02-20T12:00:00Z"));
      expect(await eraseLapsedPeople(f.db, { ...night, limits: { people: 0, examined: 1 } })).toMatchObject({ enquiries: 1, failed: 0, deferred: { enquiries: 0 } });
      expect(await count("enquiries WHERE id = $1", [newer])).toBe(0);
      expect(await count("enquiries WHERE id = ANY($1::uuid[])", [stay])).toBe(stay.length);
    }, 600_000);

    it("deletes one whose own booking stands in an event of another live person's deal, and leaves them the deal, the event and the booking", async () => {
      const { person } = await someoneLive();
      const asked = await asks();
      const theirDeal = await deal({ primaryContactId: person, sourceEnquiryId: asked, at: longAgo });
      const { eventId, bookingId } = await event({ opportunityId: theirDeal, enquiryId: asked });
      expect(await eraseLapsedPeople(f.db, { ...night, limits: { people: 0, examined: 1 } })).toMatchObject({ enquiries: 1, failed: 0, deferred: { enquiries: 0 } });
      expect(await count("enquiries WHERE id = $1", [asked])).toBe(0);
      expect(await count("opportunities WHERE id = $1", [theirDeal])).toBe(1);
      expect(await count("events WHERE id = $1", [eventId])).toBe(1);
      expect(await count("bookings WHERE id = $1 AND deleted_at IS NULL", [bookingId])).toBe(1);
    }, 120_000);
  });

  // T-1024. After the cases above, whose counts are exact.
  it("keeps callers who gave only a number for 24 months as it keeps everybody else, by the number", async () => {
    const now = new Date("2028-03-01T12:00:00Z");
    const lapsedAt = new Date(now.getTime() - 732 * 86_400_000);
    const freshAt = new Date(now.getTime() - 7 * 86_400_000);
    async function caller(name: string, phone: string, at: Date): Promise<string> {
      const person = await f.addPerson({ name, phones: [phone] });
      peopleIds.push(person);
      await f.pool.query("UPDATE contacts SET created_at = $2, updated_at = $2, last_contact_at = $2 WHERE id = $1", [person, at]);
      return person;
    }
    const rang = (phone: string, at: Date, contactId: string | null = null): Promise<string> =>
      enquiry({ email: null, phone, contactId, name: "TEST ONLY caller", createdAt: at });

    // Whoever is only found in touch once they are looked at, before any of the callers below.
    const { inTouch: lookedAt } = await eraseLapsedPeople(f.db, { now, dryRun: true });

    // Long out of touch: they go, with what came from their number alone.
    const lapsed = await caller("Lapsed Caller", "0141 496 0701", lapsedAt);
    const theirs = await rang("0141 496 0701", lapsedAt, lapsed);
    const theirsUnlinked = await rang("+44 (141) 496 0701", lapsedAt);
    // An old record that rang last week, though nobody linked the call: in touch.
    const inTouch = await caller("Caller In Touch", "0141 496 0702", lapsedAt);
    const lastWeek = await rang("0141 496 0702", freshAt);
    // One number, two people, one of them still a client: the old call may be theirs, and so may last
    // week's, which therefore says nothing of the one long out of touch.
    const leaving = await caller("Leaving Caller", "0141 496 0703", lapsedAt);
    await caller("Staying Caller", "0141 496 0703", freshAt);
    const either = await rang("0141 496 0703", lapsedAt);
    const eitherLastWeek = await rang("0141 496 0703", freshAt);
    // Calls from numbers nobody holds.
    const loneOld = await rang("0141 496 0704", lapsedAt);
    const loneNew = await rang("0141 496 0705", freshAt);

    const night = await eraseLapsedPeople(f.db, { now, startsOn: new Date("2028-03-01T00:00:00Z") });
    expect(night.failed).toBe(0);
    // The one who rang last week is never even looked at.
    expect(night.inTouch).toBe(lookedAt);
    expect(await count("contacts WHERE id = ANY($1::uuid[]) AND erased_at IS NOT NULL", [[lapsed, leaving]])).toBe(2);
    expect(await count("contacts WHERE id = $1 AND erased_at IS NULL", [inTouch])).toBe(1);
    expect(await count("enquiries WHERE id = ANY($1::uuid[])", [[theirs, theirsUnlinked, loneOld]])).toBe(0);
    expect(await count("enquiries WHERE id = ANY($1::uuid[])", [[lastWeek, either, eitherLastWeek, loneNew]])).toBe(4);
  });

  // Who on the client's side may see an event (services/event-participation.ts).
  // The rows stand on an event and name nobody of the People Book: they are
  // found by address and by account.
  describe("what let them in to an event's own page", () => {
    const accounts: string[] = [];
    const letters: string[] = [];
    // PostgreSQL looks for each account in every table that names one, which takes its time on a busy machine.
    afterAll(async () => {
      await f?.pool.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [accounts]);
      await f?.pool.query("DELETE FROM email_sends WHERE idempotency_key = ANY($1::text[])", [letters]);
    }, 60_000);

    const address = (name: string): string => `${name}-${randomUUID().slice(0, 8)}@example.test`;
    async function person(name: string, emails: readonly string[], at?: Date): Promise<string> {
      const id = await f.addPerson({ name, emails: [...emails] });
      peopleIds.push(id);
      leadEmails.push(...emails);
      if (at !== undefined) await f.pool.query("UPDATE contacts SET created_at = $2, updated_at = $2, last_contact_at = $2 WHERE id = $1", [id, at]);
      return id;
    }
    async function account(email: string): Promise<string> {
      const id = randomUUID();
      await f.db.insert(schema.users).values({ id, email, name: "TEST ONLY account", role: "client" });
      accounts.push(id);
      return id;
    }
    async function dinner(input: { readonly venueId?: string; readonly status?: string; readonly startsAt?: Date | null; readonly endsAt?: Date | null } = {}): Promise<string> {
      const id = randomUUID();
      await f.db.insert(schema.events).values({ id, venueId: input.venueId ?? f.venueId, name: "TEST ONLY dinner", status: input.status ?? "in_planning",
        startsAt: input.startsAt ?? null, endsAt: input.endsAt ?? null });
      return id;
    }
    async function letIn(eventId: string, email: string, input: { readonly venueId?: string; readonly name?: string; readonly userId?: string; readonly removedAt?: Date } = {}): Promise<string> {
      return only(await f.db.insert(schema.eventParticipants).values({ eventId, venueId: input.venueId ?? f.venueId, email, part: "client",
        name: input.name ?? null, userId: input.userId ?? null, takenUpAt: input.userId === undefined ? null : new Date(), removedAt: input.removedAt ?? null })
        .returning({ id: schema.eventParticipants.id }), "row").id;
    }
    /** What is kept of the letter that told whoever stands on this row. */
    async function letterTo(rowId: string, subject = "Your event at TEST ONLY hall: TEST ONLY dinner"): Promise<string> {
      const key = invitationKey(rowId);
      letters.push(key);
      await f.db.insert(schema.emailSends).values({ idempotencyKey: key, recipient: "written.to@example.test", subject, status: "sent", sentAt: new Date() });
      return key;
    }
    const lettersKept = async (keys: readonly string[]): Promise<Record<string, string>> =>
      Object.fromEntries((await f.db.select({ key: schema.emailSends.idempotencyKey, subject: schema.emailSends.subject }).from(schema.emailSends)
        .where(inArray(schema.emailSends.idempotencyKey, [...keys]))).map((row) => [row.key, row.subject]));
    const names = async (ids: readonly string[]): Promise<Record<string, string | null>> =>
      Object.fromEntries((await f.db.select({ id: schema.eventParticipants.id, name: schema.eventParticipants.name }).from(schema.eventParticipants)
        .where(inArray(schema.eventParticipants.id, [...ids]))).map((row) => [row.id, row.name]));

    it("goes with them by an address of theirs, by an enquiry's and by the account that took it up; on somebody else's row only their name goes", async () => {
      const [own, onEnquiry, signIn, shared, somebodys] = [address("elsa"), address("elsa.work"), address("elsa.old"), address("family"), address("somebody")];
      const elsa = await person("Elsa Letin", [own, shared]);
      const partner = await person("Rory Letin", [shared]);
      await f.keepApart(elsa, partner);
      const asked = await enquiry({ email: onEnquiry, contactId: elsa, name: "Elsa Letin" });
      const theirs = await dinner();
      const theirDeal = await deal({ primaryContactId: elsa, sourceEnquiryId: asked });
      await f.pool.query("UPDATE events SET opportunity_id = $1 WHERE id = $2", [theirDeal, theirs]);
      const [party, elsewhere] = [await dinner(), await dinner({ venueId: f.otherVenueId })];

      const goes = {
        byAddress: await letIn(party, own, { name: "Elsa Letin" }),
        byEnquiry: await letIn(party, onEnquiry),
        // Taken up under an address they had then; the account has their own address now.
        byAccount: await letIn(party, signIn, { userId: await account(own) }),
        takenOff: await letIn(party, own, { removedAt: new Date("2026-06-01T12:00:00Z") }),
        // Nobody knew this address for theirs: their name is on it, on their own event.
        byName: await letIn(theirs, address("elsa.other"), { name: "Elsa Letin" }),
      };
      const stays = {
        // A name on somebody else's row, and what is not theirs at all.
        named: await letIn(party, somebodys, { name: "for Elsa Letin" }),
        others: await letIn(party, address("morag"), { name: "Morag Reid" }),
        // An address that their partner holds too may be the partner's.
        shared: await letIn(party, shared, { name: "Rory Letin" }),
        elsewhere: await letIn(elsewhere, own, { venueId: f.otherVenueId, name: "Elsa Letin" }),
        // Let in to their event beside them.
        beside: await letIn(theirs, address("bea"), { name: "Bea Reid" }),
      };
      const aboutElsa = "Your event at TEST ONLY hall: Elsa Letin's dinner";
      const theirLetters = [await letterTo(goes.byAddress), await letterTo(goes.takenOff), await letterTo(goes.byName, aboutElsa)];
      const otherLetters = { others: await letterTo(stays.others), beside: await letterTo(stays.beside, aboutElsa), elsewhere: await letterTo(stays.elsewhere, aboutElsa) };
      const erased = await post(`/people/${elsa}/erase`, "admin");
      expect(erased.statusCode, erased.body).toBe(200);
      expect(erased.json<{ data: { counts: unknown } }>().data.counts).toMatchObject({ people: 1, eventPages: Object.keys(goes).length, reworded: 1, emailReceipts: theirLetters.length });
      expect(await names(Object.values(goes))).toEqual({});
      expect(await names(Object.values(stays))).toEqual({ [stays.named]: null, [stays.others]: "Morag Reid", [stays.shared]: "Rory Letin", [stays.elsewhere]: "Elsa Letin", [stays.beside]: "Bea Reid" });
      // A letter to them goes with their row; one to somebody else that names them in its subject stays without it, and what another venue wrote is that venue's.
      expect(await lettersKept([...theirLetters, ...Object.values(otherLetters)])).toEqual({
        [otherLetters.others]: "Your event at TEST ONLY hall: TEST ONLY dinner", [otherLetters.beside]: "", [otherLetters.elsewhere]: aboutElsa,
      });
    });

    it("stays with somebody the venue keeps for a booking, also when the night removes an old enquiry of theirs", async () => {
      const longAgo = new Date("2026-02-01T12:00:00Z");
      const email = address("kept");
      const kept = await person("Kay Kept", [email], longAgo);
      const event = await bookedEvent({ enquiryId: await enquiry({ email, contactId: kept, createdAt: longAgo }) });
      await f.pool.query("UPDATE bookings SET created_at = $2, updated_at = $2 WHERE event_id = $1", [event, longAgo]);
      const row = await letIn(event, email, { name: "Kay Kept", userId: await account(email) });
      // Under an address that stands on nothing but the old enquiry.
      const wroteFrom = address("kept.work");
      const second = await letIn(event, wroteFrom, { name: "Kay Kept" });
      const both = { [row]: "Kay Kept", [second]: "Kay Kept" };
      await refused(kept, "PERSON_HAS_BOOKING");
      expect(await names([row, second])).toEqual(both);

      // The event is over for 24 months and more, so nothing but the booking keeps them.
      await f.pool.query("UPDATE events SET starts_at = $2, ends_at = $2 WHERE id = $1", [event, longAgo]);
      const spare = await enquiry({ email: wroteFrom, contactId: kept, createdAt: longAgo });
      const night = await eraseLapsedPeople(f.db, { now: new Date("2028-03-01T12:00:00Z"), startsOn: new Date("2028-03-01T00:00:00Z") });
      expect(night.failed).toBe(0);
      expect(await count("enquiries WHERE id = $1", [spare])).toBe(0);
      expect(await names([row, second])).toEqual(both);
    }, 120_000);

    it("holds a person and a lone enquiry past the 24 months while the event is ahead, or was in them; the invitation alone holds nobody", async () => {
      const now = new Date("2028-03-01T12:00:00Z");
      const longAgo = new Date("2026-02-01T12:00:00Z");
      const [email, second, lone] = [address("still"), address("still.second"), address("still.lone")];
      const still = await person("Sam Still", [email], longAgo);
      await enquiry({ email: second, contactId: still, createdAt: longAgo });
      await enquiry({ email: lone, createdAt: longAgo });
      const signedIn = await account(email);
      const due = async () => (await eraseLapsedPeople(f.db, { now, dryRun: true, limits: { people: 0, enquiries: 0 } })).deferred;
      const last = async (): Promise<Date | null> => f.db.transaction(async (tx) => {
        const row = only(await tx.select().from(schema.contacts).where(sql`${schema.contacts.id} = ${still}::uuid`), "person");
        return lastInTouch(tx, await findPersonRecords(tx, row));
      });
      const quiet = await due();
      expect(await last()).toEqual(longAgo);

      const ahead = new Date("2028-05-20T17:00:00Z");
      const end = new Date("2028-05-20T23:00:00Z");
      const before = new Date("2026-01-10T17:00:00Z");
      const cases: readonly { readonly what: string; readonly event: Parameters<typeof dinner>[0]; readonly holds: Date | null; readonly removed?: boolean }[] = [
        { what: "an event ahead", event: { startsAt: ahead, endsAt: end }, holds: end },
        { what: "one with no end written", event: { startsAt: ahead }, holds: ahead },
        { what: "one of last month", event: { startsAt: new Date("2028-02-01T17:00:00Z") }, holds: new Date("2028-02-01T17:00:00Z") },
        { what: "one before the 24 months", event: { startsAt: before }, holds: null },
        { what: "one with no day", event: {}, holds: null },
        { what: "one that was cancelled", event: { startsAt: ahead, status: "cancelled" }, holds: null },
        { what: "one that was lost", event: { startsAt: ahead, status: "lost" }, holds: null },
        { what: "one they were taken off", event: { startsAt: ahead }, holds: null, removed: true },
      ];
      for (const { what, event, holds, removed } of cases) {
        const eventId = await dinner(event);
        // By the address on their record, by the one on their enquiry, by the account; and for an enquiry nobody holds.
        const ways: readonly [string, Parameters<typeof letIn>[2], "people" | "enquiries"][] = [
          [email, {}, "people"], [second, {}, "people"], [address("before"), { userId: signedIn }, "people"], [lone, {}, "enquiries"],
        ];
        for (const [index, [at, input, whose]] of ways.entries()) {
          const row = await letIn(eventId, at, { ...input, ...(removed === true ? { removedAt: longAgo } : {}) });
          const which = `${what}, way ${String(index)}`;
          expect(await due(), which).toEqual(holds === null ? quiet : { ...quiet, [whose]: quiet[whose] - 1 });
          if (whose === "people") expect(await last(), which).toEqual(holds ?? longAgo);
          await f.pool.query("DELETE FROM event_participants WHERE id = $1", [row]);
        }
        await f.pool.query("DELETE FROM events WHERE id = $1", [eventId]);
      }
    }, 240_000);

    // The night of 1 March 2028: what is over since before noon on 1 March 2026 has had its 24 months.
    const night = new Date("2028-03-01T12:00:00Z");
    const firstDay = new Date("2028-03-01T00:00:00Z");
    const [over, dayShort, longOver] = [new Date("2026-03-01T11:59:59Z"), new Date("2026-03-02T11:59:59Z"), new Date("2026-01-10T17:00:00Z")];
    const left = async (rows: Readonly<Record<string, string>>): Promise<string[]> => {
      const there = await names(Object.values(rows));
      return Object.entries(rows).filter(([, id]) => id in there).map(([what]) => what).sort();
    };
    const agedRow = (id: string, at: Date) => f.pool.query("UPDATE event_participants SET added_at = $2, taken_up_at = CASE WHEN taken_up_at IS NULL THEN NULL ELSE $2::timestamptz END WHERE id = $1", [id, at]);

    it("ends 24 months after the last day of the event where the venue has no record of them, taken up or not, taken off or not", async () => {
      const [ended, nextDay, stillGoing, dayOnly] = [await dinner({ startsAt: longOver, endsAt: over }), await dinner({ startsAt: longOver, endsAt: dayShort }),
        await dinner({ startsAt: longOver, endsAt: new Date("2028-05-01T12:00:00Z") }), await dinner({ startsAt: over })];
      const [cancelled, lost, deleted, elsewhere] = [await dinner({ startsAt: over, status: "cancelled" }), await dinner({ startsAt: over, status: "lost" }),
        await dinner({ startsAt: over }), await dinner({ startsAt: over, venueId: f.otherVenueId })];
      await f.pool.query("UPDATE events SET deleted_at = now() WHERE id = $1", [deleted]);
      // An event that never got a day: from the last time anybody changed it, or the row.
      const [noDay, noDayChanged] = [await dinner(), await dinner()];
      await f.pool.query("UPDATE events SET updated_at = $2 WHERE id = $1", [noDay, over]);
      await f.pool.query("UPDATE events SET updated_at = $2 WHERE id = $1", [noDayChanged, dayShort]);

      const signedIn = await account(address("came"));
      const goes = {
        neverTakenUp: await letIn(ended, address("never"), { name: "Nell Never" }),
        takenUp: await letIn(ended, address("came.then"), { name: "Cam Came", userId: signedIn }),
        takenOff: await letIn(ended, address("off"), { removedAt: longOver }),
        noEndWritten: await letIn(dayOnly, address("day")),
        cancelled: await letIn(cancelled, address("cancelled")), lost: await letIn(lost, address("lost")), deleted: await letIn(deleted, address("deleted")),
        elsewhere: await letIn(elsewhere, address("elsewhere"), { venueId: f.otherVenueId }),
        noDay: await letIn(noDay, address("no.day")),
      };
      const stays = {
        dayShort: await letIn(nextDay, address("short")), stillGoing: await letIn(stillGoing, address("going")),
        noDayRow: await letIn(noDay, address("no.day.row")), noDayEvent: await letIn(noDayChanged, address("no.day.event")),
        noDayTakenOff: await letIn(noDay, address("no.day.off"), { removedAt: dayShort }),
      };
      for (const id of [goes.noDay, stays.noDayEvent, stays.noDayTakenOff]) await agedRow(id, over);
      await agedRow(stays.noDayRow, dayShort);
      const all = { ...goes, ...stays };
      const everyRow = Object.keys(all).sort();
      const [goneLetter, keptLetter] = [await letterTo(goes.neverTakenUp), await letterTo(stays.dayShort)];

      // Said first, and nothing done; and nothing before the first day that the owner names.
      const said = await eraseLapsedPeople(f.db, { now: night, dryRun: true });
      expect(said).toMatchObject({ failed: 0, deferred: { eventPages: 0 } });
      expect(said.eventPages).toBeGreaterThanOrEqual(Object.keys(goes).length);
      expect(await eraseLapsedPeople(f.db, { now: night, startsOn: new Date("2028-03-02T00:00:00Z") })).toMatchObject({ off: true, eventPages: 0 });
      expect(await left(all)).toEqual(everyRow);

      // A night's limits, or its time, leave the rest for the next and say so; the longest over goes first.
      const oldest = await letIn(await dinner({ startsAt: new Date("2001-01-10T17:00:00Z") }), address("oldest"));
      const older = await letIn(await dinner({ startsAt: new Date("2001-01-11T17:00:00Z") }), address("older"));
      const first = await eraseLapsedPeople(f.db, { now: night, startsOn: firstDay, limits: { people: 0, enquiries: 0, eventPages: 1 } });
      expect(first).toMatchObject({ failed: 0, people: 0, enquiries: 0, eventPages: 1, looked: 1, outOfTime: false, deferred: { eventPages: said.eventPages + 1 } });
      expect(await left({ ...all, oldest, older })).toEqual([...everyRow, "older"].sort());
      // What a night may look at holds these rows too.
      expect(await eraseLapsedPeople(f.db, { now: night, startsOn: firstDay, limits: { people: 0, enquiries: 0, examined: 1 } }))
        .toMatchObject({ eventPages: 1, looked: 1, deferred: { eventPages: said.eventPages } });
      expect(await left({ ...all, oldest, older })).toEqual(everyRow);
      expect(await eraseLapsedPeople(f.db, { now: night, startsOn: firstDay, limits: { people: 0, enquiries: 0, examined: 0 } }))
        .toMatchObject({ eventPages: 0, looked: 0, deferred: { eventPages: said.eventPages } });
      expect(await eraseLapsedPeople(f.db, { now: night, startsOn: firstDay, budgetMs: 0 }))
        .toMatchObject({ eventPages: 0, looked: 0, outOfTime: true, deferred: { eventPages: said.eventPages } });
      expect(await left(all)).toEqual(everyRow);

      expect(await eraseLapsedPeople(f.db, { now: night, startsOn: firstDay })).toMatchObject({ failed: 0, eventPages: said.eventPages, deferred: { eventPages: 0 } });
      expect(await left(all)).toEqual(Object.keys(stays).sort());
      expect(Object.keys(await lettersKept([goneLetter, keptLetter]))).toEqual([keptLetter]);
      // The events stay, and so does the account of whoever took one up.
      expect(await count("events WHERE id = ANY($1::uuid[])", [[ended, dayOnly, cancelled, lost, deleted, noDay]])).toBe(6);
      expect(await count("users WHERE id = $1", [signedIn])).toBe(1);
      // The next night finds nothing more to take.
      expect(await eraseLapsedPeople(f.db, { now: night, startsOn: firstDay })).toMatchObject({ failed: 0, eventPages: 0, deferred: { eventPages: 0 } });
      expect(await left(all)).toEqual(Object.keys(stays).sort());
    }, 240_000);

    it("stays while the venue has a record of them that is still in touch, and goes once that is erased", async () => {
      const event = await dinner({ startsAt: longOver });
      const inTouch = new Date("2028-02-01T12:00:00Z");
      const [first, second, now_, asked, wrote, wroteFor, away, gone, former] = [address("first"), address("second"), address("now"), address("asked"), address("wrote"), address("wrote.for"), address("away"), address("gone"), address("former")];
      const inTheBook = await person("Una Book", [first, second], inTouch);
      await person("Ann Account", [now_], inTouch);
      await person("Nora Named", [address("nora")], inTouch);
      await enquiry({ email: asked, createdAt: inTouch });
      await enquiry({ email: wroteFor, guestEmail: wrote, createdAt: inTouch });
      // An address that stands on their record and on no list of theirs.
      const onlyOnRecord = address("record");
      await f.pool.query("DELETE FROM contact_points WHERE contact_id = $1", [await person("Rhona Record", [onlyOnRecord], inTouch)]);
      // Deleted from the Book, and not yet erased: an erasure still finds them.
      const deleted = await person("Dora Deleted", [former], inTouch);
      await f.pool.query("UPDATE contacts SET deleted_at = now() WHERE id = $1", [deleted]);
      const stays = {
        byAddress: await letIn(event, first), bySecondAddress: await letIn(event, second), byRecordAlone: await letIn(event, onlyOnRecord),
        byAccount: await letIn(event, address("then"), { userId: await account(now_) }),
        byName: await letIn(event, address("nora.other"), { name: "  nora   NAMED " }),
        byEnquiry: await letIn(event, asked), bySenderOfAnEnquiry: await letIn(event, wroteFor), byGuestOfAnEnquiry: await letIn(event, wrote),
        byDeletedPerson: await letIn(event, former),
      };
      // Another venue's record says nothing of this one, nor does that of somebody erased.
      await enquiry({ venueId: f.otherVenueId, email: away, createdAt: inTouch });
      const erased = await person("Erin Erased", [address("erin")], inTouch);
      expect((await post(`/people/${erased}/erase`, "admin")).statusCode).toBe(200);
      const goes = {
        otherVenue: await letIn(event, away), erasedPerson: await letIn(event, gone, { name: "Erin Erased" }),
        // The name that an erased record is given in place of its own is nobody's.
        nameOfTheErased: await letIn(event, address("gone.too"), { name: ERASED_NAME }),
      };

      const pass = await eraseLapsedPeople(f.db, { now: night, startsOn: firstDay });
      expect(pass).toMatchObject({ failed: 0, eventPages: Object.keys(goes).length, deferred: { eventPages: 0 } });
      expect(await left({ ...stays, ...goes })).toEqual(Object.keys(stays).sort());

      // With the person, not before: what was found by an address of theirs goes as they are erased.
      expect((await post(`/people/${inTheBook}/erase`, "admin")).statusCode).toBe(200);
      expect(await left(stays)).toEqual(Object.keys(stays).filter((what) => what !== "byAddress" && what !== "bySecondAddress").sort());
    }, 240_000);
  });
});
