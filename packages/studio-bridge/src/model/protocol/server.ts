import type { ConfigurationReviewStatus, PlanDocumentV1, PlanEnvelopeV1, PlanReader, PlanViewReason, PlanWithheldSection } from "@omnitwin/types";
import { PLAN_BODY_LIMIT_BYTES, PLAN_ENVELOPE_SCHEMA, READABLE_PLAN_DOCUMENTS, STUDIO_FURNISHED_ROOMS } from "@omnitwin/types";
import { PLAN_DOCUMENT_FRAME, PLAN_DOCUMENT_LIMITS, PLAN_DOCUMENT_SCHEMA, planDocumentDigest, planDocumentShown, planPieceCount } from "@omnitwin/types/plan-document";
import type { PlanAct, PlanAround } from "@omnitwin/types/plan-around";
import { isEmptyPlanBrief } from "@omnitwin/types/plan-brief";
import { planGuestDayHasCome, planGuestDayToGo, planGuestEventDay, planGuestPlanDay, planGuestRemovalDay, type PlanGuestDayNoted, type PlanGuestsSaveRequest } from "@omnitwin/types/plan-guests";
import { isIdOfASecret, planIdOfSecret } from "@omnitwin/types/plan-new-id";
import { PlanSaveRequestSchema, planSaveIssues, type PlanRefusalCode, type PlanSaveAnswer, type PlanSaveRequest, type PlanSentDocumentV1, type PreviousSaveLanded } from "@omnitwin/types/plan-save";
import { planSaveId, planSaveIdKind, planSaveIdStands } from "@omnitwin/types/plan-save-id";
import { clipListedText, PLAN_ERASED_WORD, PLAN_LISTED_TEXT_FIELDS } from "@omnitwin/types/plan-texts";
import type { EnquiryRequest, HistoryRequest, LinksRequest, NetworkAnswer, RequestAuth } from "../../ports/index.js";
import { claimed, hoursUntilRemoved, mayClaim } from "./claim.js";
import { enquired, enquiryOf } from "./enquiries.js";
import { askedOfHistory, broughtBackAnswer } from "./history.js";
import { guestsMark, guestsShown, NO_GUESTS, refusedGuests, savedGuests, shutTo, takenAway, type GuestsAskedOf, type KeptGuests } from "./kept-guests.js";
import { askedOfLinks, askedOfPaper, mayShare, type ServerLink } from "./links.js";
import { A_NAME, mayOf, movedTo, reviewed, rewordedParts, sentOf, type ReviewParts } from "./review.js";

// ---------------------------------------------------------------------------
// The platform, as contract 4.3 and 4.4 write it, in memory.
//
// Every state of it is plain data that nothing changes in place, so a search
// can hold many of them. The save id, the digest and the shapes are judged by
// the platform's own functions; the order of the refusals is the contract's.
// ---------------------------------------------------------------------------

export interface ServerVersion {
  readonly revision: number;
  readonly document: PlanSentDocumentV1;
  /** Whose browser sent it, or who else wrote it: for the judge, never for an answer. */
  readonly by: string;
  /** Who was signed in at the save that made it. */
  readonly person?: string | null;
  readonly at: string;
  readonly saveId: string | null;
  /** Which earlier version was brought back with it. */
  readonly back?: number;
  /** What stood here before the older planner wrote over it with no new revision: for the judge too. */
  readonly before?: readonly PlanSentDocumentV1[];
}
export interface ServerPlan extends ReviewParts {
  readonly id: string;
  readonly code: string | null;
  readonly spaceSlug: string;
  readonly format: 1 | 2;
  readonly owner: string | null;
  readonly secret: string | null;
  /** Linked to an event, handed over, or in a proposal: then it is never put in an account. */
  readonly inVenueWork?: true;
  readonly review: ConfigurationReviewStatus;
  /** When it was last sent to the venue. */
  readonly sentAt: string | null;
  readonly removals: number;
  readonly notesRemovedAt: number;
  readonly versions: readonly ServerVersion[];
  /** Save records: which revision each made, and whether its id was worked out from a document with notes. */
  readonly saves: Readonly<Record<string, { readonly revision: number; readonly withNotes: boolean }>>;
}
/** `sendRoute` is closed where it is not named, as on the platform: the sessions that send open it. */
export interface Switches { readonly saveRoute: "closed" | "open"; readonly adoption: "closed" | "open"; readonly newPlans: "closed" | "open"; readonly sendRoute?: "closed" | "open" }
export interface ServerState {
  readonly plans: Readonly<Record<string, ServerPlan>>;
  /** The venue's own people. A review leaves them free, as it does the venue's admin, but for those in `held`: its managers. */
  readonly staff: readonly string[];
  readonly held?: readonly string[];
  /** The platform's own administrators: every plan is open to them, and no review holds them. */
  readonly platform?: readonly string[];
  readonly names: Readonly<Record<string, string>>;
  readonly switches: Switches;
  /** The links that only show a plan, in the order they were made. None where they are not named. */
  readonly links?: readonly ServerLink[];
  /** What the venue's diary has around a plan, by the plan's id. Where it is not named no page is heard to ask. The acts of its events stand here as the venue is told them, and `mayChoose` for its people. */
  readonly around?: Readonly<Record<string, PlanAround>>;
  /** The guests that are kept with the plans, by the plan's id. Where it is not named the platform keeps none with any. */
  readonly guests?: Readonly<Record<string, ServerGuests>>;
  /** They stay where they are, and nobody is told of them or can change them. */
  readonly guestsClosed?: true;
  /** The day on which the event of a plan is over, in the venue's diary. */
  readonly diaryDays?: Readonly<Record<string, string>>;
  /** Those of the staff who set out the room: of the guests they are told which seats are taken. */
  readonly floor?: readonly string[];
}
/** `changedOn`: the day on which somebody last changed them. `noted`: the day they were to go on then, for the week that they stay once it is another one. */
export interface ServerGuests extends KeptGuests {
  readonly changedOn?: string;
  readonly noted?: PlanGuestDayNoted | null;
  /** What somebody has said of the event's day for the guests alone, and the plan's own date at that time. */
  readonly said?: { readonly day: string; readonly insteadOf: string | null } | null;
}

export type WorldAct =
  | { readonly type: "colleague-saves"; readonly planId: string; readonly document: PlanSentDocumentV1 }
  /** Whatever stands, with one piece more: somebody works on what they see. */
  | { readonly type: "colleague-adds"; readonly planId: string; readonly piece: PlanSentDocumentV1["room"]["pieces"][number] }
  /** It moves every piece, or writes this on the label of the first and moves none: with nothing in it, the label goes. */
  | { readonly type: "older-route-writes"; readonly planId: string; readonly movesRevision: boolean; readonly label?: string; readonly clearsNotes?: true }
  | { readonly type: "retention-pass"; readonly planId: string }
  /** A person's name, or all that they are known by. */
  | { readonly type: "erasure"; readonly planId: string; readonly name: string | readonly string[] }
  /** `note`: what the venue writes with it, where a case wants words of its own. */
  | { readonly type: "review"; readonly planId: string; readonly status: ConfigurationReviewStatus; readonly note?: string | null }
  | { readonly type: "claim"; readonly planId: string; readonly by: string }
  | { readonly type: "delete"; readonly planId: string }
  | { readonly type: "purge-save-records"; readonly planId: string }
  | { readonly type: "switches"; readonly switches: Switches };

export type Asked =
  | { readonly what: "load" | "state" | "paper" | "around"; readonly ref: string; readonly auth: RequestAuth }
  /** `ref` is the plan that is chosen. */
  | { readonly what: "choose"; readonly ref: string; readonly auth: RequestAuth; readonly eventId: string; readonly actId: string; readonly revision: number }
  | { readonly what: "guests"; readonly ref: string; readonly auth: RequestAuth; readonly body: PlanGuestsSaveRequest }
  | { readonly what: "guests-day"; readonly ref: string; readonly auth: RequestAuth; readonly day: string }
  | { readonly what: "withdraw"; readonly ref: string; readonly auth: RequestAuth }
  | { readonly what: "claim"; readonly ref: string; readonly auth: RequestAuth }
  | { readonly what: "save"; readonly ref: string; readonly auth: RequestAuth; readonly saveId: string; readonly body: unknown }
  | { readonly what: "send"; readonly ref: string; readonly auth: RequestAuth; readonly key: string; readonly body: unknown }
  /** With no token, whoever is there. `ref` is the plan it brings. */
  | { readonly what: "enquire"; readonly ref: string; readonly auth: RequestAuth; readonly key: string; readonly body: EnquiryRequest }
  | { readonly what: "make"; readonly auth: RequestAuth; readonly body: { readonly id: string; readonly venueSlug: string; readonly spaceSlug: string } }
  | { readonly what: "links"; readonly ref: string; readonly auth: RequestAuth; readonly does: LinksRequest }
  | { readonly what: "history"; readonly ref: string; readonly auth: RequestAuth; readonly does: HistoryRequest }
  | { readonly what: "new-open" };

const NOTHING_AROUND: PlanAround = { revision: null, events: [], further: 0, stock: null };

export const VENUE = { id: "f1000000-0000-4000-8000-000000000001", slug: STUDIO_FURNISHED_ROOMS[0]?.venueSlug ?? "", name: "The venue" } as const;
export const tokenOf = (person: string): string => `token of ${person}`;

export function currentOf(plan: ServerPlan): ServerVersion {
  const version = plan.versions.at(-1);
  if (version === undefined) throw new Error("A plan in the made-up world has no version");
  return version;
}

export function emptyDocument(): PlanSentDocumentV1 {
  return { schema: PLAN_DOCUMENT_SCHEMA, frame: PLAN_DOCUMENT_FRAME, room: { pieces: [], tableSets: null }, rigidGroups: null, counts: { plannedGuests: null }, brief: null };
}

const json = (status: number, body: unknown): NetworkAnswer => ({ kind: "response", status, isJson: true, json: body });
const refusal = (status: number, code: PlanRefusalCode | "FST_ERR_CTP_BODY_TOO_LARGE" | "FORBIDDEN" | "NOT_FOUND" | "CONFIGURATION_CHANGED_DURING_FREEZE" | "INVALID_TRANSITION", error: string, details?: unknown): NetworkAnswer =>
  json(status, details === undefined ? { error, code } : { error, code, details });

const withheldFor = (reader: PlanReader): readonly PlanWithheldSection[] => (reader === "link" ? ["notes", "brief"] : []);
const digests = new WeakMap<object, Map<string, string>>();

/** A version's digest as a reader is given it. */
export function digestFor(document: PlanSentDocumentV1, withheld: readonly PlanWithheldSection[]): string {
  const known = digests.get(document) ?? new Map<string, string>();
  digests.set(document, known);
  const as = [...withheld].sort().join(" ");
  const digest = known.get(as) ?? planDocumentDigest(planDocumentShown(document, withheld));
  known.set(as, digest);
  return digest;
}

interface Caller { readonly person: string | null; readonly secret: string | null }

function callerOf(auth: RequestAuth, server: ServerState): Caller | null {
  if (auth.token === null) return { person: null, secret: auth.claimSecret };
  const person = Object.keys(server.names).find((id) => tokenOf(id) === auth.token);
  return person === undefined ? null : { person, secret: auth.claimSecret };
}

function readerOf(plan: ServerPlan, caller: Caller, server: ServerState): PlanReader | null {
  const { person, secret } = caller;
  if (person !== null && server.staff.includes(person)) return "venue";
  if (person !== null && server.platform?.includes(person) === true) return "platform";
  if (person !== null && plan.owner === person) return "owner";
  if (plan.owner !== null) return null;
  return plan.secret !== null && secret === plan.secret ? "maker" : "link";
}

/** Whether the plan is open to them at all. */
export function isOpenTo(server: ServerState, planId: string, caller: Caller): boolean {
  const plan = server.plans[planId];
  return plan !== undefined && readerOf(plan, caller, server) !== null;
}

/** Whether the platform gives this caller the plan's notes. One who may not read the plan is given nothing to compare. */
export function showsNotes(server: ServerState, planId: string, caller: Caller): boolean {
  const plan = server.plans[planId];
  const reader = plan === undefined ? null : readerOf(plan, caller, server);
  return reader === null || !withheldFor(reader).includes("notes");
}

const REVIEW: Readonly<Partial<Record<ConfigurationReviewStatus, PlanViewReason>>> = { submitted: "sent", under_review: "in-review", approved: "approved", archived: "archived" };

/** Whether a review leaves them free to change the plan. */
const isFreeOfIt = (server: ServerState, { person }: Caller): boolean =>
  person !== null && (server.platform?.includes(person) === true || (server.staff.includes(person) && server.held?.includes(person) !== true));

function verdictOf(plan: ServerPlan, isFree: boolean, switches: Switches): { readonly code: "SAVING_NOT_OPEN" | "ROOM_NOT_FURNISHED" | "CONFIG_LOCKED"; readonly reason: PlanViewReason } | null {
  // The lock never holds the venue's administrators.
  const review = isFree ? null : REVIEW[plan.review] ?? null;
  const furnished = STUDIO_FURNISHED_ROOMS.some((room) => room.spaceSlug === plan.spaceSlug);
  const reason = review ?? (furnished ? "saving-not-open" : "room-not-furnished");
  if (switches.saveRoute === "closed") return { code: "SAVING_NOT_OPEN", reason };
  if (!furnished) return { code: "ROOM_NOT_FURNISHED", reason };
  if (plan.format === 1 && switches.adoption === "closed") return { code: "SAVING_NOT_OPEN", reason };
  return review === null ? null : { code: "CONFIG_LOCKED", reason };
}

type Handled = { readonly server: ServerState; readonly answer: NetworkAnswer };

/** One request in, one answer out, at once. Whether and when the answer reaches anybody is the network's to say. */
export function handle(server: ServerState, asked: Asked, from: string, now: string): Handled {
  const only = (answer: NetworkAnswer): Handled => ({ server, answer });
  if (asked.what === "new-open") return only(json(200, { data: { open: server.switches.newPlans === "open" && server.switches.saveRoute === "open" } }));
  if (asked.what === "save") {
    const wrong = wrongShape(asked);
    if (wrong !== null) return only(wrong);
  }
  const caller = callerOf(asked.auth, server);
  if (asked.what === "claim") {
    const { plan, answer } = claimed(server.plans[asked.ref], { person: caller?.person ?? null, secret: asked.auth.claimSecret, hasToken: asked.auth.token !== null });
    return { server: plan === null ? server : withPlan(server, plan), answer };
  }
  if (asked.what === "enquire") {
    const { plan, answer } = enquired(server, { key: asked.key, body: asked.body, secret: asked.auth.claimSecret }, (known) => ({ current: currentOf(known), digest: digestFor(currentOf(known).document, []) }), now);
    return { server: plan === null ? server : withPlan(server, plan), answer };
  }
  if (asked.what === "withdraw" || asked.what === "send") return ofItsReview(server, asked, caller, now);
  if (caller === null) return only(refusal(401, "SIGN_IN_ENDED", "Your sign-in has ended. Sign in again, or open this without signing in."));
  if (asked.what === "make") return made(server, asked.body, caller, now);
  const plan = Object.values(server.plans).find((known) => known.id === asked.ref || known.code === asked.ref);
  const reader = plan === undefined ? null : readerOf(plan, caller, server);
  if (plan === undefined || (reader === null && caller.person === null)) return only(refusal(404, "PLAN_NOT_FOUND", "This plan was not found."));
  if (reader === null) return only(refusal(403, "PLAN_NOT_YOURS", "This plan is not open to your account."));
  switch (asked.what) {
    case "load": return only(json(200, { data: envelopeOf(server, plan, reader, caller, now) }));
    case "state": return only(stateOf(server, plan, reader, caller, now));
    case "paper": return only(askedOfPaper(plan, mayShare(plan, reader, caller.person), currentOf(plan)));
    case "around": return only(json(200, { data: ["owner", "venue", "platform"].includes(reader) ? aroundOf(server, plan, reader !== "owner") : NOTHING_AROUND }));
    case "choose": return chosen(server, plan, reader, caller, asked, now);
    case "guests": return seated(server, plan, reader, caller, asked.body, now);
    case "guests-day": return dayIsSaid(server, plan, reader, caller, asked.day, now);
    case "links": return askedOfLinks(server, plan, mayShare(plan, reader, caller.person), asked.does, now);
    case "save": return save(server, plan, reader, caller, asked.saveId, asked.body as PlanSaveRequest, from, now);
    case "history": {
      const told = askedOfHistory(server, plan, reader, caller.person, asked.does);
      return "answer" in told ? only(told.answer) : broughtBack(server, plan, reader, caller, told.save, from, now);
    }
  }
}

const guestsOf = (server: ServerState, { id }: ServerPlan): ServerGuests => server.guests?.[id] ?? NO_GUESTS;

/** Who is asking, and when the guests go: on the day after the one that the plan names, or after the last change of them. */
function askedOfGuests(server: ServerState, plan: ServerPlan, reader: PlanReader, person: string | null, changedDay: string | null, now: string): GuestsAskedOf & { readonly day: string | null; readonly planDay: string | null } {
  const sees = reader === "platform" || (person !== null && server.floor?.includes(person) === true) ? "seats" : reader === "owner" || reader === "venue" ? "names" : null;
  const date = currentOf(plan).document.brief?.date ?? "", dates = { diaryDay: server.diaryDays?.[plan.id] ?? null, briefDay: date === "" ? null : date, enquiryDay: null };
  const today = now.slice(0, 10), { set, noted = null, said = null } = guestsOf(server, plan), day = planGuestRemovalDay({ ...dates, changedDay, said }), eventDay = planGuestEventDay({ ...dates, changedDay, said });
  return {
    shows: sees, isOpen: server.guests !== undefined && server.guestsClosed !== true, isPreview: plan.owner === null, today, event: eventDay === null ? null : { day: eventDay, inDiary: dates.diaryDay !== null }, day,
    removeOn: day === null || set.cards.length + set.waiting.length === 0 ? day : planGuestDayToGo(day, noted, today), dayOfNobody: planGuestRemovalDay({ ...dates, changedDay: null, said }), planDay: planGuestPlanDay(dates),
  };
}
const guestsSeen = (server: ServerState, plan: ServerPlan, reader: PlanReader, { person }: Caller, now: string): GuestsAskedOf => askedOfGuests(server, plan, reader, person, guestsOf(server, plan).changedOn ?? null, now);

/** The day until which the guests of a plan are kept as it stands, the one by its event alone, and the event's own. Null: nothing says one. */
export function guestDays(server: ServerState, planId: string, now: string): { readonly removeOn: string | null; readonly byEvent: string | null; readonly eventDay: string | null } {
  const plan = server.plans[planId];
  if (plan === undefined) return { removeOn: null, byEvent: null, eventDay: null };
  const { removeOn, day, event } = askedOfGuests(server, plan, "owner", null, guestsOf(server, plan).changedOn ?? null, now);
  return { removeOn, byEvent: day, eventDay: event?.day ?? null };
}

function seated(server: ServerState, plan: ServerPlan, reader: PlanReader, { person }: Caller, body: PlanGuestsSaveRequest, now: string): Handled {
  const today = now.slice(0, 10), had = guestsOf(server, plan);
  const asked = askedOfGuests(server, plan, reader, person, today, now), { day, removeOn } = asked, { kept, answer } = savedGuests(had, body, asked, now);
  return { server: kept === had ? server : { ...server, guests: { ...server.guests, [plan.id]: { ...kept, said: had.said ?? null, changedOn: today, noted: day === null || removeOn === null ? null : { day, from: removeOn } } } }, answer: json(answer.status, answer.json) };
}

/** The event's day, said for the guests alone by whoever may change them. */
function dayIsSaid(server: ServerState, plan: ServerPlan, reader: PlanReader, { person }: Caller, eventDay: string, now: string): Handled {
  const no = (answer: { readonly status: number; readonly json: unknown }): Handled => ({ server, answer: json(answer.status, answer.json) });
  const had = server.guests?.[plan.id], of = askedOfGuests(server, plan, reader, person, had?.changedOn ?? null, now), isShut = shutTo(of);
  if (isShut !== null) return no(isShut);
  // Nobody was ever written down, so there is nobody whose day it could be.
  if (had === undefined) return no(refusedGuests(409, "GUESTS_CONFLICT", { currentRevision: 0 }));
  if (of.event?.inDiary === true) return no(refusedGuests(409, "GUESTS_DAY_IN_DIARY"));
  const said = { ...server, guests: { ...server.guests, [plan.id]: { ...had, said: eventDay === of.planDay ? null : { day: eventDay, insteadOf: of.planDay } } } };
  const then = askedOfGuests(said, plan, reader, person, had.changedOn ?? null, now), isAlone = had.set.cards.length + had.set.waiting.length === 0;
  if (planGuestDayHasCome(then.dayOfNobody, then.today)) return no(refusedGuests(409, "GUESTS_DAY_PASSED", { eventDay, removeOn: then.dayOfNobody }));
  const removeOn = isAlone ? then.dayOfNobody : then.removeOn, noted = isAlone || then.day === null || removeOn === null ? null : { day: then.day, from: removeOn };
  return { server: { ...said, guests: { ...said.guests, [plan.id]: { ...had, said: said.guests[plan.id]?.said ?? null, noted } } }, answer: json(200, { data: { event: then.event, removeOn } }) };
}

/** What the diary has, with each act held against the plan as it stands: another room or another number of guests is a change, and a note or a word about the event is none. */
function aroundOf(server: ServerState, plan: ServerPlan, isVenues: boolean): PlanAround {
  const known = server.around?.[plan.id] ?? NOTHING_AROUND, roomOf = (one: ServerVersion | undefined): string | null => (one === undefined ? null : digestFor(one.document, ["brief", "notes"]));
  const standsNow = (act: PlanAct): PlanAct => (act.layout?.isThisPlan !== true ? act
    : { ...act, layout: { ...act.layout, isShown: act.layout.revision !== null, hasChanged: act.layout.hasChanged || roomOf(plan.versions.find(({ revision }) => revision === act.layout?.revision)) !== roomOf(currentOf(plan)) } });
  return { ...known, revision: currentOf(plan).revision, events: known.events.map((event) => ({ ...event, acts: isVenues ? event.acts?.map(standsNow) ?? null : null, mayChoose: isVenues && event.mayChoose })) };
}

/** Today's own route (packages/api/src/routes/phase-layout-snapshots.ts): it knows people, and keeps the version that stands, where that is the one that they saw. */
function chosen(server: ServerState, plan: ServerPlan, reader: PlanReader | null, { person }: Caller, { eventId, actId, revision }: Extract<Asked, { readonly what: "choose" }>, now: string): Handled {
  const only = (answer: NetworkAnswer): Handled => ({ server, answer });
  if (person === null) return only(refusal(401, "SIGN_IN_ENDED", "Your sign-in has ended. Sign in again."));
  const around = server.around?.[plan.id], event = around?.events.find(({ id }) => id === eventId), act = event?.acts?.find(({ id }) => id === actId);
  if (around === undefined || event === undefined) return only(refusal(404, "NOT_FOUND", "Event not found"));
  if (reader === null || !["venue", "platform"].includes(reader) || !event.mayChoose) return only(refusal(403, "FORBIDDEN", "Insufficient permissions"));
  if (act === undefined) return only(refusal(404, "NOT_FOUND", "Phase not found"));
  if (currentOf(plan).revision !== revision) return only(refusal(409, "CONFIGURATION_CHANGED_DURING_FREEZE", "The saved plan changed while its phase snapshot was being frozen. Try again."));
  const isSame = act.layout?.isThisPlan === true && act.layout.revision === revision;
  const goesBy: PlanAct = isSame ? act : { ...act, layout: { planId: plan.id, name: plan.name ?? "Untitled Layout", isThisPlan: true, opensHere: true, chosenAt: now, revision, isShown: true, hasChanged: false } };
  const events = around.events.map((one) => (one.id === eventId ? { ...one, acts: one.acts?.map((known) => (known.id === actId ? goesBy : known)) ?? null } : one));
  return { server: { ...server, around: { ...server.around, [plan.id]: { ...around, events } } }, answer: json(isSame ? 200 : 201, { data: { status: isSame ? "already_current" : "created" } }) };
}

/** A plan is sent, or taken back. What the sender saw is the plan as it stands, notes and all: whoever may send it is shown them. */
function ofItsReview(server: ServerState, asked: Extract<Asked, { readonly what: "withdraw" | "send" }>, caller: Caller | null, now: string): Handled {
  const known = server.plans[asked.ref];
  const current = known === undefined ? null : currentOf(known);
  const asker = { person: caller?.person ?? null, hasToken: asked.auth.token !== null, reader: known === undefined || caller === null ? null : readerOf(known, { person: caller.person, secret: null }, server) };
  const { plan, answer } = reviewed(server, known, asked, asker, current === null ? null : { current, digest: digestFor(current.document, []) }, now);
  return { server: plan === null ? server : withPlan(server, plan), answer };
}

/** The save the platform makes itself, by the one way there is to write a plan. What it is made from stands with it. */
function broughtBack(server: ServerState, plan: ServerPlan, reader: PlanReader, caller: Caller, { saveId, body, back }: { readonly saveId: string; readonly body: PlanSaveRequest; readonly back: number }, from: string, now: string): Handled {
  const { server: after, answer } = save(server, plan, reader, caller, saveId, body, from, now);
  if (answer.kind !== "response" || answer.status !== 200) return { server: after, answer };
  const { data } = answer.json as PlanSaveAnswer, changed = after.plans[plan.id];
  const marked = changed === undefined || data.replayed ? after : withPlan(after, { ...changed, versions: changed.versions.map((version) => (version.revision === data.revision ? { ...version, back } : version)) });
  return { server: marked, answer: broughtBackAnswer(data) };
}

const withPlan = (server: ServerState, plan: ServerPlan): ServerState => ({ ...server, plans: { ...server.plans, [plan.id]: plan } });

function envelopeOf(server: ServerState, plan: ServerPlan, reader: PlanReader, caller: Caller, now: string): PlanEnvelopeV1 {
  const current = currentOf(plan);
  const withheld = withheldFor(reader);
  const verdict = verdictOf(plan, isFreeOfIt(server, caller), server.switches);
  return {
    envelope: PLAN_ENVELOPE_SCHEMA,
    plan: {
      id: plan.id, code: plan.code, name: plan.name ?? A_NAME, class: plan.owner === null ? "preview" : "owned", format: plan.format,
      revision: current.revision, removals: plan.removals, guestCount: 0, savedAt: current.at, removedAfterHours: hoursUntilRemoved(server, plan, now),
    },
    venue: VENUE,
    space: { id: VENUE.id, slug: plan.spaceSlug, name: "The hall", widthM: 20, lengthM: 10, heightM: 7, floorPlanOutline: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 10 }, { x: 0, y: 10 }] },
    access: {
      as: reader, mode: verdict === null ? "edit" : "view", viewReason: verdict?.reason ?? null, withheld: [...withheld],
      can: { claim: mayClaim(plan, caller.secret), ...mayOf(plan, reader, server.switches), share: mayShare(plan, reader, caller.person), changeUnderReview: isFreeOfIt(server, caller) },
    },
    review: { status: plan.review, ...sentOf(plan, current.revision, reader) },
    enquiry: reader === "link" ? null : enquiryOf(plan, current.revision),
    basis: "live",
    limits: { pieces: PLAN_DOCUMENT_LIMITS.pieces, bodyBytes: reader === "link" || reader === "maker" ? PLAN_BODY_LIMIT_BYTES.byLink : PLAN_BODY_LIMIT_BYTES.general, schemas: [...READABLE_PLAN_DOCUMENTS] },
    digest: digestFor(current.document, withheld),
    // A piece of this name stands for one with a number in it that the platform had to put another in the place of.
    decisions: current.document.room.pieces.flatMap(({ id, label }) => (label === "A number was replaced" ? [{ id, kind: "number-replaced" as const, field: "rotationY" as const }] : [])),
    guests: null, guestCards: server.guests === undefined ? null : guestsShown(guestsOf(server, plan), guestsSeen(server, plan, reader, caller, now)), serverNow: now,
    document: planDocumentShown(current.document, withheld),
  };
}

function stateOf(server: ServerState, plan: ServerPlan, reader: PlanReader, caller: Caller, now: string): NetworkAnswer {
  const current = currentOf(plan);
  const verdict = verdictOf(plan, isFreeOfIt(server, caller), server.switches);
  const { answeredAt, sentAt, savedSinceSent } = sentOf(plan, current.revision, reader);
  return json(200, { data: {
    revision: current.revision, removals: plan.removals, notesRemovedAt: plan.notesRemovedAt, reviewStatus: plan.review, answeredAt, sentAt, savedSinceSent,
    access: { mode: verdict === null ? "edit" : "view", viewReason: verdict?.reason ?? null, withheld: withheldFor(reader) }, savedAt: current.at, removedAfterHours: hoursUntilRemoved(server, plan, now), canClaim: mayClaim(plan, caller.secret), guests: null, guestCards: server.guests === undefined ? null : guestsMark(guestsOf(server, plan), guestsSeen(server, plan, reader, caller, now)), serverNow: now,
  } });
}

/** Whether it says something that a reader by link is not shown: a note, or what the event is. */
const saysMore = (document: PlanSentDocumentV1): boolean => document.brief !== null || notesOf(document).size > 0;
const standing = (document: PlanDocumentV1 | PlanSentDocumentV1): readonly { readonly id: string; readonly notes?: string | undefined }[] =>
  document.room.pieces.flatMap((piece) => [piece, ...(piece.stacked ?? [])]);
const notesOf = (document: PlanSentDocumentV1): ReadonlyMap<string, string> =>
  new Map(standing(document).flatMap((piece) => (piece.notes === undefined || piece.notes === "" ? [] : [[piece.id, piece.notes] as const])));

/** Steps 1 and 2: what is refused before anybody asks whose plan it is. */
function wrongShape({ ref, saveId, body }: Extract<Asked, { readonly what: "save" }>): NetworkAnswer | null {
  if (new TextEncoder().encode(JSON.stringify(body)).length > PLAN_BODY_LIMIT_BYTES.general) return refusal(413, "FST_ERR_CTP_BODY_TOO_LARGE", "Request body is too large");
  if (planSaveIdKind(saveId) === null) return refusal(400, "VALIDATION_ERROR", "Not a save id");
  const read = PlanSaveRequestSchema.safeParse(body);
  if (!read.success) {
    const { code, details } = planSaveIssues(read.error);
    return refusal(422, code, "This plan could not be read.", details);
  }
  const { document, digest, expectedRevision, withheld } = read.data;
  if (planPieceCount(document) > PLAN_DOCUMENT_LIMITS.pieces) return refusal(422, "PLAN_DOCUMENT_INVALID", "This plan has too many pieces.", { issues: [{ path: ["document", "room", "pieces"], rule: "too_big" }] });
  const stands = digestFor(document, []) === digest && planSaveIdStands(saveId, { planId: ref, expectedRevision, digest, withheld }, notesOf(document).size > 0);
  return stands ? null : refusal(400, "DIGEST_MISMATCH", "This save was altered on its way.");
}

/** Whether one of these saves was stored. They all named one version, so what made the next one says so, whichever ids they are (contract 4.3, the build's note). */
function landedOf(plan: ServerPlan, judged: string, ids: readonly string[], expected: number, notesShown: boolean): PreviousSaveLanded {
  const next = plan.versions.find((version) => version.revision === expected + 1);
  // The older planner keeps no record of a save, and the history says that it wrote this one.
  if (next === undefined || next.by === "older planner") return { state: "none" };
  const { saveId } = next;
  const record = saveId === null ? undefined : plan.saves[saveId];
  if (saveId === null || record === undefined) return { state: "cannot-say" };
  // Only of an id worked out from the notes: one that was drawn says nothing about them.
  if (record.withNotes && !notesShown && planSaveIdKind(saveId) === "worked-out") return { state: "cannot-say" };
  // Stored under the id of the save that is judged, and not answered as saved: its sender may be who made it, as another reader by now.
  if (saveId === judged) return { state: "cannot-say" };
  return ids.includes(saveId) ? { state: "landed", saveId, revision: next.revision } : { state: "none" };
}

/** Steps 4 to 7. The made-up platform does one thing at a time, so what is judged before the lock is judged under it. */
function save(server: ServerState, plan: ServerPlan, reader: PlanReader, caller: Caller, saveId: string, body: PlanSaveRequest, from: string, now: string): Handled {
  const only = (answer: NetworkAnswer): Handled => ({ server, answer });
  const current = currentOf(plan);
  const shown = withheldFor(reader);
  const notesShown = !shown.includes("notes");
  const asRead = [...new Set([...shown, ...body.withheld])];
  // Of the document received, as this copy is given it: for a save sent again too, whatever the plan is now (contract 4.3, the build's note).
  const digest = digestFor(body.document, asRead);
  const known = plan.saves[saveId];
  const first = known === undefined || (known.withNotes && !notesShown && planSaveIdKind(saveId) === "worked-out") ? undefined : plan.versions.find((version) => version.revision === known.revision);
  if (first !== undefined) {
    return only(json(200, { data: { revision: first.revision, currentRevision: current.revision, digest, savedAt: first.at, replayed: true } }));
  }
  const verdict = verdictOf(plan, isFreeOfIt(server, caller), server.switches);
  if (verdict !== null) return only(refusal(409, verdict.code, "This plan cannot be changed now."));

  const conflict = (): Handled => {
    // The venue's own people are told each other's names. A customer is named their own change, and never who at the venue made another.
    const told = caller.person !== null && (server.staff.includes(caller.person) || current.person === caller.person);
    return only(refusal(409, "REVISION_CONFLICT", "This plan was changed elsewhere.", {
      expectedRevision: body.expectedRevision, currentRevision: current.revision, changedAt: current.at,
      changedBy: told ? { userId: null, name: server.names[current.person ?? current.by] ?? null, you: current.person === caller.person } : null,
      previousSaveLanded: landedOf(plan, saveId, body.previousSaveIds, body.expectedRevision, notesShown),
    }));
  };
  if (body.expectedRevision !== current.revision) return conflict();
  if (body.removals !== plan.removals) return only(refusal(409, "WORDS_REMOVED", "Words were removed from this plan.", { removals: plan.removals, notesRemovedAt: plan.notesRemovedAt }));
  if (digestFor(current.document, asRead) !== body.baseDigest) return conflict();

  const { document } = body;
  // A copy that was read without the event's details says nothing of them, and the plan keeps its own.
  if (asRead.includes("brief") && document.brief !== null) return only(refusal(422, "FIELD_HELD", "This plan document cannot be saved as it is", { issues: [{ path: ["document", "brief"], rule: "field_held" }] }));
  let stored = asRead.includes("brief") ? { ...document, brief: current.document.brief } : document;
  if (asRead.includes("notes")) {
    const held = notesOf(current.document);
    const sent = new Map(standing(document).map((piece) => [piece.id, piece.notes]));
    for (const id of held.keys()) {
      if (!sent.has(id)) return only(refusal(409, "HELD_PIECE_OMITTED", "A piece with a note that you are not shown was left out."));
      // The very note that is held changes nothing: it is their own, written before the plan was read without it.
      if (!["", held.get(id)].includes(sent.get(id) ?? "")) return only(refusal(409, "NOTE_HELD", "A note that you are not shown would be changed."));
    }
    stored = mapped(stored, (piece) => (held.has(piece.id) ? { ...piece, notes: held.get(piece.id) } : piece));
  }
  const revision = current.revision + 1;
  const next: ServerPlan = {
    ...plan, format: 2, versions: [...plan.versions, { revision, document: stored, by: from, person: caller.person, at: now, saveId }],
    saves: { ...plan.saves, [saveId]: { revision, withNotes: saysMore(document) } },
  };
  return { server: withPlan(server, next), answer: json(200, { data: { revision, currentRevision: revision, digest, savedAt: now, replayed: false } }) };
}

/** The request's own plan first, whatever became of it and of the switch since; then the switch, the secret, the room and the id (contract 8.1, the build's note on `POST /plans`). */
function made(server: ServerState, body: Extract<Asked, { readonly what: "make" }>["body"], caller: Caller, now: string): Handled {
  const known = server.plans[body.id];
  const theirs = known?.owner === null ? known.secret !== null && known.secret === caller.secret : known?.owner === caller.person;
  if (known?.format === 2 && known.spaceSlug === body.spaceSlug && theirs) return { server, answer: madeAnswer(known) };
  if (server.switches.newPlans === "closed" || server.switches.saveRoute === "closed") return { server, answer: refusal(409, "SAVING_NOT_OPEN", "Saving is not open yet.") };
  // With no token it is this browser's by the secret it sends, which has to be one.
  const secret = caller.person === null ? caller.secret : null;
  if (caller.person === null && (secret === null || secret.length < 16 || secret.length > 256)) return { server, answer: refusal(400, "VALIDATION_ERROR", "A plan that nobody owns is made with a claim secret.") };
  if (!STUDIO_FURNISHED_ROOMS.some((room) => room.venueSlug === body.venueSlug && room.spaceSlug === body.spaceSlug)) return { server, answer: refusal(409, "ROOM_NOT_FURNISHED", "A new plan cannot be made in this room here.") };
  // With nobody signed in, only the id that the secret gives; and nobody else is given a plan under an id of that kind. It is the same answer as for an id in use.
  const theirsToMake = (caller.secret !== null && planIdOfSecret(caller.secret) === body.id) || (caller.person !== null && !isIdOfASecret(body.id));
  if (known !== undefined || !theirsToMake) return { server, answer: refusal(409, "PLAN_ID_TAKEN", "This plan cannot be made under this id.") };
  const plan: ServerPlan = {
    id: body.id, code: null, spaceSlug: body.spaceSlug, format: 2, owner: caller.person, secret, review: "draft", sentAt: null,
    removals: 1, notesRemovedAt: 0, versions: [{ revision: 1, document: emptyDocument(), by: "made", person: caller.person, at: now, saveId: null }], saves: {},
  };
  return { server: withPlan(server, plan), answer: madeAnswer(plan) };
}

/** What is told is its making, which the first save then goes by. Only the count of removals is the plan's now: an empty copy holds none of the words that went. */
const madeAnswer = ({ id, removals, versions }: ServerPlan): NetworkAnswer =>
  json(200, { data: { id, code: null, revision: 1, removals, digest: digestFor(emptyDocument(), []), savedAt: versions[0]?.at ?? "" } });

type Piece = PlanSentDocumentV1["room"]["pieces"][number];
type Member = NonNullable<Piece["stacked"]>[number];

/** The document with each piece and stack member through `change`. */
function labelled<T extends Piece | Member>(piece: T, label: string): T {
  const { label: _old, ...rest } = piece;
  return (label === "" ? rest : { ...piece, label }) as T;
}

export function mapped(document: PlanSentDocumentV1, change: <T extends Piece | Member>(piece: T) => T): PlanSentDocumentV1 {
  const pieces = document.room.pieces.map((piece) => {
    const changed = change(piece);
    return changed.stacked === undefined ? changed : { ...changed, stacked: changed.stacked.map((member) => change(member)) };
  });
  return { ...document, room: { ...document.room, pieces } };
}

/**
 * The text as an erasure leaves it (`people-erasure-text.ts` of the platform): whole words only, however far apart they
 * are written, the longest first, an address in any case, and what then stands side by side joined into one.
 */
export function erased(text: string, name: string | readonly string[]): string {
  const names = [...new Set([name].flat())].sort((a, b) => b.length - a.length);
  const left = names.reduce((rest, one) => {
    const [before, how] = one.includes("@") ? ["(?<![\\p{L}\\p{N}][._%+'-]{0,63})", "giu"] : ["(?<![\\p{L}\\p{N}])", "gu"];
    return rest.replace(new RegExp(`${before}${one.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&").replace(/ /gu, "\\s+")}(?![\\p{L}\\p{N}])`, how), PLAN_ERASED_WORD);
  }, text);
  return left === text ? text : left.replace(new RegExp(`${PLAN_ERASED_WORD}(?:[\\s,&]+${PLAN_ERASED_WORD})+`, "gu"), PLAN_ERASED_WORD);
}

/** The document with the event's own words through `name`, as the platform keeps them (`plan-texts.ts`): what an activity is called is always something, and an event of which nothing is left is none. */
export function told(document: PlanSentDocumentV1, name: (text: string) => string): PlanSentDocumentV1 {
  if (document.brief === null) return document;
  const { title, schedule } = document.brief;
  const brief = { ...document.brief, title: clipListedText("title", name(title)), schedule: schedule.map((activity) => ({ ...activity, use: clipListedText("use", name(activity.use)) || PLAN_ERASED_WORD })) };
  return { ...document, brief: isEmptyPlanBrief(brief) ? null : brief };
}

function act1(plan: ServerPlan, act: Exclude<WorldAct, { readonly type: "switches" | "delete" }>, now: string): ServerPlan {
  const current = currentOf(plan);
  /** A colleague's own bridge works its ids out too, from the plan, the version and the document: the very same change, made by both of them, is one save. */
  const theirs = (document: PlanSentDocumentV1): ServerPlan => {
    const saveId = planSaveId({ planId: plan.id, expectedRevision: current.revision, digest: digestFor(document, []), withheld: [] });
    const revision = current.revision + 1;
    return {
      ...plan, format: 2, versions: [...plan.versions, { revision, document, by: "colleague", at: now, saveId }],
      saves: { ...plan.saves, [saveId]: { revision, withNotes: saysMore(document) } },
    };
  };
  /** Words leave every version the platform keeps, those that went to the venue too, and the revision stays. */
  const reword = (change: <T extends Piece | Member>(piece: T) => T, name: (text: string) => string = (text) => text): ServerPlan => ({
    ...plan, ...rewordedParts(plan, (document) => told(mapped(document, change), name), name), removals: plan.removals + 1, versions: plan.versions.map((version) => ({ ...version, document: told(mapped(version.document, change), name), before: (version.before ?? []).map((document) => told(mapped(document, change), name)) })),
  });
  switch (act.type) {
    case "colleague-saves": return theirs(act.document);
    case "colleague-adds": return theirs({ ...current.document, room: { ...current.document.room, pieces: [...current.document.room.pieces, act.piece] } });
    case "older-route-writes": {
      const [first] = current.document.room.pieces;
      const written = mapped(current.document, (piece) => (act.clearsNotes === true ? { ...piece, notes: "" } : act.label === undefined ? { ...piece, positionZ: piece.positionZ + 1 } : piece.id === first?.id ? labelled(piece, act.label) : piece));
      return act.movesRevision ? { ...plan, versions: [...plan.versions, { revision: current.revision + 1, document: written, by: "older planner", at: now, saveId: null }] } : { ...plan, versions: [...plan.versions.slice(0, -1), { ...current, document: written, by: "older planner", saveId: null, before: [...(current.before ?? []), current.document] }] };
    }
    case "retention-pass": {
      const swept = reword((piece) => {
        const { notes: _notes, ...rest } = piece;
        return rest as typeof piece;
      });
      return { ...swept, notesRemovedAt: swept.removals };
    }
    case "erasure":
      return reword((piece) => {
        const texts = PLAN_LISTED_TEXT_FIELDS.flatMap((field) => {
          const text = piece[field];
          return typeof text === "string" ? [[field, erased(text, act.name)] as const] : [];
        });
        return { ...piece, ...Object.fromEntries(texts) };
      }, (text) => erased(text, act.name));
    case "review": return movedTo(plan, act.status, current, now, act.note);
    // Whoever asks, and from whichever planner: what is in the venue's work is never put in an account.
    case "claim": return plan.owner === null && plan.inVenueWork === true ? plan : { ...plan, owner: act.by, secret: null };
    case "purge-save-records": return { ...plan, saves: {} };
  }
}

export function acted(server: ServerState, act: WorldAct, now: string): ServerState {
  // One that does not name the switch of sending is about the others.
  if (act.type === "switches") return { ...server, switches: { ...server.switches, ...act.switches } };
  const plan = server.plans[act.planId];
  if (plan === undefined) return server;
  if (act.type === "delete") {
    const { [act.planId]: _gone, ...plans } = server.plans;
    return { ...server, plans };
  }
  const next = withPlan(server, act1(plan, act, now)), kept = server.guests?.[act.planId];
  if (act.type !== "erasure" || kept === undefined) return next;
  const names = typeof act.name === "string" ? [act.name] : act.name;
  return { ...next, guests: { ...server.guests, [act.planId]: names.reduce((left, name) => ({ ...left, ...takenAway(left, (guest) => guest.guestName === name, name) }), kept) } };
}

export function serverWith(plans: readonly ServerPlan[], more: Partial<Omit<ServerState, "plans">> = {}): ServerState {
  return {
    staff: [], names: { anna: "Anna", ben: "Ben" }, switches: { saveRoute: "open", adoption: "open", newPlans: "open" }, ...more,
    plans: Object.fromEntries(plans.map((plan) => [plan.id, plan])),
  };
}
