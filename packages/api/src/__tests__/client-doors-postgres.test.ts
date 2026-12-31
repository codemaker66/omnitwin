import { randomUUID } from "node:crypto";
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from "fastify";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ClientHomeSchema, EventMissionBaselineSchema, LAYOUT_STYLES, TakenUpSchema, eventMissionBaselineHash } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import * as schema from "../db/schema.js";
import { validateEnv } from "../env.js";
import { requireEventAccessTestDatabaseUrl } from "../scripts/run-event-access-postgres-tests.js";
import { extractRoutes } from "../test-support/route-tree.js";
import { letInTo, takenOff } from "./helpers/let-in.js";

// ---------------------------------------------------------------------------
// Every door that says anything about an event, and what each makes of the one
// rule (services/event-participation.ts): somebody on the client's side is
// told of the events they are let in to, and of no other, and a refusal never
// says whether there is such an event.
//
// The whole API as production puts it together (buildServer), on a migrated
// database: three events at two venues, each with its room, its booking, a
// part of the day, a plan, a conversation, a request and the office's own
// papers, all carrying the event's mark. Eight people ask at every door for
// every one of them, and for one that is not there.
//
// The doors are held against the server's own route table. A new route that
// speaks of an event, or a new corner of the API, turns this red until it has
// a line here; and every GET route there is, listed or not, is asked with the
// others' ids and must answer without their mark.
//
// Letting in, taking up and taking off are event-participation-postgres.
// Never reads DATABASE_URL or an env file.
// ---------------------------------------------------------------------------

const target = process.env["VENVIEWER_EVENT_ACCESS_TEST_DATABASE_URL"];
if (target !== undefined) requireEventAccessTestDatabaseUrl(target);

const DAY = "2027-06-12";

/** One event and everything there is about it. `mark` stands in each of its texts. */
interface Place {
  readonly name: string;
  readonly mark: string;
  readonly venueId: string;
  readonly roomId: string;
  readonly eventId: string;
  readonly bookingId: string;
  readonly phaseId: string;
  readonly planId: string;
  readonly threadId: string;
  readonly messageId: string;
  readonly requestId: string;
  readonly packId: string;
  readonly taskId: string;
  readonly missionId: string;
  readonly changeId: string;
  readonly issueId: string;
  /** Who asked for the request: one of those let in to the event. */
  readonly askedBy: string;
}

interface Reader {
  readonly name: string;
  readonly id: string;
  readonly email: string;
  readonly role: "client" | "planner";
}

type Ask = Pick<InjectOptions, "method" | "url" | "payload">;

/**
 * What a door is to somebody on the client's side.
 *
 * - `let in`: it opens to whoever is let in to the event, and answers everybody
 *   else as it answers for an event that is not there.
 * - `let in, by its own id`: the same, for one conversation or one request. It
 *   answers 403 for one that is somebody else's and 404 for one that is not
 *   there; its id is random and is told to nobody it is not for.
 * - `asked`: one request. It opens to the person who asked for it, while they
 *   are let in to its event, and to nobody else on the client's side.
 * - `office`: it opens to nobody outside the house, whether they are let in or
 *   not, and answers them alike for every event and for none: a refusal, or an
 *   empty list.
 * - `office, by its own id`: the same, 404 for one that is not there.
 * - `plan`: it opens to the owner of a floor plan, and says of the plan's event
 *   only what its reader is let in to.
 */
type Kind = "let in" | "let in, by its own id" | "asked" | "office" | "office, by its own id" | "plan";
interface Door { readonly kind: Kind; readonly ask: (place: Place) => Omit<Ask, "method"> }

const key = (): string => randomUUID();
const window = { startsAt: `${DAY}T13:00:00.000Z`, endsAt: `${DAY}T14:00:00.000Z` };
const event = (path: string, payload?: () => Record<string, unknown>) => (place: Place) =>
  ({ url: `/events/${place.eventId}${path}`, ...(payload === undefined ? {} : { payload: payload() }) });
const mission = (path: string, payload?: (place: Place) => Record<string, unknown>) => (place: Place) =>
  ({ url: `/event-missions/${place.missionId}${path}`, ...(payload === undefined ? {} : { payload: payload(place) }) });

const DOORS: Readonly<Record<string, Door>> = {
  // The client's own.
  "GET /events/:id|:eventId/client-schedule": { kind: "let in", ask: event("/client-schedule") },
  "GET /events/:id|:eventId/planning-context": { kind: "let in", ask: event("/planning-context") },
  "GET /events/:id|:eventId/conversation": { kind: "let in", ask: event("/conversation") },
  "POST /events/:id|:eventId/conversation/messages": { kind: "let in", ask: event("/conversation/messages", () => ({ body: "TEST ONLY question", idempotencyKey: key() })) },
  "GET /events/:id|:eventId/requests": { kind: "let in", ask: event("/requests") },
  "POST /events/:id|:eventId/requests": { kind: "let in", ask: (place) => ({ url: `/events/${place.eventId}/requests`, payload: { bookingId: place.bookingId, kind: "chairs", quantity: 2, urgency: "routine", idempotencyKey: key() } }) },
  "GET /events/:id|:eventId/room-day": { kind: "let in", ask: (place) => ({ url: `/events/${place.eventId}/room-day?spaceId=${place.roomId}&day=${DAY}` }) },
  "PUT /events/:id|:eventId/proposed-window": { kind: "let in", ask: (place) => ({ url: `/events/${place.eventId}/proposed-window`, payload: { spaceId: place.roomId, ...window, idempotencyKey: key() } }) },
  "GET /threads/:id": { kind: "let in, by its own id", ask: (place) => ({ url: `/threads/${place.threadId}` }) },
  "GET /threads/:id/messages": { kind: "let in, by its own id", ask: (place) => ({ url: `/threads/${place.threadId}/messages` }) },
  "POST /threads/:id/messages": { kind: "let in, by its own id", ask: (place) => ({ url: `/threads/${place.threadId}/messages`, payload: { body: "TEST ONLY answer", idempotencyKey: key() } }) },
  "POST /messages/:id/receipt": { kind: "let in, by its own id", ask: (place) => ({ url: `/messages/${place.messageId}/receipt`, payload: { mark: "read" } }) },
  "GET /requests/:id": { kind: "asked", ask: (place) => ({ url: `/requests/${place.requestId}` }) },
  "GET /requests/:id/history": { kind: "asked", ask: (place) => ({ url: `/requests/${place.requestId}/history` }) },

  // A floor plan's.
  "GET /hallkeeper/:configId/v2": { kind: "plan", ask: (place) => ({ url: `/hallkeeper/${place.planId}/v2?eventId=${place.eventId}` }) },
  "GET /hallkeeper/:configId/summary": { kind: "plan", ask: (place) => ({ url: `/hallkeeper/${place.planId}/summary?eventId=${place.eventId}` }) },
  "GET /hallkeeper/:configId/progress": { kind: "plan", ask: (place) => ({ url: `/hallkeeper/${place.planId}/progress?eventId=${place.eventId}` }) },
  "GET /hallkeeper/:configId/sheet": { kind: "plan", ask: (place) => ({ url: `/hallkeeper/${place.planId}/sheet?eventId=${place.eventId}` }) },
  "PATCH /hallkeeper/:configId/progress": { kind: "office, by its own id", ask: (place) => ({ url: `/hallkeeper/${place.planId}/progress?eventId=${place.eventId}`, payload: { rowKey: "TEST ONLY", checked: true } }) },
  "POST /hallkeeper/:configId/line-changes": { kind: "office, by its own id", ask: (place) => ({ url: `/hallkeeper/${place.planId}/line-changes?eventId=${place.eventId}`, payload: { version: 1, forEvent: place.eventId, rowKey: "TEST ONLY", read: 0, quantity: 13 } }) },
  "POST /hallkeeper/:configId/line-changes/looked": { kind: "office, by its own id", ask: (place) => ({ url: `/hallkeeper/${place.planId}/line-changes/looked`, payload: { snapshotId: key(), forEvent: place.eventId, last: 1 } }) },
  "POST /ops/handoff-packs/from-configuration/:configId": { kind: "office, by its own id", ask: (place) => ({ url: `/ops/handoff-packs/from-configuration/${place.planId}`, payload: { eventId: place.eventId } }) },
  "GET /ops/handoff-packs/:id": { kind: "office, by its own id", ask: (place) => ({ url: `/ops/handoff-packs/${place.packId}` }) },

  // The office's.
  "POST /events": { kind: "office", ask: (place) => ({ url: "/events", payload: { venueId: place.venueId, name: "TEST ONLY new event", status: "draft", guestCount: 1 } }) },
  "GET /events/:id|:eventId": { kind: "office", ask: event("") },
  "PATCH /events/:id|:eventId": { kind: "office", ask: event("", () => ({ name: "TEST ONLY renamed" })) },
  "GET /events/:id|:eventId/phase-graph": { kind: "office", ask: event("/phase-graph") },
  "GET /events/:id|:eventId/numbers": { kind: "office", ask: event("/numbers") },
  "GET /events/numbers-to-pass-on": { kind: "office", ask: () => ({ url: "/events/numbers-to-pass-on" }) },
  "GET /events/:id|:eventId/numbers-seen": { kind: "office", ask: event("/numbers-seen") },
  "POST /events/:id|:eventId/numbers-seen": { kind: "office", ask: event("/numbers-seen", () => ({ department: "Kitchen", numbers: { headcountGuaranteed: null, headcountExpected: 120, headcountSetFor: null }, over: null })) },
  "POST /events/:id|:eventId/numbers-seen/:saidId/taking-back": { kind: "office", ask: event(`/numbers-seen/${key()}/taking-back`) },
  "POST /events/:id|:eventId/phases": { kind: "office", ask: event("/phases", () => ({ name: "TEST ONLY part" })) },
  "POST /events/:id|:eventId/phase-moves": { kind: "office", ask: event("/phase-moves", () => ({})) },
  "POST /events/:id|:eventId/scenarios": { kind: "office", ask: event("/scenarios", () => ({ name: "TEST ONLY scenario" })) },
  "POST /events/:id|:eventId/layout-variants": { kind: "office", ask: event("/layout-variants", () => ({ name: "TEST ONLY variant" })) },
  "POST /events/:id|:eventId/configuration-links": { kind: "office", ask: event("/configuration-links", () => ({ configurationId: key() })) },
  "POST /events/:id|:eventId/phases/:phaseId/layout-snapshots": { kind: "office", ask: (place) => ({ url: `/events/${place.eventId}/phases/${place.phaseId}/layout-snapshots`, payload: { configurationId: place.planId } }) },
  "PATCH /event-phases/:id": { kind: "office", ask: (place) => ({ url: `/event-phases/${place.phaseId}`, payload: { name: "TEST ONLY renamed" } }) },
  "GET /events/awaiting-acknowledgement": { kind: "office", ask: (place) => ({ url: `/events/awaiting-acknowledgement?eventIds=${place.eventId}` }) },
  "GET /events/urgent-issues": { kind: "office", ask: (place) => ({ url: `/events/urgent-issues?eventIds=${place.eventId}` }) },
  "GET /events/:id|:eventId/ops-board": { kind: "office", ask: event("/ops-board") },
  "GET /events/:id|:eventId/changes-awaiting-acknowledgement": { kind: "office", ask: event("/changes-awaiting-acknowledgement") },
  "POST /events/:id|:eventId/issues": { kind: "office", ask: event("/issues", () => ({ title: "Water", detail: "Refill the water at table one." })) },
  "PATCH /events/:id|:eventId/issues/:issueId": { kind: "office", ask: (place) => ({ url: `/events/${place.eventId}/issues/${place.issueId}`, payload: { status: "resolved" } }) },
  "PATCH /ops-tasks/:id/status": { kind: "office", ask: (place) => ({ url: `/ops-tasks/${place.taskId}/status`, payload: { status: "done" } }) },
  "GET /events/:id|:eventId/change-feed": { kind: "office", ask: event("/change-feed") },
  "GET /events/:id|:eventId/change-acknowledgements": { kind: "office", ask: event("/change-acknowledgements") },
  "POST /events/:id|:eventId/change-acknowledgements": { kind: "office", ask: (place) => ({ url: `/events/${place.eventId}/change-acknowledgements`, payload: { changeId: place.changeId } }) },
  "GET /events/:id|:eventId/participants": { kind: "office", ask: event("/participants") },
  "POST /events/:id|:eventId/participants": { kind: "office", ask: event("/participants", () => ({ email: "guest@example.test" })) },
  "POST /events/:id|:eventId/participants/:participantId/letter": { kind: "office", ask: event(`/participants/${key()}/letter`) },
  "POST /events/:id|:eventId/participants/:participantId/removal": { kind: "office", ask: event(`/participants/${key()}/removal`) },
  "GET /events/:id|:eventId/revenue-summary": { kind: "office", ask: event("/revenue-summary") },
  "GET /supplier-coordination/events/:eventId/passes": { kind: "office", ask: (place) => ({ url: `/supplier-coordination/events/${place.eventId}/passes` }) },
  "GET /supplier-coordination/passes-to-send": { kind: "office", ask: () => ({ url: "/supplier-coordination/passes-to-send" }) },
  "POST /supplier-coordination/events/:eventId/pass-emails": { kind: "office", ask: (place) => ({ url: `/supplier-coordination/events/${place.eventId}/pass-emails`, payload: { clientKey: key(), pass: { handoffPackId: place.packId, supplierInstructionIds: [key()], title: "TEST ONLY supplier" }, to: "supplier@example.test", supersedesPackId: null, seen: [] } }) },
  "GET /events/:id|:eventId/mission": { kind: "office", ask: event("/mission") },
  "POST /events/:id|:eventId/mission": { kind: "office", ask: (place) => ({ url: `/events/${place.eventId}/mission`, payload: { handoffPackId: place.packId, idempotencyKey: key() } }) },
  "PATCH /event-missions/:missionId": { kind: "office", ask: mission("", () => ({ status: "completed", idempotencyKey: key() })) },
  "GET /event-missions/:missionId/timeline": { kind: "office", ask: mission("/timeline") },
  "GET /event-missions/:missionId/replay": { kind: "office", ask: mission("/replay") },
  "POST /event-missions/:missionId/presence": { kind: "office", ask: mission("/presence", () => ({ sessionId: key() })) },
  "DELETE /event-missions/:missionId/presence/:sessionId": { kind: "office", ask: mission(`/presence/${key()}`) },
  "PATCH /event-missions/:missionId/phases/:missionPhaseId": { kind: "office", ask: mission(`/phases/${key()}`, () => ({ status: "completed", expectedRevision: 1, idempotencyKey: key() })) },
  "PATCH /event-missions/:missionId/tasks/:missionTaskId": { kind: "office", ask: mission(`/tasks/${key()}`, () => ({ status: "done", expectedRevision: 1, idempotencyKey: key() })) },
  "POST /event-missions/:missionId/incidents": { kind: "office", ask: mission("/incidents", () => ({ title: "Water", detail: "Refill the water at table one.", idempotencyKey: key() })) },
  "PATCH /event-missions/:missionId/incidents/:incidentId": { kind: "office", ask: mission(`/incidents/${key()}`, () => ({ status: "resolved", expectedRevision: 1, idempotencyKey: key() })) },
  "POST /event-missions/:missionId/acknowledgements": { kind: "office", ask: mission("/acknowledgements", () => ({ eventId: key(), idempotencyKey: key() })) },
  "PATCH /requests/:id": { kind: "office, by its own id", ask: (place) => ({ url: `/requests/${place.requestId}`, payload: { to: "acknowledged" } }) },
  "GET /venues/:id|:venueId/requests": { kind: "office", ask: (place) => ({ url: `/venues/${place.venueId}/requests` }) },
  "POST /venues/:id|:venueId/requests": { kind: "office", ask: (place) => ({ url: `/venues/${place.venueId}/requests`, payload: { roomId: place.roomId, eventId: place.eventId, kind: "chairs", urgency: "routine", idempotencyKey: key() } }) },
  "GET /venues/:id|:venueId/requests/clients": { kind: "office", ask: (place) => ({ url: `/venues/${place.venueId}/requests/clients?bookingId=${place.bookingId}` }) },
  "POST /venues/:id|:venueId/requests/escalation-pass": { kind: "office", ask: (place) => ({ url: `/venues/${place.venueId}/requests/escalation-pass`, payload: {} }) },
  "POST /venues/:id|:venueId/requests/handover": { kind: "office", ask: (place) => ({ url: `/venues/${place.venueId}/requests/handover`, payload: { toUserId: key(), idempotencyKey: key() } }) },
  "GET /venues/:id|:venueId/threads": { kind: "office", ask: (place) => ({ url: `/venues/${place.venueId}/threads?eventId=${place.eventId}` }) },
  "POST /venues/:id|:venueId/threads": { kind: "office", ask: (place) => ({ url: `/venues/${place.venueId}/threads`, payload: { audience: "client-facing", subject: "event", eventId: place.eventId } }) },
  "GET /venues/:id|:venueId/inventory/reservations/:eventId/:spaceId/history": { kind: "office", ask: (place) => ({ url: `/venues/${place.venueId}/inventory/reservations/${place.eventId}/${place.roomId}/history` }) },
  "GET /hallkeeper/venues/:venueId/next-sheets": { kind: "office", ask: (place) => ({ url: `/hallkeeper/venues/${place.venueId}/next-sheets` }) },
  "GET /hallkeeper/venues/:venueId/days/:date/sheet": { kind: "office", ask: (place) => ({ url: `/hallkeeper/venues/${place.venueId}/days/${DAY}/sheet` }) },
};

/** Speaks of an event, or sounds as if it did, and has its own proof: here, or where it says. */
const ELSEWHERE: Readonly<Record<string, string>> = {
  "GET /client-home": "the list of one's own events, held below",
  "POST /me/event-invitations/take-up": "one's own invitations, held below",
  "GET /requests/waiting": "how many wait for the reader to answer, a number; the sweep below asks it",
  "GET /hallkeeper/changeover": "two or more plans at once, the venue's floor alone; the sweep below asks it",
  "POST /configurations/:id|:configId/review/request-changes": "a floor plan's review; it names no event",
  "POST /event-architect/brief-drafts": "plans a room for the venue's floor; it names no event",
  "GET /event-architect/brief-drafts/status": "plans a room for the venue's floor; it names no event",
  "GET /event-architect/candidates/:candidateId/ops-review": "plans a room for the venue's floor; it names no event",
  "POST /event-architect/candidates/:candidateId/ops-review": "plans a room for the venue's floor; it names no event",
  "POST /event-architect/candidates/:candidateId/select": "plans a room for the venue's floor; it names no event",
  "POST /event-architect/runs": "plans a room for the venue's floor; it names no event",
  "GET /event-architect/runs/:runId": "plans a room for the venue's floor; it names no event",
  "POST /enquiries/:id/event": "found by an enquiry's id, for the commercial team alone",
  "GET /proposals/:id/event": "found by a proposal's id, for the commercial team alone",
  "POST /proposals/:id/message-draft": "found by a proposal's id, for the commercial team alone",
  "POST /proposals/:id/deposit/:requestId/cancel": "a deposit asked for, not a request to the floor",
};

/** The API's other corners. None tells somebody on the client's side of an event: the sweep below asks every GET route in them. */
const SAYS_NOTHING_OF_EVENTS: readonly string[] = [
  "account", "admin", "admin/…/capture-control-sources", "admin/…/capture-session", "admin/…/channels",
  "admin/…/dietary-notes", "admin/…/evidence-artifacts", "admin/…/hold-reminders", "admin/…/page-checks", "admin/…/people",
  "admin/…/register-capture-control-source", "admin/…/register-runtime-package", "admin/…/register-runtime-qa-record",
  "admin/…/register-runtime-transform-artifact", "admin/…/register-version", "admin/…/releases", "admin/…/room-manifests", "admin/…/rooms",
  "admin/…/runtime-package-previews", "admin/…/runtime-package-revisions", "admin/…/runtime-qa-records", "admin/…/runtime-transform-artifacts",
  "admin/…/selftest", "admin/…/sentry-check", "admin/…/stuck", "admin/…/supplier-contacts", "ai", "analytics", "assets", "auth", "bookings",
  "calendar", "clients", "configurations", "crm", "decisions", "embed-configs", "enquiries", "evidence", "evidence-packs", "guest-flow", "health",
  "integrations", "layouts", "loadouts", "mcp", "metrics", "notifications", "onboarding", "opportunities", "people", "plans", "proposal-share",
  "proposals", "public", "push", "quotes", "revenue-scenarios", "review-gates", "supplier-coordination", "supplier-share", "truth-mode", "uploads",
  "venues", "venues/…/ai-usage", "venues/…/billing-details", "venues/…/building-checks", "venues/…/competitor-watch", "venues/…/confirm-rule",
  "venues/…/contract-terms", "venues/…/enquiry-intake", "venues/…/forward-book", "venues/…/handlers", "venues/…/hold-rule",
  "venues/…/inventory", "venues/…/nights", "venues/…/notes", "venues/…/numbers-told", "venues/…/observations", "venues/…/operating-settings",
  "venues/…/pricing", "venues/…/pricing-desk", "venues/…/proposal-templates", "venues/…/rota", "venues/…/sky", "venues/…/spaces",
  "venues/…/supplier-arrivals", "venues/…/team", "venues/…/turnaround-rules", "webhooks", "ws",
];

const SPEAKS_OF_EVENTS = /event|thread|message|request|handoff|ops-task|passes|client-home|hallkeeper/iu;
/** GET routes that hold their answer open, or ask a service elsewhere. */
const NOT_SWEPT = new Set(["GET /mcp", "GET /venues/:id|:venueId/sky"]);

/** `/venues/:venueId/rota` is one corner of the API and `/bookings` another. */
function cornerOf(route: string): string {
  const [first = "", , third] = route.slice(route.indexOf("/") + 1).split("/");
  return ["venues", "admin", "public"].includes(first) && third !== undefined && !third.startsWith(":") ? `${first}/…/${third}` : first;
}

describe.skipIf(target === undefined)("what every door tells a client of an event", { timeout: 240_000 }, () => {
  const run = randomUUID().slice(0, 8);
  let pool: Pool;
  let db: Database;
  let server: FastifyInstance;
  let routes: readonly string[];
  const places: Place[] = [];
  let nowhere: Place;
  const readers = new Map<string, Reader>();
  /** Which events each of them is let in to, by the event's name. */
  const letIn = new Map<string, readonly string[]>();
  let asked = 0;

  const reader = (name: string): Reader => {
    const found = readers.get(name);
    if (found === undefined) throw new Error(`nobody is called ${name}`);
    return found;
  };
  const place = (name: string): Place => {
    const found = places.find((one) => one.name === name);
    if (found === undefined) throw new Error(`there is no event called ${name}`);
    return found;
  };

  async function person(name: string, role: string, venueId: string | null = null): Promise<string> {
    const id = randomUUID();
    const email = `${id}@example.test`;
    await db.insert(schema.users).values({ id, email, name: `TEST ONLY ${name}`, role, venueId });
    if (role === "client" || role === "planner") readers.set(name, { name, id, email, role });
    return id;
  }

  async function venue(): Promise<{ readonly venueId: string; readonly staffId: string }> {
    const venueId = randomUUID();
    await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY venue", slug: venueId, address: "Disposable fixture", timezone: "Europe/London" });
    return { venueId, staffId: await person("colleague", "staff", venueId) };
  }

  async function makePlace(name: string, at: { readonly venueId: string; readonly staffId: string }, planOwnerId: string, askedBy: string): Promise<Place> {
    const mark = `MARK${name.toUpperCase()}${run}`;
    const id = Object.fromEntries(["roomId", "eventId", "bookingId", "phaseId", "planId", "threadId", "messageId", "requestId", "packId", "taskId", "missionId", "changeId", "issueId", "snapshotId"]
      .map((each) => [each, randomUUID()])) as Record<Exclude<keyof Place, "name" | "mark" | "venueId" | "askedBy"> | "snapshotId", string>;
    const { venueId, staffId } = at;
    const hash = "a".repeat(64);
    const startsAt = new Date(`${DAY}T17:00:00.000Z`);
    await db.insert(schema.spaces).values({ id: id.roomId, venueId, name: "TEST ONLY room", slug: `room-${id.roomId}`, widthM: "21", lengthM: "10", heightM: "7", floorPlanOutline: [{ x: 0, y: 0 }, { x: 21, y: 0 }, { x: 21, y: 10 }, { x: 0, y: 10 }] });
    await db.insert(schema.events).values({ id: id.eventId, venueId, createdBy: staffId, name: `Dinner ${mark}`, status: "in_planning", startsAt, endsAt: new Date(`${DAY}T22:00:00.000Z`), guestCount: 90, clientName: `Host ${mark}`, notes: `Note ${mark}` });
    await db.insert(schema.bookings).values({ id: id.bookingId, venueId, spaceId: id.roomId, eventId: id.eventId, kind: "ink", title: `Booking ${mark}`, createdBy: staffId, startsAt, endsAt: new Date(`${DAY}T22:00:00.000Z`) });
    await db.insert(schema.eventPhases).values({ id: id.phaseId, eventId: id.eventId, spaceId: id.roomId, name: `Part ${mark}`, sortOrder: 0, startsAt, durationMinutes: 60 });
    await db.insert(schema.configurations).values({ id: id.planId, venueId, spaceId: id.roomId, userId: planOwnerId, name: "TEST ONLY plan", layoutStyle: LAYOUT_STYLES[0], slug: `plan-${id.planId}` });
    await db.insert(schema.eventConfigurationLinks).values({ eventId: id.eventId, configurationId: id.planId, linkType: "source_configuration" });
    await db.insert(schema.threads).values({ id: id.threadId, venueId, audience: "client-facing", subject: "event", eventId: id.eventId, title: `Talk ${mark}`, createdByUserId: staffId });
    await db.insert(schema.messages).values({ id: id.messageId, threadId: id.threadId, venueId, kind: "text", authorUserId: staffId, authorName: "TEST ONLY colleague", authorRole: "staff", body: `Message ${mark}` });
    await db.insert(schema.requests).values({ id: id.requestId, venueId, eventId: id.eventId, roomId: id.roomId, kind: "chairs", quantity: 4, urgency: "routine", detail: `Request ${mark}`, requestedByUserId: reader(askedBy).id, requestedByName: `TEST ONLY ${askedBy}`, requestedByRole: "client", audienceRoles: ["admin", "manager", "staff", "hallkeeper"], idempotencyKey: randomUUID() });
    await db.insert(schema.configurationSheetSnapshots).values({ id: id.snapshotId, configurationId: id.planId, version: 1, payload: {}, sourceHash: hash, createdBy: staffId });
    await db.insert(schema.handoffPacks).values({ id: id.packId, eventId: id.eventId, configId: id.planId, snapshotId: id.snapshotId, snapshotHash: hash, sourceLabel: `Pack ${mark}`, summary: `Pack ${mark}`, createdBy: staffId });
    await db.insert(schema.furniturePickLists).values({ handoffPackId: id.packId, title: `List ${mark}`, totalItems: 0 });
    await db.insert(schema.beoDocuments).values({ handoffPackId: id.packId, title: `Order ${mark}`, body: `Order ${mark}`, sourceSnapshotHash: hash });
    await db.insert(schema.snapshotDiffs).values({ handoffPackId: id.packId, currentSnapshotHash: hash, summary: `Changes ${mark}`, payload: { added: [], removed: [], changed: [] } });
    await db.insert(schema.opsTasks).values({ id: id.taskId, handoffPackId: id.packId, phaseId: id.phaseId, kind: "setup", title: `Task ${mark}`, detail: `Task ${mark}` });
    const baseline = EventMissionBaselineSchema.parse({ schemaVersion: "venviewer.event-mission.v0", missionId: id.missionId, eventId: id.eventId, venueId, handoffPackId: id.packId, sourceSnapshotHash: hash, missionStatus: "live", startedAt: startsAt.toISOString(), phases: [], tasks: [] });
    await db.insert(schema.eventMissions).values({ id: id.missionId, eventId: id.eventId, venueId, handoffPackId: id.packId, sourceSnapshotHash: hash, baseline, baselineHash: eventMissionBaselineHash(baseline), createdBy: staffId, startedAt: startsAt });
    await db.insert(schema.eventPlanChanges).values({ id: id.changeId, eventId: id.eventId, venueId, actorUserId: staffId, actorRole: "staff", actorLabel: "TEST ONLY", sourceKind: "event", sourceId: id.eventId, title: `Change ${mark}`, summary: `Change ${mark}`, affectedSurfaces: ["timings"], audienceRoles: ["staff", "hallkeeper", "client"], requiresHallkeeperAcknowledgement: true });
    await db.insert(schema.eventDayIssues).values({ id: id.issueId, eventId: id.eventId, title: `Issue ${mark}`, detail: `Issue ${mark}`, reportedBy: staffId });
    return { name, mark, venueId, askedBy, ...id };
  }

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit disposable target required");
    pool = new Pool({ connectionString: target, application_name: `client_doors_${run}`, max: 4 });
    db = drizzle(pool, { schema });
    const here = await venue();
    const there = await venue();
    // Two clients with an event each at one venue, a third at another; a planner on the first; the owner
    // of the second's floor plan, whom nobody let in; one who was taken off; one who has not come yet.
    const [ada, ben, cat] = [await person("ada", "client"), await person("ben", "client"), await person("cat", "client")];
    const [planner, owner, removed, invited] = [await person("planner", "planner"), await person("owner", "client"), await person("removed", "client"), await person("invited", "client")];
    await person("stranger", "client");
    const first = await makePlace("first", here, ada, "ada");
    const second = await makePlace("second", here, owner, "ben");
    const third = await makePlace("third", there, cat, "cat");
    places.push(first, second, third);
    nowhere = { ...first, name: "nowhere", mark: "", ...Object.fromEntries(Object.keys(first).filter((each) => each.endsWith("Id") && each !== "venueId" && each !== "roomId").map((each) => [each, randomUUID()])) };
    for (const [who, whereTo] of [[ada, first], [planner, first], [ben, second], [cat, third], [removed, first]] as const) await letInTo(db, whereTo.eventId, who);
    await takenOff(db, first.eventId, removed);
    await db.insert(schema.eventParticipants).values({ eventId: first.eventId, venueId: first.venueId, email: reader("invited").email, part: "client" });
    expect(invited).toBe(reader("invited").id);
    for (const [name, names] of [["ada", ["first"]], ["planner", ["first"]], ["ben", ["second"]], ["cat", ["third"]], ["owner", []], ["removed", []], ["invited", []], ["stranger", []]] as const) letIn.set(name, names);
    const { buildServer } = await import("../index.js");
    server = await buildServer(validateEnv({ NODE_ENV: "test", DATABASE_URL: target, JWT_SECRET: "test-jwt-secret-that-is-at-least-32-characters-long" }));
    await server.ready();
    routes = [...extractRoutes(server.printRoutes({ commonPrefix: false }))].filter((route) => !/^(?:HEAD|OPTIONS) /u.test(route)).sort();
  }, 300_000);

  afterAll(async () => {
    await server?.close();
    // What the doors told the bell goes: the gate's suites share this database, and one of them reads
    // every venue's notices as a platform administrator (event-capability-coherence).
    if (places.length > 0) await db.delete(schema.eventPlanNotifications).where(inArray(schema.eventPlanNotifications.venueId, places.map((one) => one.venueId)));
    await pool?.end();
  }, 60_000);

  function send(who: Reader, ask: Ask): Promise<LightMyRequestResponse> {
    asked += 1;
    return server.inject({
      ...ask,
      headers: { authorization: `Bearer ${JSON.stringify({ id: who.id, email: who.email, name: who.name, role: who.role, platformRole: "none", venueId: null, asked })}` },
      // Each with a token and from an address of its own: the limiter would answer most of them otherwise.
      remoteAddress: `10.${String((asked >> 16) & 255)}.${String((asked >> 8) & 255)}.${String(asked & 255)}`,
    });
  }
  const through = (who: Reader, route: string, door: Door, to: Place): Promise<LightMyRequestResponse> => {
    const [method = ""] = route.split(" ");
    if (method !== "GET" && method !== "POST" && method !== "PUT" && method !== "PATCH" && method !== "DELETE") throw new Error(`${route} has no method`);
    return send(who, { method, ...door.ask(to) });
  };
  /** A refusal, with the ids that the question named left out of it. */
  const refusal = (response: LightMyRequestResponse, to: Place): string =>
    Object.values({ ...to, askedBy: "" }).reduce((text: string, value: string) => value === "" ? text : text.replaceAll(value, "·"), `${String(response.statusCode)} ${response.body}`);
  /** What an answer says of the events its reader is not let in to: their mark, or an id that the question did not name. */
  function saysOfOthers(who: Reader, url: string, body: string): readonly string[] {
    return places.filter((one) => !(letIn.get(who.name) ?? []).includes(one.name)).flatMap((one) => [
      ...(body.includes(one.mark) ? [`${one.name}: its words`] : []),
      ...([["event", one.eventId], ["booking", one.bookingId], ["part", one.phaseId], ["talk", one.threadId], ["message", one.messageId], ["request", one.requestId], ["pack", one.packId], ["change", one.changeId]] as const)
        .filter(([, id]) => body.includes(id) && !url.includes(id)).map(([what]) => `${one.name}: its ${what}`),
    ]);
  }
  const doorsOf = (...kinds: readonly Kind[]): readonly (readonly [string, Door])[] => Object.entries(DOORS).filter(([, door]) => kinds.includes(door.kind));

  it("every route that speaks of an event has a door here, and every corner of the API is known", () => {
    const speaking = routes.filter((route) => SPEAKS_OF_EVENTS.test(route));
    const known = new Set([...Object.keys(DOORS), ...Object.keys(ELSEWHERE)]);
    expect(speaking.filter((route) => !known.has(route)), "a new route that speaks of an event: give it a line in DOORS").toEqual([]);
    expect([...known].filter((route) => !routes.includes(route)), "a door that is not there any more").toEqual([]);
    expect([...new Set(routes.filter((route) => !SPEAKS_OF_EVENTS.test(route)).map(cornerOf))].sort(), "a new corner of the API: does it speak of an event?")
      .toEqual(SAYS_NOTHING_OF_EVENTS);
  });

  it("the client's own doors open to whoever is let in, and answer everybody else as for an event that is not there", async () => {
    for (const [route, door] of doorsOf("let in", "let in, by its own id", "asked")) {
      for (const who of readers.values()) {
        const none = await through(who, route, door, nowhere);
        expect([403, 404], `${route}, ${who.name}, nowhere: ${none.body}`).toContain(none.statusCode);
        for (const to of places) {
          const at = `${route}, ${who.name}, ${to.name}`;
          const answer = await through(who, route, door, to);
          if ((letIn.get(who.name) ?? []).includes(to.name) && (door.kind !== "asked" || to.askedBy === who.name)) expect(answer.statusCode, `${at}: ${answer.body}`).toBeLessThan(300);
          else if (door.kind === "let in") expect(refusal(answer, to), at).toBe(refusal(none, nowhere));
          else expect([answer.statusCode, none.statusCode], at).toEqual([403, 404]);
          expect(saysOfOthers(who, String(answer.raw.req.url), answer.body), at).toEqual([]);
        }
      }
    }
  });

  it("they do say what an event is to those who are let in", async () => {
    const says = async (route: string): Promise<boolean> => {
      const door = DOORS[route];
      if (door === undefined) throw new Error(route);
      return (await through(reader("ben"), route, door, place("second"))).body.includes(place("second").mark);
    };
    for (const route of ["GET /events/:id|:eventId/client-schedule", "GET /events/:id|:eventId/planning-context", "GET /events/:id|:eventId/conversation", "GET /events/:id|:eventId/requests",
      "GET /events/:id|:eventId/room-day", "GET /threads/:id", "GET /threads/:id/messages", "GET /requests/:id"]) expect(await says(route), route).toBe(true);
  });

  it("the office's doors open to nobody on the client's side, and answer alike for their own event, another's and none", async () => {
    for (const [route, door] of doorsOf("office", "office, by its own id")) {
      for (const who of readers.values()) {
        const answers = await Promise.all([...places, nowhere].map(async (to) => ({ to, response: await through(who, route, door, to) })));
        const statuses = answers.map(({ response }) => response.statusCode);
        const at = `${route}, ${who.name}: ${answers[0]?.response.body ?? ""}`;
        if (door.kind === "office") {
          if (answers[0]?.response.body !== '{"data":[]}') expect([403, 404], at).toContain(statuses[0]);
          expect(new Set(answers.map(({ response, to }) => refusal(response, to))).size, at).toBe(1);
        } else expect(statuses, at).toEqual([403, 403, 403, 404]);
        for (const { response } of answers) expect(saysOfOthers(who, String(response.raw.req.url), response.body), at).toEqual([]);
      }
    }
    // Nothing they pressed was written.
    for (const one of places) {
      expect(await db.select({ name: schema.events.name }).from(schema.events).where(eq(schema.events.id, one.eventId))).toEqual([{ name: `Dinner ${one.mark}` }]);
      expect(await db.select({ status: schema.opsTasks.status }).from(schema.opsTasks).where(eq(schema.opsTasks.id, one.taskId))).toEqual([{ status: "todo" }]);
    }
  });

  it("a floor plan's doors open to its owner, and say of its event only what they are let in to", async () => {
    const owners: Readonly<Record<string, string>> = { first: "ada", second: "owner", third: "cat" };
    for (const [route, door] of doorsOf("plan")) {
      for (const who of readers.values()) {
        for (const to of places) {
          const answer = await through(who, route, door, to);
          const at = `${route}, ${who.name}, ${to.name}`;
          expect(answer.statusCode, `${at}: ${answer.body.slice(0, 300)}`).toBe(owners[to.name] === who.name ? 200 : 403);
          expect(saysOfOthers(who, String(answer.raw.req.url), answer.body), at).toEqual([]);
        }
        expect((await through(who, route, door, nowhere)).statusCode, `${route}, ${who.name}, nowhere`).toBe(404);
      }
    }
  });

  it("an owner who is not let in to the event saves and renames their plan as before, and nobody else on the client's side does", async () => {
    const second = place("second");
    const owner = reader("owner");
    const chair = randomUUID();
    await db.insert(schema.assetDefinitions).values({ id: chair, name: `TEST ONLY chair ${chair.slice(0, 8)}`, category: "chair", widthM: "0.5", depthM: "0.5", heightM: "0.9" });
    const stored = async () => {
      const [plan] = await db.select({ name: schema.configurations.name, revision: schema.configurations.revision, userId: schema.configurations.userId })
        .from(schema.configurations).where(eq(schema.configurations.id, second.planId));
      if (plan === undefined) throw new Error("the plan is gone");
      const pieces = await db.select({ x: schema.placedObjects.positionX }).from(schema.placedObjects).where(eq(schema.placedObjects.configurationId, second.planId));
      return { ...plan, pieces: pieces.map((piece) => Number(piece.x)) };
    };
    const before = await stored();
    expect(letIn.get("owner"), "the owner is not let in here").toEqual([]);
    const save = (who: Reader, x: number): Promise<LightMyRequestResponse> => send(who, { method: "POST", url: `/configurations/${second.planId}/objects/batch`,
      payload: { expectedRevision: before.revision, objects: [{ assetDefinitionId: chair, positionX: x, positionY: 0, positionZ: 2 }] } });
    const rename = (who: Reader, name: string): Promise<LightMyRequestResponse> => send(who, { method: "PATCH", url: `/configurations/${second.planId}`, payload: { name } });
    for (const who of [...readers.values()].filter((each) => each.name !== "owner")) {
      expect([(await save(who, 9)).statusCode, (await rename(who, "Not theirs")).statusCode], who.name).toEqual([403, 403]);
    }
    expect(await stored()).toEqual(before);
    for (const answer of [await save(owner, 1.5), await rename(owner, "TEST ONLY plan, moved")]) {
      expect(answer.statusCode, answer.body).toBe(200);
      expect(saysOfOthers(owner, String(answer.raw.req.url), answer.body)).toEqual([]);
    }
    expect(await stored()).toMatchObject({ name: "TEST ONLY plan, moved", userId: owner.id, pieces: [1.5] });
  });

  it("the list of one's own events holds those and no others, and taking up finds only what one's own address was let in to", async () => {
    for (const who of readers.values()) {
      const home = await send(who, { method: "GET", url: "/client-home" });
      expect(home.statusCode, home.body).toBe(200);
      const names = ClientHomeSchema.parse(home.json<{ data: unknown }>().data).events.map((shown) => places.find((one) => one.eventId === shown.id)?.name);
      expect(names, who.name).toEqual(letIn.get(who.name));
      expect(saysOfOthers(who, "/client-home", home.body), who.name).toEqual([]);
    }
    for (const who of readers.values()) {
      if (who.name === "invited") continue;
      const answer = await send(who, { method: "POST", url: "/me/event-invitations/take-up" });
      expect(TakenUpSchema.parse(answer.json<{ data: unknown }>().data), who.name).toEqual({ takenUp: 0, worksForAVenue: false });
    }
  });

  it("no GET route there is tells anybody of an event they are not let in to, whatever ids it is given", async () => {
    const found: string[] = [];
    const limited: string[] = [];
    let answered = 0;
    const parameter = /:[A-Za-z0-9_]+(?:\|:[A-Za-z0-9_]+)*|\*/gu;
    for (const route of routes.filter((each) => each.startsWith("GET ") && !NOT_SWEPT.has(each))) {
      const path = route.slice(4);
      for (const who of ["ada", "owner", "removed", "invited"].map(reader)) {
        const others = places.filter((one) => !(letIn.get(who.name) ?? []).includes(one.name));
        const fills = path.search(parameter) < 0
          ? [path, ...others.map((one) => `${path}?venueId=${one.venueId}`)]
          // Each parameter by its own name where that says what it is, and by every id there is where it does not.
          : others.flatMap((one) => [one.eventId, one.bookingId, one.planId, one.packId].map((id) => path.replace(parameter, (name) =>
            name.includes("venueId") ? one.venueId : name === ":eventId" ? one.eventId : name === ":configId" ? one.planId : name === ":spaceId" ? one.roomId : name === ":date" ? DAY : id)));
        for (const url of new Set(fills)) {
          const answer = await send(who, { method: "GET", url });
          if (answer.statusCode === 429) limited.push(url);
          if (answer.statusCode < 300) answered += 1;
          const said = saysOfOthers(who, url, answer.body);
          if (said.length > 0) found.push(`${url}, ${who.name} (${String(answer.statusCode)}): ${said.join(", ")}`);
        }
      }
    }
    expect(limited).toEqual([]);
    expect(answered).toBeGreaterThan(0);
    expect(found).toEqual([]);
  });

  it("once let in, everybody who was refused reads the event, and once taken off nobody does", async () => {
    const second = place("second");
    const owner = reader("owner");
    const own = doorsOf("let in");
    await letInTo(db, second.eventId, owner.id);
    letIn.set("owner", ["second"]);
    for (const [route, door] of own) {
      const answer = await through(owner, route, door, second);
      expect(answer.statusCode, `${route}: ${answer.body}`).toBeLessThan(300);
    }
    await takenOff(db, second.eventId, owner.id);
    letIn.set("owner", []);
    for (const [route, door] of own) {
      const answer = await through(owner, route, door, second);
      expect(refusal(answer, second), route).toBe(refusal(await through(owner, route, door, nowhere), nowhere));
    }
    // Nor does somebody keep what they asked for, or the talk they took part in.
    const ben = reader("ben");
    await takenOff(db, second.eventId, ben.id);
    letIn.set("ben", []);
    for (const [route, door] of doorsOf("let in, by its own id", "asked")) {
      const answer = await through(ben, route, door, second);
      expect(answer.statusCode, `${route}: ${answer.body}`).toBe(403);
      expect(saysOfOthers(ben, String(answer.raw.req.url), answer.body), route).toEqual([]);
    }
  });
});
