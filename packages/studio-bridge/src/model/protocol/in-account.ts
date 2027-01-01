import { NOBODYS_WORDS, NOTICE_WORDS } from "../../core/protocol/words.js";
import { hoursUntilRemoved, mayClaim } from "./claim.js";
import type { ServerState } from "./server.js";

// ---------------------------------------------------------------------------
// The judge's own account of whose a plan is: what a page says of it is held
// to what has been so there, and a plan is put in an account only where
// somebody has pressed for that.
// ---------------------------------------------------------------------------

/** Whose a plan was at one time, and whether it would have been removed some day. */
export interface Stood { readonly planId: string; readonly owner: string | null; readonly goes: boolean }

/** What each plan is now, where that is not what it was. */
export function stoodSince(stood: readonly Stood[], server: ServerState, now: string): readonly Stood[] {
  return Object.values(server.plans).flatMap((plan) => {
    const is = { planId: plan.id, owner: plan.owner, goes: hoursUntilRemoved(server, plan, now) !== null };
    const was = stood.filter(({ planId }) => planId === plan.id).at(-1);
    return was?.owner === is.owner && was.goes === is.goes ? [] : [is];
  });
}

/** Somebody has pressed "Save to your account", or "Save to an account" with nobody signed in. */
export interface Wish {
  readonly device: number;
  readonly person: string | null;
  readonly planId: string;
  /** Until when anybody at that computer still thinks of it. */
  readonly until: number;
  /** The tab it was made in, where that one is to carry it out as well. */
  readonly tab?: string;
  /** The page it was made in, or the one that tab came back to from the sign-in. Where the tab that it was handed to has gone, or is asleep, this one carries it out itself. */
  readonly from: string;
  /** The pages that have asked for it, and have no answer: one that the browser froze meanwhile asks again when it wakes. */
  readonly asked: readonly string[];
  /** One of them has its answer: from now on nobody begins with it. */
  readonly isAnswered?: true;
}

/** A press waits a minute at most for what has to come before it, and its request as long as a request may take. */
const WAITS_MS = 75_000;
/** And with the sign-in between, a quarter of an hour more, and as long again on the page after it. */
const FOR_THE_SIGN_IN_MS = 900_000 + 2 * WAITS_MS;
export const thoughtOfUntil = (at: number, goesToSignIn: boolean): number => at + (goesToSignIn ? FOR_THE_SIGN_IN_MS : WAITS_MS);

/** Somebody has gone back to a page that had been left, hours later it may be: what was pressed there and has not been asked for is over. */
export const givenUp = (wishes: readonly Wish[], tab: string): readonly Wish[] => wishes.filter((wish) => wish.asked.length > 0 || wish.tab !== tab);

/** They went to sign in, and the same tab goes on with it on its next page. */
export const wentOn = (wishes: readonly Wish[], page: string, next: string): readonly Wish[] => wishes.map((wish) => (wish.from === page && wish.person === null ? { ...wish, from: next } : wish));

/** The wish that a claim carries out; undefined where nobody has asked for it. */
export const wishOf = (wishes: readonly Wish[], { device, person, planId, at, by }: Pick<Wish, "device" | "person" | "planId"> & { readonly at: number; readonly by: string }): Wish | undefined =>
  wishes.find((wish) => (wish.asked.includes(by) || (wish.isAnswered !== true && at <= wish.until && (wish.asked.length === 0 || wish.from === by)))
    && wish.device === device && wish.planId === planId && (wish.person === person || wish.person === null));

/** A page has asked the platform for it. */
export const askedFor = (wishes: readonly Wish[], wish: Wish, by: string): readonly Wish[] => wishes.map((one) => (one === wish && !one.asked.includes(by) ? { ...one, asked: [...one.asked, by] } : one));

/** That page has its answer, or has heard that there is none. `tells`: a device that takes nothing more passes no answer on, and the page where it was pressed asks once more itself. */
export const answeredTo = (wishes: readonly Wish[], by: string, tells = true): readonly Wish[] => wishes.flatMap((one): readonly Wish[] => {
  if (!one.asked.includes(by)) return [one];
  const asked = one.asked.filter((other) => other !== by);
  if (!tells && one.from !== by) return [{ ...one, asked }];
  return asked.length === 0 ? [] : [{ ...one, asked, isAnswered: true }];
});

const LINE = NOBODYS_WORDS.keptUntil("|").split("|")[0] ?? "";
export interface Says { readonly inAccount: boolean; readonly notInAccount: boolean; readonly unknown: boolean; readonly goes: boolean }
export const saysOfAccount = (detail: string | null): Says => {
  const says = (words: string): boolean => detail?.includes(words) === true;
  return { inAccount: says(NOTICE_WORDS.inAccount), notInAccount: says(NOTICE_WORDS.notInAccount) || says(NOTICE_WORDS.venueAtWork), unknown: says(NOTICE_WORDS.inAccountUnknown), goes: says(LINE) || says(NOBODYS_WORDS.over) };
};

/** At any moment: nothing that has never been so. A page hears of a change within the minute, and one with no connection when it has one again. */
export function untrueOfAccount(stood: readonly Stood[], { name, person, planId, detail }: { readonly name: string; readonly person: string | null; readonly planId: string; readonly detail: string | null }): readonly string[] {
  const says = saysOfAccount(detail);
  const ever = stood.filter((one) => one.planId === planId);
  return [
    ...(says.inAccount && !ever.some(({ owner }) => owner !== null && owner === person) ? ["it has never been in their account"] : []),
    ...(says.notInAccount && !ever.some(({ owner }) => owner !== person || owner === null) ? ["it has been in their account all along"] : []),
    ...(says.goes && !ever.some(({ goes }) => goes) ? ["it was never one that is removed"] : []),
  ].map((what) => `account: ${name} says "${detail ?? ""}", and ${what}`);
}

/** With nothing in the way for minutes a page says of it what is so, and offers what can be done. */
export function restsUntrue(server: ServerState, page: { readonly name: string; readonly person: string | null; readonly planId: string; readonly secret: string | null; readonly detail: string | null; readonly offers: boolean; readonly now: string }): readonly string[] {
  const plan = server.plans[page.planId];
  if (plan === undefined) return [];
  const says = saysOfAccount(page.detail);
  const isTheirs = plan.owner !== null && plan.owner === page.person;
  const goes = hoursUntilRemoved(server, plan, page.now) !== null;
  return [
    ...(says.inAccount && !isTheirs ? ["it is not in their account"] : []),
    ...(says.notInAccount && isTheirs ? ["it is in their account"] : []),
    ...(says.unknown ? ["three minutes have gone by"] : []),
    ...(says.goes === goes ? [] : [goes ? "nothing says that it will be removed" : "it stays"]),
    ...(page.offers === mayClaim(plan, page.secret) ? [] : [page.offers ? "offers an account, and it cannot be put in one" : "offers no account, and it could be put in one"]),
  ].map((what) => `ends: ${page.name} says "${page.detail ?? ""}", and ${what}`);
}
