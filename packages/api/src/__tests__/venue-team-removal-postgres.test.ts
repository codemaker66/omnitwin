import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { Client, Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LAYOUT_STYLES, canJoinLayoutLive, type VenueTeam } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import * as schema from "../db/schema.js";
import { clerkAccountDeleted, getUserByClerkId, type JwtUser } from "../middleware/auth.js";
import { notificationRoutes } from "../routes/event-plan-lifecycle.js";
import { publicEnquiryRoutes } from "../routes/public-enquiries.js";
import { venueTeamRoutes } from "../routes/venue-team.js";
import { loadClientEventSchedule } from "../services/client-event-schedule.js";
import { clientConversationSnapshot, sendClientMessageCore } from "../services/conversations.js";
import { insertBoundBookings } from "../services/event-binding.js";
import { createClientRequestCore } from "../services/requests.js";
import { loadRoomDay } from "../services/room-day.js";
import { proposeWindowCore } from "../services/window-proposals.js";
import { canAccessResource } from "../utils/query.js";
import { diaryAuthorityHolds } from "../ws/diary-live.js";
import { readCurrentSocketUser } from "../ws/socket-identity.js";
import { letInTo } from "./helpers/let-in.js";

// ---------------------------------------------------------------------------
// Removing someone from a venue's Team tab (T-802) offboards them the way
// deleting their Clerk account does (#499), on the migrated disposable
// platform database, through the real route (DELETE
// /venues/:venueId/team/members/:userId):
//   - the row becomes a customer with no venue, keeping its Clerk account,
//     email and platform role, so the person still signs in, as a customer;
//   - every layout and enquiry it owned at this venue loses its owner; what
//     it owns at another venue stays;
//   - what let it, or its address, in to an event of this venue as a client
//     ends, so no event here admits the person as a customer; at another
//     venue it stays;
//   - notices addressed to it about this venue stop reaching it;
//   - this venue's pending invitations for the email are revoked and the
//     row's memberships in this venue's workspaces removed; another venue's
//     stay, and so does a colleague's;
//   - one audit record lists every id taken;
//   - the person cannot be removed by themselves, from a venue they are not
//     on (the same 404 as nobody at all), as the venue's last administrator,
//     or while holding a platform role unless a platform administrator asks;
//   - two administrators removing each other at once leave one.
// Never reads DATABASE_URL or an env file.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
delete process.env["RESEND_API_KEY"];
const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || parsed.port !== "55477"
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search || parsed.hash) {
    throw new Error("Venue team removal tests require the explicit disposable platform database");
  }
}

const DAY = "2031-06-12";
const at = (hhmm: string): string => `${DAY}T${hhmm}:00.000Z`;

interface Response {
  readonly status: number;
  readonly body: unknown;
}

describe.skipIf(target === undefined)("removing someone from a venue's team", () => {
  /** The route's connections carry this name, so a test can see them wait on a lock. */
  const routeConnections = `venue_team_removal_${randomUUID()}`;
  let pool: Pool;
  let observer: Pool;
  let db: Database;
  let server: FastifyInstance;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    pool = new Pool({ connectionString: target, max: 6, application_name: routeConnections,
      options: "-c statement_timeout=15000 -c lock_timeout=12000" });
    observer = new Pool({ connectionString: target, max: 2, application_name: `${routeConnections}_observer` });
    expect((await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name)
      .toBe("venviewer_platform_test");
    db = drizzle(pool, { schema });
    server = Fastify();
    await server.register(venueTeamRoutes, { db, prefix: "/venues/:venueId/team" });
    await server.register(notificationRoutes, { db, prefix: "/notifications" });
    await server.ready();
  }, 60_000);

  afterAll(async () => {
    await server?.close();
    await observer?.end();
    await pool?.end();
  });

  async function person(venueId: string | null, role: string, platformRole: JwtUser["platformRole"] = "none") {
    const id = randomUUID(), clerkId = `user_${randomUUID()}`, email = `${id}@removal.invalid`;
    await db.insert(schema.users).values({ id, clerkId, venueId, name: `TEST ONLY ${role}`, email, role, platformRole });
    const actor: JwtUser = { id, email, name: `TEST ONLY ${role}`, role, platformRole, venueId };
    return { id, clerkId, email, actor };
  }

  /** A venue with a room, its administrator, an event and the event's confirmed booking. */
  async function venueWithEvent() {
    const venueId = randomUUID(), roomId = randomUUID(), eventId = randomUUID(), bookingId = randomUUID();
    await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY removal venue", slug: venueId,
      address: "Disposable fixture", timezone: "Europe/London" });
    await db.insert(schema.spaces).values({ id: roomId, venueId, name: "Room", slug: "room", widthM: "20", lengthM: "20",
      heightM: "4", floorPlanOutline: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }] });
    const admin = await person(venueId, "admin");
    await db.insert(schema.events).values({ id: eventId, venueId, name: "TEST ONLY dinner", eventType: "dinner",
      createdBy: admin.id, guestCount: 80 });
    await insertBoundBookings(db, [{ id: bookingId, venueId, spaceId: roomId, kind: "ink", status: "active",
      title: "TEST ONLY dinner", createdBy: admin.id, eventId,
      startsAt: new Date(at("18:00")), endsAt: new Date(at("23:00")) }]);
    return { venueId, roomId, eventId, bookingId, admin };
  }

  /** A layout this person made in the venue's room, linked to the venue's event when asked. */
  async function layout(venue: { venueId: string; roomId: string; eventId: string }, ownerId: string, linked = true): Promise<string> {
    const id = randomUUID();
    await db.insert(schema.configurations).values({ id, venueId: venue.venueId, spaceId: venue.roomId, userId: ownerId,
      name: "TEST ONLY layout", layoutStyle: LAYOUT_STYLES[0] });
    if (linked) {
      await db.insert(schema.eventConfigurationLinks).values({ id: randomUUID(), eventId: venue.eventId, configurationId: id,
        linkType: "source_configuration" });
    }
    return id;
  }

  /** An enquiry this person made from their layout (POST /enquiries), naming a customer. */
  async function enquiryFrom(venue: { venueId: string; roomId: string }, layoutId: string, ownerId: string): Promise<string> {
    const [enquiry] = await db.insert(schema.enquiries).values({ venueId: venue.venueId, spaceId: venue.roomId,
      configurationId: layoutId, userId: ownerId, name: "TEST ONLY customer", email: `customer-${randomUUID()}@removal.invalid`,
      state: "submitted" }).returning({ id: schema.enquiries.id });
    if (enquiry === undefined) throw new Error("The enquiry was not written");
    return enquiry.id;
  }

  async function workspaceAt(venueId: string): Promise<string> {
    const [organisation] = await db.insert(schema.organisations).values({ name: `TEST ONLY removal ${randomUUID()}` })
      .returning({ id: schema.organisations.id });
    if (organisation === undefined) throw new Error("The organisation was not written");
    const [workspace] = await db.insert(schema.workspaces).values({ organisationId: organisation.id, primaryVenueId: venueId,
      name: "TEST ONLY removal workspace", status: "active" }).returning({ id: schema.workspaces.id });
    if (workspace === undefined) throw new Error("The workspace was not written");
    return workspace.id;
  }

  async function membership(values: typeof schema.workspaceMemberships.$inferInsert): Promise<string> {
    const [row] = await db.insert(schema.workspaceMemberships).values(values).returning({ id: schema.workspaceMemberships.id });
    if (row === undefined) throw new Error("The membership was not written");
    return row.id;
  }

  async function pendingInvitation(email: string, venueId: string, role: string): Promise<string> {
    const [row] = await db.insert(schema.userInvitations).values({ email, role, venueId, status: "pending",
      expiresAt: new Date(Date.now() + 7 * 86_400_000) }).returning({ id: schema.userInvitations.id });
    if (row === undefined) throw new Error("The invitation was not written");
    return row.id;
  }

  function as(actor: JwtUser): { authorization: string } {
    return { authorization: `Bearer ${JSON.stringify(actor)}` };
  }

  async function remove(actor: JwtUser | null, venueId: string, userId: string): Promise<Response> {
    const response = await server.inject({ method: "DELETE", url: `/venues/${venueId}/team/members/${userId}`,
      ...(actor === null ? {} : { headers: as(actor) }) });
    return { status: response.statusCode, body: response.body === "" ? null : response.json<unknown>() };
  }

  async function team(actor: JwtUser, venueId: string): Promise<VenueTeam> {
    const response = await server.inject({ method: "GET", url: `/venues/${venueId}/team`, headers: as(actor) });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<{ data: VenueTeam }>().data;
  }

  async function access(userId: string) {
    const [row] = await db.select({ clerkId: schema.users.clerkId, email: schema.users.email, role: schema.users.role,
      venueId: schema.users.venueId, platformRole: schema.users.platformRole }).from(schema.users).where(eq(schema.users.id, userId));
    return row;
  }

  async function layoutOwners(ids: readonly string[]) {
    const rows = await db.select({ id: schema.configurations.id, userId: schema.configurations.userId })
      .from(schema.configurations).where(inArray(schema.configurations.id, [...ids]));
    return Object.fromEntries(rows.map((row) => [row.id, row.userId]));
  }

  /** Whether each of these still lets somebody in to an event. */
  async function lettingIn(ids: readonly string[]) {
    const rows = await db.select({ id: schema.eventParticipants.id, removedAt: schema.eventParticipants.removedAt })
      .from(schema.eventParticipants).where(inArray(schema.eventParticipants.id, [...ids]));
    return Object.fromEntries(rows.map((row) => [row.id, row.removedAt === null]));
  }

  async function enquiryOwner(enquiryId: string): Promise<string | null | undefined> {
    const [row] = await db.select({ userId: schema.enquiries.userId }).from(schema.enquiries).where(eq(schema.enquiries.id, enquiryId));
    return row?.userId;
  }

  async function invitationStatuses(ids: readonly string[]) {
    const rows = await db.select({ id: schema.userInvitations.id, status: schema.userInvitations.status })
      .from(schema.userInvitations).where(inArray(schema.userInvitations.id, [...ids]));
    return Object.fromEntries(rows.map((row) => [row.id, row.status]));
  }

  async function membershipStatuses(ids: readonly string[]) {
    const rows = await db.select({ id: schema.workspaceMemberships.id, status: schema.workspaceMemberships.status })
      .from(schema.workspaceMemberships).where(inArray(schema.workspaceMemberships.id, [...ids]));
    return Object.fromEntries(rows.map((row) => [row.id, row.status]));
  }

  async function removalRecords(userId: string) {
    return db.select({ actorUserId: schema.generalAuditLog.actorUserId, action: schema.generalAuditLog.action,
      targetType: schema.generalAuditLog.targetType, summary: schema.generalAuditLog.summary, metadata: schema.generalAuditLog.metadata })
      .from(schema.generalAuditLog)
      .where(and(eq(schema.generalAuditLog.targetId, userId), eq(schema.generalAuditLog.action, "venue_team.member_removed")));
  }

  async function adminsAt(venueId: string): Promise<string[]> {
    const rows = await db.select({ id: schema.users.id }).from(schema.users)
      .where(and(eq(schema.users.venueId, venueId), eq(schema.users.role, "admin")));
    return rows.map((row) => row.id);
  }

  /** How many of the route's connections are waiting on a lock now. */
  async function waitingOnLocks(): Promise<number> {
    return (await observer.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'",
      [routeConnections])).rows[0]?.n ?? 0;
  }

  async function until(done: () => Promise<boolean>, what: string, waitMs = 10_000): Promise<void> {
    const started = Date.now();
    while (!(await done())) {
      if (Date.now() - started > waitMs) throw new Error(`Timed out waiting for ${what}`);
      await new Promise((resolve) => { setTimeout(resolve, 25); });
    }
  }

  it("takes a member off the team, this venue's layouts and enquiries to the venue, and this venue's grants with them", async () => {
    const venue = await venueWithEvent();
    const elsewhere = await venueWithEvent();
    const leaving = await person(venue.venueId, "staff");
    const colleague = await person(venue.venueId, "staff");
    const layoutId = await layout(venue, leaving.id);
    // Their own plan at another venue, as that venue's customer: let in to its event, a layout for it, and an enquiry from it.
    const elsewhereLayoutId = await layout(elsewhere, leaving.id);
    const letInElsewhere = await letInTo(db, elsewhere.eventId, leaving.id);
    // Before they joined this team they were a customer here too: let in to one event, and by address to another.
    const letInHere = await letInTo(db, venue.eventId, leaving.id);
    const secondEventId = randomUUID();
    await db.insert(schema.events).values({ id: secondEventId, venueId: venue.venueId, name: "TEST ONLY second dinner", createdBy: venue.admin.id });
    const [notTakenUp] = await db.insert(schema.eventParticipants).values({ eventId: secondEventId, venueId: venue.venueId,
      email: leaving.email, part: "client", addedBy: venue.admin.id }).returning({ id: schema.eventParticipants.id });
    if (notTakenUp === undefined) throw new Error("The invitation to the second event was not written");
    const colleaguesPlace = await letInTo(db, venue.eventId, colleague.id);
    const elsewhereEnquiryId = await enquiryFrom(elsewhere, elsewhereLayoutId, leaving.id);
    const enquiryId = await enquiryFrom(venue, layoutId, leaving.id);
    const colleagueLayoutId = await layout(venue, colleague.id, false);
    const colleagueEnquiryId = await enquiryFrom(venue, colleagueLayoutId, colleague.id);
    // The office has written to the customer in the event's client-facing thread.
    expect(await sendClientMessageCore(db, venue.admin.actor, venue.eventId,
      { body: "TEST ONLY the office writes to the customer", idempotencyKey: randomUUID() })).not.toHaveProperty("ok", false);
    const first = await workspaceAt(venue.venueId), second = await workspaceAt(venue.venueId);
    const active = await membership({ workspaceId: first, userId: leaving.id, email: leaving.email,
      role: "staff", venueRole: "staff", status: "active" });
    const neverConnected = await membership({ workspaceId: second, userId: null, email: leaving.email,
      role: "staff", venueRole: "staff", status: "invited" });
    const colleagues = await membership({ workspaceId: first, userId: colleague.id, email: colleague.email,
      role: "staff", venueRole: "staff", status: "active" });
    // An upgrade the venue sent them and they have not taken up, and someone else's invitation.
    const upgrade = await pendingInvitation(leaving.email, venue.venueId, "admin");
    const someoneElses = await pendingInvitation(`other-${randomUUID()}@removal.invalid`, venue.venueId, "staff");

    const removed = await remove(venue.admin.actor, venue.venueId, leaving.id);
    expect(removed, JSON.stringify(removed.body)).toEqual({ status: 204, body: null });

    // A customer with no venue, still on the same Clerk account and email, platform role as it was.
    expect(await access(leaving.id)).toEqual({ clerkId: leaving.clerkId, email: leaving.email, role: "client",
      venueId: null, platformRole: "none" });
    expect(await access(colleague.id)).toEqual({ clerkId: colleague.clerkId, email: colleague.email, role: "staff",
      venueId: venue.venueId, platformRole: "none" });
    // Off the Team list, with their invitation gone and the other one still waiting.
    const list = await team(venue.admin.actor, venue.venueId);
    expect(list.members.map((member) => member.id).sort()).toEqual([venue.admin.id, colleague.id].sort());
    expect(list.invitations.map((invitation) => invitation.id)).toEqual([someoneElses]);
    expect(await invitationStatuses([upgrade, someoneElses])).toEqual({ [upgrade]: "revoked", [someoneElses]: "pending" });
    expect(await membershipStatuses([active, neverConnected, colleagues]))
      .toEqual({ [active]: "removed", [neverConnected]: "removed", [colleagues]: "active" });

    // This venue's layout and enquiry belong to the venue now; the colleague's stay the colleague's, and
    // what they own at the other venue stays theirs: a removal from one team changes nothing elsewhere.
    expect(await layoutOwners([layoutId, elsewhereLayoutId, colleagueLayoutId]))
      .toEqual({ [layoutId]: null, [elsewhereLayoutId]: leaving.id, [colleagueLayoutId]: colleague.id });
    expect(await enquiryOwner(enquiryId)).toBeNull();
    expect(await enquiryOwner(elsewhereEnquiryId)).toBe(leaving.id);
    expect(await enquiryOwner(colleagueEnquiryId)).toBe(colleague.id);

    // What let them in to this venue's events has ended, taken up or not; at the other venue it stands, and so does a colleague's.
    expect(await lettingIn([letInHere, notTakenUp.id, letInElsewhere, colleaguesPlace]))
      .toEqual({ [letInHere]: false, [notTakenUp.id]: false, [letInElsewhere]: true, [colleaguesPlace]: true });

    // The same Clerk account signs in as a customer with no venue, and is refused this venue's event they were let in to.
    const back = await getUserByClerkId(db, leaving.clerkId, leaving.email);
    expect(back).toMatchObject({ id: leaving.id, role: "client", venueId: null, platformRole: "none" });
    if (back === null) throw new Error("The removed person was refused a sign-in");
    // The client schedule, the client-facing threads, the room's day, a HOLD window proposal and a request.
    expect(await loadClientEventSchedule(db, back.id, venue.eventId)).toBeNull();
    expect(await clientConversationSnapshot(db, back, venue.eventId, 0)).toMatchObject({ ok: false, status: 403 });
    expect(await loadRoomDay(db, back, venue.eventId, { spaceId: venue.roomId, day: DAY })).toMatchObject({ ok: false, status: 403 });
    expect(await proposeWindowCore(db, back, venue.eventId, { spaceId: venue.roomId, startsAt: at("10:00"), endsAt: at("12:00"),
      idempotencyKey: randomUUID() })).toMatchObject({ ok: false, status: 403 });
    expect(await createClientRequestCore(db, back, venue.eventId, { bookingId: venue.bookingId, kind: "access", urgency: "routine",
      idempotencyKey: randomUUID() })).toMatchObject({ ok: false, status: 403 });
    // At the other venue they are still that venue's customer: their schedule, threads and room's day open as before.
    expect((await loadClientEventSchedule(db, back.id, elsewhere.eventId))?.layouts.map((linked) => linked.id)).toEqual([elsewhereLayoutId]);
    expect(await clientConversationSnapshot(db, back, elsewhere.eventId, 0)).not.toHaveProperty("ok", false);
    expect(await loadRoomDay(db, back, elsewhere.eventId, { spaceId: elsewhere.roomId, day: DAY })).not.toHaveProperty("ok", false);
    // Still linked, and still the venue floor's to open; the enquiry opens to the venue, not to them.
    expect((await loadClientEventSchedule(db, venue.admin.id, venue.eventId))?.layouts.map((linked) => linked.id)).toEqual([layoutId]);
    expect(canAccessResource(back, null, venue.venueId)).toBe(false);
    expect(canAccessResource(venue.admin.actor, null, venue.venueId)).toBe(true);

    // An open socket: the Diary's re-check (each command, and every heartbeat) and the live room's no longer admit them.
    const current = await readCurrentSocketUser(db, { userId: leaving.id, clerkId: leaving.clerkId });
    expect(current).toEqual({ role: "client", venueId: null, platformRole: "none" });
    expect(diaryAuthorityHolds(current, venue.venueId, { role: "staff", platformRole: "none" })).toBe(false);
    if (current === null) throw new Error("The removed person's row no longer answers for their socket");
    expect(canJoinLayoutLive({ userId: leaving.id, ...current }, { ownerUserId: null, venueId: venue.venueId })).toBe(false);

    // One record, by the remover, naming every id taken; no deleted-account record, so the account can sign in.
    const records = await removalRecords(leaving.id);
    expect(records).toHaveLength(1);
    const [record] = records;
    expect(record).toMatchObject({ actorUserId: venue.admin.id, action: "venue_team.member_removed", targetType: "user",
      summary: `Removed ${leaving.email} (staff) from the venue's team` });
    expect(record?.metadata).toEqual({ venueId: venue.venueId, role: "staff",
      layoutIds: [layoutId], enquiryIds: [enquiryId],
      membershipIds: expect.arrayContaining([active, neverConnected]), invitationIds: [upgrade],
      participantIds: expect.arrayContaining([letInHere, notTakenUp.id]) });
    expect(record?.metadata?.["membershipIds"]).toHaveLength(2);
    expect(record?.metadata?.["participantIds"]).toHaveLength(2);
    expect(await clerkAccountDeleted(db, leaving.clerkId)).toBe(false);
  });

  it("signs the removed person in as a customer on the same Clerk account, and a new invitation brings a role back", async () => {
    const venue = await venueWithEvent();
    const manager = await person(venue.venueId, "manager");
    const workspaceId = await workspaceAt(venue.venueId);
    const joined = await membership({ workspaceId, userId: manager.id, email: manager.email,
      role: "manager", venueRole: "manager", status: "active" });

    expect((await remove(venue.admin.actor, venue.venueId, manager.id)).status).toBe(204);
    expect(await getUserByClerkId(db, manager.clerkId, manager.email))
      .toMatchObject({ id: manager.id, role: "client", venueId: null, platformRole: "none" });
    expect(await membershipStatuses([joined])).toEqual({ [joined]: "removed" });

    // The Team tab invites them back; their next request with the same account takes the role it names.
    const again = await server.inject({ method: "POST", url: `/venues/${venue.venueId}/team/invitations`,
      headers: as(venue.admin.actor), payload: { email: manager.email, role: "hallkeeper" } });
    expect(again.statusCode, again.body).toBe(201);
    expect(await getUserByClerkId(db, manager.clerkId, manager.email))
      .toMatchObject({ id: manager.id, role: "hallkeeper", venueId: venue.venueId, platformRole: "none" });
    expect(await membershipStatuses([joined])).toEqual({ [joined]: "active" });
    expect((await team(venue.admin.actor, venue.venueId)).members.find((member) => member.id === manager.id)?.role).toBe("hallkeeper");
  });

  it("keeps to this venue: another venue's invitations and memberships stay", async () => {
    const venue = await venueWithEvent();
    const elsewhere = await venueWithEvent();
    const leaving = await person(venue.venueId, "sales");
    const here = await workspaceAt(venue.venueId);
    const there = await workspaceAt(elsewhere.venueId);
    const hereActive = await membership({ workspaceId: here, userId: leaving.id, email: leaving.email,
      role: "sales", venueRole: "sales", status: "active" });
    const thereActive = await membership({ workspaceId: there, userId: leaving.id, email: leaving.email,
      role: "sales", venueRole: "sales", status: "active" });
    const thereNeverConnected = await membership({ workspaceId: await workspaceAt(elsewhere.venueId), userId: null,
      email: leaving.email, role: "staff", venueRole: "staff", status: "invited" });
    // An email holds one pending invitation at most (user_invitations_pending_email_unique); this
    // one is the other venue's. The first case shows this venue's revoked.
    const thereInvitation = await pendingInvitation(leaving.email, elsewhere.venueId, "staff");

    expect((await remove(venue.admin.actor, venue.venueId, leaving.id)).status).toBe(204);

    expect(await membershipStatuses([hereActive, thereActive, thereNeverConnected]))
      .toEqual({ [hereActive]: "removed", [thereActive]: "active", [thereNeverConnected]: "invited" });
    expect(await invitationStatuses([thereInvitation])).toEqual({ [thereInvitation]: "pending" });
    expect((await removalRecords(leaving.id))[0]?.metadata)
      .toMatchObject({ membershipIds: [hereActive], invitationIds: [] });
  });

  it("stops a removed member's new-enquiry emails, and a colleague still gets them", async () => {
    const venue = await venueWithEvent();
    const leaving = await person(venue.venueId, "sales");
    const colleague = await person(venue.venueId, "sales");
    // The public form takes enquiries for the listed venues; this venue's slug is its id.
    const listed = process.env["TWIN_PUBLIC_VENUE_SLUGS"];
    process.env["TWIN_PUBLIC_VENUE_SLUGS"] = venue.venueId;
    const intake = Fastify();
    try {
      await intake.register(publicEnquiryRoutes, { db, prefix: "/public" });
      await intake.ready();
      /** Whether this enquiry's notification was written for this person: keyed (enquiry, recipient). */
      const emailed = async (enquiryId: string, userId: string): Promise<boolean> => (await db.select({ id: schema.emailSends.id })
        .from(schema.emailSends).where(eq(schema.emailSends.idempotencyKey, `enquiry-new:${enquiryId}:${userId}`))).length > 0;
      const enquire = async (): Promise<string> => {
        const res = await intake.inject({ method: "POST", url: "/public/enquiries", payload: { venueSlug: venue.venueId,
          email: `guest-${randomUUID()}@removal.invalid`, name: "TEST ONLY guest", eventType: "Dinner", eventDate: DAY,
          guestCount: 80 } });
        expect(res.statusCode).toBe(201);
        return (JSON.parse(res.body) as { data: { enquiryId: string } }).data.enquiryId;
      };

      // While on the team the person is emailed like the colleague.
      const before = await enquire();
      await until(async () => await emailed(before, colleague.id) && await emailed(before, leaving.id), "both emails");

      expect((await remove(venue.admin.actor, venue.venueId, leaving.id)).status).toBe(204);

      // The recipients are read (venue and role) before any email is queued, so once the colleague's is
      // written the person's would have been too; a further second gives a slow write every chance.
      const after = await enquire();
      await until(() => emailed(after, colleague.id), "the colleague's email");
      await new Promise((resolve) => { setTimeout(resolve, 1000); });
      expect(await emailed(after, leaving.id)).toBe(false);
    } finally {
      await intake.close();
      if (listed === undefined) delete process.env["TWIN_PUBLIC_VENUE_SLUGS"];
      else process.env["TWIN_PUBLIC_VENUE_SLUGS"] = listed;
    }
  });

  it("stops notices addressed to the removed person about the venue, and nobody else's", async () => {
    const venue = await venueWithEvent();
    const leaving = await person(venue.venueId, "staff");
    const colleague = await person(venue.venueId, "staff");
    const platformAdmin = await person(null, "admin", "admin");
    const notice = async (values: Partial<typeof schema.eventPlanNotifications.$inferInsert>): Promise<string> => {
      const [row] = await db.insert(schema.eventPlanNotifications).values({ eventId: null, venueId: venue.venueId,
        audienceRole: "staff", recipientUserId: null, title: "TEST ONLY hold moved", body: "TEST ONLY", severity: "attention",
        ...values }).returning({ id: schema.eventPlanNotifications.id });
      if (row === undefined) throw new Error("The notice was not written");
      return row.id;
    };
    // As hold promotion, the rota and an escalated request write them: no event, the venue, addressed to one person.
    const theirs = await notice({ recipientUserId: leaving.id });
    const colleagues = await notice({ recipientUserId: colleague.id });
    // Addressed to them with no venue, and a notice for the venue's administrators: neither changes.
    const unvenued = await notice({ venueId: null, recipientUserId: leaving.id });
    const forAdministrators = await notice({ audienceRole: "admin" });
    const listed = async (actor: JwtUser): Promise<string[]> => {
      const response = await server.inject({ method: "GET", url: "/notifications?status=all&limit=100", headers: as(actor) });
      expect(response.statusCode, response.body).toBe(200);
      return response.json<{ data: { id: string }[] }>().data.map((row) => row.id);
    };
    const unread = async (actor: JwtUser): Promise<number> => {
      const response = await server.inject({ method: "GET", url: "/notifications/unread-count", headers: as(actor) });
      expect(response.statusCode, response.body).toBe(200);
      return response.json<{ data: { unread: number } }>().data.unread;
    };
    expect((await listed(leaving.actor)).sort()).toEqual([theirs, unvenued].sort());

    expect((await remove(venue.admin.actor, venue.venueId, leaving.id)).status).toBe(204);

    // Signed in again on the same account, as the customer they now are.
    const back = await getUserByClerkId(db, leaving.clerkId, leaving.email);
    if (back === null) throw new Error("The removed person was refused a sign-in");
    expect(await listed(back)).toEqual([unvenued]);
    expect(await unread(back)).toBe(1);
    const read = await server.inject({ method: "PATCH", url: `/notifications/${theirs}/read`, headers: as(back) });
    expect(read.statusCode).toBe(404);
    // A colleague still at the venue reads theirs; the venue's administrator and a platform administrator keep theirs.
    expect(await listed(colleague.actor)).toEqual([colleagues]);
    expect((await server.inject({ method: "PATCH", url: `/notifications/${colleagues}/read`, headers: as(colleague.actor) })).statusCode)
      .toBe(200);
    expect(await listed(venue.admin.actor)).toEqual([forAdministrators]);
    expect(await listed(platformAdmin.actor)).toContain(forAdministrators);

    // Someone who belongs to another venue now holds a notice addressed to them about this one (sent while they
    // were here): a reader with a venue reads it only while that venue is the notice's.
    const elsewhere = await venueWithEvent();
    const movedOn = await person(elsewhere.venueId, "staff");
    const leftBehind = await notice({ recipientUserId: movedOn.id });
    expect(await listed(movedOn.actor)).toEqual([]);
    expect(await unread(movedOn.actor)).toBe(0);
    expect((await server.inject({ method: "PATCH", url: `/notifications/${leftBehind}/read`, headers: as(movedOn.actor) })).statusCode)
      .toBe(404);
  });

  it("refuses an administrator removing themselves, even with another administrator beside them", async () => {
    const venue = await venueWithEvent();
    await person(venue.venueId, "admin");

    const own = await remove(venue.admin.actor, venue.venueId, venue.admin.id);
    expect(own).toMatchObject({ status: 409, body: { code: "CANNOT_REMOVE_SELF" } });
    expect(await access(venue.admin.id)).toMatchObject({ role: "admin", venueId: venue.venueId });
    expect(await removalRecords(venue.admin.id)).toEqual([]);
  });

  it("answers the same 404 for anyone not on this venue's team, wherever else they are", async () => {
    const venue = await venueWithEvent();
    const elsewhere = await venueWithEvent();
    const otherVenuesStaff = await person(elsewhere.venueId, "staff");
    const otherVenuesOperator = await person(elsewhere.venueId, "staff", "operator");
    const customerHere = await person(venue.venueId, "client");
    const alreadyRemoved = await person(venue.venueId, "hallkeeper");
    expect((await remove(venue.admin.actor, venue.venueId, alreadyRemoved.id)).status).toBe(204);

    const answers: Response[] = [];
    for (const userId of [randomUUID(), otherVenuesStaff.id, otherVenuesOperator.id, customerHere.id, alreadyRemoved.id]) {
      answers.push(await remove(venue.admin.actor, venue.venueId, userId));
    }
    const [nobody] = answers;
    expect(nobody).toMatchObject({ status: 404, body: { code: "NOT_FOUND" } });
    for (const answer of answers) expect(answer).toEqual(nobody);
    expect(await access(otherVenuesStaff.id)).toMatchObject({ role: "staff", venueId: elsewhere.venueId });
    expect(await access(customerHere.id)).toMatchObject({ role: "client", venueId: venue.venueId });
  });

  it("never removes the venue's last administrator", async () => {
    const venue = await venueWithEvent();
    const platformAdmin = await person(null, "admin", "admin");

    const last = await remove(platformAdmin.actor, venue.venueId, venue.admin.id);
    expect(last).toMatchObject({ status: 409, body: { code: "LAST_ADMIN" } });
    expect(await access(venue.admin.id)).toMatchObject({ role: "admin", venueId: venue.venueId });

    // With a second administrator beside them, they can go.
    const second = await person(venue.venueId, "admin");
    expect((await remove(platformAdmin.actor, venue.venueId, venue.admin.id)).status).toBe(204);
    expect(await adminsAt(venue.venueId)).toEqual([second.id]);
  });

  it("leaves someone with a platform role to a platform administrator, and keeps that role", async () => {
    const venue = await venueWithEvent();
    const operator = await person(venue.venueId, "staff", "operator");
    const platformAdmin = await person(null, "admin", "admin");

    const byVenueAdmin = await remove(venue.admin.actor, venue.venueId, operator.id);
    expect(byVenueAdmin).toMatchObject({ status: 403, body: { code: "PLATFORM_ROLE_HOLDER" } });
    expect(await access(operator.id)).toMatchObject({ role: "staff", venueId: venue.venueId, platformRole: "operator" });

    expect((await remove(platformAdmin.actor, venue.venueId, operator.id)).status).toBe(204);
    expect(await access(operator.id)).toEqual({ clerkId: operator.clerkId, email: operator.email, role: "client",
      venueId: null, platformRole: "operator" });
    expect((await removalRecords(operator.id))[0]?.actorUserId).toBe(platformAdmin.id);
  });

  it("lets only the venue's administrators remove, judged again from the database, and keeps venues apart", async () => {
    const venue = await venueWithEvent();
    const elsewhere = await venueWithEvent();
    const staff = await person(venue.venueId, "staff");
    const manager = await person(venue.venueId, "manager");

    expect(await remove(manager.actor, venue.venueId, staff.id)).toMatchObject({ status: 403, body: { code: "FORBIDDEN" } });
    // Another venue's administrator: refused this venue, and told their own venue has nobody by that id.
    expect(await remove(elsewhere.admin.actor, venue.venueId, staff.id)).toMatchObject({ status: 403, body: { code: "FORBIDDEN" } });
    expect(await remove(elsewhere.admin.actor, elsewhere.venueId, staff.id)).toMatchObject({ status: 404, body: { code: "NOT_FOUND" } });
    expect((await remove(null, venue.venueId, staff.id)).status).toBe(401);
    expect(await remove(venue.admin.actor, venue.venueId, "not-a-person")).toMatchObject({ status: 400, body: { code: "VALIDATION_ERROR" } });

    // An administrator demoted since their sign-in is judged by the row, not the session's role.
    const demoted = await person(venue.venueId, "admin");
    await db.update(schema.users).set({ role: "staff" }).where(eq(schema.users.id, demoted.id));
    expect(await remove(demoted.actor, venue.venueId, staff.id)).toMatchObject({ status: 403, body: { code: "FORBIDDEN" } });

    expect(await access(staff.id)).toMatchObject({ role: "staff", venueId: venue.venueId });
    expect(await removalRecords(staff.id)).toEqual([]);
  });

  /**
   * Runs two removals at once, each held after its checks by a lock on a layout its target owns, and
   * lets them go only once both are waiting inside the database: without the venue's lock both have
   * made their checks on what the other has not committed; with it, one waits at a held layout and
   * the other on the venue's lock, before its checks.
   */
  async function atOnce(layoutIds: readonly string[], removals: () => Promise<Response>[]): Promise<Response[]> {
    const blocker = new Client({ connectionString: target, application_name: `${routeConnections}_blocker` });
    await blocker.connect();
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT id FROM configurations WHERE id = ANY($1::uuid[]) FOR UPDATE", [[...layoutIds]]);
      const running = Promise.all(removals());
      await until(async () => await waitingOnLocks() === 2, "both removals to wait on a lock");
      await blocker.query("COMMIT");
      return await running;
    } finally {
      await blocker.end();
    }
  }

  it("two administrators removing each other at once leave the venue one administrator", async () => {
    const venue = await venueWithEvent();
    const second = await person(venue.venueId, "admin");
    const firstLayout = await layout(venue, venue.admin.id, false);
    const secondLayout = await layout(venue, second.id, false);

    const results = await atOnce([firstLayout, secondLayout], () => [
      remove(venue.admin.actor, venue.venueId, second.id),
      remove(second.actor, venue.venueId, venue.admin.id),
    ]);

    expect(results.map((result) => result.status).sort()).toEqual([204, 403]);
    const winner = results[0]?.status === 204 ? venue.admin : second;
    const loser = winner === second ? venue.admin : second;
    // The second removal waited, then found its remover no longer the venue's administrator.
    expect(results.find((result) => result.status === 403)?.body).toMatchObject({ code: "FORBIDDEN" });
    expect(await adminsAt(venue.venueId)).toEqual([winner.id]);
    expect(await access(loser.id)).toMatchObject({ role: "client", venueId: null });
    expect(await removalRecords(loser.id)).toHaveLength(1);
    expect(await removalRecords(winner.id)).toEqual([]);
  });

  it("lets the person's own layout save finish while they are being removed, and then removes them", async () => {
    const venue = await venueWithEvent();
    const leaving = await person(venue.venueId, "staff");
    const layoutId = await layout(venue, leaving.id, false);
    // As the HTTP batch save does it (placed-objects.ts): the layout first (its revision), then the revision's
    // row under the person's id, whose foreign key to users needs FOR KEY SHARE on the person's row.
    const saver = new Client({ connectionString: target, application_name: `${routeConnections}_saver`,
      options: "-c lock_timeout=10000" });
    await saver.connect();
    let removal: Promise<Response> | undefined;
    try {
      await saver.query("BEGIN");
      await saver.query("UPDATE configurations SET revision = revision + 1 WHERE id = $1", [layoutId]);
      removal = remove(venue.admin.actor, venue.venueId, leaving.id);
      // The removal holds the person's row and waits on the layout the save holds.
      await until(async () => await waitingOnLocks() === 1, "the removal to wait on the layout");
      await saver.query(`INSERT INTO configuration_layout_revisions (configuration_id, revision, source, actor_user_id, payload)
        VALUES ($1, 100000, 'authenticated_batch', $2, '{}'::jsonb)`, [layoutId, leaving.id]);
      await saver.query("COMMIT");
    } finally {
      await saver.end();
    }

    expect(await removal).toEqual({ status: 204, body: null });
    const [saved] = await db.select({ actor: schema.configurationLayoutRevisions.actorUserId }).from(schema.configurationLayoutRevisions)
      .where(and(eq(schema.configurationLayoutRevisions.configurationId, layoutId), eq(schema.configurationLayoutRevisions.revision, 100000)));
    expect(saved).toEqual({ actor: leaving.id });
    expect(await layoutOwners([layoutId])).toEqual({ [layoutId]: null });
  });

  it("an administrator removed while removing the other leaves the venue one administrator", async () => {
    // A platform administrator removes one administrator as that administrator removes the other.
    const venue = await venueWithEvent();
    const second = await person(venue.venueId, "admin");
    const platformAdmin = await person(null, "admin", "admin");
    const firstLayout = await layout(venue, venue.admin.id, false);
    const secondLayout = await layout(venue, second.id, false);

    const [byAdministrator, byPlatform] = await atOnce([firstLayout, secondLayout], () => [
      remove(venue.admin.actor, venue.venueId, second.id),
      remove(platformAdmin.actor, venue.venueId, venue.admin.id),
    ]);

    // Whichever went first stands; the other found its remover gone, or the last administrator protected.
    const outcomes = [byAdministrator?.status, byPlatform?.status];
    expect(outcomes.filter((status) => status === 204)).toHaveLength(1);
    if (byAdministrator?.status === 204) {
      expect(byPlatform).toMatchObject({ status: 409, body: { code: "LAST_ADMIN" } });
      expect(await adminsAt(venue.venueId)).toEqual([venue.admin.id]);
    } else {
      expect(byAdministrator).toMatchObject({ status: 403, body: { code: "FORBIDDEN" } });
      expect(await adminsAt(venue.venueId)).toEqual([second.id]);
    }
  });
});
