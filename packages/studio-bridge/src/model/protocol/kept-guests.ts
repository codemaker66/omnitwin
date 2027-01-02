import {
  PLAN_GUEST_LIMITS, PLAN_GUEST_NOTICE_VERSION, planGuestDayHasCome, PlanGuestsSaveRequestSchema, type PlanGuestCard, type PlanGuestEvent, type PlanGuestNeeds, type PlanGuestsLoad, type PlanGuestsMark, type PlanGuestSet, type PlanGuestsSaveRequest, type PlanWaitingGuest,
} from "@omnitwin/types/plan-guests";
import { PLAN_ERASED_WORD } from "@omnitwin/types/plan-texts";
import { sameGuests, takesOut } from "../../core/records/guest-merge.js";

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
  /** The event's day by which they go, in the venue's diary or by the plan's own date. */
  readonly event?: PlanGuestEvent | null;
  /** The day on which they go if they change now, and the venue's day today. */
  readonly removeOn: string | null;
  /** The day by the plan's own dates alone: with nobody kept there is no last change to count from. */
  readonly dayOfNobody: string | null;
  readonly today: string;
}

interface Answer { readonly status: number; readonly json: unknown }
export const refusedGuests = (status: number, code: string, details?: unknown): Answer => ({ status, json: { error: "No.", code, ...(details === undefined ? {} : { details }) } });
const isNobody = ({ cards, waiting }: PlanGuestSet): boolean => cards.length + waiting.length === 0;

export function guestsShown(kept: KeptGuests, { shows, isOpen, event = null, removeOn, dayOfNobody, today }: GuestsAskedOf): PlanGuestsLoad | null {
  if (!isOpen || shows === null) return null;
  const mark = { revision: kept.revision, removals: kept.removals }, goes = isNobody(kept.set) ? dayOfNobody : removeOn, hasCome = planGuestDayHasCome(goes, today);
  // Once their day has come nobody is told of them, whether or not the night has taken them yet.
  const { cards, waiting } = hasCome ? NO_GUESTS.set : kept.set;
  if (shows === "seats") return { as: "seats", ...mark, taken: cards.map(({ tableId, seatId }) => ({ tableId, seatId })) };
  return { as: "names", ...mark, event, removeOn: goes, hasCome, noticeVersion: kept.noticeVersion, saves: [...kept.saves], cards: [...cards], waiting: [...waiting] };
}

/** Who may not change the guests, or not now. */
export function shutTo({ shows, isOpen, isPreview }: GuestsAskedOf): Answer | null {
  if (shows !== "names") return refusedGuests(403, "GUESTS_NOT_YOURS");
  if (!isOpen) return refusedGuests(409, "GUESTS_NOT_OPEN");
  return isPreview === true ? refusedGuests(409, "GUESTS_NEED_AN_ACCOUNT") : null;
}

export const guestsMark = ({ revision, removals }: KeptGuests, { shows, isOpen }: GuestsAskedOf): PlanGuestsMark | null => (isOpen && shows === "names" ? { revision, removals } : null);

/** One save of the whole set. `savedAt` is the platform's time. */
export function savedGuests(kept: KeptGuests, body: unknown, of: GuestsAskedOf, savedAt: string): { readonly kept: KeptGuests; readonly answer: Answer } {
  const no = (answer: Answer): { readonly kept: KeptGuests; readonly answer: Answer } => ({ kept, answer });
  const read = PlanGuestsSaveRequestSchema.safeParse(body);
  if (!read.success) return no(refusedGuests(422, "GUESTS_INVALID"));
  const request: PlanGuestsSaveRequest = read.data, set: PlanGuestSet = { cards: request.cards, waiting: request.waiting };
  const isShut = shutTo(of);
  if (isShut !== null) return no(isShut);
  if (!isNobody(set) && request.noticeVersion !== PLAN_GUEST_NOTICE_VERSION) return no(refusedGuests(409, "NOTICE_NEEDED", { noticeVersion: PLAN_GUEST_NOTICE_VERSION }));
  if (request.removals !== kept.removals) return no(refusedGuests(409, "GUESTS_REMOVED", { removals: kept.removals }));
  if (request.expectedRevision !== kept.revision) return no(refusedGuests(409, "GUESTS_CONFLICT", { currentRevision: kept.revision }));
  if (!isNobody(set) && of.removeOn !== null && planGuestDayHasCome(of.removeOn, of.today)) return no(refusedGuests(409, "GUESTS_DAY_PASSED", { eventDay: of.event?.day ?? null, removeOn: of.removeOn }));
  const now = sameGuests(set, kept.set) ? kept : { revision: kept.revision + 1, removals: kept.removals + Number(request.removal && takesOut(kept.set, set)), saves: [request.saveId, ...kept.saves].slice(0, PLAN_GUEST_LIMITS.saves), set, noticeVersion: isNobody(set) ? kept.noticeVersion ?? "" : PLAN_GUEST_NOTICE_VERSION };
  return { kept: now, answer: { status: 200, json: { data: { revision: now.revision, removals: now.removals, removeOn: isNobody(set) ? of.dayOfNobody : of.removeOn, savedAt } } } };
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
