import type { LinksRequest, NetworkAnswer, Ports, RequestAuth, SignInState, StudioIssue, TokenAnswer } from "../../ports/index.js";
import { ACTION_IDS, type ActionId, type Diary, type History, type Issue, type Outcome, type OutcomeCode, type OutcomeKind, type Plan, type PlanPages, type Sending, type Sharing, type Status } from "../../ports/studio-surface.js";
import type { DeviceRecords, PlanAbout } from "../records/types.js";
import { BRIDGE_KEYS, NOBODY, type Scope } from "../records/scope.js";
import { toStudio } from "../to-studio.js";
import { isRecord, type Heard } from "./answers.js";
import { forgotten as diaryForgotten, NO_DIARY, onDiary, type DiaryAsk, type DiaryEvent, type DiaryState } from "./diary.js";
import { pagesOf } from "./details.js";
import { diaryOf, isToldOfIt } from "./diary-words.js";
import { forgotten, lookBack, NOT_LOOKING_BACK, type HistoryAsk, type HistoryEvent, type HistoryState } from "./history.js";
import { canTakeThePlaceOf, historyOf, isListOld } from "./history-sheet.js";
import { newRecord } from "./loaded.js";
import { asksOfWords, goesWithTheTab, isChoosing, isClosed, isOwed, isUnderWay } from "./phase.js";
import { authOf, bringAlong, cleanCopy, cleanedAside, heard, onRecords, secretFor, sentAside, sentForNobody, type Told } from "./perform.js";
import { sendingOf } from "./send-form.js";
import { isAtPaper, NO_PAPER, onPaper, type PaperAsk, type PaperEvent, type PaperState } from "./paper.js";
import { knownOf, mayShare, sharingOf } from "./share-sheet.js";
import { holdsAnAddress, isRefused, NOT_SHARING, share, type ShareAsk, type ShareEvent, type ShareState } from "./sharing.js";
import type { BridgeEffect, BridgeState, BroughtBack } from "./state.js";
import { actionsFor, actionsWithoutPlan, statusOf } from "./status.js";
import { factsFrom, factsOf, opened, pressFrom, step } from "./step.js";
import { mayLookBack } from "./phase.js";
import { roomOf } from "./rooms.js";
import { signsHere, wouldChange } from "./signs.js";
import { TIMING } from "./timing.js";
import { NO_PLAN_HERE, outcomeWords } from "./words.js";

// ---------------------------------------------------------------------------
// The machine in a page: each effect is run, and what comes back is the next
// event. This is the only code of the core that waits for anything.
// ---------------------------------------------------------------------------

type Send = Extract<BridgeEffect, { readonly type: "send" }>;

/** From the page before this one: its person had signed out, or they pressed "Open without signing in". */
const AS_NOBODY = `${BRIDGE_KEYS}as-nobody`;
type AsNobody = "signed-out" | "without-sign-in";
/** From the page before this one: they had brought an earlier version back in it. */
const BROUGHT_BACK = `${BRIDGE_KEYS}brought-back`;
/** And this: they had asked for the plan to be put in an account, and went to sign in. */
const TO_ACCOUNT = `${BRIDGE_KEYS}to-account`;
const nameOf = (state: SignInState, person: string): string | null => (state.kind === "signed-in" && state.personId === person ? state.name ?? null : null);

export interface Bridge {
  open(request: { readonly ref: string; readonly page: "3d" | "2d" }): Promise<Outcome>;
}

/** A plan's id in lower case, or its code. Anything else is no plan's, and the platform is not asked. */
const REFERENCE = /^(?:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|[0-9a-z]{6})$/u;

const NOT_FOUND: Outcome = {
  kind: "not-found", code: "not-found", ...NO_PLAN_HERE, actions: [], issues: [], plan: null, act: () => Promise.resolve(),
};

export function createBridge(ports: Ports, records: DeviceRecords, options: { readonly bridgeVersion: string }): Bridge {
  return { open: ({ ref }) => (REFERENCE.test(ref) ? new Page(ports, records, options.bridgeVersion).open(ref) : Promise.resolve(NOT_FOUND)) };
}

/** What is asked, as the request has it. */
const asLinks = ({ what, link, make }: ShareAsk): LinksRequest =>
  what === "make" && make !== null ? { what, body: make } : what === "stop" && link !== null ? { what, link } : { what: "read" };

class Page {
  private state: BridgeState | null = null;
  private status: Status | null = null;
  private store: ReturnType<DeviceRecords["openStore"]> | null = null;
  private issues: readonly Issue[] = [];
  private said = "";
  /** The last question of another tab's that this one has answered. What stands on the device already is no news to anybody. */
  private askedBy = "";
  /** Opened without signing in, as they asked. The library may go on naming the person whose sign-in the platform did not take: that is no news. */
  private withoutSignIn: { readonly person: string | null } | null = null;
  private sending: Sending | null = null;
  private readonly listeners = new Set<(status: Status) => void>();
  private readonly sendingListeners = new Set<(sending: Sending) => void>();
  /** The links of this plan, beside the plan's own state: neither waits for the other. */
  private share: ShareState = NOT_SHARING;
  /** The plan on paper, in the same sheet. */
  private paper: PaperState = NO_PAPER;
  private sharing: Sharing | null = null;
  private readonly sharingListeners = new Set<(sharing: Sharing) => void>();
  /** The plan's earlier versions, in the same way. */
  private lookedBack: HistoryState = NOT_LOOKING_BACK;
  private history: History | null = null;
  /** The newest version that the list of earlier ones was read again for. */
  private listReadFor: string | null = null;
  private countedFor: number | null = null;
  private readonly historyListeners = new Set<(history: History) => void>();
  /** What the venue's diary has of the plan's event. Nobody waits for it. */
  private diaryKnown: DiaryState = NO_DIARY;
  private diaryIsTold = false;
  private diary: Diary | null = null;
  /** What it was last worked out from: the page has its turn far more often than one of these changes. */
  private diaryFrom: { readonly known: DiaryState["known"]; readonly copy: BridgeState["copy"] } = { known: null, copy: null };
  private readonly diaryListeners = new Set<(diary: Diary | null) => void>();
  private pages: PlanPages | null = null;
  private readonly pagesListeners = new Set<(pages: PlanPages | null) => void>();
  private readonly restarts = new Set<() => void>();
  /** What has been said to this page while it was at something. */
  private readonly waiting: (() => void)[] = [];
  private atSomething = false;
  /** Since when it is on the way to the sign-in, for a plan to be put in an account: a reload would be the way back. */
  private goes: number | null = null;
  /** Since when such a press lies in the tab for whoever the library is to name: it has not said yet who is here. */
  private lies: number | null = null;
  private outcome: (outcome: Outcome) => void = () => undefined;
  private release: () => void = () => undefined;

  constructor(private readonly ports: Ports, private readonly records: DeviceRecords, private readonly version: string) {}

  async open(ref: string): Promise<Outcome> {
    const { page, lock, clock, signIn, studio } = this.ports;
    const asked = this.opensAsNobody();
    if (asked !== "without-sign-in") await this.librarySaid();
    // From here to the listening below nothing is waited for: whatever the library says next is heard.
    const person = this.whoIsHere(asked);
    const answer = new Promise<Outcome>((resolve) => {
      this.outcome = resolve;
    });
    clock.onTimer((id) => {
      if (id === "share") this.shares({ type: "waited" });
      else if (id === "paper") this.papers({ type: "waited" });
      else if (id === "history") this.looksBack({ type: "waited" });
      else if (id === "diary") { if (this.diaryKnown.waits || page.visible()) this.looksInTheDiary({ type: "waited" }); }
      else {
        // Still here long after: the sign-in has not come.
        if ([this.goes, this.lies].some((since) => since !== null && clock.monotonicNow() - since >= TIMING.stateEveryMs)) this.givesUpTheAccount();
        this.happened({ type: "timer", id });
        if (id === "state") this.readsForItself();
      }
    });
    signIn.onChange((state) => {
      if (this.isKnown(state)) return;
      this.remember(state);
      this.happened({ type: "sign-in", state });
      if (state.kind === "signed-in") this.papers({ type: "over", why: "signed-out" });
    });
    for (const what of ["visible", "hidden", "online", "offline", "restored"] as const) page.on(what, () => {
      // Studio's screen first: what other tabs wrote while this page slept may not have been said to it.
      if (what === "restored") this.givesUpTheAccount();
      if (what === "visible" || what === "restored") {
        this.store?.catchUp();
        // Nor that the connection went, or came back.
        if (this.state !== null && page.online() !== this.state.online) this.happened({ type: "page", what: page.online() ? "online" : "offline" });
      }
      this.happened({ type: "page", what });
      if (what === "visible" || what === "restored" || what === "online") {
        this.shares({ type: "looked-again" });
        this.looksBack({ type: "looked-again" });
        if (page.visible()) this.looksInTheDiary({ type: "looked", at: clock.monotonicNow() });
      }
    });
    const first = opened({
      ref, person, broughtBack: this.wasBroughtBack(), takes: this.takes(person), called: nameOf(signIn.state(), person), known: this.records.known(ref), online: page.online(), visible: page.visible(), locks: lock.available,
      client: { bridge: this.version, studio: studio.version },
    }, this.now());
    this.state = first.state;
    this.inTurn(() => { this.run(first.effects); });
    return answer;
  }

  /** Until the library has said who is here, or has had as long as a request. */
  private async librarySaid(): Promise<void> {
    const { clock, signIn } = this.ports;
    if (signIn.state().kind !== "loading") return;
    await new Promise<void>((resolve) => {
      const stopTimer = clock.onTimer((id) => { if (id === "sign-in") finish(); });
      const stopListening = signIn.onChange((state) => { if (state.kind !== "loading") finish(); });
      const finish = (): void => {
        stopTimer();
        stopListening();
        clock.clearTimer("sign-in");
        resolve();
      };
      clock.setTimer("sign-in", TIMING.requestLimitMs);
    });
  }

  /**
   * The person this page is for: whoever the library names, also when the page before this one was left because they had
   * signed out, for they may be back. A library that is loading or failing has not said that they are signed out (3.1,
   * 3.5): then it is the last person it named here, unless that page has just been left because they went.
   */
  private whoIsHere(asked: AsNobody | null): string {
    const now = this.ports.signIn.state();
    if (asked === "without-sign-in") {
      if (now.kind !== "signed-out") this.withoutSignIn = { person: now.kind === "signed-in" ? now.personId : null };
      return NOBODY;
    }
    this.remember(now);
    if (now.kind === "signed-in") return now.personId;
    return (now.kind === "signed-out" || asked === "signed-out" ? null : this.records.lastPerson()) ?? NOBODY;
  }

  /** A browser that gives this page no storage was told nothing by the page before it, and opens the plan all the same. */
  private opensAsNobody(): AsNobody | null {
    const { device } = this.ports;
    let told: AsNobody | null = null;
    try {
      const text = device.get("tab", AS_NOBODY);
      told = text === null ? null : text === "without-sign-in" ? text : "signed-out";
      if (text !== null) device.remove("tab", AS_NOBODY);
    } catch {
      // What was read stands.
    }
    return told;
  }

  /** Said once. A page that the tab's storage tells nothing opens all the same, and calls the plan's newer version that. */
  private wasBroughtBack(): BroughtBack | null {
    const said = this.leftFor(BROUGHT_BACK);
    return said !== null && typeof said["plan"] === "string" && typeof said["revision"] === "number" && typeof said["from"] === "string" && !Number.isNaN(Date.parse(said["from"])) ? { plan: said["plan"], revision: said["revision"], from: said["from"] } : null;
  }

  /**
   * The plan they asked to have put in an account, ahead of the sign-in that this page comes after. Not where nobody
   * signed in, or somebody else than was to, and not long after; and where nobody was named, not in a tab that nobody
   * looks at: whoever signed in did so in another one, and did not press here. It stays in the tab until the press has
   * been carried out or is over, for "Try again" and for a page that is loaded again: from here on for this person alone.
   */
  private takes(person: string): string | null {
    const { signIn, clock, page } = this.ports;
    const said = this.leftFor(TO_ACCOUNT);
    if (said === null || typeof said["plan"] !== "string" || typeof said["at"] !== "number" || clock.wallNow() - said["at"] >= TIMING.signInMs) return null;
    const { kind } = signIn.state();
    if (person === NOBODY) {
      if (this.withoutSignIn !== null || kind === "signed-out") return null;
      // The library is late. Once it names somebody this page is loaded again, and that one goes by the press.
      this.leaves(TO_ACCOUNT, said);
      this.lies = clock.monotonicNow();
      return null;
    }
    if (said["for"] !== person && (said["for"] !== null || !page.visible())) return null;
    this.leaves(TO_ACCOUNT, { ...said, for: person });
    return said["plan"];
  }

  /** They are at this page and not at the sign-in: that press is over, and is not there for whoever signs in next. */
  private givesUpTheAccount(): void {
    this.goes = null;
    this.lies = null;
    this.leftFor(TO_ACCOUNT);
  }

  /**
   * To the sign-in, for a plan to be put in the account of whoever signs in. Not where somebody has done so meanwhile, in
   * another tab: the sign-in would send them straight back, and the plan would be in an account that nobody has seen
   * named. Then this page opens again as theirs, and asks. Where it cannot be told who is here, the page after it asks too.
   */
  private goesToSignIn(takes: NonNullable<Extract<BridgeEffect, { readonly type: "go" }>["takes"]>): boolean {
    const { signIn, clock } = this.ports;
    const here = signIn.here();
    if (takes.for === null && here === "since") return false;
    if (takes.for !== null || here === "nobody" || (signIn.state().kind === "signed-out" && this.withoutSignIn === null)) this.leaves(TO_ACCOUNT, { ...takes, at: clock.wallNow() });
    this.goes = clock.monotonicNow();
    return true;
  }

  /** What the page before this one has left in the tab for it: read once, by the very next page. */
  private leftFor(key: string): Readonly<Record<string, unknown>> | null {
    const { device } = this.ports;
    try {
      const text = device.get("tab", key);
      if (text === null) return null;
      device.remove("tab", key);
      const said: unknown = JSON.parse(text);
      return isRecord(said) ? said : null;
    } catch {
      return null;
    }
  }

  private leaves(key: string, what: unknown): void {
    try {
      this.ports.device.set("tab", key, JSON.stringify(what));
    } catch {
      // The next page opens as it always does: it says that a newer version is open, or offers the account again.
    }
  }

  /** Where it cannot be written down, the next page asks who is here once more. */
  private nextOpensAsNobody(as: AsNobody): void {
    try {
      this.ports.device.set("tab", AS_NOBODY, as);
    } catch {
      // The page is left as they asked, and no worse.
    }
  }

  /** Somebody else, or somebody who signs in after the library has said that nobody is, is news again. */
  private isKnown(state: SignInState): boolean {
    if (this.withoutSignIn === null || (state.kind !== "signed-in" && state.kind !== "signed-out")) return false;
    const { person } = this.withoutSignIn;
    const known = state.kind === "signed-in" && (person === null || person === state.personId);
    this.withoutSignIn = known ? { person: state.personId } : null;
    return known;
  }

  private remember(state: SignInState): void {
    if (state.kind === "signed-in") this.records.rememberPerson(state.personId);
    else if (state.kind === "signed-out") this.records.rememberPerson(null);
  }

  private now(): string {
    return new Date(this.ports.clock.wallNow()).toISOString();
  }

  /**
   * One thing at a time. Studio may say something while it is being told something, and what this page has yet to write
   * down is older than what it would hear then: written after it, it would stand in place of the newer record.
   */
  private inTurn(does: () => void): void {
    this.waiting.push(does);
    if (this.atSomething) return;
    this.atSomething = true;
    try {
      for (let next = this.waiting.shift(); next !== undefined; next = this.waiting.shift()) next();
    } finally {
      this.atSomething = false;
    }
  }

  /** Something from outside. */
  private happened(event: Told): void {
    this.inTurn(() => { this.hear(event); });
  }

  /** And then, if a reload is waiting, whether Studio is at rest. */
  private hear(event: Told): void {
    this.take(event);
    this.reloadsAtRest();
  }

  /** Only when Studio says so: one that cannot say may be in the middle of something. And never while a link's address or a PDF stands on the page, for it is nowhere else, or while they look through the plan's earlier versions. */
  private reloadsAtRest(): void {
    if (this.state !== null && this.state.reload !== null && this.goes === null && !holdsAnAddress(this.share) && !isAtPaper(this.paper) && !this.lookedBack.isOpen && this.isAtRest()) this.take({ type: "idle" });
  }

  private isAtRest(): boolean {
    let atRest = false;
    toStudio(() => { atRest = this.ports.studio.busy?.() === false; });
    return atRest;
  }

  private take(event: Told): void {
    if (this.state === null || this.state.ended) return;
    const { state, effects } = step(this.state, { ...event, at: this.now() });
    // Carried out, or over. On the way to the sign-in it is left there anew.
    if (this.state.takes !== null && state.takes === null) this.leftFor(TO_ACCOUNT);
    this.state = state;
    // What the person is told goes first: "kept in this tab" is on screen before a save leaves that no device remembers.
    this.show();
    this.run(effects);
  }

  /** One effect at a time, and whatever it leads to at once is finished before the next. */
  private run(effects: readonly BridgeEffect[]): void {
    for (const effect of effects) {
      const told = onRecords(this.records, effect, () => this.ports.newId(), this.ports);
      if (told?.type === "looked" && !told.shown.ok) this.cannotShow(told.shown.issues);
      if (told !== null) this.take(told);
      else this.perform(effect);
    }
  }

  private perform(effect: BridgeEffect): void {
    const { clock, page, lock } = this.ports;
    switch (effect.type) {
      case "send":
        void this.send(effect);
        return;
      case "timer":
        if (effect.afterMs === null) clock.clearTimer(effect.id);
        else clock.setTimer(effect.id, effect.afterMs);
        return;
      case "hold":
        this.release();
        this.release = lock.hold(`${BRIDGE_KEYS}${effect.scope.id}`, (has) => { this.happened({ type: "sender", has }); }, effect.take);
        return;
      case "release":
        this.release();
        return;
      case "set-aside": {
        const { version } = effect;
        void this.records.setAside(effect.scope, effect.note, version === "copy" ? { kind: "copy" }
          : { kind: "server", document: version.document, record: newRecord(version.about, version.base) })
          .then((kept) => { this.happened({ type: "set-aside", id: effect.note.id, mark: kept?.mark ?? null }); });
        return;
      }
      case "find-aside":
        void this.records.versionsAside(effect.scope).then((versions) => {
          this.happened({ type: "found-aside", record: versions.find((version) => version.id === effect.id)?.record ?? null });
        });
        return;
      case "forget-aside":
        void this.records.forgetAside(effect.scope, effect.id);
        return;
      case "drop":
        this.records.drop(effect.scope);
        return;
      case "bring-along":
        void bringAlong(this.records, effect).then((told) => { this.happened(told); });
        return;
      case "sent-for-nobody":
        void this.sentForNobody(effect);
        return;
      case "clean":
        void this.clean(effect);
        return;
      case "clean-aside":
        void this.cleanAside(effect);
        return;
      case "start":
        this.start(effect.kind, effect.code);
        return;
      case "remember":
        this.records.remember(effect.plan);
        return;
      case "reload":
        if (effect.as === "nobody") this.nextOpensAsNobody("signed-out");
        else if (effect.as === "without-sign-in" || this.withoutSignIn !== null) this.nextOpensAsNobody("without-sign-in");
        this.leave();
        page.reload();
        return;
      case "go":
        this.leave();
        if (effect.takes === undefined || this.goesToSignIn(effect.takes)) page.go(effect.to);
        else page.reload();
        return;
      case "ask-sender":
        if (this.state !== null && this.state.scope !== null) this.records.say(this.state.scope, "asked", JSON.stringify({ id: this.ports.newId(), action: effect.action, about: effect.about }));
        return;
      case "pass-on":
        if (this.state !== null && this.state.scope !== null) this.records.say(this.state.scope, "asked", JSON.stringify({ id: this.ports.newId(), action: "send", press: effect.press }));
        return;
      case "keep-storage":
        page.askToKeepStorage();
        return;
      default:
    }
  }

  private async sentForNobody(effect: Extract<BridgeEffect, { readonly type: "sent-for-nobody" }>): Promise<void> {
    const from = sentForNobody(this.records, effect);
    for (const { id, record } of sentAside(await this.records.versionsAside(from), effect)) await this.records.rewriteAside(from, id, [], record);
  }

  private async clean(effect: Extract<BridgeEffect, { readonly type: "clean" }>): Promise<void> {
    await this.cleanAside(effect);
    this.happened(cleanCopy(this.records, effect));
  }

  private async cleanAside(effect: Extract<BridgeEffect, { readonly type: "clean" | "clean-aside" }>): Promise<void> {
    const versions = await this.records.versionsAside(effect.scope);
    for (const { id, edits, record } of cleanedAside(versions, this.records.look(effect.scope), effect)) await this.records.rewriteAside(effect.scope, id, edits, record);
  }

  private async send(effect: Send): Promise<void> {
    const { network, claims, studio, signIn, clock } = this.ports;
    const person = this.state?.person ?? NOBODY;
    const begun = clock.monotonicNow();
    const asksForPlan = effect.what !== "new-open";
    const token: TokenAnswer = asksForPlan && person !== NOBODY ? await signIn.token(effect.fresh) : { kind: "none" };
    // Given up while the token was on its way: another tab sends now.
    if (this.state?.flight?.request !== effect.request && this.state?.side?.request !== effect.request) return;
    const auth = asksForPlan ? authOf(person, signIn.state(), token, secretFor(claims, person, effect)) : { token: null, claimSecret: null };
    const answer: Heard = "kind" in auth ? auth : await this.ask(network, effect, auth, TIMING.requestLimitMs - (clock.monotonicNow() - begun));
    const { told, issues, sentence } = heard({ records: this.records, studio, claims }, effect, auth, answer);
    if (issues.length > 0) this.cannotShow(issues);
    if (sentence !== null) this.said = sentence;
    this.happened(told);
  }

  private cannotShow(issues: readonly StudioIssue[]): void {
    this.issues = issues.map((issue) => ({ ...issue, memberOf: null, source: "studio", field: null }));
  }

  /** Each request has ten seconds, and what the wait for a token took of them is gone (3.1). */
  private ask(network: Ports["network"], effect: Send, auth: RequestAuth, leftMs: number): Promise<Heard> {
    const { ref, save, make, send } = effect;
    switch (effect.what) {
      case "state": return network.state(ref, auth, leftMs);
      case "new-open": return network.newOpen();
      case "withdraw": return network.withdraw(ref, auth, leftMs);
      case "claim": return network.claim(ref, auth, leftMs);
      case "save": return save === null ? network.load(ref, auth, leftMs) : network.save(ref, save.saveId, save.body, auth, leftMs);
      case "make": return make === null ? network.load(ref, auth, leftMs) : network.make(make, auth, leftMs);
      case "send": return send === null ? network.load(ref, auth, leftMs) : network.send(ref, send.key, send.body, auth, leftMs);
      case "load":
      case "note": return network.load(ref, auth, leftMs);
    }
  }

  private show(): void {
    const { state } = this;
    if (state === null || !state.started) return;
    // A send that this page has under way ends with it, and nobody would be told here how.
    const isSending = isUnderWay(state.send) && (state.sender !== "waiting" || state.send.step === "passing-on");
    this.ports.page.askBeforeLeaving((goesWithTheTab(state) || isSending) && !state.ended);
    if (state.sender === "held" && state.scope !== null) {
      const facts = JSON.stringify({ to: this.askedBy, ...factsOf(state) });
      if (this.records.said(state.scope, "told") !== facts) this.records.say(state.scope, "told", facts);
    }
    const wallNow = this.ports.clock.wallNow();
    const [status, sending] = [statusOf(state, wallNow), sendingOf(state, wallNow)];
    if (JSON.stringify(status) !== JSON.stringify(this.status)) {
      this.status = status;
      for (const listener of [...this.listeners]) toStudio(() => { listener(status); });
    }
    if (JSON.stringify(sending) !== JSON.stringify(this.sending)) {
      this.sending = sending;
      for (const listener of [...this.sendingListeners]) toStudio(() => { listener(sending); });
    }
    this.showSharing(state, wallNow);
    this.showHistory(state, wallNow);
    this.showDiary(state);
    const pages = pagesOf(state, this.ports.page);
    if (JSON.stringify(pages) !== JSON.stringify(this.pages)) {
      this.pages = pages;
      for (const listener of [...this.pagesListeners]) toStudio(() => { listener(pages); });
    }
  }

  private showDiary(state: BridgeState): void {
    // As for the links and the earlier versions: whoever sits here now, or is not given the plan any more, is told nothing of its event.
    const isTold = isToldOfIt(state), isNew = isTold && !this.diaryIsTold;
    this.diaryIsTold = isTold;
    if (!isTold) this.diaryKnown = diaryForgotten(this.diaryKnown);
    const { page } = this.ports, { known } = this.diaryKnown, { copy } = state, from = this.diaryFrom;
    this.diaryFrom = { known, copy };
    const isSame = known === from.known && copy === from.copy;
    const diary = known === null ? null : isSame ? this.diary : diaryOf(known, copy?.brief ?? null, copy?.counts ?? {}, state.record?.about ?? null, (planId, opensHere) => page.planAddress(planId, opensHere));
    if (JSON.stringify(diary) !== JSON.stringify(this.diary)) {
      this.diary = diary;
      for (const listener of [...this.diaryListeners]) toStudio(() => { listener(diary); });
    }
    if (isNew && page.visible()) this.looksInTheDiary({ type: "looked", at: this.ports.clock.monotonicNow() });
  }

  /** What happens to what is known of the venue's diary. */
  private looksInTheDiary(event: DiaryEvent): void {
    this.inTurn(() => {
      const { state } = this;
      if (state === null || !isToldOfIt(state)) return;
      const told = onDiary(this.diaryKnown, event);
      this.diaryKnown = told.state;
      this.showDiary(state);
      for (const effect of told.effects) {
        if (effect.type === "ask") void this.askOfDiary(effect.ask);
        else this.ports.clock.setTimer("diary", effect.afterMs);
      }
    });
  }

  private async askOfDiary(ask: DiaryAsk): Promise<void> {
    const { network, clock } = this.ports;
    const answer = await this.asked(ask.fresh, () => this.diaryKnown.ask?.request === ask.request, (planId, auth, leftMs) => network.around(planId, auth, leftMs));
    if (answer !== null) this.looksInTheDiary({ type: "answered", request: ask.request, at: clock.monotonicNow(), answer });
  }

  private showHistory(state: BridgeState, wallNow: number): void {
    // As for the links: whoever is not given the plan any more is shown nothing of what it held.
    const may = mayLookBack(state), { trouble, isOpen } = this.lookedBack;
    if (!may) this.lookedBack = { ...forgotten(this.lookedBack), isStale: isOpen, trouble: trouble?.why === "not-theirs" ? trouble : null };
    const history = historyOf(state, this.lookedBack, wallNow);
    if (JSON.stringify(history) !== JSON.stringify(this.history)) {
      this.history = history;
      for (const listener of [...this.historyListeners]) toStudio(() => { listener(history); });
    }
    const { ask, isStale, version } = this.lookedBack;
    if (!may || !isOpen || ask !== null) return;
    // For each newer version that this page has or hears of the list is read again, once: it says which of them all is the plan now.
    const newer = isListOld(state, this.lookedBack) ? `${String(state.record?.base?.revision)} ${String(state.reload)}` : null;
    if (newer === null ? isStale && trouble === null : newer !== this.listReadFor) {
      this.listReadFor = newer;
      this.looksBack({ type: "moved" });
      return;
    }
    if (newer !== null) return;
    // Notes that were written since the version was read would go without a word: they are counted again, once for each version it could take the place of.
    const over = canTakeThePlaceOf(state);
    if (version !== null && over !== null && version.over < over && trouble === null && this.countedFor !== over) {
      this.countedFor = over;
      this.looksBack({ type: "count-again" });
    }
  }

  /** A tab that does not send hears of a newer version only once the one that sends has opened it, and that one waits while somebody is at work there. So its open sheet reads the list itself, once a minute. */
  private readsForItself(): void {
    if (this.state?.sender === "waiting" && this.state.visible && this.lookedBack.trouble === null) this.looksBack({ type: "moved" });
  }

  /** What happens to the earlier versions. */
  private looksBack(event: HistoryEvent): void {
    this.inTurn(() => {
      const { state } = this;
      if (state === null || !state.started || state.ended) return;
      const told = lookBack(this.lookedBack, event), wasBringing = this.lookedBack.ask?.what === "bring-back";
      this.lookedBack = told.state;
      // With the sheet shut, what became of their press is said at the plan's line.
      const { isOpen, ask, trouble, unsure, list, version } = told.state;
      if (event.type === "opened") this.hear({ type: "not-brought-back", known: null });
      else if (wasBringing && !isOpen && ask === null && trouble !== null) this.hear({ type: "not-brought-back", known: trouble.why !== "no-answer" && unsure === null });
      this.showHistory(state, this.ports.clock.wallNow());
      for (const effect of told.effects) {
        if (effect.type === "ask") void this.askOfHistory(effect.ask);
        else if (effect.type === "wait") this.ports.clock.setTimer("history", effect.afterMs);
        else if (effect.type === "check-plan") this.hear({ type: "timer", id: "state" });
        else this.opensOn({ plan: state.record?.about.id ?? "", revision: effect.revision, from: effect.from });
      }
      // The platform has a newer version than this page knew of: the plan's own machine finds out about it now, and not within the minute.
      const { record } = state;
      const isNews = record !== null && record.sending === null && Math.max(list?.current ?? 0, version?.over ?? 0) > (record.base?.revision ?? 0);
      if (event.type === "answered" && ask === null && isNews) this.hear({ type: "timer", id: "state" });
      if (event.type === "shut") this.reloadsAtRest();
    });
  }

  /** The room they brought back is the plan now. This page is left for one that opens on it; where it cannot be, the plan's line says what there is to do. */
  private opensOn(broughtBack: BroughtBack): void {
    this.leaves(BROUGHT_BACK, broughtBack);
    // On the open sheet they wait for it. With the sheet shut they may be at something else.
    this.hear({ type: "brought-back", atRest: this.lookedBack.isOpen || this.isAtRest() });
    if (this.state?.ended !== false) return;
    this.lookedBack = { ...NOT_LOOKING_BACK, requests: this.lookedBack.requests };
    this.showHistory(this.state, this.ports.clock.wallNow());
  }

  private sharingNow(state: BridgeState, wallNow: number): Sharing {
    const { page } = this.ports;
    return sharingOf(state, this.share, this.paper, { addressOf: (token) => page.viewAddress(token), canSend: (file) => page.canSendFile(file) }, wallNow);
  }

  private showSharing(state: BridgeState, wallNow: number): void {
    // Whoever sits here now, or is not given the plan any more, has none of its links. The page forgets their addresses too.
    // A sheet that stays open is read afresh for whoever may share the plan again.
    const may = mayShare(state);
    if (!may) {
      this.share = { ...NOT_SHARING, isOpen: this.share.isOpen, isStale: this.share.isOpen, requests: this.share.requests };
      this.paper = { ...NO_PAPER, requests: this.paper.requests };
    }
    // Not kept for a press, nor waited for: this page is to load itself again.
    if (state.reload === "removed" && this.paper.file !== null && this.paper.file.knows !== knownOf(state)) this.paper = onPaper(this.paper, { type: "overtaken" }).state;
    const sharing = this.sharingNow(state, wallNow);
    if (JSON.stringify(sharing) !== JSON.stringify(this.sharing)) {
      this.sharing = sharing;
      for (const listener of [...this.sharingListeners]) toStudio(() => { listener(sharing); });
    }
    if (may && this.share.isOpen && this.share.isStale && this.share.ask === null) this.shares({ type: "looked-again" });
    if (this.paper.waitsFor === "the-save" && !isOwed(state)) this.papers({ type: "saved" });
  }

  /** What happens to the plan on paper. */
  private papers(event: PaperEvent): void {
    this.inTurn(() => {
      const { state } = this;
      if (state === null || !state.started || state.ended) return;
      const told = onPaper(this.paper, event);
      this.paper = told.state;
      this.showSharing(state, this.ports.clock.wallNow());
      for (const effect of told.effects) {
        if (effect.type === "ask") void this.askOfPaper(effect.ask);
        else if (effect.type === "wait") this.ports.clock.setTimer("paper", effect.afterMs);
        else this.hear({ type: "timer", id: "state" });
      }
    });
  }

  private async askOfPaper(ask: PaperAsk): Promise<void> {
    const { network } = this.ports;
    const knows = this.state === null ? "" : knownOf(this.state);
    const answer = await this.asked(ask.fresh, () => this.paper.ask?.request === ask.request, (planId, auth, leftMs) => network.paper(planId, auth, leftMs));
    if (answer !== null) this.papers({ type: "answered", request: ask.request, answer, knows });
  }

  private makesPaper(): void {
    const { state } = this;
    if (state === null || !this.share.isOpen) return;
    this.papers({ type: "pressed", online: this.ports.page.online(), isSaved: !isOwed(state), canBeSaved: state.stopped === null && !isClosed(state) && !isChoosing(state) && !asksOfWords(state) });
  }

  /** The file as it stands in the sheet now, for a press beside it. What an earlier press came to is over with that. */
  private paperTaken(): PaperState["file"] {
    const { file } = this.paper;
    if (file === null || (this.sharing?.sheet?.paper?.file ?? null) === null) return null;
    this.papers({ type: "over", why: "not-sent" });
    return file;
  }

  private async sendsPaper(): Promise<void> {
    const file = this.paperTaken();
    if (file !== null && !await this.ports.page.sendsFile(file) && this.paper.file === file) this.papers({ type: "not-sent" });
  }

  /** What happens to the links. */
  private shares(event: ShareEvent): void {
    this.inTurn(() => {
      const { state } = this;
      if (state === null || !state.started || state.ended) return;
      const told = share(this.share, event);
      this.share = told.state;
      this.showSharing(state, this.ports.clock.wallNow());
      for (const effect of told.effects) {
        if (effect.type === "ask") void this.askOfLinks(effect.ask);
        else if (effect.type === "wait") this.ports.clock.setTimer("share", effect.afterMs);
        // As when its minute is over: the platform is asked how the plan stands with them.
        else this.hear({ type: "timer", id: "state" });
      }
      // It has waited for the address that was there.
      if (event.type === "shut") this.reloadsAtRest();
    });
  }

  private async askOfLinks(ask: ShareAsk): Promise<void> {
    const { network } = this.ports;
    const answer = await this.asked(ask.fresh, () => this.share.ask?.request === ask.request, (planId, auth, leftMs) => network.links(planId, asLinks(ask), auth, leftMs));
    if (answer !== null) this.shares({ type: "answered", request: ask.request, answer });
  }

  private async askOfHistory(ask: HistoryAsk): Promise<void> {
    const { network } = this.ports;
    const answer = await this.asked(ask.fresh, () => this.lookedBack.ask?.request === ask.request, (planId, auth, leftMs) => network.history(planId, ask.does, auth, leftMs));
    if (answer !== null) this.looksBack({ type: "answered", request: ask.request, answer });
  }

  /** Something asked beside the plan's own requests, in the name of whoever is here. Null when nobody waits for it any more. */
  private async asked(fresh: boolean, isWaitedFor: () => boolean, goes: (planId: string, auth: RequestAuth, leftMs: number) => Promise<NetworkAnswer>): Promise<Heard | null> {
    const { claims, signIn, clock } = this.ports;
    const { state } = this;
    const planId = state?.record?.about.id;
    if (state === null || planId === undefined) return null;
    const begun = clock.monotonicNow();
    const token: TokenAnswer = state.person === NOBODY ? { kind: "none" } : await signIn.token(fresh);
    // Somebody else's turn, or a page that is over: nothing is asked in the name of whoever was here.
    if (!isWaitedFor() || this.state?.ended !== false) return null;
    // The secret goes along as it does with the plan itself: one made here before they signed in is theirs by that alone.
    const auth = authOf(state.person, signIn.state(), token, claims.forPlan(planId));
    return "kind" in auth ? auth : goes(planId, auth, TIMING.requestLimitMs - (clock.monotonicNow() - begun));
  }

  /** A page that is over: Studio shows that it goes, and the store takes no more. One that the person may still keep open goes on as it is. */
  private leave(): void {
    if (this.state?.ended !== true) return;
    for (const restart of [...this.restarts]) toStudio(restart);
    this.store?.end();
  }

  /** `about` comes with a press made in another tab. */
  private press(id: string, about?: string | null): void {
    const action = ACTION_IDS.find((known) => known === id);
    if (action === undefined) return;
    const { ports } = this;
    this.happened({ type: "chosen", action, spareId: ports.newId(), ...(about === undefined ? {} : { about }) });
  }

  private start(kind: OutcomeKind, code: OutcomeCode): void {
    const { state } = this;
    if (state === null) return;
    const plan = state.started && state.scope !== null ? this.planFor(state, state.scope) : null;
    if (plan !== null) this.show();
    const actions = plan === null ? actionsFor(actionsWithoutPlan(kind, code), null) : [];
    this.outcome({
      kind, code, ...outcomeWords(kind, code, this.said === "" ? null : this.said, this.issues.length), actions, issues: this.issues, plan,
      act: (id) => {
        if (actions.some((action) => action.id === id)) this.act(id as ActionId, state);
        return Promise.resolve();
      },
    });
  }

  /** What a page that could not open its plan offers. `open` is called once for each page, so to try again is to load it again. */
  private act(id: ActionId, state: BridgeState): void {
    const { page } = this.ports;
    if (id === "sign-in") page.go({ kind: "sign-in" });
    else if (id === "go-home") page.go({ kind: "home" });
    else if (id === "open-earlier-planner") page.go({ kind: "earlier-planner", planId: state.scope?.layout ?? state.ref });
    else {
      if (id === "open-without-sign-in" || this.withoutSignIn !== null) this.nextOpensAsNobody("without-sign-in");
      page.reload();
    }
  }

  private planFor(state: BridgeState, scope: Scope): Plan | null {
    const { record } = state;
    if (record === null) return null;
    const { about, base } = record;
    const aboutNow = (): PlanAbout => this.state?.record?.about ?? about;
    const removalsNow = (): number => this.state?.record?.base?.removals ?? 0;
    const tableNumberingNow = (): PlanAbout["tableNumbering"] => (wouldChange(aboutNow(), this.state === null ? null : signsHere(this.state)) ? "differs" : about.tableNumbering);
    const heldIds = base?.heldIds ?? [];
    const token = base?.heldToken ?? "";
    this.store = this.records.openStore({
      scope, held: { token, ids: heldIds }, readOnly: () => this.state === null || this.state.readOnly !== null || asksOfWords(this.state) || this.state.ended,
      onCommit: (names) => { this.inTurn(() => { this.hear({ type: "committed", names, present: this.records.look(scope).names }); }); },
      onKeptOn: (keptOn) => { this.happened({ type: "kept-on", keptOn }); },
      onOtherTab: (names, cleared) => { this.happened({ type: "other-tab", names, cleared }); },
      onSaid: (what, text) => { this.heardTab(what, text); },
    });
    const held = new Set(heldIds);
    const { store, tab } = this.store;
    return {
      ref: state.ref,
      scope: { id: scope.id, person: scope.person === NOBODY ? "anonymous" : "account", venue: scope.venue, event: scope.event, layout: scope.layout, lockName: (name) => `${BRIDGE_KEYS}${scope.id}/${name}` },
      store, tab,
      get about() {
        const { id, code, name, format, guestCount } = aboutNow();
        return { id, code, name, format, guestCount, removals: removalsNow() };
      },
      reader: about.reader, withheld: base?.withheld ?? [],
      room: roomOf(about),
      limits: { pieces: about.limits.pieces },
      held: {
        token, has: (id) => held.has(id), count: (ids) => [...ids].filter((id) => held.has(id)).length, ids: () => heldIds,
        reason: (id) => (held.has(id) ? (base?.withheld.includes("notes") === true ? "withheld" : "unreadable") : null),
      },
      decisions: about.decisions,
      get olderTableNumbers() { return aboutNow().olderTableNumbers; },
      get tableNumbering() { return tableNumberingNow(); },
      status: {
        get: () => this.status ?? statusOf(state, this.ports.clock.wallNow()),
        subscribe: (listener) => {
          this.listeners.add(listener);
          listener(this.status ?? statusOf(state, this.ports.clock.wallNow()));
          return () => { this.listeners.delete(listener); };
        },
      },
      choose: (id) => {
        this.press(id);
        return Promise.resolve();
      },
      signs: (signs) => { this.happened({ type: "signs", signs }); },
      sending: {
        get: () => this.sending ?? sendingOf(state, this.ports.clock.wallNow()),
        subscribe: (listener) => {
          this.sendingListeners.add(listener);
          listener(this.sending ?? sendingOf(state, this.ports.clock.wallNow()));
          return () => { this.sendingListeners.delete(listener); };
        },
        open: () => { this.happened({ type: "send-form", open: true }); },
        send: ({ name }) => {
          const key = this.ports.newId();
          this.happened({ type: "send-pressed", key, name, isBehind: this.store?.catchUp() === true });
          return Promise.resolve();
        },
        close: () => { this.happened({ type: "send-form", open: false }); },
      },
      sharing: {
        get: () => this.sharing ?? this.sharingNow(state, this.ports.clock.wallNow()),
        subscribe: (listener) => {
          this.sharingListeners.add(listener);
          listener(this.sharing ?? this.sharingNow(state, this.ports.clock.wallNow()));
          return () => { this.sharingListeners.delete(listener); };
        },
        open: () => { if (this.state !== null && mayShare(this.state) && !isRefused(this.share)) this.shares({ type: "opened" }); },
        make: () => { this.shares({ type: "make", spare: { id: this.ports.newId(), token: this.ports.newLinkToken() }, online: this.ports.page.online() }); },
        stop: (link) => { this.shares({ type: "stop", link, online: this.ports.page.online() }); },
        makePaper: () => { this.makesPaper(); },
        savePaper: () => {
          const file = this.paperTaken();
          if (file !== null) this.ports.page.savesFile(file);
        },
        sendPaper: () => { void this.sendsPaper(); },
        close: () => {
          this.papers({ type: "shut" });
          this.shares({ type: "shut" });
        },
      },
      history: {
        get: () => this.history ?? historyOf(state, this.lookedBack, this.ports.clock.wallNow()),
        subscribe: (listener) => {
          this.historyListeners.add(listener);
          listener(this.history ?? historyOf(state, this.lookedBack, this.ports.clock.wallNow()));
          return () => { this.historyListeners.delete(listener); };
        },
        open: () => { if (this.state !== null && mayLookBack(this.state)) this.looksBack({ type: "opened" }); },
        more: () => { this.looksBack({ type: "more" }); },
        saves: (of) => { this.looksBack({ type: "saves", of }); },
        look: (revision) => { this.looksBack({ type: "look", revision }); },
        bringBack: () => {
          const over = this.state === null ? null : canTakeThePlaceOf(this.state);
          if (over !== null) this.looksBack({ type: "bring-back", over, online: this.ports.page.online() });
        },
        close: () => { this.looksBack({ type: "shut" }); },
      },
      diary: {
        get: () => this.diary,
        subscribe: (listener) => {
          this.diaryListeners.add(listener);
          listener(this.diary);
          return () => { this.diaryListeners.delete(listener); };
        },
      },
      pages: {
        get: () => this.pages,
        subscribe: (listener) => {
          this.pagesListeners.add(listener);
          listener(this.pages);
          return () => { this.pagesListeners.delete(listener); };
        },
      },
      registerBusy: (busy) => { this.ports.studio.busy = busy; },
      atRest: () => { this.inTurn(() => { this.reloadsAtRest(); }); },
      look: () => { this.store?.catchUp(); },
      onRestart: (callback) => {
        this.restarts.add(callback);
        return () => { this.restarts.delete(callback); };
      },
    };
  }

  /** What another tab at this plan left for this one. Text on the device can be anything: what is not ours is not taken. */
  private heardTab(what: "told" | "asked", text: string): void {
    let said: unknown;
    try {
      said = JSON.parse(text);
    } catch {
      return;
    }
    if (what === "told") {
      const facts = factsFrom(said);
      if (facts !== null) this.happened({ type: "told", facts });
    } else if (this.state?.sender === "held" && typeof said === "object" && said !== null && "action" in said && typeof said.action === "string") {
      if (said.action === "send") {
        const press = pressFrom(said);
        if (press !== null) this.happened({ type: "send-passed-on", press });
      } else if (said.action !== "facts") this.press(said.action, "about" in said && typeof said.about === "string" ? said.about : null);
      else if ("id" in said && typeof said.id === "string") {
        this.askedBy = said.id;
        this.happened({ type: "asked" });
      }
    }
  }
}
