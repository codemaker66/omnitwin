import { randomUUID } from "node:crypto";
import { expect, request, type APIRequestContext, type BrowserContext, type Page } from "@playwright/test";
import {
  BookingReadinessSchema, BookingSchema, CalendarResponseSchema, CLIENT_FILE_ENTRY_KINDS, ClientAgreementRecordSchema, ClientPaymentsSchema,
  ConversationSnapshotSchema, EnquiryRepliesSchema, EventNumbersReadingSchema, EventParticipantsSchema, HallkeeperSheetV2Schema, HoldRuleSchema,
  LiveClientFileSchema, NightSchema, NightsSchema, NotesPageSchema, NotificationSchema, NumbersSeenSchema, NumbersToPassOnSchema, OpsHandoffPackBundleSchema,
  ProposalAgreementSchema, ProposalEmailsSchema, ProposalNextVersionSchema, ProposalPaymentsSchema, ProposalVersionPayloadSchema, RequestsWaitingSchema, SlotObservationSchema, StaffContractViewSchema,
  StaffDepositViewSchema, VenueRequestSchema,
  type Booking, type BookingReadiness, type CalendarResponse, type ClientAgreementRecord, type ClientCreateRequest, type ClientPayments, type EnquiryReplies,
  type EventNumbersReading, type EventParticipants, type HallkeeperSheetV2,
  type LiveClientFile, type Message, type Night, type Nights, type NotesPage, type Notification, type NumbersSeen, type NumbersToPassOn,
  type OpsHandoffPackBundle, type ProposalAgreement, type ProposalEmails, type ProposalPayments, type ProposalVersionPayload,
  type SlotObservation, type StaffContractView, type StaffDepositView, type VenueRequest,
} from "@omnitwin/types";
import { z } from "zod";
import { readPdfPages } from "../../support/pdf-text.js";
import { API_ORIGIN, CONTROL_ORIGIN } from "./addresses.js";

// ---------------------------------------------------------------------------
// The journeys' side of the stack: who to sign in as, which records a job
// starts from, and how its result is read back.
//
// A journey runs against the real API and a real database, both on this
// machine. Nothing here answers for the API. The records come from the stack's
// seed, which hands them over as a manifest, so no journey carries an id.
//
// Sign-in is the one thing planted: the web app, in a development build, takes
// the person a test names before it mounts, and the API accepts that person
// only while it runs in test mode. Everything after it is the product.
//
// A journey ends by reading its result back through the API as a second member
// of staff. That is what makes it fail when a job only looked finished. None of
// these reads follows a redirect, so none can be sent off this machine.
// ---------------------------------------------------------------------------

const Person = z.object({
  id: z.uuid(),
  email: z.string().regex(/@example\.test$/u, "every person in the journeys' venue is on an example.test address"),
  name: z.string().min(1),
  role: z.string().min(1),
  venueId: z.uuid().nullable(),
});
export type JourneyPerson = z.infer<typeof Person>;

const Room = z.object({ id: z.uuid(), name: z.string().min(1) });
const Instant = z.iso.datetime({ offset: true });
const SeededRecord = z.object({
  bookingId: z.uuid(),
  title: z.string().min(1),
  kind: z.enum(["ink", "hold"]),
  roomId: z.uuid(),
  roomName: z.string().min(1),
  startsAt: Instant,
  endsAt: Instant,
  rank: z.number().int().positive().nullable(),
});
export type JourneyRecord = z.infer<typeof SeededRecord>;

/** One record of the client's history, by the kind their file gives it. */
const Filed = z.object({ kind: z.enum(CLIENT_FILE_ENTRY_KINDS), id: z.uuid() });

/** One proposal sent to its client by a link of their own. */
const SentProposal = z.object({ proposalId: z.uuid(), title: z.string().min(1), clientName: z.string().min(1), linkToken: z.string().min(1) });

/** One accepted proposal and the deposit its client was asked for. */
const AskedDeposit = SentProposal.extend({
  requestId: z.uuid(),
  acceptedTotalMinor: z.number().int().positive(),
  amountMinor: z.number().int().positive(),
});

const Manifest = z.object({
  venue: z.object({ id: z.uuid(), name: z.string().min(1), slug: z.string().min(1), timeZone: z.string().min(1) }),
  rooms: z.array(Room).min(1),
  /** Who does each job: a journey signs in as its own, because the API answers each person only so many questions a minute. */
  whoDoes: z.object({
    job1: Person,
    job2: Person,
    job3: Person,
    job4: Person,
    job5: Person,
    job6: Person,
    job7: Person,
    job8: Person,
    job9: Person,
    job10: Person,
    job11: Person,
    job11Colleague: Person,
    job12: Person,
    job12Hallkeeper: Person,
    job13: Person,
    job13Hallkeeper: Person,
    job16: Person,
    job17: Person,
    job18: Person,
    job18Hallkeeper: Person,
    job20: Person,
    job20Office: Person,
    job21: Person,
    job21Client: Person,
  }),
  people: z.object({ admin: Person, manager: Person, staff: Person, sales: Person, hallkeeper: Person, client: Person }),
  replyToAnEnquiry: z.object({ enquiryId: z.uuid(), name: z.string().min(1), email: z.string().regex(/@example\.test$/u) }),
  checkADate: z.object({ clock: Instant, date: z.iso.date(), confirmed: SeededRecord, hold: SeededRecord, freeRoom: Room }),
  placeAHold: z.object({ enquiryId: z.uuid(), name: z.string().min(1), date: z.iso.date(), room: Room, rule: HoldRuleSchema }),
  moveAHold: z.object({ hold: SeededRecord, moveMinutes: z.number().int().positive() }),
  writeAProposal: z.object({
    enquiryId: z.uuid(), name: z.string().min(1), email: z.string().regex(/@example\.test$/u), date: z.iso.date(), guests: z.number().int().positive(), room: Room,
    template: z.object({ name: z.string().min(1), message: z.string().min(1) }),
    lines: z.array(z.object({ description: z.string().min(1), quantity: z.number().int().positive(), unitAmountMinor: z.number().int().positive() })).min(1),
    totalMinor: z.number().int().positive(),
  }),
  today: z.object({ anchoredAt: Instant, confirmed: SeededRecord, hold: SeededRecord, emptyRoom: Room }),
  findAClient: z.object({
    name: z.string().min(1),
    email: z.string().regex(/@example\.test$/u),
    phone: z.string().min(1),
    standsAs: z.object({ contactId: z.uuid(), userId: z.uuid(), leadId: z.uuid() }),
    history: z.object({
      dinnerEnquiry: Filed, weddingEnquiry: Filed, deal: Filed, call: Filed, followUp: Filed, proposal: Filed, proposalVersion: Filed,
      agreement: Filed, signature: Filed, dinnerBooking: Filed, weddingBooking: Filed, dinnerEvent: Filed, weddingEvent: Filed,
    }),
    namesake: z.object({ contactId: z.uuid(), name: z.string().min(1) }),
  }),
  recordAnAgreement: z.object({
    onTheLink: SentProposal.extend({ clientEmail: z.string().regex(/@example\.test$/u) }), onPaper: SentProposal, terms: z.string().min(1), notSigned: z.number().int().positive(),
  }),
  recordADeposit: z.object({ byCard: AskedDeposit, byHand: AskedDeposit, notOnRecord: z.number().int().positive() }),
  confirmABooking: z.object({
    ready: SeededRecord, clientName: z.string().min(1), proposalId: z.uuid(), acceptedVersion: z.number().int().positive(),
    amountMinor: z.number().int().positive(), alsoHeld: SeededRecord,
  }),
  writeANote: z.object({
    name: z.string().min(1),
    contactId: z.uuid(),
    deal: z.object({ id: z.uuid(), title: z.string().min(1), occasion: z.string().min(1), date: z.iso.date() }),
    namesake: z.object({ contactId: z.uuid(), name: z.string().min(1) }),
  }),
  finalNumbers: z.object({
    dinner: SeededRecord.extend({ eventId: z.uuid() }), day: z.iso.date(), enquiryId: z.uuid(), dealId: z.uuid(), proposalId: z.uuid(), configurationId: z.uuid(),
    expected: z.number().int().positive(), departments: z.array(z.string().min(1)).min(1),
  }),
  changeALine: z.object({
    booking: SeededRecord.extend({ eventId: z.uuid() }), configurationId: z.uuid(),
    line: z.object({ name: z.string().min(1), zone: z.string().min(1), quantity: z.number().int().positive() }),
  }),
  answerAClient: z.object({ eventId: z.uuid() }),
  letAClientIn: z.object({ proposalId: z.uuid(), dinner: SeededRecord.extend({ eventId: z.uuid() }) }),
});
export type JourneyStack = z.infer<typeof Manifest>;

const NOT_RUNNING = `The journeys' stack is not answering at ${CONTROL_ORIGIN}. Start it first; the journeys' README says how.`;

let held: JourneyStack | null = null;

/** The seed's manifest, asked of the stack once. */
export async function journeyStack(): Promise<JourneyStack> {
  if (held !== null) return held;
  let answered: Response;
  try {
    answered = await fetch(`${CONTROL_ORIGIN}/journeys/manifest`, { redirect: "error" });
  } catch (error) {
    throw new Error(NOT_RUNNING, { cause: error });
  }
  if (!answered.ok) throw new Error(NOT_RUNNING);
  held = Manifest.parse(await answered.json());
  return held;
}

/** Whether the stack says its API is up. */
export async function stackIsReady(): Promise<boolean> {
  try {
    return (await fetch(`${CONTROL_ORIGIN}/journeys/ready`, { redirect: "error" })).ok;
  } catch {
    return false;
  }
}

/** One message as the mail provider was handed it. */
const HandedMessage = z.object({ to: z.unknown(), from: z.unknown(), subject: z.unknown(), html: z.unknown(), key: z.string().nullable() });
export type HandedMessage = z.infer<typeof HandedMessage>;

/** The messages the stand-in mail provider was handed, the oldest first. It keeps them and sends nothing. */
export async function messagesHandedToTheMailProvider(): Promise<readonly HandedMessage[]> {
  const answered = await fetch(`${CONTROL_ORIGIN}/journeys/messages`, { redirect: "error" });
  return z.object({ messages: z.array(HandedMessage) }).parse(await answered.json()).messages;
}

/**
 * Answers this context's browser for the card provider's payment page, from
 * the stand-in on this machine, which takes no card and moves no money. The
 * page keeps the provider's own address, as the product asks for no other.
 * Called after countHands, whose fence would refuse that address.
 */
export async function answerForTheCardProvider(context: BrowserContext): Promise<void> {
  await context.route("https://checkout.stripe.com/**", async (route) => {
    const asked = route.request();
    const answered = await fetch(`${CONTROL_ORIGIN}${new URL(asked.url()).pathname}`, { method: asked.method(), redirect: "error" });
    await route.fulfill({
      status: answered.status, contentType: answered.headers.get("content-type") ?? "text/plain", body: Buffer.from(await answered.arrayBuffer()),
    });
  });
}

/** The person as the app holds them once signed in. */
function identityOf(person: JourneyPerson): Record<string, unknown> {
  return { id: person.id, email: person.email, name: person.name, role: person.role, platformRole: "none", venueId: person.venueId };
}

/**
 * Signs this person in for every page of the context, before the app mounts.
 * `metTheDiaryBefore` marks the Diary's one-time welcome as already read on
 * this device, the way the Diary itself records it: a journey counts the
 * everyday job, and the welcome is shown once, on a first visit.
 */
export async function signIn(context: BrowserContext, person: JourneyPerson, options: { readonly metTheDiaryBefore?: boolean } = {}): Promise<void> {
  await context.addInitScript((planted) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true });
    // A real API stands behind this sign-in, so the live channel opens as it does for anyone.
    Object.defineProperty(window, "__OMNITWIN_E2E_LIVE__", { value: true });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: planted.user });
    if (planted.welcomeKey !== null) {
      try {
        window.localStorage.setItem(planted.welcomeKey, "1");
      } catch {
        // A blank page has no storage; the app's own pages do.
      }
    }
  }, { user: identityOf(person), welcomeKey: options.metTheDiaryBefore === true ? `venviewer:diary-welcome-seen:${person.id}` : null });
}

/** Nobody is signed in on this device yet: how a letter's link is opened for the first time. */
export async function signedOut(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: null });
  });
}

/**
 * Opens the app where sign-in leaves a person and waits for the first screen
 * of their role. A journey's count starts here. The screen is named by the
 * journey, so a role that starts landing somewhere else fails it.
 */
export async function landAfterSignIn(page: Page, firstScreen: "/dashboard" | "/hallkeeper/today"): Promise<void> {
  await page.goto("/app");
  await expect(page).toHaveURL((url) => url.pathname === firstScreen);
}

/** Half of what the API answers one person in a minute (packages/api, middleware/rate-limits.ts). */
const QUESTIONS_AT_MOST = 50;

/**
 * Counts what this page asks of the API, from before its first screen. A
 * person does the next job in the same minute, so one job may ask for no more
 * than half of what the API answers them in it. The check is made, and the
 * number said, by the function this gives back.
 */
export function countQuestions(page: Page): (job: number) => void {
  let asked = 0;
  page.on("request", (request) => { if (request.method() !== "OPTIONS" && new URL(request.url()).origin === API_ORIGIN) asked += 1; });
  return (job) => {
    process.stdout.write(`Job ${String(job)} asked the API ${String(asked)} questions, on a development build, which asks some of them twice.\n`);
    expect(asked, `job ${String(job)}: what the page asked of the API`).toBeGreaterThan(0);
    expect(asked, `job ${String(job)}: what the page asked of the API`).toBeLessThanOrEqual(QUESTIONS_AT_MOST);
  };
}

/** The API as this member of staff: for reading a result back, never for doing the job. */
export async function asMemberOfStaff(person: JourneyPerson): Promise<APIRequestContext> {
  return request.newContext({ baseURL: API_ORIGIN, extraHTTPHeaders: { authorization: `Bearer ${JSON.stringify(identityOf(person))}` } });
}

/** The API as the venue's client, on their own account: for what they did before the job began, and for what they are told of it. */
export const asTheClient = asMemberOfStaff;

async function read<T>(api: APIRequestContext, path: string, schema: z.ZodType<T>): Promise<T> {
  // A redirect is not followed: the read-back answers from the stack's own API or not at all.
  const answered = await api.get(path, { maxRedirects: 0 });
  expect(answered.status(), `${path} answered ${String(answered.status())}`).toBe(200);
  return z.object({ data: schema }).parse(await answered.json()).data;
}

/** The venue's Diary between two instants, as stored. */
export async function readDiary(api: APIRequestContext, venueId: string, from: string, to: string): Promise<CalendarResponse> {
  return read(api, `/calendar?${new URLSearchParams({ venueId, from, to }).toString()}`, CalendarResponseSchema);
}

/** One booking, as stored. */
export async function readBooking(api: APIRequestContext, bookingId: string): Promise<Booking> {
  return read(api, `/bookings/${bookingId}`, BookingSchema);
}

/** A layout's setup sheet for one event, as it is served now: with every line the venue has changed on it. */
export async function readSheet(api: APIRequestContext, configurationId: string, eventId: string): Promise<HallkeeperSheetV2> {
  return read(api, `/hallkeeper/${configurationId}/v2?${new URLSearchParams({ eventId }).toString()}`, HallkeeperSheetV2Schema);
}

/** What a booking has on record of what its venue asks for, and what each confirmation of it rested on, as stored. */
export async function readReadiness(api: APIRequestContext, bookingId: string): Promise<BookingReadiness> {
  return read(api, `/bookings/${bookingId}/readiness`, BookingReadinessSchema);
}

/** The notices this member of staff has been given, read or not. */
export async function readNotices(api: APIRequestContext): Promise<readonly Notification[]> {
  return read(api, "/notifications?status=all&limit=100", z.array(NotificationSchema));
}

/** One client's file, as stored, opened from their People Book person. */
export async function readClientFile(api: APIRequestContext, contactId: string): Promise<LiveClientFile> {
  return read(api, `/clients/file/contact/${contactId}`, LiveClientFileSchema);
}

/** Each deposit asked for on a proposal and how it stands, as stored. */
export async function readDeposits(api: APIRequestContext, proposalId: string): Promise<StaffDepositView> {
  return read(api, `/proposals/${proposalId}/deposit`, StaffDepositViewSchema);
}

/** The payments the venue wrote down on a proposal, as stored. */
export async function readPayments(api: APIRequestContext, proposalId: string): Promise<ProposalPayments> {
  return read(api, `/proposals/${proposalId}/payments`, ProposalPaymentsSchema);
}

/** The same payments as the client's own link is given them, asked as nobody in particular. */
export async function readPaymentsOnTheLink(linkToken: string): Promise<ClientPayments> {
  const anybody = await request.newContext({ baseURL: API_ORIGIN });
  try {
    return await read(anybody, `/proposal-share/${linkToken}/payments`, ClientPaymentsSchema);
  } finally {
    await anybody.dispose();
  }
}

/** How many accepted proposals have no deposit on record now, as the Proposals desk counts them. */
export async function countDepositsNotOnRecord(api: APIRequestContext): Promise<number> {
  const answered = await api.get("/proposals/desk?limit=1", { maxRedirects: 0 });
  expect(answered.status(), `the Proposals desk answered ${String(answered.status())}`).toBe(200);
  return z.object({ depositsToCome: z.number().int().nonnegative() }).parse(await answered.json()).depositsToCome;
}

/** Each version of a proposal's agreement, with the client's own signature where they gave one on their link, as stored. */
export async function readAgreementVersions(api: APIRequestContext, proposalId: string): Promise<StaffContractView> {
  return read(api, `/proposals/${proposalId}/contract`, StaffContractViewSchema);
}

/** Where a proposal's agreement stands, and the signatures the venue wrote down on it, as stored. */
export async function readAgreement(api: APIRequestContext, proposalId: string): Promise<ProposalAgreement> {
  return read(api, `/proposals/${proposalId}/agreement`, ProposalAgreementSchema);
}

/** What the client's own link says of a signature the venue wrote down, asked as nobody in particular. */
export async function readAgreementOnTheLink(linkToken: string): Promise<ClientAgreementRecord> {
  const anybody = await request.newContext({ baseURL: API_ORIGIN });
  try {
    return await read(anybody, `/proposal-share/${linkToken}/contract/record`, ClientAgreementRecordSchema);
  } finally {
    await anybody.dispose();
  }
}

/** The client asks the house for something on their own event, as their page sends it. */
export async function askTheHouse(client: APIRequestContext, eventId: string, wish: Omit<ClientCreateRequest, "idempotencyKey">): Promise<VenueRequest> {
  const idempotencyKey = randomUUID();
  const answered = await client.post(`/events/${eventId}/requests`, {
    data: { ...wish, idempotencyKey }, headers: { "idempotency-key": idempotencyKey }, maxRedirects: 0,
  });
  expect(answered.status(), "the client's request was made").toBe(201);
  return z.object({ data: VenueRequestSchema }).parse(await answered.json()).data;
}

/** The client's own requests on their event, as they are given them. */
export async function readTheirRequests(client: APIRequestContext, eventId: string): Promise<readonly VenueRequest[]> {
  return read(client, `/events/${eventId}/requests`, z.array(VenueRequestSchema));
}

/** What the client's event page is told in words, in the order it was said. */
export async function readWhatTheyAreTold(client: APIRequestContext, eventId: string): Promise<readonly Message[]> {
  return (await read(client, `/events/${eventId}/conversation?after=0`, ConversationSnapshotSchema)).messages;
}

/** Who on the client's side can open an event's own page, and what is known of each one's letter, as the venue is given it. */
export async function readWhoCanOpen(api: APIRequestContext, eventId: string): Promise<EventParticipants> {
  return read(api, `/events/${eventId}/participants`, EventParticipantsSchema);
}

/** An event's guest numbers, with every record that holds a copy of them, as stored. */
export async function readNumbers(api: APIRequestContext, eventId: string): Promise<EventNumbersReading> {
  return read(api, `/events/${eventId}/numbers`, EventNumbersReadingSchema);
}

/** Who knows those numbers, and in whose word, as stored. */
export async function readWhoKnows(api: APIRequestContext, eventId: string): Promise<NumbersSeen> {
  return read(api, `/events/${eventId}/numbers-seen`, NumbersSeenSchema);
}

/** The events of the days ahead whose numbers a department has yet to be told. */
export async function readNumbersToPassOn(api: APIRequestContext): Promise<NumbersToPassOn> {
  return read(api, "/events/numbers-to-pass-on", NumbersToPassOnSchema);
}

const DeskProposals = z.array(z.object({ id: z.uuid(), enquiryId: z.uuid().nullable(), opportunityId: z.uuid().nullable(), title: z.string(), status: z.string(), currentVersion: z.number().int() }));

/** The proposals made for one enquiry, as the Proposals desk is given them. */
export async function readProposalsFor(api: APIRequestContext, enquiryId: string): Promise<z.infer<typeof DeskProposals>> {
  return (await read(api, "/proposals/desk?limit=100", DeskProposals)).filter((proposal) => proposal.enquiryId === enquiryId);
}

/** What a proposal's latest version says, as stored: the client's page reads the same. */
export async function readLatestVersion(api: APIRequestContext, proposalId: string): Promise<{ readonly version: number; readonly payload: ProposalVersionPayload }> {
  return read(api, `/proposals/${proposalId}/versions/latest`, z.object({ version: z.number().int().positive(), payload: ProposalVersionPayloadSchema }));
}

/** The letters a proposal has gone to its client in, as stored. */
export async function readProposalLetters(api: APIRequestContext, proposalId: string): Promise<ProposalEmails> {
  return read(api, `/proposals/${proposalId}/emails`, ProposalEmailsSchema);
}

/** Where a deal stands in the Pipeline, as stored. */
export async function readDealStage(api: APIRequestContext, dealId: string): Promise<string> {
  return (await read(api, `/opportunities/${dealId}`, z.object({ opportunity: z.object({ stage: z.string() }) }))).opportunity.stage;
}

/** How many guests a deal is for, as the Pipeline is given it. */
export async function readDealGuests(api: APIRequestContext, dealId: string): Promise<number | null> {
  return (await read(api, `/opportunities/${dealId}`, z.object({ opportunity: z.object({ guestCount: z.number().nullable() }) }))).opportunity.guestCount;
}

/** By how many guests a line put on this proposal now is counted. */
export async function readGuestsForANewLine(api: APIRequestContext, proposalId: string): Promise<number | null> {
  const { now } = (await read(api, `/proposals/${proposalId}/versions/next`, ProposalNextVersionSchema)).facts;
  return now.guestsGuaranteed ?? now.guestCount;
}

/** What a paper of the house says, page after page, as it would be printed now. */
export async function readPaper(api: APIRequestContext, path: string): Promise<string> {
  const answered = await api.get(path, { maxRedirects: 0 });
  expect(answered.status(), `${path} answered ${String(answered.status())}`).toBe(200);
  return readPdfPages(await answered.body()).map((page) => page.text).join("\n").replace(/\s+/gu, " ");
}

/** The handoff pack of an event's layout, made now; the same one again while nothing in it has changed. */
export async function makeHandoffPack(api: APIRequestContext, configurationId: string, eventId: string): Promise<OpsHandoffPackBundle> {
  const answered = await api.post(`/ops/handoff-packs/from-configuration/${configurationId}`, { data: { eventId }, maxRedirects: 0 });
  expect([200, 201], `the handoff pack was made: ${String(answered.status())}`).toContain(answered.status());
  return z.object({ data: OpsHandoffPackBundleSchema }).parse(await answered.json()).data;
}

/** A handoff pack as it was made. */
export async function readHandoffPack(api: APIRequestContext, packId: string): Promise<OpsHandoffPackBundle> {
  return read(api, `/ops/handoff-packs/${packId}`, OpsHandoffPackBundleSchema);
}

/** How many requests at this person's venue wait for them to answer. */
export async function readRequestsWaiting(api: APIRequestContext): Promise<number> {
  return (await read(api, "/requests/waiting", RequestsWaitingSchema)).count;
}

const StoredEnquiry = z.object({
  id: z.uuid(),
  name: z.string(),
  email: z.string().nullable(),
  guestPhone: z.string().nullable(),
  spaceId: z.uuid(),
  roomChosen: z.boolean(),
  preferredDate: z.string().nullable(),
  eventType: z.string().nullable(),
  estimatedGuests: z.number().nullable(),
  message: z.string().nullable(),
  source: z.string().nullable(),
  state: z.string(),
  loggedByUserId: z.uuid().nullable(),
  firstResponseChannel: z.string().nullable(),
  firstResponseBy: z.string().nullable(),
});
export type StoredEnquiry = z.infer<typeof StoredEnquiry>;

/** The venue's enquiries, newest first, as stored. */
export async function readEnquiries(api: APIRequestContext, venueId: string): Promise<readonly StoredEnquiry[]> {
  return read(api, `/enquiries?${new URLSearchParams({ venueId, order: "created_desc", limit: "50" }).toString()}`, z.array(StoredEnquiry));
}

/** The letters an enquiry has been answered with, as stored. */
export async function readReplies(api: APIRequestContext, enquiryId: string): Promise<EnquiryReplies> {
  return read(api, `/enquiries/${enquiryId}/replies`, EnquiryRepliesSchema);
}

/** The People Book people a name finds: each human once. */
export async function findPeople(api: APIRequestContext, name: string): Promise<readonly { readonly id: string; readonly name: string | null }[]> {
  const Found = z.object({ people: z.array(z.object({ ref: z.object({ kind: z.string(), id: z.uuid() }), name: z.string().nullable() })) });
  const { people } = await read(api, `/clients/search?${new URLSearchParams({ q: name }).toString()}`, Found);
  return people.filter((person) => person.ref.kind === "contact").map((person) => ({ id: person.ref.id, name: person.name }));
}

/** The notes on somebody, newest first, as stored. */
export async function readNotesOn(api: APIRequestContext, venueId: string, contactId: string): Promise<NotesPage> {
  return read(api, `/venues/${venueId}/notes?${new URLSearchParams({ contact: contactId }).toString()}`, NotesPageSchema);
}

/** What the venue's rooms were seen doing between two instants, as stored. */
export async function readObservations(api: APIRequestContext, venueId: string, from: string, to: string): Promise<readonly SlotObservation[]> {
  return read(api, `/venues/${venueId}/observations?${new URLSearchParams({ from, to }).toString()}`, z.array(SlotObservationSchema));
}

/** The venue's nights as the office's list has them, the newest first. */
export async function readNights(api: APIRequestContext, venueId: string): Promise<Nights> {
  return read(api, `/venues/${venueId}/nights`, NightsSchema);
}

/** One night of the venue, by its date, as stored. */
export async function readNight(api: APIRequestContext, venueId: string, day: string): Promise<Night> {
  return read(api, `/venues/${venueId}/nights/${day}`, NightSchema);
}

/** A time of day in the venue's own zone, as the Diary writes it: "13:00". */
export function venueTime(instant: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(instant));
}

/** A day in the venue's own zone, as the Diary writes one beside a hold: "Fri 30 May". */
export function venueDay(instant: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short", day: "numeric", month: "short" }).formatToParts(new Date(instant));
  const part = (type: Intl.DateTimeFormatPartTypes): string => parts.find((one) => one.type === type)?.value ?? "";
  return `${part("weekday")} ${part("day")} ${part("month")}`;
}

/** Pounds as every page writes them: "£1,250.00". */
export function pounds(minor: number): string {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(minor / 100);
}

/** The words as a pattern that matches them exactly. */
export function exactly(words: string): string {
  return words.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}
