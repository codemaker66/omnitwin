import { and, asc, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import { GUEST_FINDER_LIMITS, PLAN_GUEST_LIMITS, PlanGuestNeedsSchema, planGuestHasNeeds, type FoundGuest, type GuestFindAnswer, type GuestFindRequest, type GuestRemoveAnswer, type GuestRemoveRequest } from "@omnitwin/types/plan-guests";
import { planGuestCards, planGuests } from "../db/plan-schema.js";
import { configurations, generalAuditLog, venues } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { deepWithoutNames, isOnlyName, withoutNames } from "./people-erasure-text.js";
import type { Transaction } from "./plan-access.js";
import { guestDayFields, guestDayOf } from "./plan-guest-day.js";
import { NOBODY_WENT, countRemoval, holdGuestsOf, takeGuests, wentIn, type GuestCounts } from "./plan-guest-removal.js";

// ---------------------------------------------------------------------------
// Guests' names and needs, when somebody asks for theirs to go
// (docs/engineering/studio-bridge.md, 7.6; docs/operations/erasure-requests.md).
//
// Two people ask. A client the venue erases (services/people-erasure.ts): the
// guests of a plan that was theirs go with them, all of them, because the
// plan was the only reason to keep them. In a plan that is another person's,
// only the guest who bears their name goes, and where somebody else's card
// says it, as whom they came with or beside what they can't eat, the words go
// and that guest stays: their need is still to be met.
//
// And a guest, whom the venue has no record of. Nobody can say for the venue
// which "Anna" is theirs, so this looks, shows the office what it found, and
// takes away what the office names. It looks generously, because a card says
// "Zoe" where the letter says "Zoë Baird", and a name that was not found
// stays.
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

// --- A guest who asks -------------------------------------------------------

const MARKS = /[\u0300-\u036f]/gu;
/** A text as the finder compares it: in lower case, with the accents taken off their letters. */
const plain = (text: string): string => text.normalize("NFD").replace(MARKS, "").toLowerCase();
/** The same of a column, made by the database, which reads the venue's guests so that they are not all brought here. */
const plainColumn = (text: SQL): SQL => sql`lower(regexp_replace(normalize(${text}, NFD), ${"[\\u0300-\\u036f]"}::text, '', 'g'))`;

const FOODS = sql`coalesce(${planGuestCards.guestNeeds} ->> 'guestAllergens', '')`;

/**
 * The guests at one venue on whose card every word of the name stands somewhere, in the order of their plans. A plan that
 * was deleted is looked through as well: its guests are there until the night.
 */
export async function findPlanGuests(db: Database, venueId: string, { name, planId }: GuestFindRequest, now: Date = new Date()): Promise<GuestFindAnswer["data"]> {
  const words = plain(name).split(/\s+/u).filter((word) => word !== "");
  const all = plainColumn(sql`${planGuestCards.guestName} || ' ' || ${planGuestCards.guestParty} || ' ' || ${FOODS}`);
  const rows = await db.select({
    planId: configurations.id, planName: configurations.name, deletedAt: configurations.deletedAt, changedAt: planGuests.changedAt, seated: planGuestCards.seated,
    key: planGuestCards.guestKey, guestName: planGuestCards.guestName, guestParty: planGuestCards.guestParty, guestNeeds: planGuestCards.guestNeeds, ...guestDayFields(),
  }).from(configurations)
    .innerJoin(venues, eq(venues.id, configurations.venueId))
    .innerJoin(planGuests, eq(planGuests.configurationId, configurations.id))
    .innerJoin(planGuestCards, eq(planGuestCards.configurationId, configurations.id))
    .where(and(
      eq(configurations.venueId, venueId),
      planId === null ? undefined : eq(configurations.id, planId),
      ...words.map((word) => sql`${all} like ${`%${word.replace(/[\\%_]/gu, "\\$&")}%`}`),
    ))
    .orderBy(asc(configurations.name), asc(configurations.id), asc(planGuestCards.listed), asc(planGuestCards.guestKey))
    .limit(GUEST_FINDER_LIMITS.found + 1);
  const has = (text: string): boolean => words.some((word) => plain(text).includes(word));
  const found = rows.slice(0, GUEST_FINDER_LIMITS.found).map((row): FoundGuest => {
    const needs = PlanGuestNeedsSchema.safeParse(row.guestNeeds).data;
    return {
      planId: row.planId, seated: row.seated, key: row.key, planName: row.planName, planDeleted: row.deletedAt !== null,
      removeOn: guestDayOf(row, row.changedAt, now).removeOn, guestName: row.guestName, guestParty: row.guestParty,
      // Needs that cannot be read are there all the same, and go with the name.
      hasNeeds: needs === undefined || planGuestHasNeeds(needs),
      standsIn: [...(has(row.guestName) ? ["name" as const] : []), ...(has(row.guestParty) ? ["party" as const] : []), ...(needs !== undefined && has(needs.guestAllergens) ? ["foods" as const] : [])],
    };
  });
  return { found, more: rows.length > found.length };
}

/**
 * Takes away what the office named, in one transaction, or null, with nothing changed, where one of the plans is not
 * this venue's or is not there. What somebody has taken away meanwhile is not counted.
 */
export async function removePlanGuests(db: Database, venueId: string, actorUserId: string, { guests }: GuestRemoveRequest): Promise<GuestRemoveAnswer["data"] | null> {
  const planIds = [...new Set(guests.map(({ planId }) => planId))].sort();
  return db.transaction(async (tx) => {
    const held = await holdGuestsOf(tx, planIds);
    if (held.length !== planIds.length || held.some((plan) => plan.venueId !== venueId)) return null;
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
    return { guests: all, parties };
  });
}
