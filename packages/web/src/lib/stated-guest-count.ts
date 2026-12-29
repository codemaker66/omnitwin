/**
 * An event's, a booking's, an enquiry's, a deal's or a proposal's guest count
 * as someone stated it, or null while nobody has.
 *
 * Every event starts with a guest count of 0, meaning "nobody has said", and
 * the spine design reads that 0 as "not stated", never as a fact
 * (docs/superpowers/specs/2026-11-13-the-spine-design.md, section 5.7,
 * Headcount). An enquiry sent with a layout can bring a 0 of the same meaning
 * to the deal and the proposal made from it. A screen that shows one of these
 * counts reads it through here and leaves the count off where this gives
 * null. The spine's
 * own read of the numbers a record holds, each with where it came from,
 * replaces this rule here, in one place.
 *
 * Not for a layout's own guest count (a configuration's, a frozen
 * snapshot's, the planner's), where 0 is what is laid out.
 */
export function statedGuestCount(count: number | null | undefined): number | null {
  return count !== null && count !== undefined && count > 0 ? count : null;
}
