import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LAYOUT_STYLES } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import * as schema from "../db/schema.js";
import { getUserByClerkId, type JwtUser } from "../middleware/auth.js";
import { publicEnquiryRoutes } from "../routes/public-enquiries.js";
import { databasePersistence, processClerkWebhookEvent } from "../routes/webhooks.js";
import { loadClientEventSchedule } from "../services/client-event-schedule.js";
import { clientConversationSnapshot, sendClientMessageCore } from "../services/conversations.js";
import { insertBoundBookings } from "../services/event-binding.js";
import { createClientRequestCore } from "../services/requests.js";
import { loadRoomDay } from "../services/room-day.js";
import { proposeWindowCore } from "../services/window-proposals.js";
import { cancelVenueInvitation, OnboardingConflict, prepareWorkspaceInvitation } from "../services/workspace-invitations.js";
import { canAccessResource } from "../utils/query.js";
import { letIn, takeUpInvitations } from "../services/event-participation.js";
import { letInTo } from "./helpers/let-in.js";

// ---------------------------------------------------------------------------
// Clerk's user.deleted webhook offboards the person (T-672's follow-up), on
// the migrated disposable platform database. The row is unlinked and keeps a
// customer's access only; what it held at a venue or on the platform goes, and
// nothing left behind gives it back to a new Clerk account with the same
// verified email:
//   - the layouts a venue or platform role made stop being the person's, and
//     so do the enquiries it made, with the customer details typed into them;
//   - what let the account, or its address, in to an event ends, so no event
//     admits the returning customer until the venue lets them in again;
//   - the person is off the venue's team and its new-enquiry emails;
//   - the email's pending invitations are revoked and its invited memberships
//     removed, so none is accepted by the returning account;
//   - only this person's memberships change.
// The deletion record lists every id taken, so the person can be given their
// work back deliberately. Never reads DATABASE_URL or an env file.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || parsed.port !== "55477"
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search || parsed.hash) {
    throw new Error("Clerk offboarding tests require the explicit disposable platform database");
  }
}

const DAY = "2031-05-10";
const at = (hhmm: string): string => `${DAY}T${hhmm}:00.000Z`;

describe.skipIf(target === undefined)("deleting a Clerk account offboards its person", () => {
  let pool: Pool;
  let db: Database;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    pool = new Pool({ connectionString: target, max: 4, application_name: `clerk_offboarding_${randomUUID()}`,
      options: "-c statement_timeout=15000 -c lock_timeout=12000" });
    expect((await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name)
      .toBe("venviewer_platform_test");
    db = drizzle(pool, { schema });
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
  });

  async function person(venueId: string | null, role: string, platformRole = "none") {
    const id = randomUUID(), clerkId = `user_${randomUUID()}`, email = `${id}@offboarding.invalid`;
    await db.insert(schema.users).values({ id, clerkId, venueId, name: `TEST ONLY ${role}`, email, role, platformRole });
    const actor: JwtUser = { id, email, name: `TEST ONLY ${role}`, role, platformRole: "none", venueId };
    return { id, clerkId, email, actor };
  }

  /** A venue with a room, its administrator, an event and the event's confirmed booking. */
  async function venueWithEvent() {
    const venueId = randomUUID(), roomId = randomUUID(), eventId = randomUUID(), bookingId = randomUUID();
    await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY offboarding venue", slug: venueId,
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

  /** A layout this person made in the venue's room, linked to the venue's event. */
  async function linkedLayout(venue: { venueId: string; roomId: string; eventId: string }, ownerId: string): Promise<string> {
    const id = randomUUID();
    await db.insert(schema.configurations).values({ id, venueId: venue.venueId, spaceId: venue.roomId, userId: ownerId,
      name: "TEST ONLY layout", layoutStyle: LAYOUT_STYLES[0] });
    await db.insert(schema.eventConfigurationLinks).values({ id: randomUUID(), eventId: venue.eventId, configurationId: id,
      linkType: "source_configuration" });
    return id;
  }

  /** An enquiry this person made from their layout (POST /enquiries), naming a customer. */
  async function enquiryFrom(venue: { venueId: string; roomId: string }, layoutId: string, ownerId: string): Promise<string> {
    const [enquiry] = await db.insert(schema.enquiries).values({ venueId: venue.venueId, spaceId: venue.roomId,
      configurationId: layoutId, userId: ownerId, name: "TEST ONLY customer", email: `customer-${randomUUID()}@offboarding.invalid`,
      state: "submitted" }).returning({ id: schema.enquiries.id });
    if (enquiry === undefined) throw new Error("The enquiry was not written");
    return enquiry.id;
  }

  async function enquiryOwner(enquiryId: string): Promise<string | null | undefined> {
    const [row] = await db.select({ userId: schema.enquiries.userId }).from(schema.enquiries).where(eq(schema.enquiries.id, enquiryId));
    return row?.userId;
  }

  async function workspaceAt(venueId: string): Promise<string> {
    const [organisation] = await db.insert(schema.organisations).values({ name: `TEST ONLY offboarding ${randomUUID()}` })
      .returning({ id: schema.organisations.id });
    if (organisation === undefined) throw new Error("The organisation was not written");
    const [workspace] = await db.insert(schema.workspaces).values({ organisationId: organisation.id, primaryVenueId: venueId,
      name: "TEST ONLY offboarding workspace", status: "active" }).returning({ id: schema.workspaces.id });
    if (workspace === undefined) throw new Error("The workspace was not written");
    return workspace.id;
  }

  async function deleteAccount(clerkId: string): Promise<void> {
    await processClerkWebhookEvent({ type: "user.deleted", data: { id: clerkId } }, databasePersistence(db));
  }

  /** The person signs up again: a new Clerk account with the same verified email. */
  async function returning(email: string): Promise<JwtUser> {
    const user = await getUserByClerkId(db, `user_${randomUUID()}`, email);
    if (user === null) throw new Error("The returning account was refused a sign-in");
    return user;
  }

  async function deletionRecord(clerkId: string) {
    const records = await db.select({ summary: schema.generalAuditLog.summary, metadata: schema.generalAuditLog.metadata })
      .from(schema.generalAuditLog).where(eq(schema.generalAuditLog.targetId, clerkId));
    expect(records).toHaveLength(1);
    return records[0];
  }

  async function access(userId: string) {
    const [row] = await db.select({ clerkId: schema.users.clerkId, role: schema.users.role, venueId: schema.users.venueId,
      platformRole: schema.users.platformRole }).from(schema.users).where(eq(schema.users.id, userId));
    return row;
  }

  async function membershipStatuses(ids: readonly string[]) {
    const rows = await db.select({ id: schema.workspaceMemberships.id, status: schema.workspaceMemberships.status })
      .from(schema.workspaceMemberships).where(inArray(schema.workspaceMemberships.id, [...ids]));
    return Object.fromEntries(rows.map((row) => [row.id, row.status]));
  }

  it("the allergy notes the account remembered end with it, and nobody else's do", async () => {
    const venue = await venueWithEvent();
    const { venueId: secondVenueId } = await venueWithEvent();
    const leaving = await person(null, "client");
    const staying = await person(null, "client");
    const consent = { consentWording: "TEST ONLY consent", consentedAt: new Date(at("09:00")) };
    const earlier = new Date(at("10:00"));
    await db.insert(schema.rememberedDietaryNotes).values([
      { userId: leaving.id, venueId: venue.venueId, note: "TEST ONLY: one coeliac at the top table", ...consent },
      { userId: leaving.id, venueId: secondVenueId, note: "TEST ONLY: no nuts", ...consent },
      { userId: leaving.id, venueId: secondVenueId, note: null, removedAt: earlier, removedBy: "client", ...consent },
      { userId: staying.id, venueId: venue.venueId, note: "TEST ONLY: two vegans", ...consent },
    ]);

    await deleteAccount(leaving.clerkId);

    const kept = async (userId: string) => db.select({ venueId: schema.rememberedDietaryNotes.venueId, note: schema.rememberedDietaryNotes.note,
      removedBy: schema.rememberedDietaryNotes.removedBy, removedAt: schema.rememberedDietaryNotes.removedAt,
      consentWording: schema.rememberedDietaryNotes.consentWording })
      .from(schema.rememberedDietaryNotes).where(eq(schema.rememberedDietaryNotes.userId, userId));
    const left = await kept(leaving.id);
    // The words are gone; that consent was given, and when it ended, stays on the record.
    expect(left.map((row) => [row.note, row.removedBy, row.consentWording])).toEqual(expect.arrayContaining([
      [null, "retention", consent.consentWording], [null, "retention", consent.consentWording], [null, "client", consent.consentWording]]));
    expect(left).toHaveLength(3);
    expect(left.find((row) => row.removedBy === "client")?.removedAt).toEqual(earlier);
    expect(left.every((row) => row.removedAt !== null)).toBe(true);
    expect((await kept(staying.id)).map((row) => row.note)).toEqual(["TEST ONLY: two vegans"]);
  });

  it("the deleted account's person leaves the venue, and only a new invitation brings a venue role back", async () => {
    const venue = await venueWithEvent();
    const manager = await person(venue.venueId, "manager", "operator");
    const workspaceId = await workspaceAt(venue.venueId);
    const [membership] = await db.insert(schema.workspaceMemberships).values({ workspaceId, userId: manager.id, email: manager.email,
      role: "manager", venueRole: "manager", status: "active" }).returning({ id: schema.workspaceMemberships.id });
    if (membership === undefined) throw new Error("The membership was not written");

    await deleteAccount(manager.clerkId);

    // Off the venue's team and its emails (both read role and venue), and out of the workspace.
    expect(await access(manager.id)).toEqual({ clerkId: null, role: "client", venueId: null, platformRole: "none" });
    expect(await membershipStatuses([membership.id])).toEqual({ [membership.id]: "removed" });
    // The record says what was taken away, for whoever brings the person back.
    expect((await deletionRecord(manager.clerkId))?.metadata).toEqual({ userId: manager.id, role: "manager", venueId: venue.venueId,
      platformRole: "operator", layoutIds: [], enquiryIds: [], membershipIds: [membership.id], invitationIds: [], participantIds: [] });

    // A new Clerk account with the same verified email signs in with no venue.
    const returningClerkId = `user_${randomUUID()}`;
    expect(await getUserByClerkId(db, returningClerkId, manager.email))
      .toMatchObject({ id: manager.id, role: "client", venueId: null, platformRole: "none" });

    // A new invitation from the venue brings the role it names back, on that account.
    await db.insert(schema.userInvitations).values({ email: manager.email, role: "staff", venueId: venue.venueId, status: "pending",
      expiresAt: new Date(Date.now() + 86_400_000) });
    expect(await getUserByClerkId(db, returningClerkId, manager.email))
      .toMatchObject({ id: manager.id, role: "staff", venueId: venue.venueId, platformRole: "none" });
  });

  it("a deleted member of staff gets no more new-enquiry emails, and a colleague still does", async () => {
    const venue = await venueWithEvent();
    const leaving = await person(venue.venueId, "sales");
    const colleague = await person(venue.venueId, "sales");
    // The public form takes enquiries for the listed venues; this venue's slug is its id.
    const listed = process.env["TWIN_PUBLIC_VENUE_SLUGS"];
    process.env["TWIN_PUBLIC_VENUE_SLUGS"] = venue.venueId;
    const server = Fastify();
    try {
      await server.register(publicEnquiryRoutes, { db, prefix: "/public" });
      await server.ready();
      /** Whether this enquiry's notification was written for this person: keyed (enquiry, recipient). */
      const emailed = async (enquiryId: string, userId: string): Promise<boolean> => (await db.select({ id: schema.emailSends.id })
        .from(schema.emailSends).where(eq(schema.emailSends.idempotencyKey, `enquiry-new:${enquiryId}:${userId}`))).length > 0;
      const until = async (done: () => Promise<boolean>): Promise<void> => {
        for (let wait = 0; wait < 100 && !(await done()); wait += 1) await new Promise((resolve) => { setTimeout(resolve, 50); });
      };
      const enquire = async (): Promise<string> => {
        const res = await server.inject({ method: "POST", url: "/public/enquiries", payload: { venueSlug: venue.venueId,
          email: `guest-${randomUUID()}@offboarding.invalid`, name: "TEST ONLY guest", eventType: "Dinner", eventDate: DAY,
          guestCount: 80 } });
        expect(res.statusCode).toBe(201);
        return (JSON.parse(res.body) as { data: { enquiryId: string } }).data.enquiryId;
      };

      // While on the team the person is emailed like the colleague: the wait below sees both.
      const before = await enquire();
      await until(async () => await emailed(before, colleague.id) && await emailed(before, leaving.id));
      expect([await emailed(before, colleague.id), await emailed(before, leaving.id)]).toEqual([true, true]);

      await deleteAccount(leaving.clerkId);

      // The recipients are read (venue and role) before any email is queued, so once the colleague's is
      // written the person's would have been too; a further second gives a slow write every chance.
      const after = await enquire();
      await until(() => emailed(after, colleague.id));
      expect(await emailed(after, colleague.id)).toBe(true);
      await new Promise((resolve) => { setTimeout(resolve, 1000); });
      expect(await emailed(after, leaving.id)).toBe(false);
    } finally {
      await server.close();
      if (listed === undefined) delete process.env["TWIN_PUBLIC_VENUE_SLUGS"];
      else process.env["TWIN_PUBLIC_VENUE_SLUGS"] = listed;
    }
  });

  it("a returning account is refused every event the old one was let in to, and the venues keep a staff role's layouts", async () => {
    const venue = await venueWithEvent();
    const elsewhere = await venueWithEvent();
    const staff = await person(venue.venueId, "staff");
    const layoutId = await linkedLayout(venue, staff.id);
    // One made at another venue for its event.
    const elsewhereLayoutId = await linkedLayout(elsewhere, staff.id);
    // Let in to both events as a customer once, and by address to a third that they never opened.
    const letInHere = await letInTo(db, venue.eventId, staff.id);
    const letInElsewhere = await letInTo(db, elsewhere.eventId, staff.id);
    const third = await venueWithEvent();
    const [notTakenUp] = await db.insert(schema.eventParticipants).values({ eventId: third.eventId, venueId: third.venueId,
      email: staff.email, part: "client", addedBy: third.admin.id }).returning({ id: schema.eventParticipants.id });
    if (notTakenUp === undefined) throw new Error("The invitation was not written");
    // And an enquiry made from the venue layout, with a customer's details typed in.
    const enquiryId = await enquiryFrom(venue, layoutId, staff.id);
    // The office has written to the customer in the event's client-facing thread.
    expect(await sendClientMessageCore(db, venue.admin.actor, venue.eventId,
      { body: "TEST ONLY the office writes to the customer", idempotencyKey: randomUUID() })).not.toHaveProperty("ok", false);

    await deleteAccount(staff.clerkId);
    const back = await returning(staff.email);
    expect(back).toMatchObject({ id: staff.id, role: "client", venueId: null, platformRole: "none" });
    // An old invitation is nothing to take up again.
    expect(await takeUpInvitations(db, back.id)).toBe(0);

    for (const where of [venue, elsewhere, third]) {
      // The client schedule, the client-facing threads, the room's day, a HOLD window proposal and a request.
      expect(await loadClientEventSchedule(db, back.id, where.eventId)).toBeNull();
      expect(await clientConversationSnapshot(db, back, where.eventId, 0)).toMatchObject({ ok: false, status: 403 });
      expect(await loadRoomDay(db, back, where.eventId, { spaceId: where.roomId, day: DAY })).toMatchObject({ ok: false, status: 403 });
      expect(await proposeWindowCore(db, back, where.eventId, { spaceId: where.roomId, startsAt: at("10:00"), endsAt: at("12:00"),
        idempotencyKey: randomUUID() })).toMatchObject({ ok: false, status: 403 });
      expect(await createClientRequestCore(db, back, where.eventId, { bookingId: where.bookingId, kind: "access", urgency: "routine",
        idempotencyKey: randomUUID() })).toMatchObject({ ok: false, status: 403 });
    }

    // The layouts belong to their venues now: owned by nobody, still linked, still the venue floor's to open.
    const owners = await db.select({ userId: schema.configurations.userId }).from(schema.configurations)
      .where(inArray(schema.configurations.id, [layoutId, elsewhereLayoutId]));
    expect(owners).toEqual([{ userId: null }, { userId: null }]);
    expect((await loadClientEventSchedule(db, venue.admin.id, venue.eventId))?.layouts.map((layout) => layout.id)).toEqual([layoutId]);
    // What let the person in to either event ended with the account, taken up or not.
    const rows = await db.select({ id: schema.eventParticipants.id, removedAt: schema.eventParticipants.removedAt })
      .from(schema.eventParticipants).where(eq(schema.eventParticipants.email, staff.email));
    expect(rows.map((row) => row.id).sort()).toEqual([letInHere, letInElsewhere, notTakenUp.id].sort());
    expect(rows.every((row) => row.removedAt !== null)).toBe(true);
    // So is the enquiry. The owner check its routes make (canWorkEnquiry, the upload check) refuses the returning
    // customer on the row's owner and admits the venue; those routes are not driven here.
    const owner = await enquiryOwner(enquiryId);
    expect(owner).toBeNull();
    expect(canAccessResource(back, owner ?? null, venue.venueId)).toBe(false);
    expect(canAccessResource(venue.admin.actor, owner ?? null, venue.venueId)).toBe(true);
    // The record names them, so a re-invited person can be given their work back deliberately.
    const metadata = (await deletionRecord(staff.clerkId))?.metadata;
    expect(metadata).toMatchObject({ userId: staff.id, role: "staff", venueId: venue.venueId, platformRole: "none",
      enquiryIds: [enquiryId], membershipIds: [], invitationIds: [] });
    expect(metadata?.["layoutIds"]).toEqual(expect.arrayContaining([layoutId, elsewhereLayoutId]));
    expect(metadata?.["layoutIds"]).toHaveLength(2);
    expect(metadata?.["participantIds"]).toEqual(expect.arrayContaining([letInHere, letInElsewhere, notTakenUp.id]));
    expect(metadata?.["participantIds"]).toHaveLength(3);
  });

  it("a customer who deletes their account keeps their own layouts and enquiries, and is let in to the event again only by the venue", async () => {
    const venue = await venueWithEvent();
    const client = await person(null, "client");
    const layoutId = await linkedLayout(venue, client.id);
    const enquiryId = await enquiryFrom(venue, layoutId, client.id);
    const letInAs = await letInTo(db, venue.eventId, client.id);
    expect((await loadClientEventSchedule(db, client.id, venue.eventId))?.layouts.map((layout) => layout.id)).toEqual([layoutId]);

    await deleteAccount(client.clerkId);
    const back = await returning(client.email);

    expect(back).toMatchObject({ id: client.id, role: "client", venueId: null });
    const plan = await db.select({ userId: schema.configurations.userId }).from(schema.configurations).where(eq(schema.configurations.id, layoutId));
    expect(plan).toEqual([{ userId: client.id }]);
    expect(await loadClientEventSchedule(db, back.id, venue.eventId)).toBeNull();
    // The venue lets the address in once more; the new account takes it up, and the plan is there as it was.
    const again = await letIn(db, venue.admin.actor, venue.eventId, { email: client.email, name: null, part: "client" });
    expect(again).toMatchObject({ ok: true, created: true });
    expect(await takeUpInvitations(db, back.id)).toBe(1);
    expect((await loadClientEventSchedule(db, back.id, venue.eventId))?.layouts.map((layout) => layout.id)).toEqual([layoutId]);
    const record = await deletionRecord(client.clerkId);
    expect(await enquiryOwner(enquiryId)).toBe(client.id);
    expect(record?.metadata).toMatchObject({ layoutIds: [], enquiryIds: [], membershipIds: [], invitationIds: [], participantIds: [letInAs] });
    expect(record?.summary).toBe("Clerk deleted this account; its user was unlinked, lost the access this record lists, and cannot be linked to it again.");
  });

  it("an invitation pending at the deletion is revoked, and a new account with the same email cannot accept it", async () => {
    const venue = await venueWithEvent();
    const staff = await person(venue.venueId, "staff");
    const workspaceId = await workspaceAt(venue.venueId);
    await db.insert(schema.workspaceMemberships).values({ workspaceId, userId: staff.id, email: staff.email,
      role: "staff", venueRole: "staff", status: "active" });
    // The venue sends its staff member an upgrade to administrator through the Team tab.
    const upgrade = await db.transaction((tx) => prepareWorkspaceInvitation(tx, workspaceId, venue.venueId, venue.admin.id,
      { email: staff.email, workspaceRole: "admin", venueRole: "admin" }));
    expect(upgrade).toMatchObject({ status: "invited", venueRole: "admin", userId: staff.id });
    const invitationId = upgrade.invitationId;
    if (invitationId === null) throw new Error("The upgrade carries no invitation");
    // And another workspace invited the same email; that membership never connected.
    const otherWorkspaceId = await workspaceAt(venue.venueId);
    const [unconnected] = await db.insert(schema.workspaceMemberships).values({ workspaceId: otherWorkspaceId, userId: null,
      email: staff.email, role: "staff", venueRole: "staff", status: "invited" }).returning({ id: schema.workspaceMemberships.id });
    if (unconnected === undefined) throw new Error("The membership was not written");

    await deleteAccount(staff.clerkId);

    // The new account is a customer with no venue, not the venue's administrator.
    expect(await returning(staff.email)).toMatchObject({ id: staff.id, role: "client", venueId: null, platformRole: "none" });
    const [invitation] = await db.select({ status: schema.userInvitations.status, acceptedBy: schema.userInvitations.acceptedBy })
      .from(schema.userInvitations).where(eq(schema.userInvitations.id, invitationId));
    expect(invitation).toEqual({ status: "revoked", acceptedBy: null });
    expect(await membershipStatuses([upgrade.id, unconnected.id])).toEqual({ [upgrade.id]: "removed", [unconnected.id]: "removed" });
    // Cancelling the leftover invitation cannot put the person back in the workspace.
    await expect(db.transaction((tx) => cancelVenueInvitation(tx, venue.venueId, invitationId)))
      .rejects.toSatisfy((error: unknown) => error instanceof OnboardingConflict && error.code === "INVITATION_NOT_PENDING");
    expect(await membershipStatuses([upgrade.id])).toEqual({ [upgrade.id]: "removed" });
    const metadata = (await deletionRecord(staff.clerkId))?.metadata;
    expect(metadata).toMatchObject({ invitationIds: [invitationId] });
    expect(metadata?.["membershipIds"]).toEqual(expect.arrayContaining([upgrade.id, unconnected.id]));
    expect(metadata?.["membershipIds"]).toHaveLength(2);
  });

  it("a deleted platform administrator loses platform administration, and returns as a customer", async () => {
    // As bootstrap-platform-admin makes one: the administrator role, no venue, platform administrator.
    const platformAdmin = await person(null, "admin", "admin");

    await deleteAccount(platformAdmin.clerkId);

    expect(await access(platformAdmin.id)).toEqual({ clerkId: null, role: "client", venueId: null, platformRole: "none" });
    expect(await returning(platformAdmin.email)).toMatchObject({ id: platformAdmin.id, role: "client", platformRole: "none" });
    expect((await deletionRecord(platformAdmin.clerkId))?.metadata).toMatchObject({ role: "admin", platformRole: "admin" });
  });

  it("changes only the deleted person's memberships and rows, whatever email a membership was made under", async () => {
    const venue = await venueWithEvent();
    const leaving = await person(venue.venueId, "staff");
    const colleague = await person(venue.venueId, "staff");
    const colleagueLayoutId = await linkedLayout(venue, colleague.id);
    const colleagueEnquiryId = await enquiryFrom(venue, colleagueLayoutId, colleague.id);
    const first = await workspaceAt(venue.venueId), second = await workspaceAt(venue.venueId);
    const insert = async (values: typeof schema.workspaceMemberships.$inferInsert) => {
      const [row] = await db.insert(schema.workspaceMemberships).values(values).returning({ id: schema.workspaceMemberships.id });
      if (row === undefined) throw new Error("The membership was not written");
      return row.id;
    };
    // Joined under an earlier address: profile sync has since rewritten the account's email.
    const underOldAddress = await insert({ workspaceId: first, userId: leaving.id, email: `old-${leaving.email}`,
      role: "staff", venueRole: "staff", status: "active" });
    const suspended = await insert({ workspaceId: second, userId: leaving.id, email: leaving.email,
      role: "staff", venueRole: "staff", status: "suspended" });
    const colleagues = await insert({ workspaceId: first, userId: colleague.id, email: colleague.email,
      role: "staff", venueRole: "staff", status: "active" });
    const colleaguesInvitation = await insert({ workspaceId: second, userId: null, email: colleague.email,
      role: "staff", venueRole: "staff", status: "invited" });
    // The colleague's invited membership under the address the leaving person now holds: it is the
    // colleague's (their user id), so the email branch, which takes only memberships no user connected, leaves it.
    const colleaguesUnderLeavingAddress = await insert({ workspaceId: await workspaceAt(venue.venueId), userId: colleague.id,
      email: leaving.email, role: "admin", venueRole: "admin", status: "invited" });

    await deleteAccount(leaving.clerkId);

    expect(await membershipStatuses([underOldAddress, suspended, colleagues, colleaguesInvitation, colleaguesUnderLeavingAddress]))
      .toEqual({ [underOldAddress]: "removed", [suspended]: "suspended", [colleagues]: "active", [colleaguesInvitation]: "invited",
        [colleaguesUnderLeavingAddress]: "invited" });
    expect(await access(colleague.id)).toEqual({ clerkId: colleague.clerkId, role: "staff", venueId: venue.venueId, platformRole: "none" });
    const [layout] = await db.select({ userId: schema.configurations.userId }).from(schema.configurations)
      .where(eq(schema.configurations.id, colleagueLayoutId));
    expect(layout?.userId).toBe(colleague.id);
    expect(await enquiryOwner(colleagueEnquiryId)).toBe(colleague.id);
    expect((await deletionRecord(leaving.clerkId))?.metadata).toMatchObject({ enquiryIds: [], membershipIds: [underOldAddress] });
  });
});
