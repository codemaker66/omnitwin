import { STUDIO_FURNISHED_ROOMS } from "@omnitwin/types/plan-rooms";
import type { Area, Ports } from "../../ports/index.js";
import type { OutcomeCode } from "../../ports/studio-surface.js";
import type { BegunPlan, DeviceRecords } from "../records/types.js";
import { BRIDGE_KEYS, NOBODY } from "../records/scope.js";
import { meaningOfBegin, meaningOfLoadAnswer, type Heard } from "./answers.js";
import { beginsHere, forgetsHere, holdsWork, otherThan, setsRight, withWork, type OtherPlan } from "./begun.js";
import { authOf } from "./perform.js";
import { TIMING } from "./timing.js";

// ---------------------------------------------------------------------------
// A plan that somebody begins (contract 3.11). They open the planner, and it
// is theirs already: the one they worked on here last, or a new one, which the
// platform makes under an id that is kept here before it is asked. So a lost
// answer, a reload halfway or a second tab makes no second plan.
//
// This comes before the page's own machine, which then opens the plan like
// any other. Nothing of a plan is read here but whether there is anything in it.
// ---------------------------------------------------------------------------

/** What an address says in place of a plan. Neither is an id or a code. "last" is the way in to the planner; "new" is for whoever wants another. */
export type Begins = "last" | "new";
export const isBeginning = (ref: string): ref is Begins => ref === "last" || ref === "new";

/** What the page says that opens it. `at`: when it was begun here, where they come back to it. `other`: another one with work in it. */
export interface BegunHere { readonly at: string | null; readonly other: OtherPlan | null }

export type Begun =
  | { readonly kind: "opens"; readonly planId: string; readonly here: BegunHere }
  /** Somebody is signed in, and what was begun here before was begun with nobody signed in: whose it is only they can say. `stands`: what the platform would tell them of it. */
  | { readonly kind: "asks"; readonly begun: BegunPlan; readonly stands: Standing }
  /** `after`: the seconds until one can be asked for again. `sentence`: the platform's own, for a sign-in that it refuses. `last`: the plan they can go back to all the same. */
  | { readonly kind: "not-begun"; readonly code: OutcomeCode; readonly after: number | null; readonly sentence: string | null; readonly last: string | null };

/** Only the platform's word that a plan is gone, or not theirs, counts as that: no answer, or an ended sign-in, says nothing. */
export type Standing = "there" | "gone" | "unsaid";

const notBegun = (code: OutcomeCode, after: number | null = null, sentence: string | null = null): Begun => ({ kind: "not-begun", code, after, sentence, last: null });
/** Whoever has to sign in first, or whose browser keeps nothing, would come no further with an earlier one. */
const WITH_A_WAY_BACK: readonly OutcomeCode[] = ["offline", "server", "too-many", "closed"];

/**
 * Where the id stands that a plan is being made under, for as long as nobody has said that it is made. Whoever comes to
 * the planner's own address is there for one plan, in however many tabs; whoever asks for another means this tab's.
 */
const beingMadeAt = (which: Begins, person: string): readonly [Area, string] => [which === "last" ? "local" : "tab", `${BRIDGE_KEYS}asked-for/${encodeURIComponent(person)}`];

interface Around { readonly ports: Pick<Ports, "device" | "clock" | "network" | "signIn" | "page" | "claims" | "newId">; readonly records: DeviceRecords; /** As the page itself goes by it. */ readonly whoIsHere: () => string }

/** Whoever signs in, or out, while the platform is asked is asked for again: what was begun for the one before stays theirs. */
export async function begin(which: Begins, around: Around): Promise<Begun> {
  const now = (): string => new Date(around.ports.clock.wallNow()).toISOString();
  for (;;) {
    const person = around.whoIsHere();
    for (const who of new Set([person, NOBODY])) setsRight(around.records, who, now());
    const begun = await beginFor(person, which, around);
    if (around.whoIsHere() !== person) continue;
    if (begun.kind === "not-begun" && WITH_A_WAY_BACK.includes(begun.code)) return { ...begun, last: (withWork(around.records, person)[0] ?? around.records.begun(person)[0])?.planId ?? null };
    if (begun.kind !== "opens") return begun;
    // One that they have never seen is not what they began last: until then its id is kept, and asked for again it is the same one.
    if (begun.here.at === null) remembers(person, which, begun.planId, around);
    // The page's address is the plan's from here on, before anything of it is drawn: loaded again, it opens this one.
    around.ports.page.becomes(begun.planId);
    return { ...begun, here: { ...begun.here, other: otherThan(around.records, person, begun.planId, now()) } };
  }
}

async function beginFor(person: string, which: Begins, around: Around): Promise<Begun> {
  if (which === "last") {
    const last = await lastOf(person, around);
    if (last !== null) return { kind: "opens", planId: last.planId, here: { at: last.at, other: null } };
    if (person !== NOBODY) {
      const nobodys = await nobodysWork(person, around);
      if (nobodys !== null) return nobodys;
    }
  }
  return makeFor(person, which, around);
}

/**
 * The plan that they come back to. One with something of theirs on this device opens in any case, and its page says what
 * has become of it. One with nothing here may be gone, or another's by now, and then nobody is told so on their way in:
 * it is the next one's turn. Of those with nothing in them at all only the newest is as good as a new one.
 */
async function lastOf(person: string, around: Around): Promise<BegunPlan | null> {
  const { records } = around;
  for (const plan of withWork(records, person)) {
    if (around.whoIsHere() !== person) return null;
    if (holdsWork(records, plan.planId, person) || await standingOf(plan.planId, person, around.ports) !== "gone") return plan;
    forgetsHere(records, person, plan.planId);
  }
  const empty = records.begun(person), [newest] = empty;
  if (newest === undefined || around.whoIsHere() !== person || await standingOf(newest.planId, person, around.ports) !== "gone") return newest ?? null;
  // Another tab may have begun one since, or somebody may have worked on one of these: then that is the one they come back to.
  const left = records.begun(person).filter(({ planId, workedAt }) => workedAt !== null || !empty.some((plan) => plan.planId === planId));
  records.begunAre(person, left);
  return left.length === 0 ? null : lastOf(person, around);
}

/** Whoever is signed in is asked whether it is theirs, as long as the platform would show it to them, or this device still has it. */
async function nobodysWork(person: string, around: Around): Promise<Extract<Begun, { readonly kind: "asks" }> | null> {
  const { records } = around;
  for (const begun of withWork(records, NOBODY)) {
    if (around.whoIsHere() !== person) return null;
    const stands = await standingOf(begun.planId, person, around.ports);
    if (stands !== "gone" || holdsWork(records, begun.planId, NOBODY)) return { kind: "asks", begun, stands };
    forgetsHere(records, NOBODY, begun.planId);
  }
  return null;
}

type Asking = Pick<Ports, "clock" | "network" | "signIn" | "claims">;

/** What the platform says of a plan to whoever asks as this person, with the secret that this browser has for it. */
export async function standingOf(planId: string, person: string, ports: Asking, limitMs: number = TIMING.requestLimitMs): Promise<Standing> {
  const { answer, withToken } = await asks(person, false, ports, (auth, leftMs) => ports.network.state(planId, auth, leftMs), ports.claims.forPlan(planId), limitMs);
  const meaning = meaningOfLoadAnswer(answer, withToken);
  if (meaning.kind === "denied") return meaning.cause === "signed-out" ? "unsaid" : "gone";
  return meaning.kind === "whole" || meaning.kind === "newer-document" || (answer.kind === "response" && answer.status === 200) ? "there" : "unsaid";
}

type Ask = (auth: { readonly token: string | null; readonly claimSecret: string | null }, leftMs: number) => Promise<Heard>;

/** One request, as whoever is here: what the wait for a token took of its time is gone. */
async function asks(person: string, fresh: boolean, ports: Asking, ask: Ask, claimSecret: string | null, limitMs: number = TIMING.requestLimitMs): Promise<{ readonly answer: Heard; readonly withToken: boolean }> {
  const { clock, signIn } = ports, from = clock.monotonicNow();
  const auth = authOf(person, signIn.state(), person === NOBODY ? { kind: "none" } : await signIn.token(fresh), claimSecret);
  if ("kind" in auth) return { answer: auth, withToken: true };
  return { answer: await ask(auth, limitMs - (clock.monotonicNow() - from)), withToken: auth.token !== null };
}

async function makeFor(person: string, which: Begins, around: Around): Promise<Begun> {
  const { ports } = around, { clock, page, claims } = ports;
  const room = STUDIO_FURNISHED_ROOMS[0];
  if (room === undefined) return notBegun("closed");
  let isFresh = false, isRenamed = false;
  const at = beingMadeAt(which, person);
  let planId = beingMade(at, person, ports);
  for (let tries = 1; ;) {
    // Somebody else is here by now, and is asked for from the start.
    if (around.whoIsHere() !== person) return notBegun("server");
    planId ??= named(at, which, person, ports);
    // Whoever made it could not open it as theirs, so it is not made.
    if (planId === null) return notBegun("device");
    if (!page.online()) return notBegun("offline");
    const body = { id: planId, ...room };
    const { answer } = await asks(person, isFresh, ports, (auth, leftMs) => ports.network.make(body, auth, leftMs), person === NOBODY ? claims.forPlan(planId) : null);
    const meaning = meaningOfBegin(answer);
    switch (meaning.kind) {
      case "made":
        return { kind: "opens", planId, here: { at: null, other: null } };
      case "signed-out":
        // The token may only have been an old one.
        if (isFresh || meaning.sentence !== null || person === NOBODY) return notBegun("sign-in", null, meaning.sentence);
        isFresh = true;
        continue;
      case "taken":
        // Somebody else's, or one that this browser made in another way: another id is as good, once.
        letsGo(at, ports);
        if (isRenamed) return notBegun("server");
        isRenamed = true;
        planId = null;
        continue;
      case "closed": return notBegun("closed");
      case "wait":
        if ((meaning.seconds ?? 0) > TIMING.makeWaitS || tries >= TIMING.makeAsked) return notBegun("too-many", meaning.seconds);
        break;
      case "unsaid":
        if (tries >= TIMING.makeAsked) return notBegun(meaning.why === "sign-in" ? "sign-in-unchecked" : page.online() ? "server" : "offline");
        break;
    }
    await waits(clock, 1000 * ((meaning.kind === "wait" ? meaning.seconds : null) ?? TIMING.retryWaitsS[tries - 1] ?? 0));
    tries += 1;
  }
}

/** They have it before them. */
function remembers(person: string, which: Begins, planId: string, { ports, records }: Around): void {
  const at = beingMadeAt(which, person);
  // Another tab that asked under the same id has seen it, and they may have begun one more since.
  if (beingMade(at, person, ports) !== planId) return;
  const isKept = beginsHere(records, person, { planId, at: new Date(ports.clock.wallNow()).toISOString(), workedAt: null });
  // A device that has no room for more has the id at least: whoever comes back asks under it again, and is given the same plan.
  if (isKept || which === "new") letsGo(at, ports);
}

type At = ReturnType<typeof beingMadeAt>;

/** Once named it stays so until it is made. Null where whoever comes back would not find it, and be given another each time. */
function named([area, key]: At, which: Begins, person: string, { device, claims, newId }: Around["ports"]): string | null {
  const planId = person === NOBODY ? claims.makeNew() : newId();
  if (planId === null) return null;
  try {
    device.set(area, key, planId);
  } catch {
    // They have asked for another, and it has its own address: a reload halfway would make one more, with nothing in either.
    if (which === "last") return null;
  }
  return planId;
}

function beingMade([area, key]: At, person: string, { device, claims }: Around["ports"]): string | null {
  try {
    const planId = device.get(area, key);
    // A secret that has gone since takes its id with it.
    return planId !== null && person === NOBODY && claims.forPlan(planId) === null ? null : planId;
  } catch {
    return null;
  }
}

function letsGo([area, key]: At, { device }: Around["ports"]): void {
  try {
    device.remove(area, key);
  } catch {
    // It is the plan that is there: asked for again, it is the same one.
  }
}

async function waits(clock: Ports["clock"], ms: number): Promise<void> {
  await new Promise<void>((resolve) => {
    const stop = clock.onTimer((id) => {
      if (id !== "begin") return;
      stop();
      resolve();
    });
    clock.setTimer("begin", ms);
  });
}
