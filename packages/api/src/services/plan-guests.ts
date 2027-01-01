import { and, asc, eq, inArray, max, or, sql } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import {
  PLAN_GUEST_LIMITS,
  PLAN_GUEST_NOTICE_VERSION,
  PLAN_GUEST_NO_NEEDS,
  PlanGuestNeedsSchema,
  type PlanGuestCard,
  type PlanGuestNeeds,
  type PlanGuestRefusalCode,
  type PlanGuestSet,
  type PlanGuestsConflictDetails,
  type PlanGuestsDayAnswer,
  type PlanGuestsDayPassedDetails,
  type PlanGuestsLoad,
  type PlanGuestsMark,
  type PlanGuestsRemovedDetails,
  type PlanGuestsSaveAnswer,
  type PlanGuestsSaveRequest,
  type PlanNoticeNeededDetails,
  type PlanWaitingGuest,
} from "@omnitwin/types/plan-guests";
import type { PlanReader } from "@omnitwin/types";
import type { PlanRefusalBody } from "@omnitwin/types/plan-save";
import type { Database } from "../db/client.js";
import { planGuestCards, planGuests } from "../db/plan-schema.js";
import type { JwtUser } from "../middleware/auth.js";
import { describeFailure } from "../observability/failure-name.js";
import { isVenueReviewRole } from "../state-machines/config-review.js";
import { RETRY_ANSWER, lockConflictOf, sqlStateOf } from "../utils/sql-state.js";
import { goingByTheSwitches, openPlanFor, planClass, planNotOpenedAnswer, type PlanCaller, type PlanRecord, type PlanSwitches, type ReadPlanSwitches, type Transaction } from "./plan-access.js";
import { guestDayOf, notedDays, readGuestDayFacts, type GuestDay, type GuestDayFacts, type GuestsThere } from "./plan-guest-day.js";
import { refused } from "./plan-save-admit.js";

// ---------------------------------------------------------------------------
// Guests' names and needs, kept with a plan (docs/engineering/studio-bridge.md,
// section 7): who is shown them, and the one way they are saved.
//
// Who may see a name is a question of its own and not the plan's. The plan's
// owner may, and the admin, the managers and the staff of its venue. Whoever
// else may open the plan because they work there, a hallkeeper or a platform
// administrator, is told which seats are taken, and their names are not read
// from the database for them at all. Nobody else is told that there are any.
//
// They have a revision of their own. Nothing here moves the plan's revision,
// its time or its history, and no save of the plan's document comes near them:
// a card whose chair has gone is kept until somebody takes it away.
//
// How they are held. A save takes the plan's own row first, FOR NO KEY UPDATE,
// and then the record of the plan's guests. The plan's row is what says whose
// the plan is and that it is still there, so a claim, a deletion and an
// erasure, which change it, wait for the save, or it for them, and whoever
// comes second asks every question again. It is the lock that two saves of
// guests need of each other as well, where there is no record yet to hold. It
// is held for the few statements below and for nothing slower: a save of the
// furniture waits that long and no longer, and a row that only points at the
// plan (a history entry, a link, a send) does not wait at all. Everybody who
// takes names away holds the same two in the same order
// (services/plan-guest-removal.ts).
//
// Nothing here says a name. A refusal tells a code, a count or a day, a log
// line has counts, and where the database refuses a guest its error is not
// passed on: it can quote the row.
// ---------------------------------------------------------------------------

/** Whether this is the plan's owner, or the admin, a manager or staff of its venue: whoever may see and change its guests. */
function maySeeNames(plan: Pick<PlanRecord, "venue" | "ownerId">, user: JwtUser | null): boolean {
  if (user === null) return false;
  return (plan.ownerId !== null && user.id === plan.ownerId) || (user.venueId === plan.venue.id && isVenueReviewRole(user.role));
}

/**
 * How much of a plan's guests a reader is shown. Nothing of a plan that somebody made without an account: it keeps no
 * guests, and who has its link may be anybody.
 */
export function guestsShownTo(plan: Pick<PlanRecord, "venue" | "ownerId" | "isPublicPreview">, user: JwtUser | null, reader: PlanReader): "names" | "seats" | null {
  if (planClass(plan) === "preview") return null;
  if (maySeeNames(plan, user)) return "names";
  return reader === "venue" || reader === "platform" ? "seats" : null;
}

type GuestsRecord = typeof planGuests.$inferSelect;

/** A guest as one row holds them. */
interface GuestRow {
  readonly seated: boolean;
  readonly guestKey: string;
  readonly tableId: string | null;
  readonly wasTableId: string | null;
  readonly wasSeatId: string | null;
  readonly guestName: string;
  readonly guestParty: string;
  readonly guestNeeds: PlanGuestNeeds;
}
/** The same as stored: what stands in its needs is whatever the database holds. */
type StoredGuest = Omit<GuestRow, "guestNeeds"> & { readonly guestNeeds: unknown };

const GUEST_FIELDS = {
  seated: planGuestCards.seated, guestKey: planGuestCards.guestKey, tableId: planGuestCards.tableId, wasTableId: planGuestCards.wasTableId,
  wasSeatId: planGuestCards.wasSeatId, guestName: planGuestCards.guestName, guestParty: planGuestCards.guestParty, guestNeeds: planGuestCards.guestNeeds,
} as const;

async function readRecord(tx: Transaction, planId: string, hold: boolean): Promise<GuestsRecord | null> {
  const found = tx.select().from(planGuests).where(eq(planGuests.configurationId, planId)).limit(1);
  const [record] = hold ? await found.for("update") : await found;
  return record ?? null;
}

/** Both halves, in the order in which their guests were first written down. */
async function readGuests(tx: Transaction, planId: string): Promise<StoredGuest[]> {
  return tx.select(GUEST_FIELDS).from(planGuestCards).where(eq(planGuestCards.configurationId, planId))
    .orderBy(asc(planGuestCards.listed), asc(planGuestCards.guestKey));
}

const seatOf = (tableId: string | null, seatId: string | null): { tableId: string; seatId: string } | null => (tableId === null || seatId === null ? null : { tableId, seatId });

/** The stored guests as an answer says them, or null where one of them cannot be read: nobody is left out in silence. */
export function guestSetOf(rows: readonly StoredGuest[]): { readonly cards: PlanGuestCard[]; readonly waiting: PlanWaitingGuest[] } | null {
  const cards: PlanGuestCard[] = [];
  const waiting: PlanWaitingGuest[] = [];
  for (const { seated, guestKey, tableId, wasTableId, wasSeatId, guestName, guestParty, guestNeeds } of rows) {
    const needs = PlanGuestNeedsSchema.safeParse(guestNeeds);
    if (!needs.success) return null;
    if (!seated) waiting.push({ id: guestKey, guestName, guestNeeds: needs.data, guestParty, was: seatOf(wasTableId, wasSeatId) });
    else if (tableId === null) return null;
    else cards.push({ tableId, seatId: guestKey, guestName, guestNeeds: needs.data });
  }
  return { cards, waiting };
}

/** What a load says of a plan's guests to its reader. `unreadable`: there are some, and a stored one cannot be read. */
export type PlanGuestsRead = { readonly guests: PlanGuestsLoad | null; readonly unreadable: boolean };
const NOTHING_SHOWN: PlanGuestsRead = { guests: null, unreadable: false };

/**
 * A plan's guests for its reader, in the load's own transaction. Null while keeping them is not open, as from an API
 * that does not know of them. A guest who cannot be read shuts nobody out of the plan: none is shown, and it is said.
 */
export async function readPlanGuests(tx: Transaction, plan: PlanRecord, caller: PlanCaller, reader: PlanReader, switches: PlanSwitches, now: Date): Promise<PlanGuestsRead> {
  const shown = guestsShownTo(plan, caller.user, reader);
  if (shown === null || switches.guestsRoute !== "open") return NOTHING_SHOWN;
  const record = await readRecord(tx, plan.id, false);
  const mark: PlanGuestsMark = { revision: record?.revision ?? 0, removals: record?.removals ?? 0 };
  const facts = await readGuestDayFacts(tx, plan.id);
  const dayIf = (there: GuestsThere): GuestDay => guestDayOf(facts, record, there, now);
  // Once their day has come nobody is told of them, whether or not the night has taken them yet.
  const isOver = record !== null && dayIf({ changedAt: record.changedAt, are: "kept" }).hasCome;
  if (shown === "seats") {
    if (isOver) return { guests: { as: "seats", ...mark, taken: [] }, unreadable: false };
    // Their two ids, and no other column: whoever is not shown a name is not sent one as far as the server either.
    const taken = await tx.select({ tableId: planGuestCards.tableId, seatId: planGuestCards.guestKey }).from(planGuestCards)
      .where(and(eq(planGuestCards.configurationId, plan.id), planGuestCards.seated)).orderBy(asc(planGuestCards.listed), asc(planGuestCards.guestKey));
    return { guests: { as: "seats", ...mark, taken: taken.flatMap(({ tableId, seatId }) => seatOf(tableId, seatId) ?? []) }, unreadable: false };
  }
  const set = guestSetOf(isOver ? [] : await readGuests(tx, plan.id));
  if (set === null) return { guests: null, unreadable: true };
  // With nobody kept there is nothing to count from: a plan whose guests have gone is no plan whose day has come, and
  // whoever is written down next has the ninety days from then.
  const { event, removeOn, hasCome } = dayIf(record === null || (isNobody(set) && !isOver) ? "nobody" : { changedAt: record.changedAt, are: "kept" });
  return { guests: { as: "names", ...mark, event, removeOn, hasCome, noticeVersion: record?.noticeVersion ?? null, saves: record?.saveIds ?? [], ...set }, unreadable: false };
}

const isNobody = ({ cards, waiting }: PlanGuestSet): boolean => cards.length + waiting.length === 0;

/** What the state answer says of them: enough to notice that a colleague has changed one. */
export async function readGuestsMark(tx: Transaction, plan: PlanRecord, caller: PlanCaller, reader: PlanReader, switches: PlanSwitches): Promise<PlanGuestsMark | null> {
  if (guestsShownTo(plan, caller.user, reader) !== "names" || switches.guestsRoute !== "open") return null;
  const record = await readRecord(tx, plan.id, false);
  return { revision: record?.revision ?? 0, removals: record?.removals ?? 0 };
}

// --- Saving them ------------------------------------------------------------

type GuestsRefusal = { readonly kind: "refused"; readonly status: 403 | 404 | 409; readonly body: PlanRefusalBody };
export type PlanGuestsOutcome = { readonly kind: "saved"; readonly answer: PlanGuestsSaveAnswer["data"] } | GuestsRefusal;

const refusal = (status: 403 | 409, code: PlanGuestRefusalCode, error: string, details?: unknown): GuestsRefusal => refused(status, code, error, details);

const NOT_YOURS = refusal(403, "GUESTS_NOT_YOURS", "Guests' names can't be seen or changed by your account.");
const NOT_OPEN = refusal(409, "GUESTS_NOT_OPEN", "Keeping guests' names with a plan is not open yet. They stay on this device.");
const NEED_AN_ACCOUNT = refusal(409, "GUESTS_NEED_AN_ACCOUNT", "Guests' names are kept with a plan once it is saved to an account. They stay on this device.");
const noticeNeeded = (): GuestsRefusal => refusal(409, "NOTICE_NEEDED", "Read how guests' names are kept before they are saved with the plan. They stay on this device.",
  { noticeVersion: PLAN_GUEST_NOTICE_VERSION } satisfies PlanNoticeNeededDetails);
const removedSince = (removals: number): GuestsRefusal => refusal(409, "GUESTS_REMOVED", "Some guests' names have been taken away since this device last read them.",
  { removals } satisfies PlanGuestsRemovedDetails);
const changedSince = (currentRevision: number): GuestsRefusal => refusal(409, "GUESTS_CONFLICT", "The guests of this plan have changed since this device last read them.",
  { currentRevision } satisfies PlanGuestsConflictDetails);
const dayPassed = (eventDay: string | null, removeOn: string): GuestsRefusal => refusal(409, "GUESTS_DAY_PASSED",
  "The day on which this plan's guests are taken away has passed. Correct the event's date, or start a new plan for the next event.",
  { eventDay, removeOn } satisfies PlanGuestsDayPassedDetails);
const IN_DIARY = refusal(409, "GUESTS_DAY_IN_DIARY", "The venue's diary has this event, and its day is changed there.");
const RETRY: GuestsRefusal = { kind: "refused", status: 409, body: RETRY_ANSWER };

/** What a save goes on with once every question is answered. */
interface GoesOn {
  readonly kind: "goes-on";
  readonly plan: PlanRecord;
  readonly userId: string;
  readonly record: GuestsRecord | null;
  /** What dates the plan's guests. */
  readonly facts: GuestDayFacts;
}

interface GuestsSave { readonly planId: string; readonly request: PlanGuestsSaveRequest; readonly caller: PlanCaller; readonly now: Date }

/** Whether this caller may change the guests of this plan, and whether anybody may. */
async function opensGuests(tx: Transaction, { planId, caller }: Pick<GuestsSave, "planId" | "caller">, readSwitches: ReadPlanSwitches, hold: boolean): Promise<Pick<GoesOn, "kind" | "plan" | "userId"> | GuestsRefusal> {
  const opening = await openPlanFor(tx, { id: planId }, caller, { forGuests: hold });
  if (opening.kind !== "open") return { kind: "refused", ...planNotOpenedAnswer(opening.kind, caller.user) };
  const { plan, reader } = opening;
  // The browser that made a plan without an account would own it, and is told that it needs one. Whoever else has the
  // link is told only that the names are not theirs, which says nothing of whether there are any.
  if (!maySeeNames(plan, caller.user) && reader !== "maker") return NOT_YOURS;
  if ((await readSwitches(tx)).guestsRoute !== "open") return NOT_OPEN;
  if (caller.user === null || planClass(plan) === "preview") return NEED_AN_ACCOUNT;
  return { kind: "goes-on", plan, userId: caller.user.id };
}

/**
 * Every question a save is asked, in their order, each with its refusal. It is asked once without a lock, so that what
 * is refused holds nobody up, and again with the plan held, when the answers can no longer change.
 */
async function judge(tx: Transaction, save: GuestsSave, readSwitches: ReadPlanSwitches, hold: boolean): Promise<GoesOn | GuestsRefusal> {
  const opened = await opensGuests(tx, save, readSwitches, hold);
  if (opened.kind !== "goes-on") return opened;
  const { plan, userId } = opened, { request, now } = save;
  // Nobody has to read how names are kept to take them away, and there is no day too late for it.
  const nobody = isNobody(request);
  if (!nobody && request.noticeVersion !== PLAN_GUEST_NOTICE_VERSION) return noticeNeeded();
  const record = await readRecord(tx, plan.id, hold);
  const { revision, removals } = record ?? { revision: 0, removals: 0 };
  // Before the revision: a device that is told only of a clash would lay its copy over the names that are left, and
  // put back the one that somebody asked to have taken away.
  if (request.removals !== removals) return removedSince(removals);
  if (request.expectedRevision !== revision) return changedSince(revision);
  const facts = await readGuestDayFacts(tx, plan.id);
  if (!nobody) {
    const day = guestDayOf(facts, record, { changedAt: now, are: "first" }, now);
    // Nothing is kept for one night and then taken away unseen. Those who are there already have their week, and so does
    // whoever is written down beside them.
    if (day.hasCome && day.removeOn !== null && !(await staysForNow(tx, plan.id, record, facts, now))) return dayPassed(day.event?.day ?? null, day.removeOn);
  }
  return { kind: "goes-on", plan, userId, record, facts };
}

/** Whether the plan keeps somebody whose day has become another one, so that they are still there. */
async function staysForNow(tx: Transaction, planId: string, record: GuestsRecord | null, facts: GuestDayFacts, now: Date): Promise<boolean> {
  if (record === null || guestDayOf(facts, record, { changedAt: now, are: "kept" }, now).hasCome) return false;
  const [somebody] = await tx.select({ key: planGuestCards.guestKey }).from(planGuestCards).where(eq(planGuestCards.configurationId, planId)).limit(1);
  return somebody !== undefined;
}

/** The set that was sent, a row for each guest. */
function rowsOf({ cards, waiting }: PlanGuestSet): GuestRow[] {
  return [
    ...cards.map(({ tableId, seatId, guestName, guestNeeds }): GuestRow => ({ seated: true, guestKey: seatId, tableId, wasTableId: null, wasSeatId: null, guestName, guestParty: "", guestNeeds })),
    ...waiting.map(({ id, was, guestName, guestParty, guestNeeds }): GuestRow => ({
      seated: false, guestKey: id, tableId: null, wasTableId: was?.tableId ?? null, wasSeatId: was?.seatId ?? null, guestName, guestParty, guestNeeds,
    })),
  ];
}

const NEEDS = Object.keys(PLAN_GUEST_NO_NEEDS) as (keyof PlanGuestNeeds)[];
/** Whether a stored guest says what was sent. One that cannot be read never does, and is written again whole. */
function saysTheSame(stored: StoredGuest, sent: GuestRow): boolean {
  const needs = PlanGuestNeedsSchema.safeParse(stored.guestNeeds);
  return needs.success && NEEDS.every((need) => needs.data[need] === sent.guestNeeds[need])
    && stored.tableId === sent.tableId && stored.wasTableId === sent.wasTableId && stored.wasSeatId === sent.wasSeatId
    && stored.guestName === sent.guestName && stored.guestParty === sent.guestParty;
}

/** What has to be written for the stored guests to be those that were sent, and no more. The order in which they are sent says nothing. */
export function guestChanges(stored: readonly StoredGuest[], sent: PlanGuestSet): { readonly put: readonly GuestRow[]; readonly gone: readonly StoredGuest[] } {
  const keyOf = ({ seated, guestKey }: Pick<GuestRow, "seated" | "guestKey">): string => `${seated ? "seat" : "waiting"} ${guestKey}`;
  const rows = rowsOf(sent);
  const there = new Map(stored.map((guest) => [keyOf(guest), guest]));
  const kept = new Set(rows.map(keyOf));
  return {
    put: rows.filter((row) => {
      const guest = there.get(keyOf(row));
      return guest === undefined || !saysTheSame(guest, row);
    }),
    gone: stored.filter((guest) => !kept.has(keyOf(guest))),
  };
}

/** The guests could not be written. It carries the database's code for it and nothing else of its error, which can quote the guest. */
class GuestsNotWritten extends Error {
  readonly code: string | null;
  constructor(error: unknown) {
    super(`The guests of a plan could not be written: ${describeFailure(error)}`);
    this.name = "GuestsNotWritten";
    this.code = sqlStateOf(error);
  }
}

async function writeGuests(tx: Transaction, planId: string, { put, gone }: ReturnType<typeof guestChanges>): Promise<void> {
  const keys = (seated: boolean): string[] => gone.filter((guest) => guest.seated === seated).map(({ guestKey }) => guestKey);
  try {
    if (gone.length > 0) {
      await tx.delete(planGuestCards).where(and(eq(planGuestCards.configurationId, planId), or(
        and(planGuestCards.seated, inArray(planGuestCards.guestKey, keys(true))),
        and(sql`not ${planGuestCards.seated}`, inArray(planGuestCards.guestKey, keys(false))),
      )));
    }
    if (put.length === 0) return;
    const [last] = await tx.select({ listed: max(planGuestCards.listed) }).from(planGuestCards).where(eq(planGuestCards.configurationId, planId));
    const from = (last?.listed ?? 0) + 1;
    // A guest who is there already keeps the place in which they were first written down.
    await tx.insert(planGuestCards).values(put.map((guest, n) => ({ configurationId: planId, ...guest, listed: from + n }))).onConflictDoUpdate({
      target: [planGuestCards.configurationId, planGuestCards.seated, planGuestCards.guestKey],
      set: {
        tableId: sql`excluded."table_id"`, wasTableId: sql`excluded."was_table_id"`, wasSeatId: sql`excluded."was_seat_id"`,
        guestName: sql`excluded."guest_name"`, guestParty: sql`excluded."guest_party"`, guestNeeds: sql`excluded."guest_needs"`,
      },
    });
  } catch (error) {
    throw new GuestsNotWritten(error);
  }
}

interface Stored { readonly kind: "stored"; readonly plan: PlanRecord; readonly changed: number; readonly answer: PlanGuestsSaveAnswer["data"] }

/** Stores what differs, with the plan held. */
async function store(tx: Transaction, { plan, userId, record, facts }: GoesOn, { request, now }: GuestsSave): Promise<Stored> {
  const stored = await readGuests(tx, plan.id);
  const changes = guestChanges(stored, request);
  const changed = changes.put.length + changes.gone.length;
  const wasNobody = stored.length === 0;
  const isAfter = (changedAt: Date | null): GuestDay =>
    guestDayOf(facts, record, changedAt === null || isNobody(request) ? "nobody" : { changedAt, are: wasNobody ? "first" : "kept" }, now);
  const answer = (mark: PlanGuestsMark, changedAt: Date | null): Stored =>
    ({ kind: "stored", plan, changed, answer: { ...mark, removeOn: isAfter(changedAt).removeOn, savedAt: changedAt?.toISOString() ?? null } });
  if (changed === 0) return answer({ revision: record?.revision ?? 0, removals: record?.removals ?? 0 }, record?.changedAt ?? null);

  const notice = { noticeVersion: request.noticeVersion, noticeAt: now, noticeBy: userId };
  // Somebody has pressed for all of them to go: every other copy lets go of them too, as after an erasure, and a change
  // that another device made meanwhile puts nobody back.
  const mark: PlanGuestsMark = { revision: (record?.revision ?? 0) + 1, removals: (record?.removals ?? 0) + (request.removal && changes.gone.length > 0 ? 1 : 0) };
  const days = notedDays(isAfter(now).noted);
  // The record before the cards, which hang on it. What it says of the notice is the press by which this plan began to
  // keep guests, under these words: a colleague who types a name later was not the one who was asked. Taking everybody
  // away is no press. Its number goes first among those of the last saves: whoever gets no answer to this one reads
  // there that it was made.
  if (record === null) await tx.insert(planGuests).values({ configurationId: plan.id, ...mark, saveIds: [request.saveId], changedAt: now, ...days, ...notice });
  else {
    const pressed = !isNobody(request) && (wasNobody || record.noticeVersion !== request.noticeVersion);
    const saveIds = [request.saveId, ...record.saveIds].slice(0, PLAN_GUEST_LIMITS.saves);
    await tx.update(planGuests).set({ ...mark, saveIds, changedAt: now, ...days, ...(pressed ? notice : {}) }).where(eq(planGuests.configurationId, plan.id));
  }
  await writeGuests(tx, plan.id, changes);
  return answer(mark, now);
}

/** Saves a plan's guests: the whole set, both halves. What was sent has passed its schema. */
export function savePlanGuests(
  db: Database, save: Omit<GuestsSave, "now">, deps: { readonly switches: ReadPlanSwitches; readonly log: FastifyBaseLogger }, now: Date = new Date(),
): Promise<PlanGuestsOutcome> {
  const asked: GuestsSave = { ...save, now };
  return goingByTheSwitches(deps.switches, deps.log, async (readSwitches) => {
    const early = await db.transaction((tx) => judge(tx, asked, readSwitches, false), { isolationLevel: "repeatable read", accessMode: "read only" });
    if (early.kind !== "goes-on") return early;
    let outcome: Stored | GuestsRefusal;
    try {
      outcome = await db.transaction(async (tx) => {
        const judged = await judge(tx, asked, readSwitches, true);
        return judged.kind === "goes-on" ? await store(tx, judged, asked) : judged;
      });
    } catch (error) {
      if (lockConflictOf(error) !== null) return RETRY;
      throw error;
    }
    if (outcome.kind !== "stored") return outcome;
    const { plan, changed, answer } = outcome;
    if (changed > 0) {
      // By whom, as an account: whoever finds a guest list empty can be told who emptied it.
      deps.log.info({
        event: "plan.guests_saved", configId: plan.id, venueId: plan.venue.id, revision: answer.revision, removals: answer.removals,
        seated: save.request.cards.length, unseated: save.request.waiting.length, changed, by: save.caller.user?.id ?? null,
      }, "the guests of a plan were saved");
    }
    return { kind: "saved", answer };
  });
}

// --- The day of the event, said by somebody ---------------------------------

interface DaySaid { readonly planId: string; readonly eventDay: string; readonly caller: PlanCaller }
export type PlanGuestDayOutcome = { readonly kind: "said"; readonly answer: PlanGuestsDayAnswer["data"] } | GuestsRefusal;

/**
 * Notes the event's day for a plan's guests. Whoever may change them may say it, also while the plan is with the venue
 * and its own date is closed to them. It changes nothing of the plan, and no name.
 */
export function sayGuestDay(
  db: Database, { planId, eventDay, caller }: DaySaid, deps: { readonly switches: ReadPlanSwitches; readonly log: FastifyBaseLogger }, now: Date = new Date(),
): Promise<PlanGuestDayOutcome> {
  return goingByTheSwitches(deps.switches, deps.log, async (readSwitches) => {
    try {
      return await db.transaction(async (tx): Promise<PlanGuestDayOutcome> => {
        const opened = await opensGuests(tx, { planId, caller }, readSwitches, true);
        if (opened.kind !== "goes-on") return opened;
        const { plan, userId } = opened, record = await readRecord(tx, plan.id, true);
        // Nobody was ever written down, so there is nobody whose day it could be.
        if (record === null) return changedSince(0);
        const facts = await readGuestDayFacts(tx, plan.id);
        if (facts.diaryEnd !== null) return IN_DIARY;
        const [somebody] = await tx.select({ key: planGuestCards.guestKey }).from(planGuestCards).where(eq(planGuestCards.configurationId, plan.id)).limit(1);
        const there: GuestsThere = somebody === undefined ? "nobody" : { changedAt: record.changedAt, are: "kept" };
        const { planDay } = guestDayOf(facts, record, there, now);
        // The plan's own date needs nobody to say it.
        const said = eventDay === planDay ? { saidEventDay: null, saidInsteadOf: null } : { saidEventDay: eventDay, saidInsteadOf: planDay };
        const alone = guestDayOf(facts, { ...record, ...said }, "nobody", now);
        if (alone.hasCome && alone.removeOn !== null) return dayPassed(eventDay, alone.removeOn);
        const { event, removeOn, noted } = guestDayOf(facts, { ...record, ...said }, there, now);
        await tx.update(planGuests).set({ ...said, ...notedDays(noted) }).where(eq(planGuests.configurationId, plan.id));
        deps.log.info({ event: "plan.guests_day_said", configId: plan.id, venueId: plan.venue.id, by: userId }, "the day of a plan's event was said for its guests");
        return { kind: "said", answer: { event, removeOn } };
      });
    } catch (error) {
      if (lockConflictOf(error) !== null) return RETRY;
      throw error;
    }
  });
}
