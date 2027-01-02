import { and, asc, desc, eq, inArray, notExists, notInArray, or, sql, type SQL } from "drizzle-orm";
import { GUEST_FINDER_LIMITS, PLAN_GUEST_LIMITS, PlanGuestNeedsSchema, planGuestHasNeeds, type FoundGuest, type GuestFindAnswer, type GuestFindRequest, type GuestRemoveAnswer, type GuestRemoveRequest } from "@omnitwin/types/plan-guests";
import { planGuestCards, planGuests } from "../db/plan-schema.js";
import { configurations, enquiries, eventConfigurationLinks, generalAuditLog, venues } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { deepWithoutNames, isOnlyName, withoutNames } from "./people-erasure-text.js";
import type { Transaction } from "./plan-access.js";
import { GUEST_RECORD_DAYS, guestDayFields, guestDayOf } from "./plan-guest-day.js";
import { NOBODY_WENT, countRemoval, holdGuestsOf, takeGuests, wentIn, type GuestCounts } from "./plan-guest-removal.js";

// ---------------------------------------------------------------------------
// Guests' names and needs, when somebody asks for theirs to go
// (docs/engineering/studio-bridge.md, 7.6; docs/operations/erasure-requests.md).
//
// Three of them. A client the venue erases (services/people-erasure.ts): the
// guests of a plan that was theirs go with them, all of them, because the
// plan was the only reason to keep them. In a plan that is another person's,
// only the guest who bears their name goes, and where somebody else's card
// says it, as whom they came with or beside what they can't eat, the words go
// and that guest stays: their need is still to be met.
//
// A client who closes their account. Nobody could open those plans again, so
// the guests go with it, unless the venue has the plan: it is then the venue
// that seats them, and they go on their day.
//
// And a guest, whom the venue has no record of. Nobody can say for the venue
// which "Anna" is theirs, so this looks, shows the office what it found, and
// takes away what the office names. It looks generously, because a card says
// "Zoe" where the letter says "Zoë Baird", and a name that was not found
// stays. Whoever fits in part is told as that, after those who fit whole.
//
// Every removal counts (services/plan-guest-removal.ts), so that no device puts
// a name back. Nothing here writes a name down: counts and ids of plans only.
// ---------------------------------------------------------------------------

export interface PlanGuestErasure {
  /** Their full names and addresses, without those another living person at the venue goes by. */
  readonly names: readonly string[];
  /** The plans that were theirs. */
  readonly ownPlanIds: readonly string[];
  /** Plans of other people that one of their records leads to. */
  readonly othersPlanIds: readonly string[];
}

const bears = (text: string, names: readonly string[]): boolean => isOnlyName(text, names) || withoutNames(text, names) !== text;

/** A guest's needs without the names, or the same value where none stands in them. "Erased" can be longer than a name, and a text over its length could not be read again. */
function needsWithoutNames(needs: unknown, names: readonly string[]): unknown {
  const read = PlanGuestNeedsSchema.safeParse(needs);
  if (!read.success) return deepWithoutNames(needs, names);
  const foods = withoutNames(read.data.guestAllergens, names) ?? "";
  return foods === read.data.guestAllergens ? needs : { ...read.data, guestAllergens: foods.slice(0, PLAN_GUEST_LIMITS.allergens).trim() };
}

/** Takes the erased person out of the guests of these plans, whose rows the caller holds. Returns how many guests went or lost a word. */
export async function eraseFromPlanGuests(tx: Transaction, { names, ownPlanIds, othersPlanIds }: PlanGuestErasure): Promise<number> {
  const planIds = [...new Set([...ownPlanIds, ...(names.length === 0 ? [] : othersPlanIds)])];
  await holdGuestsOf(tx, planIds);
  const own = new Set(ownPlanIds);
  const touched = new Set<string>();
  let changed = 0;
  for (const planId of own) {
    const went = wentIn(await takeGuests(tx, planId));
    if (went > 0) touched.add(planId);
    changed += went;
  }
  for (const planId of planIds.filter((id) => !own.has(id))) {
    const guests = await tx.select({
      seated: planGuestCards.seated, key: planGuestCards.guestKey, name: planGuestCards.guestName, party: planGuestCards.guestParty, needs: planGuestCards.guestNeeds,
    }).from(planGuestCards).where(eq(planGuestCards.configurationId, planId)).orderBy(asc(planGuestCards.listed));
    for (const { seated, key, name, party, needs } of guests) {
      const them = and(eq(planGuestCards.seated, seated), eq(planGuestCards.guestKey, key));
      if (bears(name, names)) {
        changed += wentIn(await takeGuests(tx, planId, them));
        touched.add(planId);
        continue;
      }
      const guestNeeds = needsWithoutNames(needs, names);
      const guestParty = bears(party, names) ? "" : party;
      if (guestNeeds === needs && guestParty === party) continue;
      await tx.update(planGuestCards).set({ guestNeeds, guestParty }).where(and(eq(planGuestCards.configurationId, planId), them));
      changed += 1;
      touched.add(planId);
    }
  }
  await countRemoval(tx, [...touched]);
  return changed;
}

// --- An account that is closed ----------------------------------------------

/** The states of a plan in which the venue has it. */
const WITH_THE_VENUE = ["submitted", "under_review", "changes_requested", "approved"];
const NOBODY_COMES_BY_IT = ["draft", "rejected", "withdrawn"];

/**
 * Takes away the guests of a client's own plans as their account is closed, in the transaction that closes it. Those of
 * a plan that the venue has stay until their day: it was sent, it is tied to an event, or an enquiry that still stands
 * is filed with it.
 */
export async function takeGuestsWithAccount(tx: Transaction, userId: string): Promise<{ readonly plans: number; readonly guests: number }> {
  const plans = await tx.select({ id: configurations.id }).from(configurations)
    .innerJoin(planGuests, eq(planGuests.configurationId, configurations.id))
    .where(and(
      eq(configurations.userId, userId), notInArray(configurations.reviewStatus, WITH_THE_VENUE),
      notExists(tx.select({ one: sql`1` }).from(eventConfigurationLinks).where(eq(eventConfigurationLinks.configurationId, configurations.id))),
      notExists(tx.select({ one: sql`1` }).from(enquiries).where(and(eq(enquiries.configurationId, configurations.id), notInArray(enquiries.state, NOBODY_COMES_BY_IT)))),
    )).orderBy(asc(configurations.id));
  await holdGuestsOf(tx, plans.map(({ id }) => id));
  const touched: string[] = [];
  let guests = 0;
  for (const { id } of plans) {
    const went = wentIn(await takeGuests(tx, id));
    if (went > 0) touched.push(id);
    guests += went;
  }
  await countRemoval(tx, touched);
  return { plans: touched.length, guests };
}

// --- A guest who asks -------------------------------------------------------

const MARKS = /[\u0300-\u036f]/gu;
/** Letters that are no letter with an accent, as somebody without them on their keyboard types them: one for one, and one for two. */
const PLAIN_LETTERS = [["\u00f8\u00d8\u0142\u0141\u0111\u0110\u00f0\u00d0\u0131", "oollddddi"]] as const;
const PLAIN_PAIRS = [["\u00e6", "ae"], ["\u00c6", "ae"], ["\u0153", "oe"], ["\u0152", "oe"], ["\u00df", "ss"], ["\u1e9e", "ss"], ["\u00fe", "th"], ["\u00de", "th"]] as const;
/** What stands inside a name and is left out of it ("O'Neill"), and what parts two words as a space does ("Anne-Marie"). */
const INSIDE = "'\u2018\u2019\u02bc`\u00b4.", BETWEEN = "-\u2010\u2011\u2013\u2014,;/()&+";

/** A text as the finder compares it: in lower case, its letters without their accents, its words with one space between them. */
function plain(text: string): string {
  const [[from, to]] = PLAIN_LETTERS;
  const pairs = new Map<string, string>(PLAIN_PAIRS);
  const letters = Array.from(text.normalize("NFD").replace(MARKS, ""), (letter) => {
    if (INSIDE.includes(letter)) return "";
    if (BETWEEN.includes(letter)) return " ";
    const at = from.indexOf(letter);
    return at >= 0 ? to.charAt(at) : pairs.get(letter) ?? letter;
  });
  return letters.join("").toLowerCase().split(/\s+/u).filter((word) => word !== "").join(" ");
}
/** The same of a column, made by the database, which reads the venue's guests so that they are not all brought here. */
function plainColumn(text: SQL): SQL {
  const [[from, to]] = PLAIN_LETTERS;
  const bare = sql`regexp_replace(normalize(${text}, NFD), ${"[\\u0300-\\u036f]"}::text, '', 'g')`;
  // translate() leaves out what has no counterpart, so what stands inside a name comes last.
  const single = sql`translate(${bare}, ${from + BETWEEN + INSIDE}::text, ${to + " ".repeat(BETWEEN.length)}::text)`;
  const whole = PLAIN_PAIRS.reduce<SQL>((so, [letter, two]) => sql`replace(${so}, ${letter}::text, ${two}::text)`, single);
  return sql`lower(regexp_replace(${whole}, '\\s+', ' ', 'g'))`;
}
const inLike = (text: string): string => text.replace(/[\\%_]/gu, "\\$&");

const FOODS = sql`coalesce(${planGuestCards.guestNeeds} ->> 'guestAllergens', '')`;

/**
 * The guests at one venue on whose card the name stands, in the order of their plans: first those who have every word of
 * it somewhere, then those on whose card a word begins as one of them does. A card says "Zoe" where the letter is signed
 * with a full name, and a party has only the surname. A plan that was deleted is looked through as well: its guests are
 * there until the night.
 */
export async function findPlanGuests(db: Database, venueId: string, { name, planId }: GuestFindRequest, now: Date = new Date()): Promise<GuestFindAnswer["data"]> {
  const words = plain(name).split(" ").filter((word) => word !== "");
  if (words.length === 0) return { found: [], more: false };
  // A single letter is an initial: it says too little to be looked for by itself.
  const telling = words.filter((word) => word.length > 1);
  const all = plainColumn(sql`${planGuestCards.guestName} || ' | ' || ${planGuestCards.guestParty} || ' | ' || ${FOODS}`);
  const whole = sql`(${sql.join(words.map((word) => sql`replace(${all}, ' ', '') like ${`%${inLike(word)}%`}`), sql` and `)})`;
  const part = telling.map((word) => sql`' ' || ${all} like ${`% ${inLike(word)}%`}`);
  const rows = await db.select({
    fitsWhole: sql<boolean>`${whole}`, ...GUEST_RECORD_DAYS,
    planId: configurations.id, planName: configurations.name, deletedAt: configurations.deletedAt, changedAt: planGuests.changedAt, seated: planGuestCards.seated,
    key: planGuestCards.guestKey, guestName: planGuestCards.guestName, guestParty: planGuestCards.guestParty, guestNeeds: planGuestCards.guestNeeds, ...guestDayFields(),
  }).from(configurations)
    .innerJoin(venues, eq(venues.id, configurations.venueId))
    .innerJoin(planGuests, eq(planGuests.configurationId, configurations.id))
    .innerJoin(planGuestCards, eq(planGuestCards.configurationId, configurations.id))
    .where(and(
      eq(configurations.venueId, venueId),
      planId === null ? undefined : eq(configurations.id, planId),
      or(whole, ...part),
    ))
    .orderBy(desc(whole), asc(configurations.name), asc(configurations.id), asc(planGuestCards.listed), asc(planGuestCards.guestKey))
    .limit(GUEST_FINDER_LIMITS.found + 1);
  const found = rows.slice(0, GUEST_FINDER_LIMITS.found).map((row): FoundGuest => {
    const needs = PlanGuestNeedsSchema.safeParse(row.guestNeeds).data;
    const has = (text: string): boolean => (row.fitsWhole
      ? words.some((word) => plain(text).replaceAll(" ", "").includes(word))
      : telling.some((word) => ` ${plain(text)}`.includes(` ${word}`)));
    return {
      fits: row.fitsWhole ? "whole" : "part", planId: row.planId, seated: row.seated, key: row.key, planName: row.planName, planDeleted: row.deletedAt !== null,
      removeOn: guestDayOf(row, row, { changedAt: row.changedAt, are: "kept" }, now).removeOn, guestName: row.guestName, guestParty: row.guestParty,
      // Needs that cannot be read are there all the same, and go with the name.
      hasNeeds: needs === undefined || planGuestHasNeeds(needs),
      standsIn: [...(has(row.guestName) ? ["name" as const] : []), ...(has(row.guestParty) ? ["party" as const] : []), ...(needs !== undefined && has(needs.guestAllergens) ? ["foods" as const] : [])],
    };
  });
  return { found, more: rows.length > found.length };
}

/** Whether each of them stands where the office found them, in plans that the caller holds. */
async function areAsFound(tx: Transaction, planIds: readonly string[], guests: GuestRemoveRequest["guests"]): Promise<boolean> {
  const there = await tx.select({
    planId: planGuestCards.configurationId, seated: planGuestCards.seated, key: planGuestCards.guestKey, guestName: planGuestCards.guestName, guestParty: planGuestCards.guestParty,
  }).from(planGuestCards).where(and(inArray(planGuestCards.configurationId, [...planIds]), inArray(planGuestCards.guestKey, [...new Set(guests.map(({ key }) => key))])));
  const at = ({ planId, seated, key }: Pick<GuestRemoveRequest["guests"][number], "planId" | "seated" | "key">): string => `${planId} ${String(seated)} ${key}`;
  const now = new Map(there.map((guest) => [at(guest), guest]));
  return guests.every((found) => {
    const guest = now.get(at(found));
    return guest?.guestName === found.guestName && guest.guestParty === found.guestParty;
  });
}

/** What became of it: how many went, or why nobody did. */
export type GuestRemoval = ({ readonly kind: "removed" } & GuestRemoveAnswer["data"]) | { readonly kind: "not-there" } | { readonly kind: "changed" };

/**
 * Takes away whom the office named, in one transaction. Nobody goes where one of the plans is not this venue's or is
 * not there, and nobody goes where one of the guests is not as they were found: a seat is a place, and who has it now
 * need not be who asked, while who asked may sit at another one.
 */
export async function removePlanGuests(db: Database, venueId: string, actorUserId: string, { guests }: GuestRemoveRequest): Promise<GuestRemoval> {
  const planIds = [...new Set(guests.map(({ planId }) => planId))].sort();
  return db.transaction(async (tx): Promise<GuestRemoval> => {
    const held = await holdGuestsOf(tx, planIds);
    if (held.length !== planIds.length || held.some((plan) => plan.venueId !== venueId)) return { kind: "not-there" };
    if (!(await areAsFound(tx, planIds, guests))) return { kind: "changed" };
    let all = 0;
    let parties = 0;
    for (const planId of planIds) {
      const keys = (seated: boolean, take: "guest" | "party"): string[] => guests.filter((guest) => guest.planId === planId && guest.seated === seated && guest.take === take).map(({ key }) => key);
      const [seats, waiting, labels] = [keys(true, "guest"), keys(false, "guest"), keys(false, "party")];
      const named = or(
        ...(seats.length === 0 ? [] : [and(planGuestCards.seated, inArray(planGuestCards.guestKey, seats))]),
        ...(waiting.length === 0 ? [] : [and(sql`not ${planGuestCards.seated}`, inArray(planGuestCards.guestKey, waiting))]),
      );
      const went: GuestCounts = named === undefined ? NOBODY_WENT : await takeGuests(tx, planId, named);
      const cleared = labels.length === 0 ? [] : await tx.update(planGuestCards).set({ guestParty: "" })
        .where(and(eq(planGuestCards.configurationId, planId), sql`not ${planGuestCards.seated}`, inArray(planGuestCards.guestKey, labels), sql`${planGuestCards.guestParty} <> ''`))
        .returning({ key: planGuestCards.guestKey });
      if (wentIn(went) + cleared.length === 0) continue;
      await countRemoval(tx, [planId]);
      await tx.insert(generalAuditLog).values({
        actorUserId, action: "plan_guests.removed_on_request", targetType: "configuration", targetId: planId,
        summary: "Guests' names and needs removed from a plan for somebody who asked", metadata: { venueId, ...went, parties: cleared.length },
      });
      all += wentIn(went);
      parties += cleared.length;
    }
    return { kind: "removed", guests: all, parties };
  });
}
