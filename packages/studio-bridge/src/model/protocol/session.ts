import type { PlanSaveRequest, PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import { isBeginning } from "../../core/protocol/beginning.js";
import { createBridge } from "../../core/protocol/bridge.js";
import { CHANGED_WORDS, ENQUIRY_WORDS, REASON_WORDS, STANDING_WORDS, STATE_WORDS } from "../../core/protocol/words.js";
import { standingLines } from "../../core/records/names.js";
import { BRIDGE_KEYS, NOBODY, scopeOf } from "../../core/records/scope.js";
import type { BridgeRecordV1 } from "../../core/records/types.js";
import { DeviceError, type NetworkAnswer, type PageFile, type PageTarget, type Ports, type RequestAuth, type SignInState, type TimerId, type TokenAnswer } from "../../ports/index.js";
import type { PlanReader } from "@omnitwin/types";
import type { EnquiryWords } from "../../core/protocol/enquiry.js";
import type { Diary, ActionId, EnquiryField, Guests, History, HistorySheet, Outcome, Plan, PlanPages, Sending as SendingShown, SendingForm, Sharing, SharingPaper, SharingSheet, Status } from "../../ports/studio-surface.js";
import { atVenue, changed, choseAnother, whoChangedIt, holding, wordsTaken, fromOf, holdingWordless, madeFrom, named, onServer, openedCopy, openedEvent, readWithoutNotes, sameRoom, withoutEvent, unasked, withMet, type Meant, type Met, type Seen } from "./account.js";
import { claimsOf, heldHere, HeldPieceStays, isInNoAccount, ModelRecords, newDevice, placedHere, readerIn, secretWrong, toldByWrite, type ModelDevice, type ModelTab } from "./records.js";
import { paperOf } from "./links.js";
import { LiveRoom } from "./live-room.js";
import { A_NAME } from "./review.js";
import { answeredTo, askedFor, givenUp, saysOfAccount, stoodSince, thoughtOfUntil, untrueOfAccount, wentOn, wishOf, type Stood, type Wish } from "./in-account.js";
import { enquiriesOf, enquiryHeard, enquiryLeaves, isOfAnEnquiry, keptInTab, keptOfEnquiry, NO_ENQUIRIES, nobodyHears, pressedOn, readsOfOne, signedOutOf, toldOfOne, typing, untrueOfEnquiry, venueHas, withoutEnquiry } from "./enquired.js";
import { goneBy, answeredThere, leaves, NO_SENDS, reached, readThere, saysAway, toldThere, untrueOfSends, withPress } from "./sends.js";
import { stepOf, type TraceStep } from "./trace.js";
import { acted, currentOf, digestFor, handle, mapped, showsNotes, tokenOf, VENUE, type Asked, type ServerState, type WorldAct } from "./server.js";
import { owesGuests, SLOT } from "./walk-guests.js";
import { ENDLESS } from "./world.js";

// ---------------------------------------------------------------------------
// A made-up session: real pages of the bridge, `createBridge` and all, over
// the made-up platform and devices, with a clock that moves when it is told.
// Studio is a hand here: it writes a room through the store, and reads the
// words it is given.
// ---------------------------------------------------------------------------

export const START = Date.parse("2026-12-24T12:00:00.000Z");

/** What stands where, and nothing of what is written on it. */
const placesOf = ({ room }: PlanSentDocumentV1): string => room.pieces.map((one) => [one.id, one.assetDefinitionId, one.positionX, one.positionY, one.positionZ, one.rotationY, one.scale].join(" ")).sort().join("\n");
const placesIn = (room: string | null): string | null => (room === null ? null : placesOf(JSON.parse(room) as PlanSentDocumentV1));

/** One tab in a lock's line: the first one has it, and has been told so once `has` is true. */
interface InLine { readonly tab: Tab; readonly life: number; readonly told: (has: boolean) => void; has: boolean; left: boolean }

/** One request on its way. */
export interface Sending {
  readonly tab: Tab;
  readonly life: number;
  readonly asked: Asked;
  readonly from: string;
  readonly answered: (answer: NetworkAnswer) => void;
  /** What the platform has said to it, while that is on its way back. */
  readonly answer: NetworkAnswer | null;
  /** Which of its sends to its venue was the plan's last, as the platform said that. */
  readonly gone: string;
  /** Whether saving was closed then: the platform names nobody who may send the plan. */
  readonly isClosed: boolean;
  /** Nobody waits for it any more: it can arrive all the same. */
  readonly alone: boolean;
}

const flush = async (): Promise<void> => {
  for (let turn = 0; turn < 3; turn += 1) await new Promise<void>((resolve) => { setImmediate(resolve); });
};

/** Which of its sends to its venue was the last of the plan that is asked about. */
function goneThere({ plans }: ServerState, { asked }: Sending): string {
  return goneBy("ref" in asked ? Object.values(plans).find(({ id, code }) => asked.ref === id || asked.ref === code) : undefined);
}

/** What a later release answers in the place of this one: a field more in every part, but for the plan's document, which has a name for its shape. */
function grown(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(grown);
  if (typeof value !== "object" || value === null) return value;
  return { ...Object.fromEntries(Object.entries(value).map(([key, one]) => [key, key === "document" ? one : grown(one)])), addedLater: { more: [1, null] } };
}

/** What a page asks beside everything else it does. */
const BESIDE: readonly Asked["what"][] = ["state", "new-open", "links", "paper", "around", "choose", "guests", "guests-day", "history", "enquire"];

export class Session {
  devices: ModelDevice[] = [];
  readonly tabs: Tab[] = [];
  readonly signIns = new Map<number, SignInState>();
  /** The last person the sign-in library named at each device. */
  readonly named = new Map<number, string>();
  /** What the library answers when it is asked for a token; left out, a good one for whoever is signed in. */
  readonly tokens = new Map<number, TokenAnswer>();
  wire: Sending[] = [];
  meant: readonly Meant[] = [];
  met: readonly Met[] = [];
  faults: readonly string[] = [];
  sends = NO_SENDS;
  enquiries = NO_ENQUIRIES;
  /** Every request that reached the platform, in order, with its answer. */
  readonly log: { readonly asked: Asked; readonly from: string; readonly answer: NetworkAnswer }[] = [];
  /** Everything a page has asked for, whether it had a connection or not. */
  readonly asked: Asked[] = [];
  /** The same with what the world did between them, as a file can keep it. */
  readonly steps: TraceStep[] = [];
  /** Requests are answered as they come. Turned off, a case says what happens to each. */
  answers = true;
  /** How often a page has asked the sign-in library for a new token, because the one it had was not taken. */
  askedAfresh = 0;
  wall = START;
  mono = 0;
  /** Whose each plan has been, one after the other. */
  stood: readonly Stood[];
  /** Each press for a plan to be put in an account that has not been carried out. */
  wishes: readonly Wish[] = [];
  readonly locks = new Map<string, readonly InLine[]>();
  private posts: (() => void)[] = [];
  /** Who has which plan open, as the platform tells it over lines of its own. */
  readonly live = new LiveRoom({
    now: () => this.mono, server: () => this.server, later: (does) => { this.posts.push(does); },
    personOf: (token) => Object.keys(this.server.names).find((person) => tokenOf(person) === token) ?? null,
  });
  private sweptAt = 0;

  /** `later`: the platform has been released since the pages were made, and every answer of it has more in it than they know. */
  constructor(private there: ServerState, readonly options: { readonly locks?: boolean; readonly speaks?: boolean; readonly later?: boolean } = {}) {
    this.stood = stoodSince([], there, this.now());
  }

  get server(): ServerState { return this.there; }
  set server(next: ServerState) {
    this.there = next;
    this.stood = [...this.stood, ...stoodSince(this.stood, next, this.now())];
  }

  now(): string {
    return new Date(this.wall).toISOString();
  }

  async open(ref: string, { device = 0, person = "anna", online = true }: { readonly device?: number; readonly person?: string | null; readonly online?: boolean } = {}): Promise<Tab> {
    this.deviceAt(device);
    if (!this.signIns.has(device)) this.signIns.set(device, person === null ? { kind: "signed-out" } : { kind: "signed-in", personId: person });
    const now = this.signIns.get(device);
    if (now?.kind === "signed-in") this.named.set(device, now.personId);
    const tab = new Tab(this, this.tabs.length + 1, device, ref, online);
    this.tabs.push(tab);
    tab.start();
    await this.settle();
    return tab;
  }

  /** A device, made where there is none yet. */
  deviceAt(device: number): ModelDevice {
    return this.devices[device] ??= newDevice();
  }

  deviceOf(tab: Tab): ModelDevice {
    return this.deviceAt(tab.device);
  }

  tabsAt(device: number): readonly Tab[] {
    return this.tabs.filter((tab) => tab.device === device);
  }

  /** What another tab wrote, to every tab at the device but the writer. */
  wrote(writer: Tab, key: string, text: string | null): void {
    for (const tab of this.tabs) {
      const { hears } = tab.memory;
      // What is written while a page sleeps is not said to it.
      if (tab === writer || tab.device !== writer.device || hears === undefined || tab.asleep) continue;
      const told = toldByWrite(hears.scope, key, text);
      const life = tab.life;
      if (told !== null) this.posts.push(() => {
        if (tab.life !== life || tab.asleep) return;
        if ("names" in told) hears.onOtherTab(told.names, false);
        else hears.onSaid(told.said, told.text);
      });
    }
  }

  async settle(): Promise<void> {
    let turns = 0;
    for (let more = true; more;) {
      await flush();
      turns += 1;
      if (turns > ENDLESS) {
        this.faults = [...this.faults, "the tabs tell each other the same without end"];
        this.posts = [];
        return;
      }
      const posts = this.posts;
      this.posts = [];
      for (const post of posts) post();
      const sending = this.answers ? this.wire[0] : undefined;
      if (sending !== undefined) {
        this.arrive(sending);
        const back = this.wire.find((one) => one.answered === sending.answered);
        if (back !== undefined) this.answer(back);
      }
      for (const [, [first]] of this.locks) {
        if (first === undefined || first.has || first.tab.asleep) continue;
        first.has = true;
        first.told(true);
        this.posts.push(() => undefined);
      }
      more = posts.length > 0 || sending !== undefined || this.posts.length > 0;
    }
  }

  /** One tab stands in a lock's line, at its end or in place of whoever has it. The answer leaves it. */
  line(name: string, one: InLine, take: boolean): () => void {
    one.tab.line = one;
    const [first, ...rest] = this.locks.get(name) ?? [];
    if (first === undefined || !take) this.locks.set(name, [...(this.locks.get(name) ?? []), one]);
    else {
      this.locks.set(name, [one, ...(first.has ? rest : [first, ...rest])]);
      if (first.has) this.loses(name, first);
    }
    return () => {
      one.left = true;
      this.locks.set(name, (this.locks.get(name) ?? []).filter((other) => other !== one));
    };
  }

  /** The browser has given its lock to another. It hears so when it is awake, and stands in line again. */
  loses(name: string, one: InLine): void {
    const hears = (): void => {
      if (one.left || one.tab.life !== one.life) return;
      const had = one.has;
      one.has = false;
      // What it had asked for is the other's to ask now, whichever of the two sends in a moment.
      if (had) one.tab.waitsForNothing();
      this.locks.set(name, [...(this.locks.get(name) ?? []), one]);
      if (had) one.told(false);
    };
    if (one.tab.asleep) one.tab.onWaking.push(hears);
    else this.posts.push(hears);
  }

  /** Time goes by: every timer that falls due rings in its turn. */
  async pass(ms: number): Promise<void> {
    const until = this.mono + ms;
    for (;;) {
      const next = this.tabs.filter((tab) => !tab.asleep).flatMap((tab) => [...tab.timers].map(([id, due]) => ({ tab, id, due }))).filter(({ due }) => due <= until).sort((a, b) => a.due - b.due)[0];
      if (next === undefined) break;
      this.wall += Math.max(0, next.due - this.mono);
      this.mono = Math.max(this.mono, next.due);
      next.tab.timers.delete(next.id);
      next.tab.rang(next.id);
      this.sweeps();
      await this.settle();
    }
    this.wall += until - this.mono;
    this.mono = until;
    this.sweeps();
    await this.settle();
  }

  private sweeps(): void {
    if (this.mono - this.sweptAt < 20_000) return;
    this.sweptAt = this.mono;
    this.live.sweeps();
  }

  // --- The wire --------------------------------------------------------------

  /** The request reaches the platform. */
  arrive(sending: Sending): void {
    if (sending.answer !== null) return;
    const { server, answer } = handle(this.server, sending.asked, sending.from, this.now());
    const over = sending.asked.what === "save" ? unasked(this.server, server, { from: sending.from, planId: sending.asked.ref }, this.met) : null;
    if (over !== null) this.faults = [...this.faults, over];
    // What stood when an earlier version was brought back stands in the plan's history from then on.
    const putBack = sending.asked.what === "history" && server !== this.server ? sending.asked.ref : null;
    if (putBack !== null) this.meant = this.meant.map((one) => (one.planId === putBack && one.from === sending.from && onServer(this.server, one) ? { ...one, mayBeAside: true } : one));
    this.sends = reached(this.sends, this.server, server);
    this.enquiries = venueHas(this.enquiries, this.server, server);
    if (sending.asked.what === "send") this.sends = answeredThere(this.sends, sending.asked.key, answer);
    this.server = server;
    this.log.push({ asked: sending.asked, from: sending.from, answer });
    this.steps.push(stepOf(sending.asked, (token) => Object.keys(server.names).find((person) => tokenOf(person) === token) ?? "", answer));
    this.wire = this.wire.flatMap((one) => (one !== sending ? [one] : one.alone ? [] : [{ ...one, answer, gone: goneThere(this.server, one), isClosed: server.switches.saveRoute !== "open" }]));
  }

  /** Its answer is heard, or another one in its place. */
  answer(sending: Sending, instead: NetworkAnswer | null = null): void {
    this.wire = this.wire.filter((one) => one !== sending);
    const answer = instead ?? sending.answer;
    if (answer === null || sending.tab.life !== sending.life || sending.tab.asleep) return;
    if (answer.kind === "response" && answer.isJson && ["load", "send"].includes(sending.asked.what)) this.sends = readThere(this.sends, sending.tab.sendsFor, sending.alone ? null : sending.tab.name, answer);
    if (sending.asked.what === "load" && answer.kind === "response" && answer.status === 200) sending.tab.readWhileClosed = sending.isClosed;
    if (answer.kind === "response" && answer.isJson && sending.tab.listensTo(sending) && ["load", "withdraw"].includes(sending.asked.what)) this.sends = toldThere(this.sends, sending.tab.name, sending.tab.plan === null ? null : answer, sending.answer === null ? goneThere(this.server, sending) : sending.gone);
    this.settled(sending);
    if (sending.asked.what === "enquire") this.enquiries = enquiryHeard(this.enquiries, sending.asked.key, answer);
    if (sending.asked.what === "load") this.enquiries = readsOfOne(this.enquiries, sending.tab, sending.asked.ref, answer);
    // Whether new plans can be made says nothing of this one, nor whose it is, nor does a reading of its links or its earlier versions that was on its way before it was shut to them.
    // Nor does today's own route of an act: it speaks of the event.
    if (!["new-open", "claim", "enquire", "choose", "guests", "guests-day"].includes(sending.asked.what) && !(answer.kind === "response" && answer.status < 400 && ["links", "paper", "around", "history"].includes(sending.asked.what)) && answer.kind === "response" && answer.isJson && answer.status < 429) {
      if (answer.status === 403 || answer.status === 404) sending.tab.isShut = true;
      // After the minute's question that is open to them again, the page reads the plan first.
      else if (sending.asked.what !== "state") sending.tab.isShut = false;
    }
    sending.answered(this.options.later === true && answer.kind === "response" ? { ...answer, json: grown(answer.json) } : answer);
  }

  /** The page hears nothing. What had not arrived is on its way still. */
  lose(sending: Sending, why: "timeout" | "failed" = "timeout"): void {
    this.wire = this.wire.flatMap((one) => (one !== sending ? [one] : one.answer !== null || why === "failed" ? [] : [{ ...one, alone: true }]));
    if (sending.asked.what === "enquire") this.enquiries = enquiryHeard(this.enquiries, sending.asked.key, { kind: "none", why });
    if (sending.tab.life !== sending.life) return;
    this.settled(sending);
    sending.tab.listensTo(sending);
    sending.answered({ kind: "none", why });
  }

  /** A press for an account is over once the page has an answer to it, or has heard that there is none. */
  private settled({ asked, alone, tab }: Sending): void {
    if (asked.what === "claim" && !alone) this.wishes = answeredTo(this.wishes, `${tab.name}, ${String(tab.life)}`, !this.deviceOf(tab).full);
  }

  /** The requests that reached the platform, or are on their way to it, of one kind. */
  sent(what: Asked["what"]): readonly Asked[] {
    return [...this.log.map((one) => one.asked), ...this.wire.filter((one) => one.answer === null).map((one) => one.asked)].filter((asked) => asked.what === what);
  }

  // --- The world --------------------------------------------------------------

  act(act: WorldAct): void {
    if (act.type === "delete") this.meant = this.meant.filter((one) => one.planId !== act.planId || !onServer(this.server, one));
    const server = acted(this.server, act, this.now());
    this.sends = reached(this.sends, this.server, server);
    this.server = server;
    this.steps.push({ act });
  }

  async signIn(device: number, state: SignInState): Promise<void> {
    this.signIns.set(device, state);
    if (state.kind === "signed-out") for (const tab of this.tabs) if (tab.device === device && tab.person !== NOBODY) this.enquiries = signedOutOf(this.enquiries, tab.name, tab.person);
    if (state.kind === "signed-in") this.named.set(device, state.personId);
    else if (state.kind === "signed-out") this.named.delete(device);
    for (const tab of this.tabs) if (tab.device === device) {
      // A page that has not opened is theirs once it has heard who they are: one that sleeps asks as whoever it was until it wakes.
      const hears = (): void => {
        const now = this.signIns.get(device) ?? state;
        if (tab.outcome === null && now.kind === "signed-in") {
          const isBeside = tab.opensBeside !== null && (tab.opensBeside.person ?? now.personId) === now.personId;
          tab.opensBeside = isBeside ? { person: now.personId } : null;
          if (!isBeside) tab.person = now.personId;
        }
        if (now.kind === "signed-out") tab.opensBeside = null;
        // Nor has one that is still to begin a plan taken anybody for whose it will be.
        if (tab.outcome === null && now.kind === "signed-out" && isBeginning(tab.ref)) tab.person = NOBODY;
        for (const listener of [...tab.signInListeners]) listener(now);
      };
      if (tab.asleep) tab.onWaking.push(hears);
      else hears();
    }
    await this.settle();
  }

  async clear(device: number): Promise<void> {
    // The same device, emptied: a page that is open there finds nothing on it either.
    const cleared = this.devices[device];
    if (cleared !== undefined) Object.assign(cleared, newDevice());
    for (const tab of this.tabs) if (tab.device === device) tab.memory.hears?.onOtherTab([], true);
    await this.settle();
  }

  /** The device says something else of where the plan stands than the page was told: another tab has written there since, with an answer that was longer on its way. The page goes by the device till it asks how the plan stands, within the minute. */
  private saysAnother(tab: Tab, planId: string): boolean {
    const device = this.devices[tab.device];
    const text = device === undefined ? null : heldHere(device, tab.memory.memory, tab.person, VENUE.id, planId).record;
    return text !== null && (JSON.parse(text) as BridgeRecordV1).about.reviewStatus !== this.sends.told[tab.name]?.status;
  }

  /** What is wrong about sending the plan. A page that has something still to be told is not held to what it says. */
  private wrongOfSends(): readonly string[] {
    const coming = this.wire.flatMap(({ asked, answer }) => (asked.what === "send" && answer === null ? [asked.key] : []));
    return [...this.sends.faults.map((fault) => `sent: ${fault}`), ...(this.posts.length > 0 ? [] : this.tabs).flatMap((tab) => {
      const { plan, status, asleep, name, device, person } = tab;
      if (plan === null || status === null || asleep) return [];
      const isEnquiry = this.isAtAnEnquiry(tab, plan.scope.layout);
      return untrueOfSends(this.sends, this.server, coming, { name, isAlone: tab.isAlone, device, person, planId: plan.scope.layout, form: isEnquiry ? null : tab.sending.form, asksAnew: tab.asksAnew, answer: tab.sending.answer, knownAs: () => this.knownAs(tab, plan.scope.layout), isAway: saysAway(status), mayNotSee: this.isShutTo(tab) || (person !== NOBODY && this.signIns.get(device)?.kind === "signed-out"), detail: withoutEnquiry(status.detail, this.server.plans[plan.scope.layout], this.wall), isReading: this.wire.some((one) => one.tab === tab && one.life === tab.life && one.asked.what === "load") || this.saysAnother(tab, plan.scope.layout) }, this.wall);
    })];
  }

  /** The platform has said so to this page, or to one beside it, which tells it. */
  private isShutTo({ device, person }: Tab): boolean {
    return this.tabs.some((one) => one.device === device && one.person === person && one.isShut);
  }

  private knownAs({ device, memory, person }: Tab, planId: string): PlanReader | null {
    return readerIn(this.devices[device], memory.memory, person, planId);
  }

  /** Its form speaks of an enquiry: that one has a judge of its own. It can end once the plan is in an account, which it goes to its venue from. */
  private isAtAnEnquiry(tab: Tab, planId: string): boolean {
    return isInNoAccount(this.devices[tab.device], tab.memory.memory, tab.person, planId) || isOfAnEnquiry(tab.sending.form);
  }

  private wrongOfEnquiries(): readonly string[] {
    const { enquiries } = this;
    return [...enquiries.faults, ...keptOfEnquiry(enquiries, this.devices), ...this.tabs.flatMap((tab) => (tab.asleep ? [] : keptInTab(tab.name, tab.person, tab.tabStore))), ...this.tabs.flatMap((tab) => (tab.plan === null || tab.status === null || tab.asleep ? [] : untrueOfEnquiry(enquiries, this.server, { tab: tab.name, person: tab.person, planId: tab.plan.scope.layout, form: this.isAtAnEnquiry(tab, tab.plan.scope.layout) ? tab.sending.form : null, detail: tab.status.detail }, this.wall)))].map((fault) => `enquiry: ${fault}`);
  }

  /** What the judge sees: the devices, the platform and the words on each page. */
  seen(): Seen {
    return {
      sends: [...this.wrongOfSends(), ...this.wrongOfEnquiries()],
      accounts: this.tabs.flatMap(({ plan, status, asleep, name, person }) => (plan === null || status === null || asleep ? [] : untrueOfAccount(this.stood, { name, person: person === NOBODY ? null : person, planId: plan.scope.layout, detail: status.detail }))),
      server: this.server, devices: this.devices, meant: this.meant, faults: this.faults,
      pages: this.tabs.flatMap((tab) => {
        const { plan, status } = tab;
        if (plan === null || status === null) return [];
        return [{
          name: tab.name, asleep: tab.asleep, from: tab.whose, device: tab.device, person: tab.person, planId: plan.scope.layout, memory: tab.memory.memory, state: status.state, cause: status.cause, keptOn: status.keptOn,
          notesShown: showsNotes(this.server, plan.scope.layout, { person: tab.person === NOBODY ? null : tab.person, secret: this.deviceOf(tab).secrets.get(plan.scope.layout) ?? null }),
          saysKept: /(?:[Kk]ept|only) (?:on this device|in this tab)|save these changes/u.test(`${status.words} ${status.detail ?? ""}`), saysFault: status.detail?.includes(REASON_WORDS.fault) === true, saysRefused: status.readOnly?.reason === "refused-layout", saysReload: status.reloadOffered, saysNobodys: status.deviceOnly.includes(STANDING_WORDS.signedOut), saysDiffers: status.detail?.includes(CHANGED_WORDS.differs) === true, saysWho: whoChangedIt(status.detail), saysEventStays: status.deviceOnly.some((line) => /\bevent details\b.* stay (?:on this device|in this tab)$/iu.test(line)), knowsNobodys: tab.knowsNobodys, asksWhose: status.state === "changed-elsewhere" && !status.words.startsWith(STATE_WORDS.changed), saysAtVenue: atVenue(status.readOnly?.reason ?? null),
          behind: tab.timers.has("quiet") || tab.timers.has("latest") || this.posts.length > 0,
          asks: this.wire.some((one) => one.tab === tab && one.life === tab.life && !one.alone && one.asked.what !== "state" && one.asked.what !== "new-open"),
          owesGuests: tab.guests?.where === "plan" && owesGuests(new ModelRecords(this.deviceOf(tab), tab.memory).guests(plan.scope, SLOT)),
        }];
      }),
      onTheirWay: this.wire.flatMap(({ asked, answer, from }) => {
        if (asked.what !== "save" || answer !== null) return [];
        const { expectedRevision, removals, baseDigest } = asked.body as { readonly expectedRevision: number; readonly removals: number; readonly baseDigest: string };
        return [{ from, planId: asked.ref, expectedRevision, removals, baseDigest }];
      }),
    };
  }
}

/** One browser tab, and the page in it. */
export class Tab {
  life = 0;
  person = NOBODY;
  plan: Plan | null = null;
  outcome: Outcome | null = null;
  /** Every status this page's words have shown, oldest first. */
  statuses: Status[] = [];
  readonly timers = new Map<TimerId, number>();
  readonly signInListeners = new Set<(state: SignInState) => void>();
  /** The browser has put the page to sleep: no timer rings, and it hears nothing. */
  asleep = false;
  /** Its place in the plan's lock's line, and what it has been told of it. */
  line: InLine | null = null;
  /** What it is told as soon as it wakes. */
  onWaking: (() => void)[] = [];
  memory: ModelTab;
  busy: boolean | null = null;
  /** What stood on the device under nobody's name when this page opened. */
  private left: string | null = "";
  /** This tab fetches another version that they have asked for, and it has not come. */
  choosing = false;
  asksBeforeLeaving = false;
  askedToKeepStorage = 0;
  reloads = 0;
  /** How often it has loaded itself again at one and the same moment. */
  private atOnce = { at: 0, times: 0 };
  /** What the person answers when the browser asks whether to leave this page. */
  stays = false;
  /** How often Studio was told that the page is over. */
  over = 0;
  readonly went: PageTarget[] = [];
  /** The page that this tab was at when it went to sign in: what was pressed there goes on at the next one. */
  private leftToSignIn: string | null = null;
  /** The room before the last change, and under which records that was made. */
  private undone: { readonly room: string; readonly placed: string | null } | null = null;
  /** This page was opened without the plan's notes. */
  private unread = false;
  /** What they typed that is never sent, while only this tab keeps anything. */
  private readonly typedHere = new Map<string, string>();
  private readonly timerListeners = new Set<(id: TimerId) => void>();
  /** The saves that went from here with their id held by the device. */
  private readonly wentHeld = new Set<string>();
  private readonly pageListeners = new Map<string, Set<() => void>>();
  /** What the browser keeps for this tab alone. */
  readonly tabStore = new Map<string, string>();
  private ids = 0;
  /** The form of a send as it was last shown, and whether they have shut it since they pressed. */
  private lastForm: SendingForm | null = null;
  private hasShut = false;
  /** They opened the form where it could be sent, and have pressed nothing in it since: what it says there is not of the press before. */
  asksAnew = false;

  /** Nobody has this page open. */
  closed = true;
  visible = true;
  /** The room as this page's Studio last read it: as it started, and whenever the store said that it had changed. Studio writes what is on its screen. */
  private screen: string | null = null;

  constructor(readonly session: Session, readonly number: number, readonly device: number, public ref: string, public online: boolean) {
    this.memory = this.freshMemory();
  }

  get name(): string { return `tab ${String(this.number)}`; }
  /** Whose work this page shows. */
  get whose(): string { return fromOf(this.device, this.person, this.memory.memory === null ? null : `${this.name}, opened ${String(this.life)} times`); }
  /** Everybody it sends the plan for: with no lock to give, each tab for itself. */
  get sendsFor(): string { return this.session.options.locks === false ? `${this.whose}, ${this.name}` : this.whose; }
  /** What it asked for last, but for the questions beside: it hears no answer to anything from before that. */
  private waitsFor: Asked | null = null;
  /** It read the plan last while saving was closed: the platform names nobody then who may send it. */
  readWhileClosed = false;
  waitsForNothing(): void { this.waitsFor = null; }
  listensTo({ asked, alone }: Sending): boolean {
    if (alone || this.waitsFor !== asked) return false;
    this.waitsFor = null;
    // Where another tab has taken the lock since, that one asks, and tells this one.
    return this.isAlone || this.line?.has === true || this.plan === null;
  }

  private get page_(): string { return `${this.name}, opened ${String(this.life)} times,`; }
  get status(): Status | null { return this.plan?.status.get() ?? null; }
  /** The status, of a page that has a plan. */
  get shown(): Status {
    if (this.status === null) throw new Error(`${this.name} has no plan: ${this.outcome?.kind ?? "no outcome yet"}`);
    return this.status;
  }
  get offers(): readonly ActionId[] { return this.shown.actions.map((action) => action.id); }

  private freshMemory(): ModelTab {
    return { memory: null, wrote: (key, text) => { this.session.wrote(this, key, text); } };
  }

  /** This page was opened as nobody's by a press, beside whoever was signed in (null: the library had not said). To hear of them again changes nothing. */
  opensBeside: { readonly person: string | null } | null = null;

  /** Who this page is for: whoever is signed in, and while the library cannot say, the last person it named at this device. */
  private whoIsHere(): string {
    const now = this.session.signIns.get(this.device);
    const left = this.tabStore.get("vv:bridge:1:as-nobody");
    if (left === "without-sign-in" || now?.kind === "signed-out") return NOBODY;
    if (now?.kind === "signed-in") return now.personId;
    return (left === undefined ? this.session.named.get(this.device) : undefined) ?? NOBODY;
  }

  start(): void {
    const { session } = this;
    this.closed = false;
    this.unread = false;
    this.life += 1;
    if (this.leftToSignIn !== null) this.session.wishes = wentOn(this.session.wishes, this.leftToSignIn, `${this.name}, ${String(this.life)}`);
    // What the page before it was told, this one has not heard.
    session.sends = toldThere(session.sends, this.name, null, goneBy(undefined));
    const person = this.whoIsHere();
    // Nor does it tell whoever is here now of what somebody else had on its way.
    if (person !== this.person) this.lastForm = null;
    this.person = person;
    const now = session.signIns.get(this.device);
    this.opensBeside = this.tabStore.get("vv:bridge:1:as-nobody") === "without-sign-in" && now?.kind !== "signed-out" ? { person: now?.kind === "signed-in" ? now.personId : null } : null;
    const { life } = this;
    const records = new ModelRecords(session.deviceOf(this), this.memory);
    void createBridge(this.portsFor(life), records, { bridgeVersion: "made-up" }).open({ ref: this.ref, page: "3d" }).then((outcome) => {
      if (this.life !== life) return;
      this.outcome = outcome;
      this.plan = outcome.plan;
      // A browser that shows this page nothing of what it keeps shows it none of that either.
      this.left = this.reads(records) ? this.nobodys() : null;
      const store = outcome.plan?.store;
      this.screen = store?.read("room") ?? null;
      store?.subscribe(({ names, cleared }) => { if (this.life === life && (cleared || names.includes("room") || names.includes("event"))) this.screen = store.read("room"); });
      if (this.busy !== null) outcome.plan?.registerBusy(() => this.busy === true);
      outcome.plan?.status.subscribe((status) => { this.statuses.push(status); });
      outcome.plan?.sending.subscribe(({ form }) => {
        // A page that has gone shows nobody anything.
        if (this.life !== life) return;
        // Said by the plan's own words, where it went.
        if (form === null && (this.lastForm?.working ?? null) !== null && !this.hasShut && !atVenue(this.status?.readOnly?.reason ?? null)) this.fault("the form of a send went while it was under way, and nothing said what became of it");
        this.lastForm = form;
        if (form !== null && outcome.plan !== null) session.enquiries = toldOfOne(session.enquiries, this, outcome.plan.scope.layout, form, session.wall);
      });
      outcome.plan?.onRestart(() => { this.over += 1; });
      if (session.options.speaks === true && outcome.plan !== null) this.speaksFromInside(outcome.plan);
    });
  }

  /** A Studio that has something to say each time it is told something: it draws anew, says its signs, and is at rest. */
  private speaksFromInside(plan: Plan): void {
    const says = (): void => {
      plan.signs([]);
      plan.look();
      plan.atRest();
    };
    plan.store.subscribe(says);
    plan.store.onKeptOn(says);
    plan.status.subscribe(says);
    plan.onRestart(says);
  }

  /** What stands on the device under nobody's name at this plan. */
  nobodys(): string {
    const { copy, record, aside } = heldHere(this.session.deviceOf(this), null, NOBODY, VENUE.id, this.plan?.scope.layout ?? "");
    return JSON.stringify([copy, record, aside]);
  }
  /** Whether the browser lets it look at what it keeps. */
  private reads(records: ModelRecords): boolean {
    return this.plan === null || records.look(scopeOf(NOBODY, VENUE.id, this.plan.scope.layout)).keptOn === "device";
  }
  /** The platform said last that the plan is not open to them: a page tells nothing of what lies here for it then, also once their sign-in has ended as well. What one tab was told the others at the device hear from it. */
  isShut = false;
  get knowsNobodys(): boolean { return this.left === this.nobodys() && !this.session.tabs.some((one) => one.device === this.device && one.person === this.person && one.isShut); }

  /** The page goes, and everything it holds in memory with it. */
  close(): void {
    const { session } = this;
    // They were told that this was kept in this tab only: it goes.
    if (this.memory.memory !== null) {
      session.meant = session.meant.filter((one) => one.from !== this.whose);
      // So does what the platform had said of the plan and its venue.
      session.sends = toldThere(session.sends, this.name, null, goneBy(undefined));
    }
    session.live.left(this.page_, this.online);
    this.closed = true;
    this.leftToSignIn = this.went.at(-1)?.kind === "sign-in" ? `${this.name}, ${String(this.life)}` : null;
    this.life += 1;
    this.plan = null;
    this.screen = null;
    this.outcome = null;
    this.statuses = [];
    this.timers.clear();
    this.signInListeners.clear();
    this.timerListeners.clear();
    this.pageListeners.clear();
    this.undone = null;
    this.typedHere.clear();
    this.lastForm = null;
    this.hasShut = false;
    this.asksAnew = false;
    this.choosing = false;
    this.asleep = false;
    this.onWaking = [];
    this.memory = this.freshMemory();
    for (const [name, waiting] of session.locks) session.locks.set(name, waiting.filter((one) => one.tab !== this));
    session.wire = session.wire.flatMap((one) => (one.tab !== this ? [one] : one.answer !== null ? [] : [{ ...one, alone: true }]));
    session.enquiries = nobodyHears(session.enquiries, this.name);
  }

  async reopen(): Promise<void> {
    this.close();
    this.start();
    await this.session.settle();
  }

  rang(id: TimerId): void {
    for (const listener of [...this.timerListeners]) listener(id);
  }

  async page(what: "visible" | "hidden" | "online" | "offline" | "restored"): Promise<void> {
    if (what === "online" || what === "offline") this.online = what === "online";
    if (what === "visible" || what === "hidden") this.visible = what === "visible";
    if (what === "restored") this.session.wishes = givenUp(this.session.wishes, this.name);
    // What was asked of the plan itself a page that comes back asks again. Of anything else it hears that no answer came.
    const waits = what !== "restored" ? [] : this.session.wire.filter((one) => one.tab === this && !one.alone && ["links", "paper", "history", "around", "choose", "guests", "guests-day", "enquire"].includes(one.asked.what));
    if (what === "restored") this.session.wire = this.session.wire.flatMap((one) => (one.tab !== this ? [one] : one.answer !== null ? [] : [{ ...one, alone: true }]));
    if (what === "restored") this.session.enquiries = nobodyHears(this.session.enquiries, this.name, enquiriesOf(waits));
    for (const listener of [...(this.pageListeners.get(what) ?? [])]) listener();
    for (const one of waits) one.answered({ kind: "none", why: "failed" });
    await this.session.settle();
  }

  /**
   * The browser puts the page to sleep. Safari's newer versions give its lock to the next tab in line, older ones and
   * a phone's leave it in its hand. Its requests go with its network: one that had left may arrive all the same.
   */
  sleeps(lock: "kept" | "given-away"): void {
    const { session } = this;
    if (this.asleep) return;
    this.asleep = true;
    const waits = session.wire.filter((one) => one.tab === this && !one.alone);
    session.wire = session.wire.flatMap((one) => (one.tab !== this || one.alone ? [one] : one.answer !== null ? [] : [{ ...one, alone: true }]));
    session.enquiries = nobodyHears(session.enquiries, this.name, enquiriesOf(waits));
    this.onWaking.push(...waits.map((one) => () => { one.answered({ kind: "none", why: "failed" }); }));
    if (lock === "kept") return;
    for (const [name, line] of session.locks) for (const one of line.filter(({ tab }) => tab === this)) {
      session.locks.set(name, line.filter((other) => other !== one));
      session.loses(name, one);
    }
  }

  /** It is looked at again: a page kept for the way back says that it was restored, and a tab in the background that it can be seen. What came while it slept, the loss of its lock among it, it may hear before that. */
  async wakes(as: "restored" | "visible", newsFirst = false): Promise<void> {
    if (!this.asleep) return;
    this.asleep = false;
    this.visible = true;
    if (as === "restored") this.session.wishes = givenUp(this.session.wishes, this.name);
    const { onWaking } = this;
    this.onWaking = [];
    const says = (): void => { for (const listener of [...(this.pageListeners.get(as) ?? [])]) listener(); };
    if (!newsFirst) says();
    for (const hears of onWaking) hears();
    if (newsFirst) says();
    await this.session.settle();
  }

  /** One change of the person's, through the store. False when the store takes none. */
  async change(change: (document: PlanSentDocumentV1) => PlanSentDocumentV1): Promise<boolean> {
    const room = this.plan === null ? null : this.screen;
    return room !== null && this.write(room, JSON.stringify(change(JSON.parse(room) as PlanSentDocumentV1)));
  }

  /** One of the records that are never sent: the guest list, the set-ups. False when the store takes none, or its device did not have it. */
  async types(name: string, text: string): Promise<boolean> {
    const { plan, session } = this;
    if (plan === null || plan.status.get().readOnly !== null) return false;
    try {
      plan.store.write(name, text);
    } catch (refusal) {
      if (refusal instanceof HeldPieceStays) return false;
      throw refusal;
    }
    // The device may have taken this one, and have failed at the next thing that was written: another tab goes on from there.
    if (plan.store.keptOn === "tab" && !this.isOnDevice(name, text)) this.typedHere.set(name, text);
    await session.settle();
    return true;
  }

  /** Those of them that would go with this page: the device does not have what was typed. */
  private get goesWithIt(): readonly string[] {
    return [...this.typedHere].flatMap(([name, text]) => (this.isOnDevice(name, text) ? [] : [name]));
  }

  private isOnDevice(name: string, text: string): boolean {
    return this.session.deviceOf(this).kept.get(`${BRIDGE_KEYS}${this.plan?.scope.id ?? ""}/studio/${name}`) === text;
  }

  /** What the page says of them, and is not so. */
  get wrongOfTyped(): readonly string[] {
    const only = this.goesWithIt;
    if (this.status === null || only.length === 0) return [];
    const kinds = standingLines(only).map((line) => line.replace(" stay on this device", "").toLowerCase());
    const said = this.shown.deviceOnly.filter((line) => line.endsWith(" on this device") && kinds.some((kind) => line.toLowerCase().includes(kind)));
    return [...said.map((line) => `words: ${this.name} says "${line}", and only this tab has it`), ...(this.asksBeforeLeaving ? [] : [`loses: ${this.name} alone has ${only.join(" and ")}, and leaving it asks nothing`])];
  }

  /** Its screen is not the plan as this device has it: the person would go on from what is not so. */
  get wrongOfScreen(): readonly string[] {
    const now = this.plan?.store.read("room") ?? null;
    return this.status === null || now === null || now === this.screen ? [] : [`shows: ${this.name} says "${this.shown.words}" over another room than this device has`];
  }

  /** What was changed last is put back. Where the bridge has put other records under the room since, in this tab or in another, there is nothing to go back to. */
  async undo(): Promise<boolean> {
    const { plan, screen, undone } = this;
    if (plan === null || screen === null || undone === null || undone.placed !== this.placedNow(plan)) return false;
    return this.write(screen, undone.room);
  }

  /** What each of them means the plan to be: what is being written at this moment counts already. */
  private meantHere: () => readonly Meant[] = () => this.session.meant;

  private placedNow({ scope }: Plan): string | null {
    return placedHere(this.session.deviceOf(this), this.memory.memory, scope);
  }

  private async write(before: string, room: string): Promise<boolean> {
    const { plan, session } = this;
    if (plan === null || room === before || plan.status.get().readOnly !== null) return false;
    const here = session.tabsAt(this.device);
    const { life, person } = this;
    // While it is written the page may find that with this nothing of theirs waits any more, and go: whoever undoes what they did leaves nothing behind.
    this.meantHere = () => changed(session.meant, { from: this.whose, device: this.device, person, planId: plan.scope.layout, secret: session.deviceOf(this).secrets.get(plan.scope.layout) ?? null, unread: this.unread }, before, room, { choosing: false, wordless: wordsTaken(session.server, plan.scope.layout) });
    // Offered something again: what was asked for has come, or could not be had.
    for (const tab of here) if (tab.plan !== null && tab.offers.length > 0) tab.choosing = false;
    try {
      plan.store.write("room", room);
    } catch (refusal) {
      if (refusal instanceof HeldPieceStays) return false;
      throw refusal;
    } finally {
      this.meantHere = () => session.meant;
    }
    // The page is over, in the middle of it: it died, or its person had signed out and with this nothing of theirs waits any more. They made it where the device has it.
    const over = this.life !== life;
    if (over && heldHere(session.deviceOf(this), null, person, VENUE.id, plan.scope.layout).copy !== room) {
      await session.settle();
      return false;
    }
    if (!over) {
      this.undone = { room: before, placed: this.placedNow(plan) };
      this.screen = plan.store.read("room");
    }
    const reader = { from: over ? fromOf(this.device, person) : this.whose, device: this.device, person, planId: plan.scope.layout, secret: session.deviceOf(this).secrets.get(plan.scope.layout) ?? null };
    // A page that was opened without the plan's notes has them after a reload, and not before. Where a colleague has cleared the only one since, the room does not tell; its record does.
    this.unread ||= readWithoutNotes(session.server, reader, before) || this.recordHere(plan)?.base?.withheld.includes("notes") === true;
    const who = { ...reader, unread: this.unread };
    session.met = withMet(session.met, who, madeFrom(session.server, who, before));
    session.meant = changed(session.meant, who, before, room, { choosing: here.some((tab) => tab.choosing), wordless: wordsTaken(session.server, plan.scope.layout) });
    await session.settle();
    return true;
  }

  async press(action: ActionId): Promise<void> {
    const { plan, session } = this;
    if (plan === null) {
      await this.outcome?.act(action);
    } else {
      const another = ["theirs", "open-saved-version", "show-sent-plan"].includes(action);
      // A tab that is in the middle of a press takes no other: what it fetches is on its way still.
      const to = this.carriesOut(plan);
      if (to.status !== null && to.offers.includes(action)) to.choosing = another;
      if (action === "mine") session.met = withMet(session.met, { device: this.device, person: this.person, planId: plan.scope.layout }, named(session.server, plan.scope.layout, this.shown.detail, this.baseHere(plan)));
      if (another || action === "restore") session.meant = choseAnother(session.meant, this.whose, plan.scope.layout);
      const { life } = to;
      // Signing in beside "not saved to your account" asks for it once more.
      const isAgain = action === "sign-in" && this.person !== NOBODY && saysOfAccount(this.shown.detail).notInAccount;
      if ((action === "to-account" || isAgain) && this.offers.includes(action)) {
        const person = this.person === NOBODY ? null : this.person;
        session.wishes = [...session.wishes, { device: this.device, person, planId: plan.scope.layout, until: thoughtOfUntil(session.wall, isAgain || person === null), from: `${this.name}, ${String(this.life)}`, asked: [], ...(to === this ? { tab: this.name } : {}) }];
      }
      await plan.choose(action);
      await session.settle();
      // It has come if the page was loaded again for it.
      if (action === "bring-along" && to.life !== life) {
        const [work, theirs] = [NOBODY, this.person].map((person) => heldHere(session.deviceOf(to), null, person, VENUE.id, plan.scope.layout).copy);
        const who = { device: this.device, person: this.person, planId: plan.scope.layout };
        ({ meant: session.meant, met: session.met } = (typeof work === "string" && typeof theirs === "string" ? openedEvent(session, who, work, theirs) : null) ?? openedCopy(session, who, typeof work === "string" && typeof theirs === "string" && sameRoom(session.server, plan.scope.layout, withoutEvent(work), withoutEvent(theirs))));
      }
    }
    await session.settle();
  }

  /** The button and the form of a send, as Studio is given them. */
  get sending(): SendingShown {
    if (this.plan === null) throw new Error(`${this.name} has no plan`);
    return this.plan.sending.get();
  }
  get form(): SendingForm {
    const { form } = this.sending;
    if (form === null) throw new Error(`${this.name} shows no form`);
    return form;
  }

  /** The button and the sheet of "Share this plan". */
  get sharing(): Sharing {
    if (this.plan === null) throw new Error(`${this.name} has no plan`);
    return this.plan.sharing.get();
  }
  get sheet(): SharingSheet {
    const { sheet } = this.sharing;
    if (sheet === null) throw new Error(`${this.name} shows no sheet`);
    return sheet;
  }
  async opensSheet(): Promise<void> {
    this.plan?.sharing.open();
    await this.session.settle();
  }
  async shutsSheet(): Promise<void> {
    this.plan?.sharing.close();
    await this.session.settle();
  }
  async makesLink(): Promise<void> {
    this.plan?.sharing.make();
    await this.session.settle();
  }
  async stopsLink(id: string): Promise<void> {
    this.plan?.sharing.stop(id);
    await this.session.settle();
  }

  /** The plan on paper, in the same sheet. */
  get paper(): SharingPaper {
    const { paper } = this.sheet;
    if (paper === null) throw new Error(`${this.name} shows nothing of a PDF`);
    return paper;
  }
  /** The files that they took to this device, and handed to its own way of sending. */
  readonly kept: PageFile[] = [];
  readonly handedOn: PageFile[] = [];
  /** Whether this device has a way of its own to send a file on, and whether that opens. */
  sendsFiles: "no-way" | "opens" | "refuses" = "opens";
  async makesPaper(): Promise<void> {
    this.plan?.sharing.makePaper();
    await this.session.settle();
  }
  async takesPaper(how: "save" | "send"): Promise<void> {
    if (how === "save") this.plan?.sharing.savePaper();
    else this.plan?.sharing.sendPaper();
    await this.session.settle();
  }

  /** What the page says of the guests. */
  get guests(): Guests | null { return this.plan?.guests.get() ?? null; }
  /** What the page says of the venue's diary. */
  get diary(): Diary | null { return this.plan?.diary.get() ?? null; }
  /** The ways to the plan's pages in the web application. */
  get pages(): PlanPages | null { return this.plan?.pages.get() ?? null; }

  /** The button and the sheet of "Earlier versions". */
  get history(): History {
    if (this.plan === null) throw new Error(`${this.name} has no plan`);
    return this.plan.history.get();
  }
  get earlier(): HistorySheet {
    const { sheet } = this.history;
    if (sheet === null) throw new Error(`${this.name} shows no earlier versions`);
    return sheet;
  }
  /** One press in it. */
  async looksBack(press: (history: Plan["history"]) => void): Promise<void> {
    if (this.plan !== null) press(this.plan.history);
    await this.session.settle();
  }

  /** A version is chosen for a part of the day by whoever has it before them: the page may name no other. Words taken out for somebody's privacy go from the version itself, and the page may not have heard of it yet. */
  private seesWhatItChooses(planId: string, revision: number): void {
    const { session, plan } = this;
    // The older planner's saves can leave the version its number, and no page can tell: the same holds for what is sent.
    if (session.steps.some((step) => "act" in step && step.act.type === "older-route-writes" && !step.act.movesRevision)) return;
    const room = plan?.store.read("room") ?? null, there = session.server.plans[planId], version = there?.versions.find((one) => one.revision === revision);
    const wordless = (document: PlanSentDocumentV1): PlanSentDocumentV1 => ((there?.removals ?? 0) === 0 ? document : mapped(document, (one) => ({ ...one, label: null, centerpiece: null })));
    const isSeen = room !== null && version !== undefined && digestFor(wordless(JSON.parse(room) as PlanSentDocumentV1), ["brief", "notes"]) === digestFor(wordless(version.document), ["brief", "notes"]);
    if (!isSeen) session.faults = [...session.faults, `chooses: ${this.name} chooses version ${String(revision)}, and another room stands on its screen`];
  }

  /** With no lock to be had, or with its work in this tab only, it sends for itself. */
  get isAlone(): boolean {
    return this.session.options.locks === false || this.status?.keptOn === "tab";
  }

  async opensForm(questions = ""): Promise<void> {
    this.plan?.sending.open(questions);
    this.asksAnew = this.sending.form?.sendWords !== null && this.sending.form !== null;
    await this.session.settle();
  }

  /** "Send it now", with the name that stands in the field where they typed no other. Nothing has moved yet when it is back. */
  pressesSend(name = this.form.name?.value ?? ""): void {
    const { plan, session, device, person, screen } = this;
    const { form } = this.sending;
    if (plan !== null && form !== null && form.sendWords !== null && screen !== null) {
      const pages = session.tabsAt(device).filter((tab) => tab.plan !== null).map((tab) => tab.page_);
      session.sends = withPress(session.sends, { key: this.idOf(this.ids + 1), planId: plan.scope.layout, device, person, by: this.name, isAlone: this.isAlone, room: screen, field: form.name?.value ?? "", name, at: session.wall, pages });
      this.hasShut = false;
      this.asksAnew = false;
    }
    void plan?.sending.send({ name });
  }

  /** What stands in the fields of a form that asks somebody with no account who they are. */
  get asked(): EnquiryWords {
    const value = (field: EnquiryField): string => this.form.ask?.find((one) => one.field === field)?.value ?? "";
    return { email: value("email"), name: value("name"), phone: value("phone"), message: value("message") };
  }

  /** It takes them as long as it takes a person. `inMs`: a browser that fills in what it knows is as quick as nothing. */
  async tells(words: Partial<EnquiryWords>, inMs = 3_000): Promise<void> {
    const now = { ...this.asked, ...words };
    this.session.enquiries = typing(this.session.enquiries, now);
    this.plan?.sending.keep(now);
    await this.session.pass(inMs);
    await this.session.settle();
  }

  /** "Send it now" in that form. `trap`: what stands in the field that nobody is shown. */
  pressesEnquiry(trap = ""): void {
    const { plan, session, screen, name: tab } = this;
    const words = this.asked;
    if (plan !== null && screen !== null && this.form.sendWords !== null) session.enquiries = pressedOn(session.enquiries, { key: this.idOf(this.ids + 1), planId: plan.scope.layout, tab, person: this.person, words, room: screen, at: session.wall, isAfter: this.form.lines.some((line) => line.endsWith(ENQUIRY_WORDS.notTwice)) });
    void plan?.sending.send({ ask: words, trap });
  }

  /** "Change the address", on the page that says that it went. */
  async putsRight(): Promise<void> {
    this.plan?.sending.putRight();
    await this.session.settle();
    // Nobody presses the next button in the same moment, and the platform tells two enquiries apart by their times.
    await this.session.pass(500);
  }

  async sendsEnquiry(words: Partial<EnquiryWords> = {}): Promise<void> {
    await this.tells(words);
    this.pressesEnquiry();
    await this.session.settle();
  }

  async sendsIt(name?: string): Promise<void> {
    this.pressesSend(name);
    await this.session.settle();
  }

  async shutsForm(): Promise<void> {
    this.hasShut = true;
    this.plan?.sending.close();
    await this.session.settle();
  }

  /** The version this device's own record says that the work here was made from. */
  private baseHere(plan: Plan): number | null {
    return this.recordHere(plan)?.base?.revision ?? null;
  }

  private recordHere(plan: Plan): BridgeRecordV1 | null {
    const { record } = heldHere(this.session.deviceOf(this), this.memory.memory, this.person, VENUE.id, plan.scope.layout);
    return record === null ? null : JSON.parse(record) as BridgeRecordV1;
  }

  /** The tab that carries out a press made in this one: the one with the plan's lock, or this one when it stands alone. */
  private carriesOut(plan: Plan): Tab {
    const [first] = this.session.locks.get(`${String(this.device)} ${BRIDGE_KEYS}${plan.scope.id}`) ?? [];
    return this.memory.memory !== null || first === undefined || first.tab.asleep ? this : first.tab;
  }

  /** Studio is at rest, or in the middle of something. */
  async rests(rests: boolean): Promise<void> {
    if (this.busy === null) this.plan?.registerBusy(() => this.busy === true);
    this.busy = !rests;
    await this.session.settle();
  }

  private readonly idOf = (count: number): string => `a0000000-0000-4000-8${this.number.toString(16).padStart(3, "0")}-${count.toString(16).padStart(12, "0")}`;
  private readonly newId = (): string => {
    this.ids += 1;
    return this.idOf(this.ids);
  };

  private portsFor(life: number): Ports {
    const { session, device } = this;
    const alive = (): boolean => this.life === life;
    const ask = (asked: Asked): Promise<NetworkAnswer> => new Promise((answered) => {
      if (!alive()) return;
      this.check(asked);
      session.asked.push(asked);
      // A reading asked for while it waits for the answer to something it does is the guests' own, and the plan's state hears nothing from that.
      const isTheGuests = asked.what === "load" && this.waitsFor !== null && this.waitsFor.what !== "load" && session.wire.some((one) => one.asked === this.waitsFor && !one.alone);
      if (!BESIDE.includes(asked.what) && !isTheGuests) this.waitsFor = asked;
      if (!this.online) {
        if (asked.what === "enquire") session.enquiries = enquiryHeard(session.enquiries, asked.key, { kind: "none", why: "failed" });
        answered({ kind: "none", why: "failed" });
      } else session.wire = [...session.wire, { tab: this, life, asked, from: this.whose, answered, answer: null, gone: goneBy(undefined), isClosed: false, alone: false }];
    });
    const listen = <T>(to: Set<T>, listener: T): (() => void) => {
      if (alive()) to.add(listener);
      return () => { to.delete(listener); };
    };
    const signedIn = (): SignInState => {
      const now = session.signIns.get(device) ?? { kind: "signed-out" };
      const name = now.kind === "signed-in" ? session.server.names[now.personId] : undefined;
      return now.kind === "signed-in" && name !== undefined ? { ...now, name } : now;
    };
    const atOpening = signedIn();
    return {
      device: {
        get: (area, key) => (area === "tab" ? this.tabStore : session.deviceOf(this).kept).get(key) ?? null,
        set: (area, key, text) => {
          const { kept, full, room } = session.deviceOf(this);
          if (area === "local" && (full || room === 0)) throw new DeviceError("full");
          (area === "tab" ? this.tabStore : kept).set(key, text);
        },
        remove: (area, key) => { (area === "tab" ? this.tabStore : session.deviceOf(this).kept).delete(key); },
        keys: (area, prefix) => [...(area === "tab" ? this.tabStore : session.deviceOf(this).kept).keys()].filter((key) => key.startsWith(prefix)), onOtherTab: () => () => undefined,
      },
      large: { put: () => Promise.resolve(), get: () => Promise.resolve(null), remove: () => Promise.resolve(), keys: () => Promise.resolve([]) },
      clock: {
        wallNow: () => session.wall, monotonicNow: () => session.mono,
        setTimer: (id, afterMs) => { if (alive()) this.timers.set(id, session.mono + afterMs); },
        clearTimer: (id) => { if (alive()) this.timers.delete(id); },
        onTimer: (listener) => listen(this.timerListeners, listener),
      },
      network: {
        history: (ref, does, auth) => ask({ what: "history", ref, does, auth }), links: (ref, does, auth) => ask({ what: "links", ref, does, auth }), paper: (ref, auth) => ask({ what: "paper", ref, auth }),
        // Every opening asks, unpressed: only a story about the diary has it on the wire.
        around: (ref, auth) => (session.server.around === undefined ? Promise.resolve({ kind: "response", status: 200, isJson: true, json: { data: { events: [], stock: null } } }) : ask({ what: "around", ref, auth })),
        choose: (ref, { eventId, actId, revision }, auth) => {
          this.seesWhatItChooses(ref, revision);
          return ask({ what: "choose", ref, auth, eventId, actId, revision });
        },
        guests: (ref, body, auth) => ask({ what: "guests", ref, auth, body }), guestsDay: (ref, day, auth) => ask({ what: "guests-day", ref, auth, day }),
        load: (ref, auth) => ask({ what: "load", ref, auth }), state: (ref, auth) => ask({ what: "state", ref, auth }), withdraw: (ref, auth) => ask({ what: "withdraw", ref, auth }), claim: (ref, auth) => ask({ what: "claim", ref, auth }),
        save: (ref, saveId, body, auth) => ask({ what: "save", ref, saveId, body, auth }), send: (ref, key, body, auth) => ask({ what: "send", ref, key, body, auth }), enquire: (key, body, auth) => ask({ what: "enquire", ref: body.configurationId, key, body, auth }), newOpen: () => ask({ what: "new-open" }), make: (body, auth: RequestAuth) => ask({ what: "make", body, auth }),
      },
      line: {
        chance: () => 1,
        open: (planId, hears) => {
          // A page that sleeps hears nothing, and all of it in its order once it wakes: a line that still stands has lost none of it.
          const told = (does: () => void): void => { if (alive() && this.asleep) this.onWaking.push(does); else if (alive()) does(); };
          return session.live.open(this.page_, () => this.online, planId, {
            opened: () => { told(() => { hears.opened(); }); }, heard: (said) => { told(() => { hears.heard(said); }); },
            closed: () => { told(() => { hears.closed(); }); },
          });
        },
      },
      lock: {
        available: session.options.locks !== false,
        // A browser's locks are its own: another device has the same name for another one.
        hold: (name, told, take) => session.line(`${String(device)} ${name}`, { tab: this, life, told, has: false, left: false }, take),
      },
      signIn: {
        state: signedIn, onChange: (listener) => listen(this.signInListeners, listener),
        here: () => {
          const now = signedIn();
          if (now.kind === "signed-out") return "nobody";
          return now.kind === "signed-in" && !(atOpening.kind === "signed-in" && atOpening.personId === now.personId) ? "since" : "unsure";
        },
        token: (fresh) => {
          const now = signedIn();
          if (fresh) session.askedAfresh += 1;
          return Promise.resolve(session.tokens.get(device) ?? (now.kind === "signed-in" ? { kind: "token", token: tokenOf(now.personId) } : now.kind === "signed-out" ? { kind: "signed-out" } : { kind: "none" }));
        },
      },
      page: {
        visible: () => this.visible, online: () => this.online,
        on: (event, listener) => {
          const listeners = this.pageListeners.get(event) ?? new Set();
          this.pageListeners.set(event, listeners);
          return listen(listeners, listener);
        },
        askBeforeLeaving: (ask_) => { if (alive()) this.asksBeforeLeaving = ask_; },
        askToKeepStorage: () => { this.askedToKeepStorage += 1; },
        becomes: (planId) => { if (alive()) this.ref = planId; },
        reload: () => {
          if (!alive()) return;
          // The browser asks the person before it lets go of work that nothing else holds, if the page has told it to.
          const only = this.goesWithIt.length > 0 || (this.memory.memory !== null && this.meantHere().some((one) => one.from === this.whose && !onServer(session.server, one)));
          if (only && !this.asksBeforeLeaving) this.fault("it loaded itself again over work that only this tab held, and nobody was asked");
          this.reloads += 1;
          this.atOnce = { at: session.wall, times: this.atOnce.at === session.wall ? this.atOnce.times + 1 : 1 };
          if (this.atOnce.times > 10) {
            // A person would see it load for ever, and could press nothing. Here it stays as it is, so that the story ends.
            this.fault("it loads itself again and again");
            return;
          }
          if (this.asksBeforeLeaving && this.stays) return;
          this.close();
          this.start();
        },
        go: (to) => {
          if (this.goesWithIt.length > 0 && !this.asksBeforeLeaving) this.fault(`it went to another page with ${this.goesWithIt.join(" and ")} that only this tab had, and nobody was asked`);
          this.went.push(to);
        },
        viewAddress: (token) => `https://venue.example/plan-view/${token}`,
        wholeAddress: (ref) => `https://venue.example/plan/${ref}`,
        planAddress: (planId, opensHere, actId) => `${opensHere ? "/studio/?plan=" : "/plan/"}${planId}${opensHere && actId !== undefined ? `&act=${actId}` : ""}`,
        detailsAddress: (planId) => `/plan/${planId}/details`, sheetAddress: (planId) => `/hallkeeper/${planId}`,
        savesFile: (file) => { this.takes(file, this.kept); },
        canSendFile: () => this.sendsFiles !== "no-way",
        sendsFile: (file) => {
          this.takes(file, this.handedOn);
          return Promise.resolve(this.sendsFiles === "opens");
        },
      },
      studio: { decode: () => null, busy: null, version: "made-up" },
      claims: claimsOf(() => session.deviceOf(this), this.newId),
      newId: this.newId,
      newLinkToken: () => {
        this.ids += 1;
        return `${this.number.toString(16)}-${this.ids.toString(16)}`.padStart(43, "A");
      },
    };
  }

  /** They take a PDF away: it is of a version that the plan has, and shows the room that they see, or the page has said that it is a newer one. */
  private takes(file: PageFile, to: PageFile[]): void {
    to.push(file);
    const { planId, revision, isApproved, name } = paperOf(file);
    const plan = this.session.server.plans[planId];
    const version = plan?.versions.find((one) => one.revision === revision);
    if (plan === undefined || version === undefined) return;
    // What it says of the plan besides is what the page knows of it, or what has come to be since.
    const held = heldHere(this.session.deviceOf(this), this.memory.memory, this.person, VENUE.id, planId).record;
    const about = held === null ? undefined : (JSON.parse(held) as Pick<BridgeRecordV1, "about">).about;
    if (about !== undefined && isApproved !== (about.reviewStatus === "approved") && isApproved !== (plan.review === "approved")) this.fault(`the PDF says that the plan is ${isApproved ? "" : "not "}approved, and the page knows better`);
    if (about !== undefined && name !== about.name && name !== (plan.name ?? A_NAME)) this.fault("the PDF has a name on it that the plan has no more");
    const shown = this.plan === null ? null : this.sharing.sheet?.paper?.file ?? null;
    if (shown === null) this.fault("a PDF was handed out, and the sheet shows none");
    else if (shown.words.includes("a newer version")) return;
    // The older planner's own writes leave the version's number as it was: of those no page can know.
    else if (this.session.steps.some((step) => "act" in step && step.act.type === "older-route-writes" && !step.act.movesRevision)) return;
    else if (placesIn(this.plan?.store.read("room") ?? null) !== placesOf(version.document)) this.fault(`the PDF is of version ${String(revision)}, and that is not the room that they see`);
  }

  private fault(what: string): void {
    this.session.faults = [...this.session.faults, `${this.name}: ${what}`];
  }

  /** Whose token goes, that an address and a header carry ids and nothing else, and that a save goes only once this device holds its id and the page has said where the work is. */
  private check(asked: Asked): void {
    const fault = (what: string): void => { this.fault(what); };
    if (asked.what === "new-open") return;
    // What they sent they have had before them, also where the page only asks, as it opens, what became of it.
    if (asked.what === "save") this.session.met = withMet(this.session.met, { device: this.device, person: this.person, planId: asked.ref }, [asked.saveId, holding((asked.body as PlanSaveRequest).document), holdingWordless((asked.body as PlanSaveRequest).document)]);
    // The one save of a page that has not opened yet asks what became of an earlier one, and can only be refused.
    if (asked.what === "save" && this.status !== null) {
      const { record } = heldHere(this.session.deviceOf(this), this.memory.memory, this.person, VENUE.id, asked.ref);
      // One whose revision has been taken, or written over in place, or that was made before words were last taken out, can only be refused.
      const { removals, expectedRevision, baseDigest, withheld } = asked.body as PlanSaveRequest;
      // In a browser with no locks another tab may have asked after a save that is on its way to be sent again, and have let go of its id (README).
      const letGoByAnother = this.session.options.locks === false && this.wentHeld.has(asked.saveId) && this.session.tabs.some((other) => other !== this && other.device === this.device);
      if (record?.includes(asked.saveId) === true) this.wentHeld.add(asked.saveId);
      const plan = this.session.server.plans[asked.ref];
      if (plan !== undefined && removals === plan.removals && expectedRevision === currentOf(plan).revision && baseDigest === digestFor(currentOf(plan).document, withheld) && record?.includes(asked.saveId) !== true && !letGoByAnother) fault("a save went, and this device does not hold its id");
      // One whose id the device itself holds is asked again: a device that takes nothing more from that very moment on is spoken of in the same breath.
      const isKeptThere = heldHere(this.session.deviceOf(this), null, this.person, VENUE.id, asked.ref).record?.includes(asked.saveId) === true;
      if (this.memory.memory !== null && !isKeptThere && this.status.keptOn !== "tab") fault("a save went before the page had said that only this tab has the work");
      // One that has just woken may not have heard yet that it lost the lock: the platform keeps those two apart.
      if (this.session.options.locks !== false && this.status.keptOn === "device" && (this.line?.has !== true || this.line.left)) fault("a save went from a tab that another one sends for");
    }
    // The key is what makes it one send however often it is asked for, so this device has it, or the tab where only that keeps anything.
    if (asked.what === "send") {
      const { record } = heldHere(this.session.deviceOf(this), this.memory.memory, this.person, VENUE.id, asked.ref);
      // With no lock to give, two tabs have one place for their keys: another's may stand there, or that tab has read the plan meanwhile and says what became of it.
      if (record?.includes(asked.key) !== true && this.session.options.locks !== false) fault("a plan was sent, and this device does not hold the key it went under");
      this.session.sends = leaves(this.session.sends, asked, { page: this.page_, person: this.person, who: this.sendsFor, at: this.session.wall, isBehind: false });
      if (this.session.options.locks !== false && this.status?.keptOn === "device" && (this.line?.has !== true || this.line.left)) fault("a plan was sent from a tab that another one sends for");
    }
    // A computer is used by others too: no plan goes into anybody's account by itself.
    if (asked.what === "claim") {
      const by = `${this.name}, ${String(this.life)}`;
      const wish = wishOf(this.session.wishes, { device: this.device, person: this.person === NOBODY ? null : this.person, planId: asked.ref, at: this.session.wall, by });
      if (wish === undefined) fault("a plan was to be put in an account, and nobody had asked for that");
      else this.session.wishes = askedFor(this.session.wishes, wish, by);
      if (this.session.options.locks !== false && this.status?.keptOn === "device" && (this.line?.has !== true || this.line.left)) fault("a plan was put in an account by a tab that another one sends for");
    }
    if (asked.auth.token !== null && asked.auth.token !== tokenOf(this.person)) fault("a request carried another person's token");
    if (asked.what === "enquire") this.session.enquiries = enquiryLeaves(this.session.enquiries, asked, { tab: this.name, at: this.session.wall, life: this.life });
    else if (asked.auth.token === null && this.person !== NOBODY) fault("a person's plan was asked for as a stranger's");
    const secret = secretWrong(asked, this.session.deviceOf(this));
    if (secret !== null) fault(secret);
    const outside = asked.what === "make" ? asked.body.id : `${asked.ref}${asked.what === "save" ? asked.saveId : asked.what === "send" || asked.what === "enquire" ? asked.key : ""}`;
    if (!/^[0-9a-z-]+$/u.test(outside)) fault("an address or a header carried more than ids");
  }
}

export const VENUE_ID = VENUE.id;
