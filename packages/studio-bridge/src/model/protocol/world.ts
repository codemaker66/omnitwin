import { createHash } from "node:crypto";
import type { PlanSaveRequest, PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import { NOBODY, scopeOf, type Scope } from "../../core/records/scope.js";
import type { ActionId } from "../../ports/studio-surface.js";
import type { ClaimSecretsPort, SignInState, TimerId } from "../../ports/index.js";
import type { Heard } from "../../core/protocol/answers.js";
import { newRecord } from "../../core/protocol/loaded.js";
import { offered } from "../../core/protocol/offered.js";
import { madeOf } from "../../core/protocol/begun.js";
import { authOf, bringsVersions, broughtAside, cleanCopy, cleanedAside, heard, onRecords, secretFor, sentAside, sentForNobody, type NoToken, type Told } from "../../core/protocol/perform.js";
import { asksOfWords, hasNobodysWork, isUnderWay, isWhoseItIs } from "../../core/protocol/phase.js";
import { sendingOf } from "../../core/protocol/send-form.js";
import { statusOf } from "../../core/protocol/status.js";
import { factsOf, opened, step } from "../../core/protocol/step.js";
import type { BridgeEffect, BridgeState } from "../../core/protocol/state.js";
import { TIMING } from "../../core/protocol/timing.js";
import { CHANGED_WORDS } from "../../core/protocol/words.js";
import { atVenue, changed, choseAnother, whoChangedIt, holding, wordsTaken, fromOf, holdingWordless, madeFrom, named, onServer, openedCopy, readWithoutNotes, unasked, withMet, type Meant, type Met, type Seen } from "./account.js";
import { claimsOf, heldHere, ModelRecords, newDevice, sameDevice, secretWrong, toldByWrite, type ModelDevice } from "./records.js";
import { answeredTo, askedFor, givenUp, restsUntrue, stoodSince, thoughtOfUntil, untrueOfAccount, wishOf, type Stood, type Wish } from "./in-account.js";
import { answeredThere, leaves, NO_SENDS, reached, readThere, saysAway, untrueOfSends, withPress } from "./sends.js";
import { acted, handle, mapped, showsNotes, tokenOf, VENUE, type Asked, type ServerState, type WorldAct } from "./server.js";
import type { RequestAuth } from "../../ports/index.js";

// ---------------------------------------------------------------------------
// The made-up world the machine is searched in: devices, the pages open on
// them, what is on the wire, and the platform. Every page's state is the
// machine's own, moved by its own `step`, and everything that can happen next
// is one move. Nothing here waits: whoever holds the world says what is next.
// ---------------------------------------------------------------------------

export const NOW = "2026-12-24T12:00:00.000Z";
/** Nothing that pages do by themselves takes so many turns. */
export const ENDLESS = 500;
const STUDIO = { decode: (): null => null };

export interface ModelPage {
  readonly id: number;
  readonly device: number;
  readonly ref: string;
  readonly person: string;
  readonly state: BridgeState;
  readonly memory: Map<string, string> | null;
  /** What the device's larger store has been asked and has not answered. */
  readonly tasks: readonly { readonly effect: BridgeEffect; readonly mark: string | null }[];
  /** The room as its Studio shows it: another tab's change is there once this page has heard of it. */
  readonly screen: string | null;
  /** The room as it stood before the last change, for an undo. */
  readonly undo: string | null;
  readonly over: "reload" | "nobody" | "gone" | null;
  readonly next: string | null;
  /** The browser has put it to sleep: nothing reaches it, and nothing rings. */
  readonly asleep: boolean;
  /** What stood on the device under nobody's name when this page opened. */
  readonly left: string;
}

export interface Message {
  /** Null once nobody waits for it any more. It can arrive all the same. */
  readonly page: number | null;
  readonly from: string;
  readonly effect: Extract<BridgeEffect, { readonly type: "send" }>;
  readonly auth: RequestAuth | NoToken;
  readonly asked: Asked | null;
  readonly answer: Heard | null;
}

export interface Budget {
  readonly commits: number; readonly undos: number; readonly drops: number; readonly crashes: number; readonly presses: number;
  readonly signIns: number; readonly clears: number; readonly restores: number; readonly stateReads: number; readonly silences: number; readonly full: number;
  /** How often a page is left for another tab, and put to sleep by the browser. Looked at again, it wakes. */
  readonly leaves: number; readonly sleeps: number;
  /** How often "Send it now" is pressed. */
  readonly sends: number;
  readonly acts: readonly WorldAct[];
}
export const NOTHING_MORE: Budget = { commits: 0, undos: 0, drops: 0, crashes: 0, presses: 0, signIns: 0, clears: 0, restores: 0, stateReads: 0, silences: 0, full: 0, leaves: 0, sleeps: 0, sends: 0, acts: [] };

export interface Browser { readonly signedIn: string | null }

export interface Setting {
  readonly server: ServerState;
  readonly planId: string;
  /** One entry for each page: its device, and who is signed in there. */
  readonly pages: readonly { readonly device: number; readonly person: string | null; readonly ref?: string }[];
  readonly budget: Partial<Budget>;
  readonly locks?: boolean;
  /** Another tab's write is a move of its own, and not seen at once. */
  readonly slowTabs?: boolean;
  readonly olderDraft?: boolean;
  /** The plan was made at the first device with nobody signed in: its browser holds this. */
  readonly secret?: string;
  /** Another machine in place of the bridge's: a search that cannot fail has shown nothing. */
  readonly machine?: typeof step;
}

/** The page went away in the middle of what it was doing. */
export class Stopped extends Error {
  constructor(readonly page: number) { super("The page has gone"); }
}

export interface Move { readonly label: string; readonly run: (world: World) => void }

const idOf = (count: number): string => `a0000000-0000-4000-8000-${count.toString(16).padStart(12, "0")}`;

export class World {
  server: ServerState;
  devices: ModelDevice[] = [];
  browsers: Browser[] = [];
  pages: ModelPage[] = [];
  wire: Message[] = [];
  posts: { readonly page: number; readonly told: Told }[] = [];
  locks: Readonly<Record<string, readonly number[]>> = {};
  meant: readonly Meant[] = [];
  met: readonly Met[] = [];
  /** What went wrong while a move was made, said by the page itself: a request that carried what it must not. */
  faults: readonly string[] = [];
  /** Who has pressed "Send it now", and what became of it (sends.ts). */
  sends = NO_SENDS;
  /** Whose the plan has been, one after the other, and who has pressed to put it in an account (in-account.ts). */
  stood: readonly Stood[] = [];
  wishes: readonly Wish[] = [];
  budget: Budget;
  /** It stands still, but for a send whose two minutes go by. */
  now = NOW;
  opened = 0;
  ids = 0;
  edits = 0;
  private spare = 0;
  /** How many of the pages' effects have been run, and after which of them the page goes away: null for none. */
  ran = 0;
  stopsAfter: number | null = null;

  constructor(readonly setting: Setting) {
    this.server = setting.server;
    this.budget = { ...NOTHING_MORE, ...setting.budget };
    for (const page of setting.pages) {
      this.devices[page.device] ??= { ...newDevice(), olderDrafts: setting.olderDraft === true ? [{ planId: setting.planId, person: page.person ?? NOBODY }] : [] };
      this.browsers[page.device] ??= { signedIn: page.person };
    }
    if (setting.secret !== undefined) this.devices[0]?.secrets.set(setting.planId, setting.secret);
    this.stood = stoodSince([], this.server, this.now);
    for (const page of setting.pages) {
      this.open(page.device, page.ref ?? setting.planId, null);
      this.quiet();
    }
  }

  copy(): World {
    const world = Object.create(World.prototype) as World;
    return Object.assign(world, this, { devices: this.devices.map(sameDevice), pages: this.pages.map((page) => (page.memory === null ? page : { ...page, memory: new Map(page.memory) })) });
  }

  private at(id: number): ModelPage | null {
    return this.pages.find((page) => page.id === id) ?? null;
  }

  private put(id: number, patch: Partial<ModelPage>): void {
    this.pages = this.pages.map((page) => (page.id === id ? { ...page, ...patch } : page));
  }

  private readonly newId = (): string => {
    this.spare += 1;
    return idOf(this.ids + this.spare);
  };

  private claimsAt(device: number): ClaimSecretsPort {
    return claimsOf(() => this.deviceAt(device), this.newId);
  }

  private deviceAt(device: number): ModelDevice {
    const at = this.devices[device];
    if (at === undefined) throw new Error("No such device");
    return at;
  }

  private secretOf(device: number, planId: string): string | null {
    return this.deviceAt(device).secrets.get(planId) ?? null;
  }

  recordsOf(id: number): ModelRecords {
    const page = this.at(id);
    if (page === null) throw new Error("No such page");
    const device = this.deviceAt(page.device);
    const memory = (): Map<string, string> | null => this.at(id)?.memory ?? null;
    const keep = (now: Map<string, string> | null): void => { this.put(id, { memory: now }); };
    return new ModelRecords(device, {
      get memory() { return memory(); },
      set memory(now) { keep(now); },
      wrote: (key, text) => { this.tell(id, page.device, key, text); },
    });
  }

  private whose(page: ModelPage): string {
    return fromOf(page.device, page.person, page.memory === null ? null : `page ${String(page.id)}`);
  }

  /** Another tab's write, as the browser tells every tab but the one that made it. */
  private tell(writer: number, device: number, key: string, text: string | null): void {
    for (const page of this.pages) {
      const { scope } = page.state;
      if (page.id === writer || page.device !== device || scope === null) continue;
      const heardIt = toldByWrite(scope, key, text);
      if (heardIt === null || ("said" in heardIt && heardIt.said === "asked")) continue;
      const told: Told = "names" in heardIt ? { type: "other-tab", names: heardIt.names, cleared: false } : { type: "told", facts: JSON.parse(heardIt.text) as ReturnType<typeof factsOf> };
      this.posts = [...this.posts, { page: page.id, told }];
    }
  }

  signInOf(device: number): SignInState {
    const person = this.browsers[device]?.signedIn ?? null;
    return person === null ? { kind: "signed-out" } : { kind: "signed-in", personId: person };
  }

  open(device: number, ref: string, as: "nobody" | null): void {
    const now = this.signInOf(device);
    const person = as === "nobody" || now.kind !== "signed-in" ? NOBODY : now.personId;
    this.opened += 1;
    const id = this.opened;
    const at = this.deviceAt(device);
    const known = new ModelRecords(at, { memory: null, wrote: () => undefined }).known(ref);
    const first = opened({ ref, person, known, online: true, visible: true, locks: this.setting.locks !== false, client: { bridge: "made-up", studio: "made-up" } }, this.now);
    this.pages = [...this.pages, { id, device, ref, person, memory: null, tasks: [], screen: null, undo: null, over: null, next: null, asleep: false, left: "", state: first.state }];
    this.run(id, first.effects);
  }

  take(id: number, told: Told): void {
    const page = this.at(id);
    if (page === null || page.over !== null || page.asleep || page.state.ended) return;
    const { state, effects } = (this.setting.machine ?? step)(page.state, { ...told, at: this.now });
    this.put(id, { state });
    if (state.scope !== null && (told.type === "other-tab" || (state.started && !page.state.started))) this.put(id, { screen: this.recordsOf(id).text(state.scope, "room") });
    if (state.started && !page.state.started && state.scope !== null) {
      this.put(id, { left: this.nobodys(page.device, state.scope.layout) });
    }
    if (state.started && state.sender === "held" && state.scope !== null) {
      const records = this.recordsOf(id);
      const facts = JSON.stringify(factsOf(state));
      if (this.shares(id) && records.said(state.scope, "told") !== facts) records.say(state.scope, "told", facts);
    }
    this.run(id, effects);
    if (told.type === "asked" && state.sender === "held") this.posts = [...this.posts, ...this.beside(page).map((other) => ({ page: other.id, told: { type: "told" as const, facts: factsOf(state) } }))];
  }

  /** What stands on the device under nobody's name at a plan. */
  private nobodys(device: number, planId: string): string {
    const { copy, record, aside } = heldHere(this.deviceAt(device), null, NOBODY, VENUE.id, planId);
    return JSON.stringify([copy, record, aside]);
  }

  /** The other pages at the same plan on the same device. */
  private beside(page: ModelPage): readonly ModelPage[] {
    return this.pages.filter((other) => other.id !== page.id && other.device === page.device && other.state.scope?.id === page.state.scope?.id);
  }

  private shares(id: number): boolean {
    const page = this.at(id);
    return this.pages.some((other) => other.id !== id && other.device === page?.device);
  }

  private run(id: number, effects: readonly BridgeEffect[]): void {
    for (const effect of effects) {
      const told = onRecords(this.recordsOf(id), effect, this.newId, { claims: this.claimsAt(this.at(id)?.device ?? -1), studio: STUDIO });
      if (told === null) this.perform(id, effect);
      this.ran += 1;
      if (this.ran === this.stopsAfter) throw new Stopped(id);
      if (told !== null) this.take(id, told);
    }
  }

  private perform(id: number, effect: BridgeEffect): void {
    const page = this.at(id);
    if (page === null) return;
    switch (effect.type) {
      case "send":
        this.send(page, effect);
        return;
      case "hold":
        this.stand(page, this.lockOf(page, effect.scope), effect.take);
        return;
      case "release":
        this.locks = Object.fromEntries(Object.entries(this.locks).map(([name, ids]) => [name, ids.filter((one) => one !== id)]));
        return;
      case "set-aside": {
        // What is set aside is what stands at this moment, whenever the store answers.
        const { version } = effect;
        const kept = this.recordsOf(id).setAsideNow(effect.scope, effect.note, version === "copy" ? { kind: "copy" }
          : { kind: "server", document: version.document, record: newRecord(version.about, version.base) });
        this.put(id, { tasks: [...page.tasks, { effect, mark: kept?.mark ?? null }] });
        return;
      }
      case "find-aside":
      case "bring-along":
      case "clean":
        this.put(id, { tasks: [...page.tasks, { effect, mark: null }] });
        return;
      case "clean-aside": {
        const records = this.recordsOf(id);
        for (const { id: aside, edits, record } of cleanedAside(records.versionsAsideNow(effect.scope), records.look(effect.scope), effect)) void records.rewriteAside(effect.scope, aside, edits, record);
        return;
      }
      case "sent-for-nobody": {
        const records = this.recordsOf(id);
        const from = sentForNobody(records, effect);
        for (const { id: aside, record } of sentAside(records.versionsAsideNow(from), effect)) void records.rewriteAside(from, aside, [], record);
        return;
      }
      case "forget-aside":
        void this.recordsOf(id).forgetAside(effect.scope, effect.id);
        return;
      case "drop":
        this.recordsOf(id).drop(effect.scope);
        return;
      case "remember":
        this.recordsOf(id).remember(effect.plan);
        if (effect.begunBy !== undefined) madeOf(this.recordsOf(id), effect.begunBy, effect.plan.planId, this.now);
        return;
      case "reload":
        this.put(id, { over: effect.as === "itself" ? "reload" : "nobody" });
        return;
      case "go":
        this.put(id, { over: "gone", next: effect.to.kind === "plan" ? effect.to.ref : null });
        return;
      case "open-other":
        this.put(id, { over: "gone", next: effect.other.planId });
        return;
      case "ask-sender": {
        const { action, about } = effect;
        const lock = page.state.scope === null ? null : this.lockOf(page, page.state.scope);
        // The one that has just been given the lock hears of that first.
        for (const sender of this.beside(page).filter((other) => other.state.sender === "held" || (lock !== null && this.locks[lock]?.[0] === other.id))) {
          this.posts = [...this.posts, { page: sender.id, told: action === "facts" ? { type: "asked" } : { type: "chosen", action, about, spareId: this.newId() } }];
        }
        return;
      }
      case "pass-on":
        this.posts = [...this.posts, ...this.beside(page).filter(({ state }) => state.sender === "held").map((sender) => ({ page: sender.id, told: { type: "send-passed-on" as const, press: effect.press } }))];
        return;
      default:
    }
  }

  private lockOf(page: ModelPage, scope: Scope): string {
    return `${String(page.device)} ${scope.id}`;
  }

  /** At the end of the lock's line, or in place of the page that has it: that one hears so, and stands in line again. */
  private stand(page: ModelPage, lock: string, take: boolean): void {
    const line = (this.locks[lock] ?? []).filter((id) => id !== page.id);
    const [first, ...rest] = line;
    const holder = first === undefined ? null : this.at(first);
    if (first === undefined || holder === null || !take || holder.state.sender !== "held") {
      this.locks = { ...this.locks, [lock]: take ? [page.id, ...line] : [...line, page.id] };
      return;
    }
    this.locks = { ...this.locks, [lock]: [page.id, ...rest, ...(holder.asleep ? [] : [first])] };
    this.posts = [...this.posts, { page: first, told: { type: "sender", has: false } }];
  }

  /** Everybody that a page sends the plan for: with no lock to give, each tab for itself. */
  private sendsFor(page: ModelPage): string {
    return this.setting.locks === false ? `${this.whose(page)}, page ${String(page.id)}` : this.whose(page);
  }

  private send(page: ModelPage, effect: Extract<BridgeEffect, { readonly type: "send" }>): void {
    const now = this.signInOf(page.device);
    const token = now.kind === "signed-in" ? { kind: "token" as const, token: tokenOf(now.personId) } : { kind: "signed-out" as const };
    const auth = effect.what === "new-open" ? { token: null, claimSecret: null } : authOf(page.person, now, token, secretFor(this.claimsAt(page.device), page.person, effect));
    const asked = "kind" in auth ? null : askedOf(effect, auth);
    if (asked !== null) this.checkRequest(page, asked);
    // One that has not heard yet that it lost the lock knows no better, and the platform keeps the two apart.
    const holder = page.state.scope === null ? undefined : this.locks[this.lockOf(page, page.state.scope)]?.[0];
    const isToHear = this.posts.some((post) => post.page === page.id && post.told.type === "sender");
    if ((asked?.what === "save" || asked?.what === "send") && page.state.started && page.state.sender !== "alone" && holder !== page.id && !isToHear) this.faults = [...this.faults, `a ${asked.what} went from a tab that another one sends for`];
    if (asked?.what === "claim") this.claims(page, asked.ref);
    if (asked?.what === "save") this.met = withMet(this.met, { device: page.device, person: page.person, planId: asked.ref }, [asked.saveId, holding((asked.body as PlanSaveRequest).document), holdingWordless((asked.body as PlanSaveRequest).document)]);
    if (asked?.what === "send") this.sends = leaves(this.sends, asked, { page: nameOf(page), person: page.person, who: this.sendsFor(page), at: Date.parse(this.now), isBehind: this.posts.some((post) => post.page === page.id) });
    this.wire = [...this.wire, { page: page.id, from: this.whose(page), effect, auth, asked, answer: "kind" in auth ? auth : null }];
  }

  /** Each claim carries out one press, and the page that has asked asks again only for that one. */
  private claims(page: ModelPage, planId: string): void {
    const by = nameOf(page);
    const wish = wishOf(this.wishes, { device: page.device, person: page.person, planId, at: Date.parse(this.now), by });
    if (wish === undefined) this.faults = [...this.faults, "a plan was to be put in an account, and nobody had asked for that"];
    else this.wishes = askedFor(this.wishes, wish, by);
  }

  /** Not exposed: whose token goes, and nothing of the plan's words outside the body. */
  private checkRequest(page: ModelPage, asked: Asked): void {
    if (asked.what === "new-open") return;
    const token = page.person === NOBODY ? null : tokenOf(page.person);
    if (asked.auth.token !== token) this.faults = [...this.faults, "a request carried another person's token"];
    const secret = secretWrong(asked, this.deviceAt(page.device));
    if (secret !== null) this.faults = [...this.faults, secret];
    const outside = asked.what === "make" ? asked.body.id : `${asked.ref}${asked.what === "save" ? asked.saveId : asked.what === "send" ? asked.key : ""}`;
    if (!/^[0-9a-f-]+$/u.test(outside)) this.faults = [...this.faults, "an address or a header carried more than ids"];
  }

  /** What the browser does by itself between two things a person or the network does. */
  quiet(): void {
    let turns = 0;
    for (let more = true; more;) {
      more = false;
      turns += 1;
      if (turns > ENDLESS) {
        this.faults = [...this.faults, "the pages tell each other the same without end"];
        return;
      }
      for (const message of this.wire.filter((one) => "kind" in one.auth)) {
        this.wire = this.wire.filter((one) => one !== message);
        this.reach(message, message.answer ?? { kind: "none", why: "failed" });
        more = true;
      }
      for (const page of this.pages.filter((one) => one.over !== null)) {
        this.letGo(page);
        this.close(page.id);
        this.open(page.device, page.next ?? page.ref, page.over === "nobody" ? "nobody" : null);
        more = true;
      }
      if (this.setting.slowTabs !== true) more = this.post() || more;
      for (const [name, [first]] of Object.entries(this.locks)) {
        const page = first === undefined ? null : this.at(first);
        if (page === null || page.asleep || page.state.sender === "held" || page.state.ended || !name.startsWith(String(page.device))) continue;
        this.take(page.id, { type: "sender", has: true });
        more = true;
      }
    }
  }

  /** Lets the first of the other tabs' writes through. What is for a page that sleeps waits for it. */
  post(): boolean {
    const first = this.posts.find((post) => this.at(post.page)?.asleep !== true);
    if (first === undefined) return false;
    this.posts = this.posts.filter((post) => post !== first);
    this.take(first.page, first.told);
    return true;
  }

  close(id: number): void {
    this.pages = this.pages.filter((page) => page.id !== id);
    this.posts = this.posts.filter((post) => post.page !== id);
    this.wire = this.wire.flatMap((message) => (message.page !== id ? [message] : message.asked === null || message.answer !== null || message.asked.what === "load" || message.asked.what === "state" ? [] : [{ ...message, page: null }]));
    this.locks = Object.fromEntries(Object.entries(this.locks).map(([name, ids]) => [name, ids.filter((one) => one !== id)]));
  }

  private reach(message: Message, answer: Heard): void {
    const page = message.page === null ? null : this.at(message.page);
    if (message.page === null || page === null) return;
    if (answer.kind === "response" && answer.isJson && ["load", "send"].includes(message.asked?.what ?? "")) this.sends = readThere(this.sends, this.sendsFor(page), page.state.flight?.request === message.effect.request ? nameOf(page) : null, answer);
    const { told } = heard({ records: this.recordsOf(message.page), studio: STUDIO, claims: this.claimsAt(page.device) }, message.effect, message.auth, answer);
    this.take(message.page, told);
  }

  // --- What can be done -----------------------------------------------------

  arrive(index: number): void {
    const message = this.wire[index];
    if (message === undefined || message.asked === null || message.answer !== null) return;
    const { server, answer } = handle(this.server, message.asked, message.from, this.now);
    const over = message.asked.what === "save" ? unasked(this.server, server, { from: message.from, planId: message.asked.ref }, this.met) : null;
    if (over !== null) this.faults = [...this.faults, over];
    this.sends = reached(this.sends, this.server, server);
    if (message.asked.what === "send") this.sends = answeredThere(this.sends, message.asked.key, answer);
    this.server = server;
    this.stands();
    this.wire = this.wire.flatMap((one, at) => (at !== index ? [one] : one.page === null ? [] : [{ ...one, answer }]));
  }

  deliver(index: number): void {
    const message = this.wire[index];
    if (message?.answer === null || message === undefined) return;
    this.settled(message);
    this.wire = this.wire.filter((_, at) => at !== index);
    this.reach(message, message.answer);
  }

  /** A press for an account is over once its page has an answer, or has heard that there is none. */
  private settled({ asked, page }: Message): void {
    if (asked?.what === "claim" && page !== null) this.wishes = answeredTo(this.wishes, `page ${String(page)}`);
  }

  /** The page hears nothing. A request that had not arrived is on its way still. */
  drop(index: number, answer: Heard = { kind: "none", why: "timeout" }): void {
    const message = this.wire[index];
    if (message === undefined) return;
    this.settled(message);
    this.wire = this.wire.flatMap((one, at) => (at !== index ? [one] : one.answer !== null || one.asked?.what === "load" || one.asked?.what === "state" ? [] : [{ ...one, page: null }]));
    this.reach(message, answer);
  }

  /** One change of the person's, by what the room then is. */
  change(id: number, change: (document: PlanSentDocumentV1) => PlanSentDocumentV1): void {
    const page = this.at(id);
    const scope = page?.state.scope ?? null;
    if (page === null || scope === null) return;
    const records = this.recordsOf(id);
    const room = records.text(scope, "room");
    if (room !== null) this.commit(page, scope, records, room, JSON.stringify(change(JSON.parse(room) as PlanSentDocumentV1)));
  }

  private commit(page: ModelPage, scope: Scope, records: ModelRecords, before: string, room: string): void {
    // Pressed in one tab, carried out in another: until it is done, what is changed in either goes with what is set aside.
    const choosing = this.pages.some((one) => one.device === page.device && one.state.scope?.id === scope.id && CHOOSES.includes(one.state.pressing ?? ""))
      || this.posts.some(({ told }) => told.type === "chosen" && CHOOSES.includes(told.action));
    records.commit(scope, { room });
    const now = this.at(page.id) ?? page;
    const kept = now.memory === null ? "device" as const : "tab" as const;
    const reader = { from: this.whose(now), device: page.device, person: page.person, planId: scope.layout, secret: this.secretOf(page.device, scope.layout) };
    const who = { ...reader, unread: readWithoutNotes(this.server, reader, before) };
    this.met = withMet(this.met, who, madeFrom(this.server, who, before));
    this.meant = changed(this.meant, who, before, room, { choosing, wordless: wordsTaken(this.server, scope.layout) });
    this.put(page.id, { undo: before, screen: room });
    if (kept !== page.state.keptOn) this.take(page.id, { type: "kept-on", keptOn: kept });
    this.take(page.id, { type: "committed", names: ["room"], present: records.look(scope).names });
  }

  undo(id: number): void {
    const page = this.at(id);
    const scope = page?.state.scope ?? null;
    if (page === null || scope === null || page.undo === null) return;
    const records = this.recordsOf(id);
    const room = records.text(scope, "room");
    if (room !== null) this.commit(page, scope, records, room, page.undo);
    this.put(id, { undo: null });
  }

  press(id: number, action: ActionId): void {
    const page = this.at(id);
    if (page === null) return;
    const { record, scope } = page.state;
    if (action === "mine" && scope !== null) this.met = withMet(this.met, { device: page.device, person: page.person, planId: scope.layout }, named(this.server, scope.layout, statusOf(page.state, Date.parse(this.now)).detail, record?.base?.revision ?? null));
    if (action === "to-account" && scope !== null) this.wishes = [...this.wishes, { device: page.device, person: page.person, planId: scope.layout, until: thoughtOfUntil(Date.parse(this.now), false), from: nameOf(page), asked: [], ...(page.state.sender === "waiting" ? {} : { tab: nameOf(page) }) }];
    // These ask for another version in place of what the person has: theirs is theirs still, set aside.
    if (CHOOSES.includes(action) || action === "restore") {
      this.meant = choseAnother(this.meant, this.whose(page), page.state.scope?.layout ?? "");
    }
    this.take(id, { type: "chosen", action, spareId: this.newId() });
  }

  /** "Send it now", with the name that stands in the field. */
  pressSend(id: number): void {
    const page = this.at(id);
    const scope = page?.state.scope ?? null;
    if (page === null || scope === null) return;
    const name = sendingOf(page.state, Date.parse(this.now)).form?.name?.value ?? "";
    const key = this.newId();
    const room = this.recordsOf(id).text(scope, "room");
    const isBehind = page.memory === null && room !== null && room !== page.screen;
    this.sends = withPress(this.sends, {
      key, planId: scope.layout, device: page.device, person: page.person, by: nameOf(page), isAlone: page.state.sender === "alone", room: page.screen ?? "", field: name, name, at: Date.parse(this.now),
      pages: this.pages.filter(({ device, state }) => device === page.device && state.started).map(nameOf),
    });
    // As bridge.ts has it: the screen first.
    if (isBehind) this.take(id, { type: "other-tab", names: ["room"], cleared: false });
    this.take(id, { type: "send-pressed", key, name, isBehind });
  }

  /** A minute goes by for everybody. What a page only does for so long is over then. */
  minuteOn(): void {
    this.now = new Date(Date.parse(this.now) + TIMING.stateEveryMs + 1).toISOString();
  }

  /** Whether two minutes can go by now: nothing of a page that is awake would have happened long before. */
  waitsLong(): boolean {
    const awake = this.pages.filter(({ asleep }) => !asleep);
    return this.pages.some(({ state }) => state.timers.send !== undefined) && this.posts.every((post) => this.at(post.page)?.asleep === true)
      && !this.wire.some((message) => awake.some(({ id }) => id === message.page)) && !awake.some(({ state }) => (["quiet", "latest", "asked"] as const).some((timer) => state.timers[timer] !== undefined));
  }

  twoMinutesOn(): void {
    this.now = new Date(Date.parse(this.now) + TIMING.sendForMs).toISOString();
    for (const { id, state } of this.pages) if (state.timers.send !== undefined) this.ring(id, "send");
  }

  /** The larger store answers. */
  finish(id: number): void {
    const page = this.at(id);
    const [task, ...tasks] = page?.tasks ?? [];
    if (page === null || task === undefined) return;
    this.put(id, { tasks });
    const records = this.recordsOf(id);
    const { effect, mark } = task;
    if (effect.type === "set-aside") {
      this.take(id, { type: "set-aside", id: effect.note.id, mark, isAtRest: true });
    } else if (effect.type === "find-aside") {
      const found = records.versionsAsideNow(effect.scope).find((version) => version.id === effect.id);
      this.take(id, { type: "found-aside", record: found?.record ?? null });
    } else if (effect.type === "bring-along") {
      const { to, before } = effect;
      const { from, plan, versions, over } = before;
      const copied = !bringsVersions(before) || records.copyAsideNow(from, to, versions);
      if (copied && bringsVersions(before)) for (const { id: aside, edits, record } of broughtAside(records.versionsAsideNow(to), effect)) void records.rewriteAside(to, aside, edits, record);
      const ok = copied && records.bringInto(from, to, before, over);
      if (ok) ({ meant: this.meant, met: this.met } = openedCopy(this, { device: page.device, person: page.person, planId: to.layout }, plan));
      this.take(id, { type: "brought-along", ok });
    } else if (effect.type === "clean") {
      for (const { id: aside, edits, record } of cleanedAside(records.versionsAsideNow(effect.scope), records.look(effect.scope), effect)) void records.rewriteAside(effect.scope, aside, edits, record);
      this.take(id, cleanCopy(records, effect));
    }
  }

  ring(id: number, timer: TimerId): void {
    this.take(id, { type: "timer", id: timer });
  }

  /** The page is closed with whatever it holds in memory, and the plan opened again. */
  crash(id: number): void {
    const page = this.at(id);
    if (page === null) return;
    this.letGo(page);
    this.close(id);
    this.open(page.device, page.ref, null);
  }

  /** What only this tab held goes with it. The person was told so before they left. */
  private letGo(page: ModelPage): void {
    if (page.memory !== null) this.meant = this.meant.filter((one) => one.from !== this.whose(page));
  }

  signIn(device: number, person: string | null): void {
    this.browsers = this.browsers.map((browser, at) => (at === device ? { signedIn: person } : browser));
    for (const page of this.pages.filter((one) => one.device === device)) this.take(page.id, { type: "sign-in", state: this.signInOf(device) });
  }

  clear(device: number): void {
    this.devices = this.devices.map((one, at) => (at === device ? { ...newDevice(), olderDrafts: one.olderDrafts } : one));
    for (const page of this.pages.filter((one) => one.device === device)) this.take(page.id, { type: "other-tab", names: [], cleared: true });
  }

  act(act: WorldAct): void {
    if (act.type === "delete") this.meant = this.meant.filter((one) => one.planId !== act.planId || !onServer(this.server, one));
    const server = acted(this.server, act, this.now);
    this.sends = reached(this.sends, this.server, server);
    this.server = server;
    this.stands();
  }

  private stands(): void {
    this.stood = [...this.stood, ...stoodSince(this.stood, this.server, this.now)];
  }

  /** What is wrong about an account with a page that has come to rest. */
  restsWrong(page: ModelPage): string | null {
    const { state, device, person } = page, planId = state.scope?.layout ?? "";
    if (state.stopped !== null || state.phase === "changed-elsewhere" || state.phase === "not-saved" || state.reload !== null || state.personGone) return null;
    return restsUntrue(this.server, { name: nameOf(page), person: person === NOBODY ? null : person, planId, secret: this.secretOf(device, planId), detail: statusOf(state, Date.parse(this.now)).detail, offers: offered(state).includes("to-account"), now: this.now })[0] ?? null;
  }

  /** What is wrong about sending the plan. A page that sleeps, or that has something still to be told, is not held to what it says. */
  private wrongOfSends(): readonly string[] {
    const wallNow = Date.parse(this.now);
    const coming = this.wire.flatMap(({ asked, answer }) => (asked?.what === "send" && answer === null ? [asked.key] : []));
    const shown = this.pages.filter(({ id, asleep, over, state }) => state.started && !asleep && over === null && !this.posts.some((post) => post.page === id));
    return [...this.sends.faults.map((fault) => `sent: ${fault}`), ...shown.flatMap((page) => {
      const { device, person, state } = page;
      return untrueOfSends(this.sends, this.server, coming, { name: nameOf(page), isAlone: state.sender === "alone", device, person, planId: state.scope?.layout ?? "", form: sendingOf(state, wallNow).form, answer: sendingOf(state, wallNow).answer, knownAs: () => state.record?.about.reader ?? null, isAway: saysAway(statusOf(state, wallNow)), mayNotSee: state.personGone || state.stopped?.cause === "no-access", detail: statusOf(state, wallNow).detail, isReading: state.flight?.what === "load" }, wallNow);
    })];
  }

  /** The world as the judge sees it. */
  seen(): Seen {
    return {
      server: this.server, devices: this.devices, meant: this.meant, faults: this.faults, sends: this.wrongOfSends(),
      pages: this.pages.filter(({ state, over }) => state.started && over === null).map((page) => ({ page, ...page, from: this.whose(page) })).map(({ page, id, asleep, from, device, person, memory, state }) => ({
        name: nameOf({ id }), asleep, from, device, person, planId: state.scope?.layout ?? "", memory, state: state.phase, cause: state.cause, keptOn: state.keptOn,
        notesShown: showsNotes(this.server, state.scope?.layout ?? "", { person: person === NOBODY ? null : person, secret: this.secretOf(device, state.scope?.layout ?? "") }), saysKept: /[Kk]ept (?:on this device|in this tab)|save these changes/u.test((({ words, detail }) => `${words} ${detail ?? ""}`)(statusOf(state, Date.parse(this.now)))), saysFault: state.reason?.kind === "fault", saysRefused: state.readOnly === "refused-layout", saysReload: state.reload !== null, saysNobodys: hasNobodysWork(state), saysEventStays: false, saysDiffers: statusOf(state, Date.parse(this.now)).detail?.includes(CHANGED_WORDS.differs) === true, saysWho: whoChangedIt(statusOf(state, Date.parse(this.now)).detail), asksWhose: state.phase === "changed-elsewhere" && isWhoseItIs(state), knowsNobodys: page.left === this.nobodys(device, state.scope?.layout ?? ""), saysAtVenue: atVenue(state.readOnly), behind: state.changed || this.posts.some((post) => post.page === id), asks: false, owesGuests: false,
      })),
      accounts: this.pages.filter(({ state, over, asleep }) => state.started && over === null && !asleep).flatMap((page) => untrueOfAccount(this.stood, { name: nameOf(page), person: page.person === NOBODY ? null : page.person, planId: page.state.scope?.layout ?? "", detail: statusOf(page.state, Date.parse(this.now)).detail })),
      onTheirWay: this.wire.flatMap(({ asked, answer, from }) => {
        if (asked?.what !== "save" || answer !== null) return [];
        const { expectedRevision, removals, baseDigest } = asked.body as { readonly expectedRevision: number; readonly removals: number; readonly baseDigest: string };
        return [{ from, planId: asked.ref, expectedRevision, removals, baseDigest }];
      }),
    };
  }

  /** The whole world as one text: two worlds that no future can tell apart have the same. */
  key(): string {
    const relative = (state: BridgeState): unknown => ({
      ...state, requests: 0,
      flight: state.flight === null ? null : { ...state.flight, request: state.flight.request === null ? null : state.requests - state.flight.request },
      side: state.side === null ? null : { ...state.side, request: state.requests - state.side.request },
    });
    const place = new Map(this.pages.map((page, at) => [page.id, at]));
    const requestsOf = new Map(this.pages.map((page) => [page.id, page.state.requests]));
    const text = JSON.stringify([
      this.server, this.browsers, this.budget, this.meant, this.met, this.edits, this.faults, this.sends, this.stood, this.wishes, this.now,
      this.devices.map((device) => [[...device.kept].sort(), [...device.large].sort(), device.full, device.room, [...device.secrets].sort()]),
      this.pages.map((page) => ({ ...page, id: 0, memory: page.memory === null ? null : [...page.memory].sort(), state: relative(page.state) })),
      this.wire.map((message) => ({ ...message, page: message.page === null ? null : place.get(message.page), effect: { ...message.effect, request: message.page === null ? 0 : (requestsOf.get(message.page) ?? 0) - message.effect.request } })),
      this.posts.map((post) => [place.get(post.page), post.told]), Object.values(this.locks).map((ids) => ids.map((id) => place.get(id))),
    ]);
    for (let used = this.spare; used > 0; used -= 1) {
      if (text.includes(idOf(this.ids + used))) {
        this.ids += used;
        break;
      }
    }
    this.spare = 0;
    return createHash("sha1").update(text).digest("base64");
  }

  spend(what: Exclude<keyof Budget, "acts">): void {
    this.budget = { ...this.budget, [what]: this.budget[what] - 1 };
  }

  /** Everything that can happen next. */
  moves(): readonly Move[] {
    const { budget } = this;
    const moves: Move[] = [];
    const add = (label: string, run: (world: World) => void): void => { moves.push({ label, run }); };
    if (this.posts.some((post) => this.at(post.page)?.asleep !== true)) add("another tab's write is seen", (world) => { world.post(); });
    this.wire.forEach((message, index) => {
      const name = `${message.effect.what}${message.page === null ? " that nobody waits for" : ` of page ${String(message.page)}`}`;
      if (message.answer === null) add(`the ${name} arrives`, (world) => { world.arrive(index); });
      else add(`the answer to the ${name} is heard`, (world) => { world.deliver(index); });
      if (budget.drops > 0 && message.page !== null) add(`${message.answer === null ? "" : "the answer to "}the ${name} is lost`, (world) => { world.spend("drops"); world.drop(index); });
    });
    for (const page of this.pages) this.movesOf(page, add);
    if (this.waitsLong()) add("the two minutes of a send go by", (world) => { world.twoMinutesOn(); });
    budget.acts.forEach((act, index) => {
      add(act.type, (world) => {
        world.budget = { ...world.budget, acts: world.budget.acts.filter((_, at) => at !== index) };
        world.act(act);
      });
    });
    if (budget.signIns > 0) this.browsers.forEach((browser, device) => {
      for (const person of [null, "anna", "ben"]) if (person !== browser.signedIn) add(`${person ?? "nobody"} is signed in at device ${String(device)}`, (world) => { world.spend("signIns"); world.signIn(device, person); });
    });
    if (budget.clears > 0) this.devices.forEach((_, device) => { add(`device ${String(device)} is cleared`, (world) => { world.spend("clears"); world.clear(device); }); });
    if (budget.full > 0) this.devices.forEach((_, device) => { add(`device ${String(device)} is full`, (world) => { world.spend("full"); world.devices = world.devices.map((one, at) => (at === device ? { ...one, full: true } : one)); }); });
    return moves;
  }

  private movesOf(page: ModelPage, add: (label: string, run: (world: World) => void) => void): void {
    const { budget } = this;
    const { state, id } = page;
    const who = `page ${String(id)}`;
    if (page.asleep) {
      add(`${who} is looked at again, and wakes`, (world) => { world.wakes(id); });
      return;
    }
    if (budget.leaves > 0 && state.visible) add(`${who} is left for another tab`, (world) => { world.spend("leaves"); world.take(id, { type: "page", what: "hidden" }); });
    if (!state.visible) add(`${who} is looked at again`, (world) => { world.take(id, { type: "page", what: "visible" }); });
    if (budget.sleeps > 0) for (const kept of [true, false]) add(`${who} is put to sleep${kept ? "" : ", and its lock goes to the next"}`, (world) => { world.spend("sleeps"); world.sleeps(id, kept); });
    if (state.timers.asked !== undefined && !this.posts.some((post) => post.told.type === "asked" && this.at(post.page)?.asleep !== true)) add(`${who}: nobody has answered it`, (world) => { world.ring(id, "asked"); });
    if (page.tasks.length > 0) add(`${who}: the larger store answers`, (world) => { world.finish(id); });
    if (budget.crashes > 0) add(`${who} is closed and opened again`, (world) => { world.spend("crashes"); world.crash(id); });
    const timers: readonly TimerId[] = state.timers.quiet !== undefined ? ["quiet", "retry"] : ["latest", "retry"];
    for (const timer of timers) if (state.timers[timer] !== undefined) add(`${who}: ${timer} is over`, (world) => { world.ring(id, timer); });
    if (budget.silences > 0 && state.timers["saving-shown"] !== undefined) add(`${who}: ten seconds with nothing confirmed`, (world) => { world.spend("silences"); world.ring(id, "saving-shown"); });
    if (budget.stateReads > 0 && state.timers.state !== undefined) add(`${who}: a minute has gone by`, (world) => { world.spend("stateReads"); world.ring(id, "state"); });
    if (budget.restores > 0) add(`${who} comes back from the browser's cache`, (world) => { world.spend("restores"); world.restore(id); });
    if (!state.started) return;
    if (state.reload !== null) add(`${who}: Studio is at rest`, (world) => { world.take(id, { type: "idle" }); });
    if (state.readOnly === null && !asksOfWords(state)) {
      if (budget.commits > 0) add(`${who}: a piece is moved`, (world) => { world.spend("commits"); world.move(id); });
      if (budget.undos > 0 && page.undo !== null) add(`${who}: that is undone`, (world) => { world.spend("undos"); world.undo(id); });
    }
    if (budget.sends > 0) {
      const { button, form } = sendingOf(state, Date.parse(this.now));
      if (button !== null && !isUnderWay(state.send)) add(`${who}: the form of a send is opened`, (world) => { world.take(id, { type: "send-form", open: true }); });
      if (form !== null && form.sendWords !== null) add(`${who}: "${form.sendWords}" is pressed`, (world) => { world.spend("sends"); world.pressSend(id); });
    }
    if (budget.presses > 0) for (const action of offered(state)) if (!LEAVES.includes(action) && !(action === "to-account" && page.person === NOBODY)) add(`${who}: "${action}" is pressed`, (world) => { world.spend("presses"); world.press(id, action); });
  }

  /** The first piece goes where no piece has stood: no two changes of a search are alike. */
  move(id: number): void {
    this.edits += 1;
    const { edits } = this;
    this.change(id, (document) => {
      let first = true;
      return mapped(document, (piece) => {
        if (!first) return piece;
        first = false;
        return { ...piece, positionX: edits };
      });
    });
  }

  /** The page was frozen with its requests: what was sent may have arrived, and no answer to it will be heard. */
  restore(id: number): void {
    this.sleeps(id, true);
    this.wakes(id);
  }

  /** Its lock stays in its hand, or the browser gives it to the next in line. */
  sleeps(id: number, keepsLock: boolean): void {
    const page = this.at(id);
    if (page === null) return;
    this.wire = this.wire.flatMap((message) => (message.page !== id ? [message] : message.answer !== null || message.asked === null || message.asked.what === "load" || message.asked.what === "state" ? [] : [{ ...message, page: null }]));
    this.put(id, { asleep: true });
    if (keepsLock) return;
    this.locks = Object.fromEntries(Object.entries(this.locks).map(([name, ids]) => [name, ids.filter((one) => one !== id)]));
    if (page.state.sender === "held") this.posts = [...this.posts, { page: id, told: { type: "sender", has: false } }];
  }

  wakes(id: number): void {
    this.put(id, { asleep: false });
    const page = this.at(id);
    if (page === null) return;
    const lock = page.state.scope === null || !page.state.queued ? null : this.lockOf(page, page.state.scope);
    if (lock !== null && this.locks[lock]?.includes(id) !== true) this.locks = { ...this.locks, [lock]: [...(this.locks[lock] ?? []), id] };
    this.wishes = givenUp(this.wishes, nameOf(page));
    this.take(id, { type: "page", what: "restored" });
  }
}

const nameOf = ({ id }: Pick<ModelPage, "id">): string => `page ${String(id)}`;

/** Presses that ask for another version in place of what the person has. */
const CHOOSES: readonly string[] = ["theirs", "open-saved-version", "show-sent-plan"];
/** Presses that only leave the page, as "to-account" does with nobody signed in: a closed page is a move of its own. */
const LEAVES: readonly ActionId[] = ["sign-in", "open-without-sign-in", "open-earlier-planner", "open-device-draft", "go-home", "reply"];

export function askedOf(effect: Extract<BridgeEffect, { readonly type: "send" }>, auth: RequestAuth): Asked {
  const { ref, save, make, send } = effect;
  if (effect.what === "new-open") return { what: "new-open" };
  if (effect.what === "save" && save !== null) return { what: "save", ref, auth, saveId: save.saveId, body: save.body };
  if (effect.what === "make" && make !== null) return { what: "make", auth, body: make };
  if (effect.what === "send" && send !== null) return { what: "send", ref, auth, key: send.key, body: send.body };
  return { what: effect.what === "state" || effect.what === "withdraw" || effect.what === "claim" ? effect.what : "load", ref, auth };
}

export const scopeFor = (person: string, planId: string): Scope => scopeOf(person, VENUE.id, planId);
