import type { Night, NightItem, NightSummary } from "@omnitwin/types";
import { closedWords } from "../../../lib/night-account.js";
import { formatMinorAsCurrency } from "../../../lib/money-input.js";
import { changedWhen } from "../changed-elsewhere.js";
import { eventDateLong, venueYear } from "../enquiries/enquiry-desk-format.js";

// ---------------------------------------------------------------------------
// The Nights desk in words. The sentences of a night itself are made in
// lib/night-account.ts, for the floor and for the office alike; here is only
// what the office's list and its panel say about them. No clock and no React.
// ---------------------------------------------------------------------------

/** "Thursday 24 December", with its year when that is not the venue's own now. */
export function nightDate(day: string, nowMs: number, timeZone: string): string {
  const long = eventDateLong(day) ?? day;
  const year = ` ${String(venueYear(nowMs, timeZone))}`;
  return long.endsWith(year) ? long.slice(0, -year.length) : long;
}

/** "2 used, 1 damaged, 1 about the building.", or nothing where nothing was written. */
export function countWords({ used, damage, building }: Pick<NightSummary, "used" | "damage" | "building">): string {
  const parts = [
    used === 0 ? null : `${String(used)} used`,
    damage === 0 ? null : `${String(damage)} damaged`,
    building === 0 ? null : `${String(building)} about the building`,
  ].filter((part) => part !== null);
  return parts.length === 0 ? "" : `${parts.join(", ")}.`;
}

/** "Closed at 00:42 by Elaine Kerr. 2 used, 1 damaged." `tonight` is a night that is still going. */
export function summaryWords(night: NightSummary, tonight: boolean, timeZone: string): string {
  const { day, closedAt, closedByName } = night;
  const close = closedAt !== null && closedByName !== null ? closedWords(day, { closedAt, closedByName }, timeZone) : tonight ? "Not closed yet." : "Not closed.";
  return [close, countWords(night)].filter((part) => part !== "").join(" ");
}

export interface StandingWords {
  readonly words: string;
  /** "waits" for the office, or "settled". */
  readonly tone: "waits" | "settled";
}

/** What the office has still to do on it, or what it did. Null for a night that nobody has closed. */
export function standingWords(night: NightSummary): StandingWords | null {
  if (night.standing === "open") return null;
  if (night.standing === "closed") return { words: "To look through", tone: "waits" };
  const by = night.reviewedByName === null ? "Looked through." : `Looked through by ${night.reviewedByName}${night.reviewedByName.endsWith(".") ? "" : "."}`;
  const charge = night.chargeMinor > 0 ? ` ${formatMinorAsCurrency(night.chargeMinor)}.` : night.used + night.damage > 0 ? " Nothing to charge." : "";
  return { words: `${by}${charge}`, tone: "settled" };
}

/** What is said once no night waits to be looked through. It speaks of closes that the venue has: one can still wait on somebody's phone, and a night on which nothing was pressed is on no list. */
export function noneWaitsWords(nights: readonly NightSummary[], more: boolean): string {
  return !more && nights.every((night) => night.standing === "open") ? "No close has reached the venue yet." : "Every night that was closed has been looked through.";
}

/** A night as the list tells of it: what a read or a write of the night itself is answered with goes into the list at once. */
export function summaryOf(night: Night): NightSummary {
  const of = (kind: NightItem["kind"]): number => night.items.filter((item) => item.kind === kind).length;
  return {
    day: night.day, standing: night.standing, closedAt: night.close?.closedAt ?? null, closedByName: night.close?.closedByName ?? null,
    reviewedByName: night.standing === "reviewed" ? night.review?.byName ?? null : null,
    used: of("used"), damage: of("damage"), building: of("building"), chargeMinor: chargedMinor(night),
  };
}

/** All that is charged for the night, in pence. */
export function chargedMinor(night: Night): number {
  return night.items.reduce((sum, item) => sum + (item.chargeMinor ?? 0), 0);
}

/** "Looked through by Elaine Kerr at 09:12." */
export function reviewedWords(review: NonNullable<Night["review"]>, nowMs: number, timeZone: string): string {
  const when = changedWhen(review.at, nowMs, timeZone);
  return `Looked through by ${review.byName}${when === "" ? "" : ` ${when}`}.`;
}

/** What the night's look came to, where there was anything to charge for. */
export function keptWords(night: Night): string {
  const minor = chargedMinor(night);
  if (minor > 0) return `${formatMinorAsCurrency(minor)} is kept here for the invoice.`;
  return night.items.some((item) => item.kind !== "building") ? "There is nothing to charge." : "";
}

const NAME_MOST = 48;

/** A thing by its own words, short enough to be pressed: "3 × bottles of house red". */
export function thingName({ quantity, words }: Pick<NightItem, "quantity" | "words">): string {
  const whole = `${quantity === null ? "" : `${String(quantity)} × `}${words.trim().replace(/\s+/gu, " ").replace(/[.\s]+$/u, "")}`;
  if (whole.length <= NAME_MOST) return whole;
  const cut = whole.slice(0, NAME_MOST - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > NAME_MOST / 2 ? cut.slice(0, space) : cut).replace(/[,;:\s]+$/u, "")}…`;
}

/** "1 night", "3 nights" */
export function nightsCounted(count: number): string {
  return `${count.toLocaleString("en-GB")} ${count === 1 ? "night" : "nights"}`;
}
