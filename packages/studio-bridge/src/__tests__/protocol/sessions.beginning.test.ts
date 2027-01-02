import { describe, expect, it } from "vitest";
import { isBeginning } from "../../core/protocol/beginning.js";
import { NOBODY, scopeOf } from "../../core/records/scope.js";
import { onServer, wrongIn } from "../../model/protocol/account.js";
import { piece } from "../../model/protocol/made-up.js";
import { ModelRecords } from "../../model/protocol/records.js";
import { serverWith, VENUE } from "../../model/protocol/server.js";
import { Session, type Tab } from "../../model/protocol/session.js";
import { numbersFrom } from "../../model/protocol/walk.js";
import type { NetworkAnswer } from "../../ports/index.js";

// Made-up sessions at one computer that several people use: they open the planner without naming a plan, ask for another,
// lay something out, sign in and out, leave, and stay away for days, while answers are lost, late or refused. Whatever
// happens, whoever comes back finds the plan that they worked on last, and from there every other one with work of theirs
// in it; nobody finds another person's, and no plan is made that nobody asked for.
const FIRST = Number(process.env["BRIDGE_SESSIONS_FROM"] ?? 1);
const COUNT = Number(process.env["BRIDGE_SESSIONS"] ?? 400);

const refused = (status: number, code: string, seconds?: number): NetworkAnswer => ({ kind: "response", status, isJson: true, json: { error: "A sentence.", code, ...(seconds === undefined ? {} : { details: { retryAfterSeconds: seconds } }) } });
/** The browser does not note for less that one of two plans was worked on after the other. */
const A_MINUTE = 60_000;
/** For so long the platform keeps a plan of nobody's. */
const THREE_DAYS = 72 * 3_600_000;
const PEOPLE = [null, "anna", "ben"] as const;

function holds(records: ModelRecords, planId: string, person: string): boolean {
  const { copy } = records.look(scopeOf(person, VENUE.id, planId));
  return copy !== null && copy.kind !== "fault" && copy.pieces > 0;
}

class Story {
  readonly session = new Session(serverWith([]));
  readonly story: string[] = [];
  readonly wrong: string[] = [];
  readonly met = new Set<string>();
  /** Whose each plan is that was ever made, also when the platform has removed it since. */
  private readonly owners = new Map<string, string>();
  /** Who laid something out in it, and when last. One of nobody's that somebody signed in went on with is theirs to come back to as well. */
  private readonly worked = new Map<string, Map<string, number>>();
  /** Out of their reach, and kept by them as a new plan: the new one stands in its place. */
  private readonly replaced = new Set<string>();
  /** Pressed to keep it so, and not there yet. */
  private readonly keeps = new Set<string>();
  /** `person plan`: gone on with at the page of whoever had signed out, where it was on no list that is theirs. */
  private readonly unlisted = new Set<string>();
  /** Plans that whoever asked for them never came to see: they had signed in or out, or closed the page. */
  private readonly unseen = new Set<string>();
  /** Loaded again by its address when the platform had removed it, nothing was in it and another tab had let it go: the browser no longer knows that it was begun here. */
  private readonly letGo = new Set<string>();
  private readonly shown = new Set<string>();
  private count = 0;

  constructor(private readonly random: () => number) {}

  private one<Item>(items: readonly Item[]): Item | undefined { return items[Math.floor(this.random() * items.length)]; }
  private get here(): string {
    const now = this.session.signIns.get(0);
    return now?.kind === "signed-in" ? now.personId : NOBODY;
  }
  private get open(): readonly Tab[] { return this.session.tabs.filter(({ closed }) => !closed); }
  private says(what: string): void { this.story.push(what); }

  /** What is being asked for by a page that will not see it. */
  private leaves(tabs: readonly Tab[]): void {
    for (const { asked, tab } of this.session.wire) if (asked.what === "make" && tabs.includes(tab)) this.unseen.add(asked.body.id);
    for (const { asked } of this.session.log) if (asked.what === "make" && !this.shown.has(asked.body.id)) this.unseen.add(asked.body.id);
  }

  async start(): Promise<void> {
    const person = this.one(PEOPLE) ?? null;
    this.session.signIns.set(0, person === null ? { kind: "signed-out" } : { kind: "signed-in", personId: person });
    await this.opens("last");
    this.judges();
  }

  private async opens(ref: "last" | "new"): Promise<void> {
    this.says(`${this.here} opens ${ref}`);
    await this.session.open(ref);
  }

  async next(): Promise<void> {
    const { session } = this, tab = this.one(this.open), what = this.random();
    if (what < 0.02) await this.staysAway();
    else if (what < 0.05 && tab !== undefined && tab.plan !== null) await this.goesOn(tab);
    else if (what < 0.17) await this.opens(this.random() < 0.75 ? "last" : "new");
    else if (what < 0.32 && session.answers && session.wire.length === 0) {
      session.answers = false;
      this.says("answers wait");
    } else if (what < 0.5 && session.wire.length > 0) await this.wire();
    else if (what < 0.6 && !session.answers) {
      session.answers = true;
      this.says("answers come");
      await session.settle();
    } else if (what < 0.72 && tab !== undefined) await this.works(tab);
    else if (what < 0.8) {
      const person = this.one(PEOPLE) ?? null;
      this.leaves(this.open);
      this.says(`${person ?? "nobody"} is signed in`);
      await session.signIn(0, person === null ? { kind: "signed-out" } : { kind: "signed-in", personId: person });
    } else if (what < 0.87 && tab !== undefined) {
      this.says(`${tab.name} is ${this.random() < 0.5 ? "closed" : "loaded again"}`);
      if (this.story.at(-1)?.endsWith("closed") === true) {
        this.leaves([tab]);
        tab.close();
      } else {
        // A new plan that is being made of this one: the page after it knows nothing of that, and this one still has it all.
        if (!isBeginning(tab.ref)) for (const { asked, tab: by } of session.wire) if (asked.what === "make" && by === tab) this.unseen.add(asked.body.id);
        await tab.reopen();
        if (!isBeginning(tab.ref) && session.server.plans[tab.ref] === undefined && !this.isListed(tab.ref)) this.letGo.add(tab.ref);
      }
    } else if (what < 0.95 && tab?.outcome?.plan === null) await this.answers(tab);
    else {
      const ms = this.one([500, 1_500, 4_000, 70_000]) ?? 0;
      this.says(`${String(ms)} ms`);
      await session.pass(ms);
    }
    await this.follows();
    this.judges();
  }

  private async wire(): Promise<void> {
    const { session } = this, sending = this.one(session.wire);
    if (sending === undefined) return;
    const { asked: { what } } = sending, how = this.random();
    if (how < 0.35) {
      this.says(`${sending.tab.name}: ${what} arrives`);
      session.arrive(sending);
    } else if (how < 0.6 && sending.answer !== null) {
      this.says(`${sending.tab.name}: ${what} is answered`);
      session.answer(sending);
    } else if (how < 0.8 || what !== "make" || sending.answer !== null) {
      this.says(`${sending.tab.name}: ${what} is lost`);
      session.lose(sending, "failed");
    } else {
      const [name, answer] = this.one([["busy", refused(429, "RATE_LIMITED", 3)], ["busy for long", refused(429, "RATE_LIMITED", 900)], ["not open", refused(409, "SAVING_NOT_OPEN")], ["not theirs", refused(401, "SIGN_IN_ENDED")], ["not theirs", refused(401, "SIGN_IN_ENDED")], ["not checked", refused(503, "SIGN_IN_UNAVAILABLE")], ["cut short", { kind: "response", status: 200, isJson: false, json: null }]] as const) ?? ["", null];
      this.says(`${sending.tab.name}: ${what} is answered with ${name}`);
      this.met.add(name);
      session.answer(sending, answer);
      // A sign-in that has ended has ended for the fresh token too.
      await session.settle();
      const again = name !== "not theirs" ? undefined : session.wire.find(({ tab, asked }) => tab === sending.tab && asked.what === "make");
      if (again !== undefined) session.answer(again, answer);
    }
    await session.settle();
  }

  private async works(tab: Tab): Promise<void> {
    this.count += 1;
    const one = piece(this.count);
    if (!await tab.change((document) => ({ ...document, room: { ...document.room, pieces: [...document.room.pieces, one] } }))) return;
    this.says(`${tab.name}: a table`);
    this.isWorkedOn(tab.ref, tab.person);
    const mine = `${tab.person} ${tab.ref}`, isTheirs = [tab.person, NOBODY].some((who) => this.records().begun(who).some(({ planId }) => planId === tab.ref));
    if (isTheirs || this.owners.get(tab.ref) !== NOBODY || this.session.server.plans[tab.ref] !== undefined) this.unlisted.delete(mine);
    else this.unlisted.add(mine);
  }

  private isWorkedOn(planId: string, person: string): void {
    this.replaced.delete(`${person} ${planId}`);
    this.worked.set(planId, (this.worked.get(planId) ?? new Map<string, number>()).set(person, this.session.wall));
  }

  /** Everybody leaves for three days, and the platform removes what is in no account by then. */
  private async staysAway(): Promise<void> {
    const { session } = this;
    this.leaves(this.open);
    for (const tab of this.open) tab.close();
    this.says("three days pass");
    this.met.add("three days pass");
    const before = session.wall;
    await session.pass(73 * 3_600_000);
    const stays = Object.entries(session.server.plans).filter(([, { owner, versions }]) => owner !== null || Date.parse(versions.at(-1)?.at ?? "") > before);
    // What was saved in it is gone with it, as its page has said since the day it was begun.
    session.meant = session.meant.filter((one) => stays.some(([id]) => id === one.planId) || !onServer(session.server, one));
    session.server = { ...session.server, plans: Object.fromEntries(stays) };
    await this.opens("last");
  }

  /** A press beside a plan. */
  private async goesOn(tab: Tab): Promise<void> {
    const id = this.one(tab.offers.filter((one) => ["open-begun", "new-plan", "bring-along", "keep-as-new-plan"].includes(one)));
    if (id === undefined) return;
    this.says(`${tab.name}: ${id}`);
    this.met.add(`beside a plan: ${id}${this.session.server.plans[tab.ref] === undefined ? ", where that is gone" : ""}`);
    const { person, ref } = tab;
    // The tab that saves does it for them, and goes there itself.
    if (id === "keep-as-new-plan") this.keeps.add(`${person} ${ref}`);
    await tab.press(id);
    await this.session.settle();
    // What was nobody's is theirs as well from then on, also while they are asked which version stays.
    if (id === "bring-along" && (tab.plan === null || !tab.offers.includes(id))) this.isWorkedOn(ref, person);
  }

  /** A press on the card of a page that has no plan. */
  private async answers(tab: Tab): Promise<void> {
    const action = this.one(tab.outcome?.actions ?? []);
    if (action === undefined || ["sign-in", "go-home"].includes(action.id)) return;
    if (action.id === "open-without-sign-in") this.leaves([tab]);
    this.met.add(`pressed ${action.id}`);
    this.says(`${tab.name}: ${action.label}`);
    await tab.outcome?.act(action.id);
    await this.session.settle();
  }

  /** A page that has been sent to another plan opens it. */
  private async follows(): Promise<void> {
    for (const tab of this.open) {
      const to = tab.went.at(-1);
      if (to?.kind !== "plan") continue;
      const kept = `${tab.person} ${tab.ref}`;
      if (to.afresh !== true && this.keeps.delete(kept)) {
        this.replaced.add(kept);
        this.isWorkedOn(to.ref, tab.person);
      }
      tab.went.length = 0;
      tab.ref = to.ref;
      await tab.reopen();
    }
  }

  private judges(): void {
    for (const [id, { owner }] of Object.entries(this.session.server.plans)) this.owners.set(id, owner ?? NOBODY);
    for (const tab of this.open) {
      if (isBeginning(tab.ref)) {
        if (tab.outcome?.kind === "begun-before") this.met.add("asked whose it is");
        continue;
      }
      this.shown.add(tab.ref);
      const owner = this.owners.get(tab.ref);
      if (owner === undefined) this.wrong.push(`${tab.name} is at a plan that nobody has made`);
      else if (owner !== NOBODY && owner !== tab.person && tab.plan !== null) this.wrong.push(`${tab.name} of ${tab.person} has the plan of ${owner}`);
    }
    this.wrong.push(...wrongIn(this.session.seen()));
  }

  /** Everything works again, and each of them comes back once. */
  async rest(): Promise<void> {
    const { session } = this;
    session.answers = true;
    await session.settle();
    await session.pass(70_000);
    await this.follows();
    // Whoever still has the card of a plan that could not be begun tries once more.
    for (const { outcome } of this.open) if (outcome?.actions.some(({ id }) => id === "retry") === true) await outcome.act("retry");
    await session.settle();
    this.judges();
    // One that is still being asked for is theirs the next time: its id is kept.
    for (const store of [session.deviceAt(0).kept, ...this.open.map(({ tabStore }) => tabStore)]) for (const [key, id] of store) if (key.includes("/asked-for/") || key.includes(":asked-for/")) this.unseen.add(id);
    for (const tab of this.open) tab.close();
    for (const person of PEOPLE) {
      await session.signIn(0, person === null ? { kind: "signed-out" } : { kind: "signed-in", personId: person });
      await this.comesBack(person ?? NOBODY);
    }
    for (const id of Object.keys(session.server.plans)) if (!this.shown.has(id) && !this.unseen.has(id)) this.wrong.push(`the plan ${id} was made, and nobody has seen it`);
    if (Object.keys(session.server.plans).length > 1) this.met.add("several plans");
  }

  private async comesBack(who: string): Promise<void> {
    const { session } = this;
    const own = [...this.withWork(who), ...this.withWork(NOBODY, who).filter((id) => who !== NOBODY && this.worked.get(id)?.has(who) === true && !this.unlisted.has(`${who} ${id}`))].filter((id) => who !== NOBODY || !this.isLeftBehind(id));
    const lastTime = (plans: readonly string[], as = who): number => Math.max(0, ...plans.flatMap((id) => [...this.worked.get(id) ?? []].flatMap(([by, at]) => (as === NOBODY || by === as ? [at] : []))));
    const nobodys = who === NOBODY ? [] : this.withWork(NOBODY).filter((id) => !own.includes(id) && !this.isLeftBehind(id)), later = nobodys.filter((id) => lastTime([id], NOBODY) > Math.min(lastTime(own), session.wall - THREE_DAYS) + A_MINUTE);
    const hasOne = [...this.shown].some((id) => this.owners.get(id) === who && session.server.plans[id] !== undefined);
    const before = Object.keys(session.server.plans).length, tab = await session.open("last"), first = tab.outcome?.kind === "begun-before" ? null : tab.ref;
    const made = Object.keys(session.server.plans).length - before;
    this.judges();
    // One that somebody signed in had gone on with may be empty for nobody, as long as that has not been saved: its page names the next.
    const isOthers = first !== null && who === NOBODY && this.isOthersToo(first);
    if (own.length > 0 && !isOthers && (first === null || !own.includes(first) || lastTime([first]) < lastTime(own) - A_MINUTE)) this.wrong.push(`${who} comes back to ${first ?? "a question"}, and worked last on another of ${own.join(", ")}`);
    if (first === null && nobodys.length === 0 && ![...this.owners].some(([id, owner]) => owner === NOBODY && this.worked.has(id))) this.wrong.push(`${who} is asked about a plan that has nothing in it`);
    if (first !== null && !hasOne && own.length === 0 && nobodys.length > 0) this.wrong.push(`${who} is not asked about ${nobodys.join(", ")}`);
    if (made > (hasOne || first === null || own.length > 0 ? 0 : 1)) this.wrong.push(`${who} was given one more plan`);
    if (first !== null && tab.outcome?.plan === null) this.wrong.push(`${who} has no plan to work on`);
    // From one to the next, as the pages lead them.
    const visited = new Set<string>();
    let isAsNobody = false;
    for (let at = first; ;) {
      if (at !== null) visited.add(at);
      if (at === null) await tab.outcome?.act("open-begun");
      else if (tab.plan === null) {
        this.wrong.push(`${who} is led to ${at}, which does not open: ${tab.outcome?.kind ?? "nothing"} ${tab.outcome?.code ?? ""}`);
        break;
      } else if (tab.offers.includes("open-begun")) await tab.press("open-begun");
      else break;
      await session.settle();
      await this.follows();
      this.judges();
      if (visited.has(tab.ref) || isBeginning(tab.ref)) break;
      at = tab.ref;
      // What only this device has of nobody's is opened as that, and leads on to no other of theirs.
      if (who !== NOBODY && tab.person === NOBODY) isAsNobody = true;
    }
    if (isAsNobody) this.met.add("opened nobody's as that");
    // But where the platform keeps it no longer, each of their own comes before it.
    const isOlder = session.wall - lastTime([tab.ref], NOBODY) > THREE_DAYS + A_MINUTE;
    for (const id of !isAsNobody ? [...own, ...later] : isOlder ? own : []) if (!visited.has(id)) this.wrong.push(`${who} is not led to ${id}, which has work in it, but to ${[...visited].join(", ")}`);
    if (own.length > 0) this.met.add("came back to theirs");
    if (visited.size > 1) this.met.add("led from one to the next");
    if (later.length > 0) this.met.add("told of nobody's");
    if (later.some((id) => session.server.plans[id] === undefined)) this.met.add("told of nobody's that is gone");
    tab.close();
  }

  private isListed(planId: string): boolean {
    const records = this.records();
    return PEOPLE.some((person) => records.begun(person ?? NOBODY).some((plan) => plan.planId === planId));
  }

  private records(): ModelRecords {
    return new ModelRecords(this.session.deviceAt(0), { memory: null, wrote: () => undefined });
  }

  private isOthersToo(planId: string): boolean {
    return [...this.worked.get(planId)?.keys() ?? []].some((by) => by !== NOBODY);
  }

  /** The platform had removed it and nobody's work was on it, so it was let go, before somebody went on at the page of whoever had signed out: that page has said so. */
  private isLeftBehind(planId: string): boolean {
    return this.owners.get(planId) === NOBODY && this.session.server.plans[planId] === undefined && this.isOthersToo(planId);
  }

  /** The plans of this person, or of nobody, that have something in them: on the platform, or on this device for `as`. One that was being made of another as its page went is no loss: that other still has it all. */
  private withWork(who: string, as: string = who): readonly string[] {
    const records = this.records();
    return [...this.owners].filter(([id, owner]) => owner === who && (this.shown.has(id) || !this.unseen.has(id)) && !this.letGo.has(id) && !this.replaced.has(`${as} ${id}`) && ((this.session.server.plans[id]?.versions.at(-1)?.document.room.pieces.length ?? 0) > 0 || holds(records, id, as))).map(([id]) => id);
  }
}

describe("made-up sessions at a computer that several people use", () => {
  it("whoever comes back finds what they worked on last, and all else that they made, and no plan is there that nobody asked for", async () => {
    const wrong: string[] = [], met = new Map<string, number>();
    let played = 0;
    for (let seed = FIRST; seed < FIRST + COUNT && wrong.length < 5; seed += 1) {
      const story = new Story(numbersFrom(seed));
      await story.start();
      for (let act = 0; act < 30 && story.wrong.length === 0; act += 1) await story.next();
      if (story.wrong.length === 0) await story.rest();
      played += 1;
      for (const what of story.met) met.set(what, (met.get(what) ?? 0) + 1);
      if (story.wrong.length > 0) wrong.push(`session ${String(seed)}: ${story.wrong.join("; ")}\n  ${story.story.join("\n  ")}`);
    }
    process.stdout.write(`${String(played)} of ${String(COUNT)} sessions from number ${String(FIRST)} about beginning a plan, ${String(wrong.length)} of them wrong; ${[...met].map(([what, times]) => `${what} in ${String(times)}`).join(", ")}\n`);
    expect(wrong.join("\n\n")).toBe("");
    for (const what of ["asked whose it is", "pressed open-begun", "pressed new-plan", "pressed retry", "came back to theirs", "several plans", "led from one to the next", "told of nobody's", "three days pass"]) expect(met.get(what) ?? 0, what).toBeGreaterThan(COUNT / 400);
  }, 2_400_000);
});
