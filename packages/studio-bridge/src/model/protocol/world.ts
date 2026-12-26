import { createHash } from "node:crypto";
import type { PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import { NOBODY, scopeOf, type Scope } from "../../core/records/scope.js";
import type { ActionId } from "../../ports/studio-surface.js";
import type { ClaimSecretsPort, SignInState, TimerId } from "../../ports/index.js";
import type { Heard } from "../../core/protocol/answers.js";
import { offered } from "../../core/protocol/offered.js";
import { authOf, bringsVersions, cleanCopy, cleanedAside, heard, onRecords, secretFor, type NoToken, type Told } from "../../core/protocol/perform.js";
import { hasNobodysWork, isWhoseItIs } from "../../core/protocol/phase.js";
import { statusOf } from "../../core/protocol/status.js";
import { factsOf, opened, step } from "../../core/protocol/step.js";
import type { BridgeEffect, BridgeState } from "../../core/protocol/state.js";
import { atVenue, cameAlong, changed, choseAnother, wordsTaken, fromOf, handed, madeFrom, named, onServer, openedCopy, readWithoutNotes, unasked, withMet, type Meant, type Met, type Seen } from "./account.js";
import { claimsOf, heldHere, ModelRecords, newDevice, sameDevice, secretWrong, toldByWrite, type ModelDevice } from "./records.js";
import { acted, handle, mapped, showsNotes, tokenOf, VENUE, type Asked, type ServerState, type WorldAct } from "./server.js";
import type { RequestAuth } from "../../ports/index.js";

// ---------------------------------------------------------------------------
// The made-up world the machine is searched in: devices, the pages open on
// them, what is on the wire, and the platform. Every page's state is the
// machine's own, moved by its own `step`, and everything that can happen next
// is one move. Nothing here waits: whoever holds the world says what is next.
// ---------------------------------------------------------------------------

export const NOW = "2026-12-24T12:00:00.000Z";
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
  /** The room as it stood before the last change, for an undo. */
  readonly undo: string | null;
  readonly over: "reload" | "nobody" | "gone" | null;
  readonly next: string | null;
  /** The browser has put it to sleep: nothing reaches it, and nothing rings. */
  readonly asleep: boolean;
  /** Its person signed in from the page of nobody's that this tab had before this one. */
  readonly wasNobodys: boolean;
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
  readonly acts: readonly WorldAct[];
}
export const NOTHING_MORE: Budget = { commits: 0, undos: 0, drops: 0, crashes: 0, presses: 0, signIns: 0, clears: 0, restores: 0, stateReads: 0, silences: 0, full: 0, leaves: 0, sleeps: 0, acts: [] };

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
  budget: Budget;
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

  /** @param tab What the tab knows from the page it had before this one. */
  open(device: number, ref: string, as: "nobody" | null, tab: Pick<ModelPage, "wasNobodys"> = { wasNobodys: false }): void {
    const now = this.signInOf(device);
    const person = as === "nobody" || now.kind !== "signed-in" ? NOBODY : now.personId;
    this.opened += 1;
    const id = this.opened;
    const at = this.deviceAt(device);
    const known = new ModelRecords(at, { memory: null, wrote: () => undefined }).known(ref);
    const first = opened({ ref, person, known, online: true, visible: true, locks: this.setting.locks !== false, client: { bridge: "made-up", studio: "made-up" } }, NOW);
    this.pages = [...this.pages, { id, device, ref, person, memory: null, tasks: [], undo: null, over: null, next: null, asleep: false, wasNobodys: tab.wasNobodys && person !== NOBODY, left: "", state: first.state }];
    this.run(id, first.effects);
  }

  take(id: number, told: Told): void {
    const page = this.at(id);
    if (page === null || page.over !== null || page.asleep || page.state.ended) return;
    const { state, effects } = (this.setting.machine ?? step)(page.state, { ...told, at: NOW });
    this.put(id, { state });
    if (state.started && !page.state.started && state.scope !== null) {
      const { device, person } = page;
      const planId = state.scope.layout;
      if (page.wasNobodys) ({ meant: this.meant, met: this.met } = cameAlong(this, { device, person, planId }));
      this.put(id, { left: this.nobodys(device, planId), wasNobodys: page.wasNobodys && state.nobodys });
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
      const told = onRecords(this.recordsOf(id), effect, this.newId, { claims: this.claimsAt(this.at(id)?.device ?? -1), studio: STUDIO, wasNobodys: () => this.at(id)?.wasNobodys === true });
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
          : { kind: "server", document: version.document, record: { v: 1, about: version.about, base: version.base, unanswered: [], dropped: { any: false, texts: [] }, setAside: [], inDoubt: [], choice: null, personDecides: false, fromNobody: null } });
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
        for (const { id: aside, edits, record } of cleanedAside(records.versionsAsideNow(effect.scope), effect)) void records.rewriteAside(effect.scope, aside, edits, record);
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
        return;
      case "reload":
        if (effect.as === "itself" && this.signInOf(page.device).kind === "signed-in") this.leavesTo(page);
        this.put(id, { over: effect.as === "itself" ? "reload" : "nobody" });
        return;
      case "go":
        if (effect.to.kind === "sign-in") this.leavesTo(page);
        this.put(id, { over: "gone", next: effect.to.kind === "plan" ? effect.to.ref : null });
        return;
      case "ask-sender": {
        const { action, about } = effect;
        for (const sender of this.beside(page).filter(({ state }) => state.sender === "held")) {
          this.posts = [...this.posts, { page: sender.id, told: action === "facts" ? { type: "asked" } : { type: "chosen", action, about, spareId: this.newId() } }];
        }
        return;
      }
      default:
    }
  }

  /** A page of nobody's sends somebody to sign in, or goes because they have. */
  private leavesTo(page: ModelPage): void {
    if (page.person !== NOBODY || page.state.scope === null || !page.state.started) return;
    this.put(page.id, { wasNobodys: true });
    const now = this.signInOf(page.device);
    if (now.kind === "signed-in") this.meant = handed(this.meant, { device: page.device, person: now.personId, planId: page.state.scope.layout });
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

  private send(page: ModelPage, effect: Extract<BridgeEffect, { readonly type: "send" }>): void {
    const now = this.signInOf(page.device);
    const token = now.kind === "signed-in" ? { kind: "token" as const, token: tokenOf(now.personId) } : { kind: "signed-out" as const };
    const auth = effect.what === "new-open" ? { token: null, claimSecret: null } : authOf(page.person, now, token, secretFor(this.claimsAt(page.device), page.person, effect));
    const asked = "kind" in auth ? null : askedOf(effect, auth);
    if (asked !== null) this.checkRequest(page, asked);
    // One that has not heard yet that it lost the lock knows no better, and the platform keeps the two apart.
    const holder = page.state.scope === null ? undefined : this.locks[this.lockOf(page, page.state.scope)]?.[0];
    const isToHear = this.posts.some((post) => post.page === page.id && post.told.type === "sender");
    if (asked?.what === "save" && page.state.started && page.state.sender !== "alone" && holder !== page.id && !isToHear) this.faults = [...this.faults, "a save went from a tab that another one sends for"];
    if (asked?.what === "save") this.met = withMet(this.met, { device: page.device, person: page.person, planId: asked.ref }, [asked.saveId]);
    this.wire = [...this.wire, { page: page.id, from: this.whose(page), effect, auth, asked, answer: "kind" in auth ? auth : null }];
  }

  /** Not exposed: whose token goes, and nothing of the plan's words outside the body. */
  private checkRequest(page: ModelPage, asked: Asked): void {
    if (asked.what === "new-open") return;
    const token = page.person === NOBODY ? null : tokenOf(page.person);
    if (asked.auth.token !== token) this.faults = [...this.faults, "a request carried another person's token"];
    const secret = secretWrong(asked, this.deviceAt(page.device));
    if (secret !== null) this.faults = [...this.faults, secret];
    const outside = asked.what === "make" ? asked.body.id : `${asked.ref}${asked.what === "save" ? asked.saveId : ""}`;
    if (!/^[0-9a-f-]+$/u.test(outside)) this.faults = [...this.faults, "an address or a header carried more than ids"];
  }

  /** What the browser does by itself between two things a person or the network does. */
  quiet(): void {
    for (let more = true; more;) {
      more = false;
      for (const message of this.wire.filter((one) => "kind" in one.auth)) {
        this.wire = this.wire.filter((one) => one !== message);
        this.reach(message, message.answer ?? { kind: "none", why: "failed" });
        more = true;
      }
      for (const page of this.pages.filter((one) => one.over !== null)) {
        this.letGo(page);
        this.close(page.id);
        this.open(page.device, page.next ?? page.ref, page.over === "nobody" ? "nobody" : null, { wasNobodys: page.wasNobodys });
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
    const { told } = heard({ records: this.recordsOf(message.page), studio: STUDIO, claims: this.claimsAt(page.device) }, message.effect, message.auth, answer);
    this.take(message.page, told);
  }

  // --- What can be done -----------------------------------------------------

  arrive(index: number): void {
    const message = this.wire[index];
    if (message === undefined || message.asked === null || message.answer !== null) return;
    const { server, answer } = handle(this.server, message.asked, message.from, NOW);
    const over = message.asked.what === "save" ? unasked(this.server, server, { from: message.from, planId: message.asked.ref }, this.met) : null;
    if (over !== null) this.faults = [...this.faults, over];
    this.server = server;
    this.wire = this.wire.flatMap((one, at) => (at !== index ? [one] : one.page === null ? [] : [{ ...one, answer }]));
  }

  deliver(index: number): void {
    const message = this.wire[index];
    if (message?.answer === null || message === undefined) return;
    this.wire = this.wire.filter((_, at) => at !== index);
    this.reach(message, message.answer);
  }

  /** The page hears nothing. A request that had not arrived is on its way still. */
  drop(index: number, answer: Heard = { kind: "none", why: "timeout" }): void {
    const message = this.wire[index];
    if (message === undefined) return;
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
    this.put(page.id, { undo: before });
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
    if (action === "mine" && scope !== null) this.met = withMet(this.met, { device: page.device, person: page.person, planId: scope.layout }, named(this.server, scope.layout, statusOf(page.state, Date.parse(NOW)).detail, record?.base?.revision ?? null));
    // These ask for another version in place of what the person has: theirs is theirs still, set aside.
    if (CHOOSES.includes(action) || action === "restore") {
      this.meant = choseAnother(this.meant, this.whose(page), page.state.scope?.layout ?? "");
    }
    this.take(id, { type: "chosen", action, spareId: this.newId() });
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
      this.take(id, { type: "set-aside", id: effect.note.id, mark });
    } else if (effect.type === "find-aside") {
      const found = records.versionsAsideNow(effect.scope).find((version) => version.id === effect.id);
      this.take(id, { type: "found-aside", record: found?.record ?? null });
    } else if (effect.type === "bring-along") {
      const { to, before } = effect;
      const { from, plan, versions, as, over } = before;
      const ok = (!bringsVersions(before) || records.copyAsideNow(from, to)) && records.bringInto(from, to, before, over);
      if (ok && as !== "opened") for (const version of versions) void records.forgetAside(from, version);
      const who = { device: page.device, person: page.person, planId: to.layout };
      if (ok && as === "opened") ({ meant: this.meant, met: this.met } = openedCopy(this, who, plan));
      else if (ok && as === "theirs" && page.state.started) ({ meant: this.meant, met: this.met } = cameAlong(this, who));
      this.take(id, { type: "brought-along", ok });
    } else if (effect.type === "clean") {
      for (const { id: aside, edits, record } of cleanedAside(records.versionsAsideNow(effect.scope), effect)) void records.rewriteAside(effect.scope, aside, edits, record);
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
    this.open(page.device, page.ref, null, { wasNobodys: page.wasNobodys });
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
    this.server = acted(this.server, act, NOW);
  }

  /** The world as the judge sees it. */
  seen(): Seen {
    return {
      server: this.server, devices: this.devices, meant: this.meant, faults: this.faults,
      pages: this.pages.filter(({ state, over }) => state.started && over === null).map((page) => ({ page, ...page, from: this.whose(page) })).map(({ page, id, asleep, from, device, person, memory, state }) => ({
        name: `page ${String(id)}`, asleep, from, device, person, planId: state.scope?.layout ?? "", memory, state: state.phase, cause: state.cause, keptOn: state.keptOn,
        notesShown: showsNotes(this.server, state.scope?.layout ?? "", { person: person === NOBODY ? null : person, secret: this.secretOf(device, state.scope?.layout ?? "") }), saysFault: state.reason?.kind === "fault", saysRefused: state.readOnly === "refused-layout", saysReload: state.reload !== null, saysNobodys: hasNobodysWork(state), asksWhose: state.phase === "changed-elsewhere" && isWhoseItIs(state), knowsNobodys: page.left === this.nobodys(device, state.scope?.layout ?? ""), saysAtVenue: atVenue(state.readOnly), behind: state.changed || this.posts.some((post) => post.page === id), asks: false,
      })),
      onTheirWay: this.wire.flatMap(({ asked, answer, from }) => {
        if (asked?.what !== "save" || answer !== null) return [];
        const { expectedRevision, removals } = asked.body as { readonly expectedRevision: number; readonly removals: number };
        return [{ from, planId: asked.ref, expectedRevision, removals }];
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
      this.server, this.browsers, this.budget, this.meant, this.met, this.edits, this.faults,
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
    if (state.readOnly === null) {
      if (budget.commits > 0) add(`${who}: a piece is moved`, (world) => { world.spend("commits"); world.move(id); });
      if (budget.undos > 0 && page.undo !== null) add(`${who}: that is undone`, (world) => { world.spend("undos"); world.undo(id); });
    }
    if (budget.presses > 0) for (const action of offered(state)) if (!LEAVES.includes(action)) add(`${who}: "${action}" is pressed`, (world) => { world.spend("presses"); world.press(id, action); });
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
    this.take(id, { type: "page", what: "restored" });
  }
}

/** Presses that ask for another version in place of what the person has. */
const CHOOSES: readonly string[] = ["theirs", "open-saved-version", "show-sent-plan"];
/** Presses that only leave the page: a closed page is a move of its own. */
const LEAVES: readonly ActionId[] = ["sign-in", "open-without-sign-in", "open-earlier-planner", "open-device-draft"];

export function askedOf(effect: Extract<BridgeEffect, { readonly type: "send" }>, auth: RequestAuth): Asked {
  const { ref, save, make } = effect;
  if (effect.what === "new-open") return { what: "new-open" };
  if (effect.what === "save" && save !== null) return { what: "save", ref, auth, saveId: save.saveId, body: save.body };
  if (effect.what === "make" && make !== null) return { what: "make", auth, body: make };
  return { what: effect.what === "state" || effect.what === "withdraw" ? effect.what : "load", ref, auth };
}

export const scopeFor = (person: string, planId: string): Scope => scopeOf(person, VENUE.id, planId);
