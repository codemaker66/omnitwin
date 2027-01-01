import {
  PLAN_GUEST_LIMITS, PLAN_GUEST_NOTICE_VERSION, planGuestDayHasCome, PlanGuestsSaveRequestSchema, type PlanGuestCard, type PlanGuestNeeds, type PlanGuestsLoad, type PlanGuestsMark, type PlanGuestSet, type PlanGuestsSaveRequest, type PlanWaitingGuest,
} from "@omnitwin/types/plan-guests";
import { PLAN_ERASED_WORD } from "@omnitwin/types/plan-texts";
import { sameGuests } from "../../core/records/guest-merge.js";

// ---------------------------------------------------------------------------
// The guests of a plan as the made-up platform keeps them (contract 7): a
// revision of their own, a count of removals, and every refusal of the real
// route in its order.
// ---------------------------------------------------------------------------

export interface KeptGuests extends PlanGuestsMark {
  readonly set: PlanGuestSet;
  readonly noticeVersion: string | null;
  /** The saves that made the last revisions, the newest first. */
  readonly saves: readonly string[];
}
export const NO_GUESTS: KeptGuests = { revision: 0, removals: 0, set: { cards: [], waiting: [] }, noticeVersion: null, saves: [] };

/** What the platform knows of whoever asks, and of the plan. */
export interface GuestsAskedOf {
  readonly shows: "names" | "seats" | null;
  readonly isOpen: boolean;
  /** The plan is nobody's yet. */
  readonly isPreview?: boolean;
  /** The day on which they go if they change now, and the venue's day today. */
  readonly removeOn: string | null;
  readonly today: string;
}

interface Answer { readonly status: number; readonly json: unknown }
const refusal = (status: number, code: string, details?: unknown): Answer => ({ status, json: { error: "No.", code, ...(details === undefined ? {} : { details }) } });
const isNobody = ({ cards, waiting }: PlanGuestSet): boolean => cards.length + waiting.length === 0;

export function guestsShown(kept: KeptGuests, { shows, isOpen, removeOn }: GuestsAskedOf): PlanGuestsLoad | null {
  if (!isOpen || shows === null) return null;
  const mark = { revision: kept.revision, removals: kept.removals };
  if (shows === "seats") return { as: "seats", ...mark, taken: kept.set.cards.map(({ tableId, seatId }) => ({ tableId, seatId })) };
  return { as: "names", ...mark, removeOn, noticeVersion: kept.noticeVersion, saves: [...kept.saves], cards: [...kept.set.cards], waiting: [...kept.set.waiting] };
}

export const guestsMark = ({ revision, removals }: KeptGuests, { shows, isOpen }: GuestsAskedOf): PlanGuestsMark | null => (isOpen && shows === "names" ? { revision, removals } : null);

/** One save of the whole set. `savedAt` is the platform's time. */
export function savedGuests(kept: KeptGuests, body: unknown, of: GuestsAskedOf, savedAt: string): { readonly kept: KeptGuests; readonly answer: Answer } {
  const no = (answer: Answer): { readonly kept: KeptGuests; readonly answer: Answer } => ({ kept, answer });
  const read = PlanGuestsSaveRequestSchema.safeParse(body);
  if (!read.success) return no(refusal(422, "GUESTS_INVALID"));
  const request: PlanGuestsSaveRequest = read.data, set: PlanGuestSet = { cards: request.cards, waiting: request.waiting };
  if (of.shows !== "names") return no(refusal(403, "GUESTS_NOT_YOURS"));
  if (!of.isOpen) return no(refusal(409, "GUESTS_NOT_OPEN"));
  if (of.isPreview === true) return no(refusal(409, "GUESTS_NEED_AN_ACCOUNT"));
  if (!isNobody(set) && request.noticeVersion !== PLAN_GUEST_NOTICE_VERSION) return no(refusal(409, "NOTICE_NEEDED", { noticeVersion: PLAN_GUEST_NOTICE_VERSION }));
  if (request.removals !== kept.removals) return no(refusal(409, "GUESTS_REMOVED", { removals: kept.removals }));
  if (request.expectedRevision !== kept.revision) return no(refusal(409, "GUESTS_CONFLICT", { currentRevision: kept.revision }));
  if (!isNobody(set) && of.removeOn !== null && planGuestDayHasCome(of.removeOn, of.today)) return no(refusal(409, "GUESTS_DAY_PASSED", { eventDay: null, removeOn: of.removeOn }));
  const now = sameGuests(set, kept.set) ? kept : { revision: kept.revision + 1, removals: kept.removals, saves: [request.saveId, ...kept.saves].slice(0, PLAN_GUEST_LIMITS.saves), set, noticeVersion: isNobody(set) ? kept.noticeVersion ?? "" : PLAN_GUEST_NOTICE_VERSION };
  return { kept: now, answer: { status: 200, json: { data: { revision: now.revision, removeOn: of.removeOn, savedAt } } } };
}

/** The venue takes guests away for somebody who asked, or all of them go on their day. The revision stays: nobody has changed the guests. `name`: the words go from the cards of others too, and those guests stay. */
export function takenAway(kept: KeptGuests, goes: (guest: PlanGuestCard | PlanWaitingGuest) => boolean, name: string | null = null): KeptGuests {
  const needs = (guestNeeds: PlanGuestNeeds): PlanGuestNeeds => (name === null ? guestNeeds : { ...guestNeeds, guestAllergens: guestNeeds.guestAllergens.replaceAll(name, PLAN_ERASED_WORD).slice(0, PLAN_GUEST_LIMITS.allergens).trim() });
  const set = {
    cards: kept.set.cards.filter((guest) => !goes(guest)).map((card) => ({ ...card, guestNeeds: needs(card.guestNeeds) })),
    waiting: kept.set.waiting.filter((guest) => !goes(guest)).map((guest) => ({ ...guest, guestNeeds: needs(guest.guestNeeds), guestParty: name !== null && guest.guestParty.includes(name) ? "" : guest.guestParty })),
  };
  return sameGuests(set, kept.set) ? kept : { ...kept, set, removals: kept.removals + 1 };
}
