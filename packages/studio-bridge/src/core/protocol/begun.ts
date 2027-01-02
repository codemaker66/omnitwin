import type { BegunPlan, DeviceRecords } from "../records/types.js";
import { NOBODY, scopeOf } from "../records/scope.js";

// ---------------------------------------------------------------------------
// The plans that were begun in this browser, by one person or with nobody
// signed in (contract 3.11). An empty one never hides one with work in it: who
// comes back to the planner is given the one they worked on last, and the page
// names the next, so that each of them can be come back to.
// ---------------------------------------------------------------------------

type Records = Pick<DeviceRecords, "known" | "look" | "restOf" | "begun" | "begunAre">;

/** Another plan with work in it. `isNobodys`: it was begun with nobody signed in, and somebody is. */
export interface OtherPlan { readonly planId: string; readonly at: string; readonly isNobodys: boolean }

/** Whether this device has anything of the plan for them that a new one would not have. */
export function holdsWork(records: Pick<Records, "known" | "look" | "restOf">, planId: string, person: string): boolean {
  const known = records.known(planId);
  if (known === null) return false;
  const scope = scopeOf(person, known.venueId, planId), { copy } = records.look(scope);
  if (records.restOf(scope) !== null) return true;
  return copy !== null && (copy.kind === "fault" ? copy.fault !== "room-missing" : copy.pieces > 0 || copy.event !== "none");
}

const lastTime = ({ workedAt, at }: BegunPlan): number => Date.parse(workedAt ?? at);

/** Those with something in them, the one that was worked on last before the others. A sign-out takes the copies of an account's plans along, and then the list alone says so. */
export function withWork(records: Records, person: string): readonly BegunPlan[] {
  return records.begun(person).filter((plan) => plan.workedAt !== null || holdsWork(records, plan.planId, person)).sort((a, b) => lastTime(b) - lastTime(a));
}

/** Nobody comes back to more of them than this. */
const BEGUN_KEPT = 20;

/** False when the device did not keep it. One that is there already stays as it is. */
export function beginsHere(records: Records, person: string, plan: BegunPlan): boolean {
  const plans = records.begun(person);
  if (plans.some(({ planId }) => planId === plan.planId)) return true;
  if (plans.length < BEGUN_KEPT) return records.begunAre(person, [plan, ...plans]);
  // The one that is missed least makes room for it: an empty one, or else the one that was worked on longest ago.
  const work = withWork(records, person), empty = plans.filter(({ planId }) => !work.some((one) => one.planId === planId)), least = empty.at(-1) ?? work.at(-1);
  return records.begunAre(person, [plan, ...plans.filter(({ planId }) => planId !== least?.planId)]);
}

export function forgetsHere(records: Records, person: string, planId: string): void {
  const plans = records.begun(person), left = plans.filter((plan) => plan.planId !== planId);
  if (left.length < plans.length) records.begunAre(person, left);
}

/** Begun with nobody signed in, and in somebody's account now: it is theirs to come back to, and nobody's no longer. */
export function takesAlong(records: Records, person: string, planId: string): void {
  const plan = records.begun(NOBODY).find((one) => one.planId === planId);
  if (plan === undefined || !beginsHere(records, person, plan)) return;
  forgetsHere(records, NOBODY, planId);
}

/**
 * "Keep it as a new plan": they have begun one more, with everything in it. Where the one it was made of is out of their
 * reach, it stands in its place: but what nobody has in that one here has not gone along with somebody's own.
 */
export function madeOf(records: Records, { person, insteadOf }: { readonly person: string; readonly insteadOf: string | null }, planId: string, at: string): void {
  if (insteadOf !== null) for (const who of [person, NOBODY]) if (who === person || !holdsWork(records, insteadOf, NOBODY)) forgetsHere(records, who, insteadOf);
  beginsHere(records, person, { planId, at, workedAt: at });
}

/** When it was begun here, by them or with nobody signed in. Null for any other plan. */
export const begunHereAt = (records: Records, person: string, planId: string): string | null =>
  [person, NOBODY].flatMap((who) => records.begun(who)).find((plan) => plan.planId === planId)?.at ?? null;

/** A minute more or less puts no plan before another, and the device is not written to for less. */
const WORTH_A_WRITE_MS = 60_000;

/**
 * Something is changed in it now. One of nobody's that somebody signed in goes on with is theirs to come back to from then
 * on. So is one that another tab has let go since, when the platform had removed it and nothing was in it: `begunAt` is
 * when it was begun here, as the page found it.
 */
export function worksHere(records: Records, person: string, { planId, begunAt }: { readonly planId: string; readonly begunAt: string | null }, at: string): void {
  const nobodys = records.begun(NOBODY).find((plan) => plan.planId === planId), begun = nobodys?.at ?? begunAt;
  if (begun !== null) beginsHere(records, person, { planId, at: begun, workedAt: at });
  notes(records, person, planId, ({ workedAt }) => {
    const since = workedAt === null ? Number.NaN : Date.parse(at) - Date.parse(workedAt);
    return since >= 0 && since < WORTH_A_WRITE_MS ? workedAt : at;
  });
}

/** A clock that was ahead has left times that are still to come: such a plan would be the last one until then, whatever is worked on. What was done by it was done by now. */
export function setsRight(records: Pick<Records, "begun" | "begunAre">, person: string, now: string): void {
  const by = (time: string): string => (Date.parse(time) > Date.parse(now) ? now : time);
  const plans = records.begun(person), right = plans.map((plan) => ({ ...plan, at: by(plan.at), workedAt: plan.workedAt === null ? null : by(plan.workedAt) }));
  if (JSON.stringify(right) !== JSON.stringify(plans)) records.begunAre(person, right);
}

/**
 * The page shows it with something in it, or empty. Work that was done elsewhere was done after it was begun here: more is
 * not known of it. And one that is empty for somebody signed in can still have nobody's work here, which has not been sent.
 */
export function isSeenHere(records: Records, person: string, planId: string, hasWork: boolean): void {
  notes(records, person, planId, ({ workedAt, at }, who) => (hasWork ? workedAt ?? at : holdsWork(records, planId, who) ? workedAt : null));
}

function notes(records: Records, person: string, planId: string, when: (plan: BegunPlan, who: string) => string | null): void {
  for (const who of new Set([person, NOBODY])) {
    const plans = records.begun(who), plan = plans.find((one) => one.planId === planId);
    if (plan === undefined) continue;
    const workedAt = when(plan, who);
    if (workedAt !== plan.workedAt) records.begunAre(who, plans.map((one) => (one === plan ? { ...plan, workedAt } : one)));
  }
}

/** For so long the platform keeps a plan that is in no account, after its last change. */
const NOBODYS_KEPT_MS = 72 * 3_600_000;

/**
 * The one that a page names beside its own: the next of theirs with work in it, and after the last of them the first
 * again. The page that somebody signed in comes back to names one of nobody's before that: it may be what they did a
 * moment ago, before they signed in, and nothing but this list leads to it, where their own are on their home page too.
 * So it is for as long as the platform keeps it, whatever they go on with meanwhile. After that it comes last, until they
 * have worked in one of their own: what only this device has of it opens as nobody's, and leads on to none of theirs.
 */
export function otherThan(records: Records, person: string, planId: string, now: string): OtherPlan | null {
  const own = withWork(records, person), last = own[0] === undefined ? 0 : lastTime(own[0]), kept = Date.parse(now) - NOBODYS_KEPT_MS;
  const nobodys = person === NOBODY ? [] : withWork(records, NOBODY).filter((plan) => !own.some((one) => one.planId === plan.planId));
  const recent = nobodys.filter((plan) => lastTime(plan) >= kept), older = nobodys.filter((plan) => lastTime(plan) < kept && lastTime(plan) >= last);
  const all = [...own.slice(0, 1), ...recent, ...own.slice(1), ...older], here = all.findIndex((plan) => plan.planId === planId);
  const next = here < 0 ? recent[0] ?? all[0] : all[(here + 1) % all.length];
  return next === undefined || next.planId === planId ? null : { planId: next.planId, at: next.at, isNobodys: nobodys.includes(next) };
}
