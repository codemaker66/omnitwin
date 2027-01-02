import { planGuestPlanDay, PlanGuestsDayRequestSchema } from "@omnitwin/types/plan-guests";
import type { LinksRequest, NetworkAnswer, Ports, RequestAuth, SignInState, StudioIssue, TokenAnswer } from "../../ports/index.js";
import { ACTION_IDS, type ActionId, type Company, type Diary, type Guests, type History, type Issue, type Outcome, type OutcomeCode, type OutcomeKind, type Plan, type PlanPages, type Sending, type Sharing, type Status } from "../../ports/studio-surface.js";
import type { DeviceRecords, PlanAbout } from "../records/types.js";
import { GUEST_RECORDS, holdsGuests, isDeviceOnly, isSent } from "../records/names.js";
import { BRIDGE_KEYS, NOBODY, type Scope } from "../records/scope.js";
import { toStudio } from "../to-studio.js";
import { isRecord, type Heard } from "./answers.js";
import { begin, isBeginning, standingOf, type Begun, type Standing } from "./beginning.js";
import { begunHereAt, forgetsHere, holdsWork, isSeenHere, madeOf, otherThan, withWork, worksHere, type OtherPlan } from "./begun.js";
import { forgotten as diaryForgotten, NO_DIARY, onDiary, type DiaryAsk, type DiaryEvent, type DiaryState } from "./diary.js";
import { pagesOf } from "./details.js";
import { diaryOf, isToldOfIt } from "./diary-words.js";
import { actsForgotten, holdsReload, NO_ACTS, onActs, type ActAsk, type ActsEvent, type ActsState, type Place } from "./acts.js";
import { enquiryFrom, enquiryText, isOnItsWay, isSomebodyElses, NO_ENQUIRY, onEnquiry, type EnquiryEffect, type EnquiryEvent, type EnquiryState, type EnquiryWords } from "./enquiry.js";
import { lastWent, mayHaveGoneSince, theOneThatWent } from "./enquired.js";
import { enquiringOf, isAnEnquiry, standsOf } from "./enquiry-form.js";
import type { GuestsAsk, GuestsEvent } from "./guests.js";
import { guestsInLoad, guestsInState, type CameGuests } from "./guests-answers.js";
import { CompanyPage } from "./company.js";
import { GuestsPage, type GuestsOf } from "./guests-page.js";
import { actionOn, guestsOf, isAllKept, isOwing, isSayingDay, isTrouble, saidOfRemoval, troubleOf, whyNoDay, withGuests, withoutKept, type GuestsSeen, type GuestsTrouble } from "./guests-words.js";
import { forgotten, lookBack, NOT_LOOKING_BACK, wasReading, type HistoryAsk, type HistoryEvent, type HistoryState } from "./history.js";
import { canTakeThePlaceOf, historyOf, isListOld } from "./history-sheet.js";
import { newRecord } from "./loaded.js";
import { mayWriteToVenue } from "./offered.js";
import { asksOfWords, cannotRead, goesWithTheTab, holdsAnything, isBehind, isChoosing, isClosed, isLocked, isOver, isOwed, isUnderWay, isWithheld } from "./phase.js";
import { authOf, bringAlong, cleanCopy, cleanedAside, heard, onRecords, secretFor, sentAside, sentForNobody, type Told } from "./perform.js";
import { sendingOf } from "./send-form.js";
import { offered } from "./offered.js";
import { isAtPaper, NO_PAPER, onPaper, type PaperAsk, type PaperEvent, type PaperState } from "./paper.js";
import { knownOf, mayShare, sharingOf } from "./share-sheet.js";
import { holdsAnAddress, isRefused, NOT_SHARING, share, type ShareAsk, type ShareEvent, type ShareState } from "./sharing.js";
import type { BridgeEffect, BridgeState, BroughtBack } from "./state.js";
import { actionsFor, actionsToBegin, actionsWithoutPlan, isDenied, seesWhatWent, statusOf } from "./status.js";
import { factsFrom, factsOf, opened, pressFrom, step } from "./step.js";
import { isOfTheVenue, mayLookBack } from "./phase.js";
import { roomOf } from "./rooms.js";
import { signsHere, wouldChange } from "./signs.js";
import { TIMING } from "./timing.js";
import { BEGIN_WORDS, beginWords, GUEST_WORDS, NO_PLAN_HERE, outcomeWords } from "./words.js";

// ---------------------------------------------------------------------------
// The machine in a page: each effect is run, and what comes back is the next
// event. This is the only code of the core that waits for anything.
// ---------------------------------------------------------------------------

type Send = Extract<BridgeEffect, { readonly type: "send" }>;

/** From the page before this one: its person had signed out, or they pressed "Open without signing in". */
const AS_NOBODY = `${BRIDGE_KEYS}as-nobody`;
/** The plan that the page before this one has opened by the browser's own list of those that were begun here. */
const BEGUN_HERE = `${BRIDGE_KEYS}begun-here`;
/** Nobody waits longer at a press for what only decides how the next page opens. */
const PRESS_WAITS_MS = 2_500;
type AsNobody = "signed-out" | "without-sign-in";
/** Studio's two records of guests. */
const namesGuests = (names: readonly string[]): boolean => names.some(holdsGuests);
/** A plan that was not begun in this browser. */
const NOT_BEGUN_HERE = { begun: null, last: null, detail: null } as const;
/** From the page before this one: they had brought an earlier version back in it. */
const BROUGHT_BACK = `${BRIDGE_KEYS}brought-back`;
/** What a visitor writes to the venue stands in the tab under this and the plan's id, until it has gone. */
const ENQUIRY = `${BRIDGE_KEYS}enquiry/`;
/** And this: they had asked for the plan to be put in an account, and went to sign in. */
const TO_ACCOUNT = `${BRIDGE_KEYS}to-account`;
/** Nothing stands between their last change and the platform but time. */
const canStillBeSaved = (state: BridgeState): boolean => state.stopped === null && !isClosed(state) && !isChoosing(state) && !asksOfWords(state);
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
  return { open: ({ ref }) => (REFERENCE.test(ref) || isBeginning(ref) ? new Page(ports, records, options.bridgeVersion).open(ref) : Promise.resolve(NOT_FOUND)) };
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
  /** A visitor's enquiry with this plan, beside the plan's own state: what they type stands nowhere else. */
  private enquiry: EnquiryState = NO_ENQUIRY;
  /** What the page before this one has left of it was read. */
  private enquiryRead = false;
  /** The plan that whoever is here left this tab's sign-in for, a moment ago. */
  private cameFor: string | null = null;
  /** Since when its form is open. Null where it opened with an address in it already. */
  private askedSince: number | null = null;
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
  private diaryFrom: { readonly known: DiaryState["known"]; readonly copy: BridgeState["copy"]; readonly acts: ActsState; readonly isAsRead: boolean } = { known: null, copy: null, acts: NO_ACTS, isAsRead: false };
  /** The room of every version that has been the saved one on this page: the diary says beside which of them it was read. */
  private readonly rooms = new Map<number, string>();
  /** The presses that choose this plan for a part of the event's day. */
  private acts: ActsState = NO_ACTS;
  private readonly diaryListeners = new Set<(diary: Diary | null) => void>();
  /** The guests that are kept with the plan, in the same way. Their names stand on the device, and nowhere in this. */
  private readonly guests: GuestsPage;
  /** They came with the plan before it was open here. */
  private cameEarly: CameGuests | null = null;
  /** How the plan stood when the guests' machine was last told. */
  private guestsStood = "";
  /** Who else has the plan open. */
  private readonly company: CompanyPage;
  private readonly companyListeners = new Set<(company: Company) => void>();
  /** What the tab that saves has said of them, and how often another one has taken names away for good. */
  private readonly guestsElsewhere: { trouble: GuestsTrouble | null; gone: number } = { trouble: null, gone: 0 };
  /** The platform has said that this person is not given the plan, and its guests have gone from here. */
  private isShutOut = false;
  private guestsShown: Guests | null = null;
  private readonly guestsListeners = new Set<(guests: Guests | null) => void>();
  /** The copy that the list of what was begun here has last heard of. */
  private noted: string | null = null;
  /** When this plan was begun here, also once another tab has let it go. */
  private begunAt: string | null = null;
  /** They have come here by the browser's list, and so has a page that is loaded again where that one could not open the plan. */
  private isBegunHere = false;
  /** What the platform would tell them of nobody's plan that this page names: asked before anybody presses. */
  private otherStands: Promise<Standing> | null = null;
  private isOnTheWay = false;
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

  constructor(private readonly ports: Ports, private readonly records: DeviceRecords, private readonly version: string) {
    const { clock } = ports;
    this.guests = new GuestsPage({
      records, now: () => clock.monotonicNow(), newId: () => ports.newId(), of: () => this.guestsAt(),
      ask: (ask) => { void this.askForGuests(ask); }, wait: (afterMs) => { clock.setTimer("guests", afterMs); }, checkPlan: () => { this.hear({ type: "timer", id: "state" }); },
    });
    this.company = new CompanyPage({
      line: ports.line, token: (fresh) => ports.signIn.token(fresh), now: () => clock.monotonicNow(),
      wait: (afterMs) => { if (afterMs === null) clock.clearTimer("company"); else clock.setTimer("company", afterMs); },
      changed: () => { for (const listener of [...this.companyListeners]) toStudio(() => { listener(this.company.now); }); },
    });
    // A page can be opened behind another one.
    this.company.looks(ports.page.visible());
  }

  /** `asked`: what the address says. That is a plan as a rule; else one is begun first, or found. */
  async open(address: string): Promise<Outcome> {
    const { page, lock, clock, signIn, studio } = this.ports;
    const asked = this.opensAsNobody(), now = signIn.state();
    if (asked !== "without-sign-in") await this.librarySaid();
    else if (now.kind !== "signed-out") this.withoutSignIn = { person: now.kind === "signed-in" ? now.personId : null };
    const begun = isBeginning(address) ? await begin(address, { ports: this.ports, records: this.records, whoIsHere: () => this.whoIsHere(asked) }) : null;
    if (begun !== null && begun.kind !== "opens") return this.notBegun(begun);
    // From here to the listening below nothing is waited for: whatever the library says next is heard.
    const person = this.whoIsHere(asked), ref = begun?.planId ?? address;
    const begunHere = begun?.here ?? (this.leftFor(BEGUN_HERE)?.["plan"] === ref ? { at: begunHereAt(this.records, person, ref), other: otherThan(this.records, person, ref, this.now()) } : null);
    this.begunAt = begunHere?.at ?? null;
    this.isBegunHere = begunHere !== null;
    const answer = new Promise<Outcome>((resolve) => {
      this.outcome = resolve;
    });
    clock.onTimer((id) => {
      if (id === "share") this.shares({ type: "waited" });
      else if (id === "paper") this.papers({ type: "waited" });
      else if (id === "history") this.looksBack({ type: "waited" });
      else if (id === "enquiry") this.enquires(this.enquiry.step === "saving-first" && this.state !== null ? { type: "stands", stands: standsOf(this.state) } : { type: "waited" });
      else if (id === "acts") this.chooses({ type: "waited" });
      else if (id === "guests") this.keepsGuests({ type: "waited" });
      else if (id === "company") this.company.waited();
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
      if (what === "hidden") this.company.looks(false);
      else if (what === "visible" || what === "restored") this.company.looks(true, what === "restored");
      if (what === "visible" || what === "restored" || what === "online") {
        this.shares({ type: "looked-again" });
        this.looksBack({ type: "looked-again" });
        this.enquires({ type: "looked-again" });
        this.keepsGuests({ type: "looked", isRestored: what === "restored" });
        if (what !== "online" && this.state !== null && mayHaveGoneSince(this.state, this.enquiry)) this.happened({ type: "reads-of-enquiry" });
        if (page.visible()) this.looksInTheDiary({ type: "looked", at: clock.monotonicNow() });
      } else if (what === "hidden") this.keepsGuests({ type: "hidden" });
    });
    const first = opened({
      ref, person, begunHere, broughtBack: this.wasBroughtBack(), takes: this.takes(person), called: nameOf(signIn.state(), person), known: this.records.known(ref), online: page.online(), visible: page.visible(), locks: lock.available,
      client: { bridge: this.version, studio: studio.version },
    }, this.now());
    this.state = first.state;
    this.clearsOthersWords(person);
    this.inTurn(() => { this.run(first.effects); });
    return answer;
  }

  /** No plan is there to open. The card that says so offers what can be done, as for a plan that does not open. */
  private notBegun(begun: Exclude<Begun, { readonly kind: "opens" }>): Outcome {
    const { clock, signIn } = this.ports, { kind } = begun;
    const isSomebody = this.withoutSignIn === null && signIn.state().kind === "signed-in";
    // What the platform has not got, only this device has.
    const code = kind !== "asks" ? begun.code : begun.stands === "gone" ? "not-found" : "", last = kind === "asks" ? null : begun.last;
    const actions = actionsToBegin(code, isSomebody, last !== null);
    return {
      kind: kind === "asks" ? "begun-before" : "not-begun", code, ...beginWords(begun, isSomebody, clock.wallNow()), actions, issues: [], plan: null,
      act: (id) => {
        if (!actions.some((action) => action.id === id)) return Promise.resolve();
        if (id !== "open-begun") this.act(id as ActionId, null);
        else if (kind === "asks") this.opensOther(begun.begun.planId, begun.stands);
        else if (last !== null) this.opensOther(last, null);
        return Promise.resolve();
      },
    };
  }

  /**
   * One that was begun here, by a press. Whoever is signed in is given one of nobody's (`stands`) as far as the platform
   * has it, and can save it to their account there. What only this device has of it is nobody's, and opens as that: with
   * somebody signed in there would be no plan to show.
   */
  private opensOther(planId: string, stands: Standing | null): void {
    if (this.withoutSignIn !== null || (stands !== null && stands !== "there")) this.nextOpensAsNobody("without-sign-in");
    this.leaves(BEGUN_HERE, { plan: planId });
    this.ports.page.go({ kind: "plan", ref: planId, afresh: true });
  }

  /** The other one that a plan's page has named. A press while the platform has not said yet what it would tell them of nobody's waits for that, and goes nowhere once they have gone on with the plan before them. */
  private async opensNamed({ planId, isNobodys }: OtherPlan): Promise<void> {
    if (this.isOnTheWay) return;
    this.isOnTheWay = true;
    let stands = isNobodys ? await this.otherStands : null;
    // Nobody could say as the page opened, which may be long ago.
    if (stands === "unsaid") stands = await this.asksOfOther(planId);
    this.isOnTheWay = false;
    if (this.state === null || !offered(this.state).includes("open-begun")) return;
    this.leave();
    this.opensOther(planId, stands);
  }

  private asksOfOther(planId: string): Promise<Standing> {
    return standingOf(planId, this.state?.person ?? NOBODY, this.ports, PRESS_WAITS_MS);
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
   * 3.5): then it is the last person it named here, unless that page has just been left because they went. One that was
   * opened without the sign-in is nobody's until somebody else than whoever was signed in then signs in.
   */
  private whoIsHere(asked: AsNobody | null): string {
    const now = this.ports.signIn.state(), isSaid = now.kind === "signed-in" || now.kind === "signed-out";
    if (this.withoutSignIn !== null && (!isSaid || this.isKnown(now))) return NOBODY;
    this.remember(now);
    if (now.kind === "signed-in") return now.personId;
    return (now.kind === "signed-out" || asked !== null ? null : this.records.lastPerson()) ?? NOBODY;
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
    const plan = this.toBeTaken(person);
    this.cameFor = plan;
    return plan;
  }

  private toBeTaken(person: string): string | null {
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

  /** Only when Studio says so: one that cannot say may be in the middle of something. And never while a link's address or a PDF stands on the page, for it is nowhere else, while they look through the plan's earlier versions or write to the venue, or while the plan is being chosen for a part of the day. */
  private reloadsAtRest(): void {
    // A version that could not come in as the page stands is brought in by a reload, and nothing has happened in between.
    for (let turns = 0; turns < 2 && this.mayReloadNow(); turns += 1) this.take({ type: "idle" });
  }

  private mayReloadNow(): boolean {
    return this.state !== null && this.state.reload !== null && this.goes === null && !holdsAnAddress(this.share) && !isAtPaper(this.paper) && !holdsReload(this.acts, this.state.reload) && !this.lookedBack.isOpen && !this.enquiry.isOpen && !isOnItsWay(this.enquiry) && this.isAtRest();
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
          .then((kept) => { this.happened({ type: "set-aside", id: effect.note.id, mark: kept?.mark ?? null, isAtRest: this.isAtRest() }); });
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
        void bringAlong(this.records, effect, () => this.ports.newId()).then((told) => {
          // From here on it is theirs too.
          if (told.type === "brought-along" && told.ok) this.works();
          this.happened(told);
        });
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
        if (effect.begunBy !== undefined) madeOf(this.records, effect.begunBy, effect.plan.planId, this.now());
        return;
      case "open-other":
        void this.opensNamed(effect.other);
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
    this.hearsOfGuests(effect.what, answer);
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
      case "note":
      case "enquiry": return network.load(ref, auth, leftMs);
    }
  }

  private show(): void {
    const { state } = this;
    if (state === null || !state.started) return;
    // A send that this page has under way ends with it, and nobody would be told here how.
    const isSending = isUnderWay(state.send) && (state.sender !== "waiting" || state.send.step === "passing-on");
    this.readsEnquiry(state);
    // Names that are kept with the plan, and on the platform by now, do not go with this tab.
    const guests = this.seesGuests(state), seen = withoutKept(state, guests), owesNames = state.keptOn === "tab" && isOwing(guests);
    this.ports.page.askBeforeLeaving((goesWithTheTab(seen) || owesNames || isSending || isOnItsWay(this.enquiry)) && !state.ended);
    if (state.sender === "held" && state.scope !== null) {
      const facts = JSON.stringify({ to: this.askedBy, ...factsOf(state), guests: guests === null ? null : troubleOf(guests) });
      if (this.records.said(state.scope, "told") !== facts) this.records.say(state.scope, "told", facts);
    }
    this.notesWork(state);
    const wallNow = this.ports.clock.wallNow();
    const status = withGuests(statusOf(seen, wallNow, this.enquiry.went, this.ports.studio.busy !== null), guests);
    if (JSON.stringify(status) !== JSON.stringify(this.status)) {
      this.status = status;
      for (const listener of [...this.listeners]) toStudio(() => { listener(status); });
    }
    this.showGuests(guests);
    this.showSending(seen, wallNow);
    this.showSharing(state, wallNow);
    this.showHistory(state, wallNow);
    this.showDiary(state);
    this.company.wants(this.companyAt(state));
    const pages = pagesOf(state, this.ports.page);
    if (JSON.stringify(pages) !== JSON.stringify(this.pages)) {
      this.pages = pages;
      for (const listener of [...this.pagesListeners]) toStudio(() => { listener(pages); });
    }
  }

  /** The plan whose company is shown: to somebody of the venue's who is signed in and is given it, while there is a connection. A client is told of nobody, and is not asked for. */
  private companyAt(state: BridgeState): string | null {
    const { record, online, person, ended } = state;
    return record === null || ended || !online || person === NOBODY || this.withoutSignIn !== null || !isOfTheVenue(state) || isWithheld(state) ? null : record.about.id;
  }

  private sendingNow(state: BridgeState, wallNow: number): Sending {
    return isAnEnquiry(state, this.enquiry) ? enquiringOf(state, this.enquiry, wallNow) : sendingOf(state, wallNow);
  }

  private showSending(state: BridgeState, wallNow: number): void {
    const sending = this.sendingNow(state, wallNow);
    if (JSON.stringify(sending) !== JSON.stringify(this.sending)) {
      this.sending = sending;
      for (const listener of [...this.sendingListeners]) toStudio(() => { listener(sending); });
    }
    if (this.enquiry.step === "saving-first") this.enquires({ type: "stands", stands: standsOf(state) });
  }

  /** Once, as soon as the plan is known: what the page before this one had of an enquiry. And whoever wrote it is not here any more once the plan is somebody's. */
  private readsEnquiry(state: BridgeState): void {
    const { record } = state;
    if (record === null) return;
    const { class: whose, canSend } = record.about, went = lastWent(state, state.went);
    // Between the yes to that and the next reading of the plan it is still said to go as before.
    const isTheirs = whose !== "preview", isRead = isTheirs && canSend !== "enquiry", isOver = isTheirs || state.personGone;
    if (!this.enquiryRead) {
      this.enquiryRead = true;
      const told = enquiryFrom(this.keptEnquiry(record.about.id), state.person, this.now(), this.cameFor === record.about.id);
      this.enquiry = told.state;
      this.inTurn(() => { this.carriesOut(isOver ? told.effects.filter(({ type }) => type === "keep") : told.effects); });
    }
    if (!isOver) this.enquires({ type: "read", went });
    else if (this.enquiry.isOpen || enquiryText(this.enquiry, state.person) !== null) this.enquires({ type: "over", isHere: !state.personGone, isRead, went });
  }

  private isEnquiry(): boolean {
    return this.state !== null && isAnEnquiry(this.state, this.enquiry);
  }

  /** What somebody else has typed for a venue in this tab, whichever plan it was with, goes as soon as it is known who is here now. A plan may be long in opening, or never open for them. */
  private clearsOthersWords(person: string): void {
    const { device } = this.ports;
    try {
      for (const key of device.keys("tab", ENQUIRY)) {
        const text = device.get("tab", key);
        if (text !== null && isSomebodyElses(text, person, key === `${ENQUIRY}${String(this.cameFor)}`)) device.remove("tab", key);
      }
    } catch {
      // A tab that keeps nothing has nothing of theirs.
    }
  }

  private keptEnquiry(planId: string): string | null {
    try {
      return this.ports.device.get("tab", `${ENQUIRY}${planId}`);
    } catch {
      return null;
    }
  }

  /** In this tab alone, and gone from it with the enquiry. One that keeps nothing asks for it all again after a reload. */
  private keepsEnquiry({ record, person }: BridgeState): void {
    if (record === null) return;
    const { device } = this.ports, key = `${ENQUIRY}${record.about.id}`, text = enquiryText(this.enquiry, person);
    try {
      if (text === null) device.remove("tab", key);
      else device.set("tab", key, text);
    } catch {
      // What they wrote stands on the page.
    }
  }

  /** What happens to an enquiry. */
  private enquires(event: EnquiryEvent extends infer One ? One extends EnquiryEvent ? Omit<One, "at"> : never : never): void {
    this.inTurn(() => {
      const { state } = this;
      if (state === null || !state.started || state.ended) return;
      const before = this.enquiry;
      const told = onEnquiry(before, { ...event, at: this.now() });
      this.enquiry = told.state;
      if (!before.isOpen && told.state.isOpen) this.askedSince = told.state.words.email === "" ? this.ports.clock.monotonicNow() : null;
      this.carriesOut(told.effects);
      if (told.state === before) return;
      this.show();
      if (before.isOpen && !told.state.isOpen) this.reloadsAtRest();
    });
  }

  private carriesOut(effects: readonly EnquiryEffect[]): void {
    for (const effect of effects) {
      if (effect.type === "ask") void this.askOfVenue(effect);
      else if (effect.type === "wait") this.ports.clock.setTimer("enquiry", effect.afterMs);
      else if (effect.type === "check-plan") this.hear({ type: "timer", id: "state" });
      else if (effect.type === "read-plan") this.hear({ type: "reads-of-enquiry" });
      else if (this.state !== null) this.keepsEnquiry(this.state);
    }
  }

  /** In nobody's name: what says that the plan is theirs to send is the secret it was made with. */
  private async askOfVenue({ request, key, body }: Extract<EnquiryEffect, { readonly type: "ask" }>): Promise<void> {
    const { network, claims } = this.ports;
    const answer = await network.enquire(key, body, { token: null, claimSecret: claims.forPlan(body.configurationId) }, TIMING.requestLimitMs);
    this.enquires({ type: "answered", request, answer });
  }

  private sendsEnquiry(words: EnquiryWords, trap: string): void {
    const { clock, page } = this.ports, key = this.ports.newId();
    // Another tab had changed the plan, and the screen it was pressed at did not show it yet.
    const hasMoved = this.store?.catchUp() === true;
    const openMs = this.askedSince === null ? null : clock.monotonicNow() - this.askedSince;
    this.inTurn(() => {
      // As for a send: the last change is saved now, and the look that this begins with says at once what is on the screen.
      this.hear({ type: "timer", id: "quiet" });
      if (this.state === null) return;
      const stands = standsOf(this.state);
      this.enquires({ type: "pressed", key, words, trap, openMs, online: page.online(), stands: hasMoved && stands.why === null ? { ...stands, why: "moved" } : stands });
    });
  }

  /** The browser's list of what was begun here says which of those plans have something in them, also once a sign-out has taken the copies along. */
  private notesWork({ copy, changed, record, person, unchecked, reload, read, sender }: BridgeState): void {
    if (copy === null || record === null || changed) return;
    // A newer version than the one on this page holds something that somebody has done since, as far as anybody here knows.
    const hasWork = holdsAnything(copy) || isBehind({ record, reload }), seen = `${copy.mark} ${String(hasWork)}`;
    if (seen === this.noted) return;
    const { id: planId } = record.about;
    this.begunAt = begunHereAt(this.records, person, planId) ?? this.begunAt;
    // What only this device says is empty may have been laid out since, by somebody else who sat here. Nor is it said while
    // an answer is still to be held against it, or by a tab that hears from another one what the platform has answered.
    if (!hasWork && (unchecked || read !== null || sender === "waiting")) return;
    this.noted = seen;
    isSeenHere(this.records, person, planId, hasWork);
  }

  /** Whoever is at this page has made something in the plan. It is noted as they do, and not at the look at it: the page may be closed by then, or its person signed out. */
  private works(): void {
    if (this.state === null || this.state.record === null) return;
    const { person, record: { about: { id: planId } } } = this.state;
    worksHere(this.records, person, { planId, begunAt: this.begunAt }, this.now());
  }

  private showDiary(state: BridgeState): void {
    // As for the links and the earlier versions: whoever sits here now, or is not given the plan any more, is told nothing of its event.
    const isTold = isToldOfIt(state), isNew = isTold && !this.diaryIsTold;
    this.diaryIsTold = isTold;
    if (!isTold) {
      this.diaryKnown = diaryForgotten(this.diaryKnown);
      this.acts = actsForgotten(this.acts);
    }
    const { page, clock } = this.ports, { known } = this.diaryKnown, { acts } = this, { copy } = state, from = this.diaryFrom, base = state.record?.base ?? null;
    if (base !== null && isOfTheVenue(state)) this.rooms.set(base.revision, base.layout);
    // The diary held the plan as it was then against what each part of the day goes by. Of a room that was changed since it has said nothing.
    const here = copy?.room ?? null, isAsRead = here !== null && known !== null && known.revision !== null && this.rooms.get(known.revision) === here;
    for (const revision of this.rooms.keys()) if (revision < (known?.revision ?? 0)) this.rooms.delete(revision);
    this.diaryFrom = { known, copy, acts, isAsRead };
    const isSame = known === from.known && copy === from.copy && acts === from.acts && isAsRead === from.isAsRead;
    const diary = known === null ? null : isSame ? this.diary : diaryOf(known, copy?.brief ?? null, copy?.counts ?? {}, state.record?.about ?? null, { acts, isAsRead, wallNow: clock.wallNow(), addressOf: (planId, opensHere, actId) => page.planAddress(planId, opensHere, actId) });
    if (JSON.stringify(diary) !== JSON.stringify(this.diary)) {
      this.diary = diary;
      for (const listener of [...this.diaryListeners]) toStudio(() => { listener(diary); });
    }
    if (acts.waitsFor === "the-save" && !isOwed(state)) this.chooses({ type: "saved" });
    if (isNew && page.visible()) this.looksInTheDiary({ type: "looked", at: clock.monotonicNow() });
  }

  /** What happens to a press that chooses this plan for a part of the event's day. */
  private chooses(event: ActsEvent): void {
    this.inTurn(() => {
      const { state } = this;
      if (state === null || !isToldOfIt(state)) return;
      const told = onActs(this.acts, event, this.placeNow(state));
      this.acts = told.state;
      this.showDiary(state);
      for (const effect of told.effects) {
        if (effect.type === "ask") void this.askForAct(effect.ask);
        else if (effect.type === "wait") this.ports.clock.setTimer("acts", effect.afterMs);
        else if (effect.type === "read-the-diary") this.looksInTheDiary({ type: "changed" });
        else this.hear({ type: "timer", id: "state" });
      }
      // It may have waited for the press.
      this.reloadsAtRest();
    });
  }

  /** Whether the button for it stands there now. */
  private isOffered(eventId: string, actId: string): boolean {
    return this.diary?.events.some(({ id, day }) => id === eventId && day?.acts.some((act) => act.id === actId && act.use !== null) === true) === true;
  }

  private placeNow(state: BridgeState): Place {
    // Where words were taken out of the plan it is the same version, and the same room. It is chosen without them, and then this page is loaded again.
    return { online: this.ports.page.online(), isBehind: isBehind(state), stands: isOwed(state) ? null : state.record?.base?.revision ?? null, canBeSaved: canStillBeSaved(state) };
  }

  private async askForAct(ask: ActAsk): Promise<void> {
    const { act: { eventId, actId }, revision } = ask;
    const answer = await this.asked(ask.fresh, () => this.acts.ask?.request === ask.request, (planId, auth, leftMs) => this.ports.network.choose(planId, { eventId, actId, revision }, auth, leftMs));
    if (answer !== null) this.chooses({ type: "answered", request: ask.request, answer });
  }

  /** What happens to what is known of the venue's diary. */
  private looksInTheDiary(event: DiaryEvent): void {
    this.inTurn(() => {
      const { state } = this;
      if (state === null || !isToldOfIt(state)) return;
      const told = onDiary(this.diaryKnown, event), { known, ask, waits } = told.state, wasRead = known !== null && known !== this.diaryKnown.known;
      this.diaryKnown = told.state;
      if (event.type === "answered" && (wasRead || ask === null || waits)) this.acts = onActs(this.acts, wasRead ? { type: "read", known } : { type: "unread" }, this.placeNow(state)).state;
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

  /** The plan that the guests are kept with, as it is open here. Null before it is, and for a room that Studio does not draw: then they stay on the device. */
  private guestsAt(): GuestsOf | null {
    const { state } = this;
    if (state === null || !state.started || state.ended || state.scope === null || state.record === null || cannotRead(state)) return null;
    const { slot } = roomOf(state.record.about);
    return slot === null ? null : { scope: state.scope, at: {
      slot, sends: state.sender !== "waiting" && state.person !== NOBODY && !isWithheld(state), online: this.ports.page.online(),
      revision: state.record.base?.revision ?? null, isBehind: isBehind(state), isLeft: state.reload !== null, isSaved: state.phase === "saved" || state.phase === "view-only", isHidden: !state.visible, isHeld: state.phase === "not-saved" || state.phase === "changed-elsewhere",
    } };
  }

  /** What is known of them now. Whoever sits here once their person has gone is told nothing. */
  private seesGuests(state: BridgeState): GuestsSeen | null {
    const open = this.guestsAt(), { record } = state;
    if (open === null || record === null || isWithheld(state) || state.person === NOBODY) return null;
    const { trouble, gone } = this.guestsElsewhere;
    return { state: this.guests.state, look: this.records.guests(open.scope, open.at.slot), at: open.at, record, elsewhere: trouble, goneElsewhere: gone, canWrite: !GUEST_RECORDS.some((name) => this.isShutTo(name)), isShut: isLocked(state) && !isOver(state) };
  }

  private showGuests(seen: GuestsSeen | null): void {
    const open = this.guestsAt(), stands = open === null ? "" : JSON.stringify([open.scope.id, open.at]);
    const isNews = stands !== this.guestsStood;
    this.guestsStood = stands;
    const shown = seen === null ? null : guestsOf(seen);
    if (JSON.stringify(shown) !== JSON.stringify(this.guestsShown)) {
      this.guestsShown = shown;
      for (const listener of [...this.guestsListeners]) toStudio(() => { listener(shown); });
    }
    if (isNews && open !== null) this.keepsGuests({ type: "stands" });
    // The plan's half decides which tab saves, and whether this page can be left: for both it has to know of its guests. Once their person has gone it goes by what was so until then.
    const { state } = this;
    if (state === null) return;
    const guests = seen === null ? state.guests : { owes: isOwing(seen) || isSayingDay(seen), isKept: isAllKept(seen) };
    if (guests.owes !== state.guests.owes || guests.isKept !== state.guests.isKept) this.happened({ type: "guests-stand", guests });
    const isShut = state.stopped?.cause === "no-access";
    if (isShut !== this.isShutOut) {
      this.isShutOut = isShut;
      if (isShut) this.keepsGuests({ type: "shut-out" });
    }
  }

  /** They come with the plan, and their mark with the word of how it stands. */
  private hearsOfGuests(what: Send["what"], answer: Heard): void {
    if (what === "state") {
      const mark = guestsInState(answer);
      if (mark !== undefined) this.keepsGuests({ type: "marked", mark });
    } else if (what === "load" || what === "note" || what === "enquiry") {
      const came = guestsInLoad(answer);
      if (came !== null) this.keepsGuests({ type: "came", came });
    }
  }

  /** What happens to the guests that are kept with the plan. What came with it waits until it is open here. */
  private keepsGuests(event: GuestsEvent): void {
    this.inTurn(() => {
      const open = this.guestsAt(), { cameEarly } = this;
      if (open === null) {
        if (event.type === "came") this.cameEarly = event.came;
        return;
      }
      this.cameEarly = null;
      const before = this.guests.state, events: readonly GuestsEvent[] = [...(cameEarly === null || event.type === "came" ? [] : [{ type: "came", came: cameEarly } as const]), event];
      let hasPlaced = false;
      for (const one of events) hasPlaced = this.guests.hears(one) || hasPlaced;
      // Which of Studio's records there are now: nobody at this page has written them.
      if (hasPlaced) this.hear({ type: "committed", names: GUEST_RECORDS, present: this.records.look(open.scope).names });
      else if (this.guests.state !== before || event.type === "changed" || event.type === "stands") this.show();
    });
  }

  private async askForGuests({ request, fresh, save, day }: GuestsAsk): Promise<void> {
    const { network } = this.ports;
    const answer = await this.asked(fresh, () => this.guests.state.ask?.request === request, (planId, auth, leftMs) => {
      if (day !== undefined) return network.guestsDay(planId, day, auth, leftMs);
      return save === null ? network.load(planId, auth, leftMs) : network.guests(planId, save, auth, leftMs);
    });
    if (answer !== null) this.keepsGuests({ type: "answered", request, answer });
  }

  /** A press beside the guests, and what is said of it. What another tab has written meanwhile is on the screen first. */
  private usesGuests(what: "keep" | "remove-all"): string | null {
    this.store?.catchUp();
    const shown = this.guestsShown;
    if (shown === null || (what === "keep" ? shown.offer : shown.remove) === null) return null;
    this.keepsGuests({ type: what });
    const seen = what === "keep" || this.state === null ? null : this.seesGuests(this.state);
    return seen === null ? null : saidOfRemoval(seen, shown.where);
  }

  /** The event is on another day than the plan can say now. */
  private movesDay(day: string): string | null {
    if (this.guestsShown === null || this.guestsShown.day === null) return whyNoDay(this.state === null ? null : this.seesGuests(this.state), day);
    // A year of two digits is a slip of the keyboard, and the platform would go by the plan's own date after it.
    if (!PlanGuestsDayRequestSchema.safeParse({ eventDay: day }).success || planGuestPlanDay({ briefDay: day, enquiryDay: null }) === null) return GUEST_WORDS.day.notADay;
    this.keepsGuests({ type: "say-day", day });
    return null;
  }

  /** While the venue looks at the plan, its room stands still and its guests need not: who sits where is no part of what was sent. */
  private mayWriteGuests(name: string | undefined): boolean {
    const { state } = this;
    return name !== undefined && namesGuests([name]) && state !== null && !state.ended && isLocked(state) && !isOver(state) && !asksOfWords(state) && !isWithheld(state) && this.guests.state.may === "names";
  }

  /** Studio may not write this of its records now. */
  private isShutTo(name: string | undefined): boolean {
    const { state } = this;
    return (state === null || state.readOnly !== null || asksOfWords(state) || state.ended) && !this.mayWriteGuests(name);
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

  /** A tab that does not send hears of a newer version only once the one that sends has opened it, and that one waits while somebody is at work there. So its open sheet reads the list itself, once a minute. Not over something that could not be read: that is asked for again at their word. */
  private readsForItself(): void {
    if (this.state?.sender === "waiting" && this.state.visible && !wasReading(this.lookedBack.trouble)) this.looksBack({ type: "moved" });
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
      if (event.type === "opened" || event.type === "sought") this.hear({ type: "not-brought-back", known: null });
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
    return sharingOf(state, this.share, this.paper, { addressOf: (token) => page.viewAddress(token), planAt: (ref) => page.wholeAddress(ref), canSend: (file) => page.canSendFile(file) }, wallNow);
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
    this.papers({ type: "pressed", online: this.ports.page.online(), isSaved: !isOwed(state), canBeSaved: canStillBeSaved(state) });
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
    const { ports, state } = this;
    if (action === "see-what-went") {
      if (state !== null && seesWhatWent(state, this.enquiry.went)) this.looksBack({ type: "sought", which: theOneThatWent(state, this.enquiry.went) });
      return;
    }
    // Beside a plan that is saved these two stand for its guests alone.
    const isForGuests = state !== null && !offered(state).includes(action) && this.guestsTrouble() === action;
    if (action === "retry") this.keepsGuests({ type: "looked" });
    if (action === "reload" && isForGuests) ports.page.reload();
    else this.happened({ type: "chosen", action, spareId: ports.newId(), ...(about === undefined ? {} : { about }) });
  }

  /** What a press could do for the guests now. */
  private guestsTrouble(): ReturnType<typeof actionOn> {
    const seen = this.state === null ? null : this.seesGuests(this.state);
    return seen === null ? null : actionOn(troubleOf(seen));
  }

  private start(kind: OutcomeKind, code: OutcomeCode): void {
    const { state } = this;
    if (state === null) return;
    const plan = state.started && state.scope !== null ? this.planFor(state, state.scope) : null;
    if (plan !== null) this.show();
    const other = state.begunHere?.other ?? null;
    if (plan !== null && other?.isNobodys === true) this.otherStands = this.asksOfOther(other.planId);
    const said = outcomeWords(kind, code, this.said === "" ? null : this.said, this.issues.length);
    const { begun, last, detail } = plan === null && isDenied(kind, code) ? this.deniedHere(state, kind) : NOT_BEGUN_HERE;
    const actions = plan === null ? actionsFor(actionsWithoutPlan(kind, code, begun), null).map((one) => (one.id === "open-begun" && begun === "last" ? { ...one, label: BEGIN_WORDS.openLast } : one)) : [];
    this.outcome({
      kind, code, ...said, detail: detail ?? said.detail, actions, issues: this.issues, plan,
      act: (id) => {
        if (!actions.some((action) => action.id === id)) return Promise.resolve();
        if (id === "open-begun" && last !== null) this.opensOther(last, begun === "that" ? "gone" : null);
        else this.act(id as ActionId, state.scope?.layout ?? state.ref);
        return Promise.resolve();
      },
    });
  }

  /** The platform does not give them this plan. What this browser knows of it, and what there is of theirs beside it. */
  private deniedHere({ ref, person }: BridgeState, kind: OutcomeKind): { readonly begun: "that" | "last" | "none" | null; readonly last: string | null; readonly detail: string | null } {
    const { records } = this, planId = records.known(ref)?.planId ?? ref;
    const isNobodysHere = holdsWork(records, planId, NOBODY);
    if (kind === "not-found" && isNobodysHere && person !== NOBODY) return { begun: "that", last: planId, detail: BEGIN_WORDS.stillHere };
    if (!this.isBegunHere && begunHereAt(records, person, planId) === null) return NOT_BEGUN_HERE;
    // Nothing of it is here: nobody is led to it again. Loaded again, this page still says what it says now.
    if (!isNobodysHere) for (const who of [person, NOBODY]) forgetsHere(records, who, planId);
    this.leaves(BEGUN_HERE, { plan: ref });
    const last = withWork(records, person).find((one) => one.planId !== planId)?.planId ?? null;
    return { begun: last === null ? "none" : "last", last, detail: null };
  }

  /** What a page that could not open its plan offers. `open` is called once for each page, so to try again is to load it again. */
  private act(id: ActionId, planId: string | null): void {
    const { page } = this.ports;
    if (id === "sign-in") page.go({ kind: "sign-in" });
    else if (id === "go-home") page.go({ kind: "home" });
    else if (id === "new-plan") page.go({ kind: "plan", ref: "new", afresh: true });
    else if (id === "open-earlier-planner" && planId !== null) page.go({ kind: "earlier-planner", planId });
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
      scope, held: { token, ids: heldIds }, readOnly: (name) => this.isShutTo(name),
      onCommit: (names) => {
        this.inTurn(() => { this.hear({ type: "committed", names, present: this.records.look(scope).names }); });
        if (names.some((name) => isSent(name) || isDeviceOnly(name))) this.works();
        if (names.some(isSent)) this.enquires({ type: "changed" });
        if (namesGuests(names)) this.keepsGuests({ type: "changed" });
      },
      onKeptOn: (keptOn) => { this.happened({ type: "kept-on", keptOn }); },
      onOtherTab: (names, cleared) => {
        const ofThePlan = names.filter((name) => name !== "guests" && name !== "taken");
        if (names.includes("taken")) this.guestsElsewhere.gone += 1;
        if (cleared || ofThePlan.length > 0) this.happened({ type: "other-tab", names: ofThePlan, cleared });
        if (cleared || names.some(isSent)) this.enquires({ type: "changed" });
        if (ofThePlan.length < names.length || namesGuests(names)) this.keepsGuests({ type: namesGuests(names) ? "changed" : "stands" });
      },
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
      // Whoever made it in this browser owns it from the moment that it is in their account.
      get reader() { return aboutNow().reader; },
      withheld: base?.withheld ?? [],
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
        get: () => this.sending ?? this.sendingNow(state, this.ports.clock.wallNow()),
        subscribe: (listener) => {
          this.sendingListeners.add(listener);
          listener(this.sending ?? this.sendingNow(state, this.ports.clock.wallNow()));
          return () => { this.sendingListeners.delete(listener); };
        },
        open: (questions = "") => {
          if (this.isEnquiry() && this.state?.record?.about.class === "preview") {
            if (this.sending?.button !== null || mayWriteToVenue(this.state)) this.enquires({ type: "opened", questions });
            return;
          }
          if (this.enquiry.isOpen) this.enquires({ type: "shut" });
          this.happened({ type: "send-form", open: true });
        },
        keep: (words) => { this.enquires({ type: "kept", words }); },
        putRight: () => { this.enquires({ type: "put-right" }); },
        send: ({ name = "", ask, trap = "" }) => {
          if (this.isEnquiry()) this.sendsEnquiry(ask ?? this.enquiry.words, trap);
          else this.happened({ type: "send-pressed", key: this.ports.newId(), name, isBehind: this.store?.catchUp() === true });
          return Promise.resolve();
        },
        close: () => {
          if (this.enquiry.isOpen) this.enquires({ type: "shut" });
          else this.happened({ type: "send-form", open: false });
        },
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
        use: (eventId, actId) => { if (this.isOffered(eventId, actId)) this.chooses({ type: "pressed", act: { eventId, actId } }); },
        see: (actId) => { if (this.state !== null && mayLookBack(this.state) && isOfTheVenue(this.state)) this.looksBack({ type: "sought", which: { actId } }); },
      },
      guests: {
        get: () => this.guestsShown,
        subscribe: (listener) => {
          this.guestsListeners.add(listener);
          listener(this.guestsShown);
          return () => { this.guestsListeners.delete(listener); };
        },
        use: (what) => this.usesGuests(what),
        movedTo: (day) => this.movesDay(day),
      },
      pages: {
        get: () => this.pages,
        subscribe: (listener) => {
          this.pagesListeners.add(listener);
          listener(this.pages);
          return () => { this.pagesListeners.delete(listener); };
        },
      },
      company: {
        get: () => this.company.now,
        subscribe: (listener) => {
          this.companyListeners.add(listener);
          listener(this.company.now);
          return () => { this.companyListeners.delete(listener); };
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
      const facts = factsFrom(said), ofGuests = isRecord(said) && isTrouble(said["guests"]) ? said["guests"] : null;
      this.guestsElsewhere.trouble = ofGuests;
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
