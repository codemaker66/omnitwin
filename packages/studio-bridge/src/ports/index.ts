import type { MakePlanLink } from "@omnitwin/types";
import type { PlanGuestsSaveRequest } from "@omnitwin/types/plan-guests";
import type { PlanNewRequest, PlanSaveRequest } from "@omnitwin/types/plan-save";
import type { PlanSendRequest } from "@omnitwin/types/plan-send";

// ---------------------------------------------------------------------------
// The ports: everything the bridge needs from outside itself, and nothing else.
//
// The core reads no clock, storage, network, lock, sign-in library or page of
// its own accord. Each comes in here, so the same core runs in Studio's pages
// and in the made-up world the tests judge it in. The contract is
// docs/engineering/studio-bridge.md; a section number in a comment is its.
// ---------------------------------------------------------------------------

/** The browser's lasting storage, and its storage for one tab. */
export type Area = "local" | "tab";

/** The device would not take a write: it refuses this site, or it is full. */
export class DeviceError extends Error {
  readonly failure: "refused" | "full";
  constructor(failure: "refused" | "full") {
    super(failure === "full" ? "The device's storage is full" : "The device does not keep this site's data");
    this.name = "DeviceError";
    this.failure = failure;
  }
}

export interface DevicePort {
  /** Throws a DeviceError, as `set` does. */
  get(area: Area, key: string): string | null;
  set(area: Area, key: string, text: string): void;
  remove(area: Area, key: string): void;
  keys(area: Area, prefix: string): readonly string[];
  /**
   * Another tab changed the lasting area: which key, and what it wrote there, null when it went. No key at all when
   * everything went. Never this tab's own writes. By the time it is told, something else may stand at that key.
   */
  onOtherTab(listener: (key: string | null, text: string | null) => void): () => void;
}

/** The browser's larger store, for versions set aside. */
export interface LargeStorePort {
  /** Rejects when it cannot keep it. */
  put(key: string, text: string): Promise<void>;
  get(key: string): Promise<string | null>;
  remove(key: string): Promise<void>;
  keys(prefix: string): Promise<readonly string[]>;
}

/** "sign-in" is the wait for the library to say who is signed in, before a plan is asked for. */
export type TimerId = "quiet" | "latest" | "retry" | "state" | "saving-shown" | "sign-in" | "asked" | "send" | "share" | "history" | "paper" | "diary" | "acts" | "begin" | "enquiry" | "guests" | "company";

export interface ClockPort {
  /** For words on screen, and for nothing that decides. */
  wallNow(): number;
  /** For every interval; it never goes back. */
  monotonicNow(): number;
  /** One timer for each id: set again, it starts again. */
  setTimer(id: TimerId, afterMs: number): void;
  clearTimer(id: TimerId): void;
  onTimer(listener: (id: TimerId) => void): () => void;
}

/** Whose request it is. The secret is the one this browser was given when it made the plan. */
export interface RequestAuth {
  readonly token: string | null;
  readonly claimSecret: string | null;
}

/** What came back. A redirect, a page of HTML and a body cut short are not JSON; no answer in time is none. */
export type NetworkAnswer =
  | { readonly kind: "none"; readonly why: "timeout" | "failed" }
  | { readonly kind: "response"; readonly status: number; readonly isJson: boolean; readonly json: unknown };

/** One call for each request of the contract. None follows a redirect, and none rejects. The limit is what the wait for a token has left of ten seconds. */
export interface NetworkPort {
  load(ref: string, auth: RequestAuth, timeoutMs: number): Promise<NetworkAnswer>;
  state(planId: string, auth: RequestAuth, timeoutMs: number): Promise<NetworkAnswer>;
  save(planId: string, saveId: string, body: PlanSaveRequest, auth: RequestAuth, timeoutMs: number): Promise<NetworkAnswer>;
  newOpen(): Promise<NetworkAnswer>;
  make(body: PlanNewRequest, auth: RequestAuth, timeoutMs: number): Promise<NetworkAnswer>;
  /** Today's own route, POST /configurations/:id/review/withdraw: "Withdraw and keep my changes" (row 55). */
  withdraw(planId: string, auth: RequestAuth, timeoutMs: number): Promise<NetworkAnswer>;
  /** Today's own route too, POST /configurations/:id/review/submit: the version on screen goes to the venue, once for each key (6.1). */
  send(planId: string, key: string, body: PlanSendRequest, auth: RequestAuth, timeoutMs: number): Promise<NetworkAnswer>;
  /** POST /public/enquiries, for somebody with no account: what they wrote and the version on screen reach the venue together, once for each key. Of `auth` only the secret goes along. */
  enquire(key: string, body: EnquiryRequest, auth: RequestAuth, timeoutMs: number): Promise<NetworkAnswer>;
  /** And POST /configurations/:id/claim: the plan of whoever made it in this browser, put in the account of whoever is signed in. */
  claim(planId: string, auth: RequestAuth, timeoutMs: number): Promise<NetworkAnswer>;
  /** /plans/:id/links: the links that only show the plan (6.5). */
  links(planId: string, does: LinksRequest, auth: RequestAuth, timeoutMs: number): Promise<NetworkAnswer>;
  /** GET /plans/:id/paper: the plan as a PDF, as it was last saved (6.7). */
  paper(planId: string, auth: RequestAuth, timeoutMs: number): Promise<NetworkAnswer>;
  /** GET /plans/:id/around: what the venue's diary has of the plan's event, its other layouts, and what the hall can use (6.8). */
  around(planId: string, auth: RequestAuth, timeoutMs: number): Promise<NetworkAnswer>;
  /** PUT /plans/:id/guests: everybody who is written down with the plan, seated or not, whole each time (7.4). */
  guests(planId: string, body: PlanGuestsSaveRequest, auth: RequestAuth, timeoutMs: number): Promise<NetworkAnswer>;
  /** PUT /plans/:id/guests/day: the day of the event, for the guests alone (7.5). */
  guestsDay(planId: string, eventDay: string, auth: RequestAuth, timeoutMs: number): Promise<NetworkAnswer>;
  /** POST /events/:id/phases/:id/layout-snapshots, today's own route: this version of the plan is the layout that a part of the event's day goes by. */
  choose(planId: string, act: { readonly eventId: string; readonly actId: string; readonly revision: number }, auth: RequestAuth, timeoutMs: number): Promise<NetworkAnswer>;
  /** /plans/:id/history: what the room held at earlier times, and one of those brought back ("Earlier versions of a plan"). */
  history(planId: string, does: HistoryRequest, auth: RequestAuth, timeoutMs: number): Promise<NetworkAnswer>;
}
/** What comes over a line to the platform. Nothing is said before `open` has come back, and nothing after `closed` or after the page has closed it. */
export interface LineHears {
  opened(): void;
  heard(said: unknown): void;
  /** It has ended, or never came. */
  closed(): void;
}
export interface Line {
  /** What is said while it is not open is lost. */
  say(what: Readonly<Record<string, unknown>>): void;
  close(): void;
}
/** The platform's live channel, /ws/configurations/:id: it says who has a plan open as that changes. It rejects nothing and throws nothing. */
export interface LinePort {
  open(planId: string, hears: LineHears): Line;
  /** From 0 to 1: pages that lost their lines in the same moment do not all ask for another in the same moment. */
  chance(): number;
}
/** The request as the platform takes it (GuestEnquirySchema). */
export interface EnquiryRequest {
  readonly configurationId: string;
  readonly email: string;
  readonly name?: string | undefined;
  readonly phone?: string | undefined;
  readonly message?: string | undefined;
  readonly eventDate?: string | undefined;
  readonly guestCount?: number | undefined;
  /** What a field that nobody is shown holds, and how long the form had been open: what fills in every form it finds gives itself away by them. */
  readonly trap: string;
  readonly openMs?: number | undefined;
  readonly plan: PlanSendRequest;
}
/** `before`: what is older than this version. `each`: every save by itself, and not a sitting to a line. `expectedRevision`: the version whose place it takes. */
export type HistoryRequest =
  | { readonly what: "list"; readonly before: number | null; readonly each: boolean }
  | { readonly what: "version"; readonly revision: number }
  | { readonly what: "bring-back"; readonly revision: number; readonly expectedRevision: number };
export type LinksRequest = { readonly what: "read" } | { readonly what: "make"; readonly body: MakePlanLink } | { readonly what: "stop"; readonly link: string };

export interface LockPort {
  /** False where the browser has no locks; `hold` is then never called. */
  readonly available: boolean;
  /**
   * Waits for the lock, however long, and says when it is this page's, and when it is not any more: another tab took it,
   * or the browser gave it away while this page slept. One that was lost is waited for again. With `take` it is taken
   * from whichever tab has it. The answer gives it back, or stops waiting.
   */
  hold(name: string, onChange: (has: boolean) => void, take: boolean): () => void;
}

/** Loading and failing say nothing about whether the person is signed in (3.1). */
export type SignInState =
  | { readonly kind: "loading" }
  | { readonly kind: "failing" }
  | { readonly kind: "signed-out" }
  /** `name`: as their account has it, for a page that says whose account that is. */
  | { readonly kind: "signed-in"; readonly personId: string; readonly name?: string };

/** "none" is a library that gives no token and does not say the person is signed out. */
export type TokenAnswer =
  | { readonly kind: "token"; readonly token: string }
  | { readonly kind: "none" }
  | { readonly kind: "signed-out" };

export interface SignInPort {
  state(): SignInState;
  /** `fresh` asks for a new token and never one the library has kept. It does not reject. */
  token(fresh: boolean): Promise<TokenAnswer>;
  onChange(listener: (state: SignInState) => void): () => void;
  /**
   * What this browser says of a sign-in here, asked now. "since": somebody has signed in since this page opened, in another
   * tab, and nobody has told this page. "unsure": there may be a session here that this page does not go by.
   */
  here(): "nobody" | "since" | "unsure";
}

export type PageTarget =
  /** This page again, for another plan. `afresh`: for one with a room of its own, and nothing goes along of how this one is looked at. */
  | { readonly kind: "plan"; readonly ref: string; readonly afresh?: true }
  | { readonly kind: "earlier-planner"; readonly planId: string }
  /** The web application's sign-in, and back to this page. */
  | { readonly kind: "sign-in" }
  /** Studio with no bridge, on the draft this device keeps (3.8). */
  | { readonly kind: "device-draft" }
  /** Whoever is signed in, to their own page of the web application. */
  | { readonly kind: "home" }
  /** Where the venue answers a plan. */
  | { readonly kind: "review"; readonly planId: string };

export interface PagePort {
  visible(): boolean;
  online(): boolean;
  /** "restored": the page came back from the browser's back-forward cache. */
  on(event: "visible" | "hidden" | "online" | "offline" | "restored", listener: () => void): () => void;
  askBeforeLeaving(ask: boolean): void;
  askToKeepStorage(): void;
  reload(): void;
  /** The address of this page is that plan's from now on, with nothing loaded. */
  becomes(planId: string): void;
  /** Leaves for another address. The adapter builds the address; the core never does. */
  go(to: PageTarget): void;
  /** The whole address of a link that only shows a plan, by its secret part. */
  viewAddress(token: string): string;
  /** The whole address of a plan, by its short code or its id, for another device. */
  wholeAddress(ref: string): string;
  /** Where another plan opens on this page: an address for a link, which the browser follows. */
  planAddress(planId: string, opensHere: boolean, actId?: string): string;
  /** Where the venue is told what a plan's room does not show: an address for a link, too. */
  detailsAddress(planId: string): string;
  /** The sheet that the venue's crew works from: an address for a link, too. */
  sheetAddress(planId: string): string;
  /** Hands the person a file to keep. */
  savesFile(file: PageFile): void;
  /** Whether this device has a way of its own to send such a file on. */
  canSendFile(file: PageFile): boolean;
  /** Opens that way, from the press itself. False where it did not open; whoever shuts it again has had it. It does not reject. */
  sendsFile(file: PageFile): Promise<boolean>;
}
/** A PDF, its bytes in base64. */
export interface PageFile { readonly name: string; readonly pdf: string }

/** One thing Studio cannot show as it is stored: a row, a reason, never a value. */
export interface StudioIssue {
  readonly index: number;
  readonly id: string | null;
  readonly reason: string;
}

export interface StudioPort {
  /** Studio's own reading of a room record, handed to `open` by the page's first module. */
  decode(record: unknown, issues: StudioIssue[]): readonly unknown[] | null;
  /** Null until Studio registers one. Until then the bridge never reloads by itself (3.10). */
  busy: (() => boolean) | null;
  readonly version: string;
}

/** The secrets this browser holds for plans it made with nobody signed in, by plan id (3.1). */
export interface ClaimSecretsPort {
  forPlan(planId: string): string | null;
  /**
   * The id of a plan this browser is about to make with nobody signed in. A new secret is made for it, random and of 256
   * bits, that no other plan ever gets; the id is the one it gives (`planIdOfSecret`, 8.1); and the secret is kept under
   * that id before the id is given back. Null when the browser would not keep it: whoever made that plan could not open it
   * as theirs, so it is not made.
   */
  makeNew(): string | null;
}

export interface Ports {
  readonly device: DevicePort;
  readonly large: LargeStorePort;
  readonly clock: ClockPort;
  readonly network: NetworkPort;
  readonly line: LinePort;
  readonly lock: LockPort;
  readonly signIn: SignInPort;
  readonly page: PagePort;
  readonly studio: StudioPort;
  readonly claims: ClaimSecretsPort;
  /** A new random id (version 4), in small letters. */
  newId(): string;
  /** The secret part of a new link's address: 256 random bits, from the browser's own source, that no other link ever gets. */
  newLinkToken(): string;
}
