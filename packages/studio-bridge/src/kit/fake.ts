import type { PlanEnvelopeV1, PlanReader, PlanViewReason } from "@omnitwin/types";
import { planDocumentDigest } from "@omnitwin/types/plan-document";
import { PLAN_GUEST_NOTICE_VERSION, type PlanGuestSet } from "@omnitwin/types/plan-guests";
import type { PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import { planListedTexts } from "@omnitwin/types/plan-texts";
import { ShortCodeSchema } from "@omnitwin/types/url-identifiers";
import { addressOf, detailsAddressOf, planAddressOf, sheetAddressOf, viewAddressOf, wholeAddressOf } from "../browser/addresses.js";
import { browserClaims } from "../browser/claims.js";
import type { Open, OpenRequest } from "../browser/open.js";
import { randomId, randomToken } from "../browser/parts.js";
import { createBridge } from "../core/protocol/bridge.js";
import { recordNamed } from "../core/records/names.js";
import { createDeviceRecords } from "../core/records/device-records.js";
import { deviceKey, NOBODY, scopeOf } from "../core/records/scope.js";
import { StoreRefusal } from "../core/records/store.js";
import type { DeviceRecords } from "../core/records/types.js";
import { NO_GUESTS } from "../model/protocol/kept-guests.js";
import { acted, emptyDocument, handle, serverWith, type Asked, type ServerPlan, type ServerState, VENUE } from "../model/protocol/server.js";
import { Device, type Tab } from "../model/records/device.js";
import { DeviceError, type NetworkAnswer, type PagePort, type Ports, type SignInState } from "../ports/index.js";
import type { Outcome, OutcomeCode, OutcomeKind, Plan, PlanStore, ReadOnlyReason, Receipt, Sending, Status, StoreCalls } from "../ports/studio-surface.js";
import { KitClock, settled } from "./clock.js";
import { KitCompany } from "./company.js";
import { formNamed } from "./forms.js";
import { watched, watchPage } from "./raw-storage.js";
import { rowOf } from "./rows.js";
import { Shown } from "./shown.js";
import { roomOf, whatChanged, type Room } from "./standing.js";
import type { Call, DeviceFault, FakeControl, FormShown, Notice, Report, ServedPlan } from "./surface.js";

// ---------------------------------------------------------------------------
// The bridge without a platform: the real one, whole, its records and its
// store with it, over a device, a clock, a sign-in and a platform that are made
// up and stay in this page's memory. It asks nobody anything. What Studio is
// handed is what the real one hands it, listened to on the way.
// ---------------------------------------------------------------------------

const PLANNER = "the-planner";
const COLLEAGUE = "a-colleague";
const NAMES = { [PLANNER]: "Anna", [COLLEAGUE]: "Ben" };
const FIRST_ID = "5d1f0c2e-7a34-4b86-9c05-2e8b7d4a6f10";
const ANOTHER_ID = "0b6a4f1d-93c7-4e52-8d1f-6c27e90b35a4";
const SECRET = "the kit's own secret, that no plan of anybody's has";
/** The Grand Hall as the platform has it. */
const HALL = { name: "Grand Hall", widthM: 21.14, lengthM: 10.59, heightM: 7 };
const OPENING_STEP_MS = 1_000;
const OPENING_STEPS = 120;

/** Another end than the plan served has by itself. */
interface Forced { /** The address names no plan, whatever it says. */ readonly begins?: "last" | "new"; /** The one that is served was begun with nobody signed in. */ readonly isNobodys?: true; readonly signedOut?: true; readonly offline?: true; readonly keepsNothing?: true; readonly answer?: NetworkAnswer; readonly change?: (envelope: PlanEnvelopeV1) => unknown }
const A_CODE = "k7m2pq";
const said = (status: number, code: string, error: string): NetworkAnswer => ({ kind: "response", status, isJson: true, json: { error, code } });
const NOT_FOUND = said(404, "PLAN_NOT_FOUND", "This plan was not found.");
const ANSWERS: Readonly<Record<string, Forced | null>> = {
  plan: null,
  empty: { change: (envelope) => ({ ...envelope, document: emptyDocument(), digest: planDocumentDigest(emptyDocument()), decisions: [] }) },
  refused: { change: (envelope) => ({ ...envelope, decisions: envelope.document.room.pieces.slice(0, 1).map(({ id }) => ({ id, kind: "number-replaced", field: "rotationY" })) }) },
  "no-access not-yours": { answer: said(403, "PLAN_NOT_YOURS", "This plan is not open to your account.") },
  "no-access sign-in": { answer: said(401, "SIGN_IN_ENDED", "Your sign-in has ended. Sign in again, or open this without signing in.") },
  "not-found not-found": { answer: NOT_FOUND },
  "not-found sign-in-or-not-found": { answer: NOT_FOUND, signedOut: true },
  "unreachable offline": { offline: true },
  "unreachable server": { answer: { kind: "response", status: 503, isJson: false, json: null } },
  "unreachable too-many": { answer: { kind: "response", status: 429, isJson: true, json: { error: "Too many requests.", code: "RATE_LIMITED", details: { retryAfterSeconds: 40 } } } },
  "unreachable device": { keepsNothing: true },
  "unreachable sign-in-unchecked": { answer: said(503, "SIGN_IN_UNAVAILABLE", "We couldn't check your sign-in.") },
  "begun-before": { begins: "last", isNobodys: true },
  "begun-before not-found": { begins: "last", isNobodys: true, answer: NOT_FOUND },
  "not-begun offline": { begins: "new", offline: true },
  "not-begun server": { begins: "new", answer: { kind: "response", status: 503, isJson: false, json: null } },
  "not-begun too-many": { begins: "new", answer: { kind: "response", status: 429, isJson: true, json: { error: "Too many requests.", code: "RATE_LIMITED", details: { retryAfterSeconds: 1_500 } } } },
  "not-begun sign-in": { begins: "new", answer: said(401, "SIGN_IN_ENDED", "Your sign-in has ended. Sign in again, or open this without signing in.") },
  "not-begun sign-in-unchecked": { begins: "new", answer: said(503, "SIGN_IN_UNAVAILABLE", "We couldn't check your sign-in.") },
  "not-begun closed": { begins: "new", answer: said(409, "SAVING_NOT_OPEN", "Saving is not open yet.") },
  "not-begun device": { begins: "last", keepsNothing: true },
  newer: { change: (envelope) => ({ ...envelope, document: { schema: "plan-document.v999" } }) },
  "other-planner room-not-furnished": { change: (envelope) => ({ ...envelope, space: { ...envelope.space, slug: "reception-room" }, access: { ...envelope.access, mode: "view", viewReason: "room-not-furnished" } }) },
};
/** The code that may be left out, where a kind has only one or the usual one is plain. */
const USUAL: Readonly<Partial<Record<OutcomeKind, OutcomeCode>>> = { "no-access": "not-yours", "not-found": "not-found", unreachable: "server", "not-begun": "server", "other-planner": "room-not-furnished" };

/** What the platform closes a plan for. The others are in the plan. */
const REVIEWS = { sent: "submitted", "in-review": "under_review", approved: "approved", archived: "archived", snapshot: "draft", "saving-not-open": "draft" } as const;
const IN_THE_PLAN: Readonly<Partial<Record<ReadOnlyReason, string>>> = {
  "refused-layout": "serve(plans['zero-scale'])", "newer-document": "answer('newer')", "too-many-pieces": "serve(plans['over-ceiling'])", "older-table-numbers": "serve(plans['older-table-2'])",
};

/** Every line of the button and the form that is the bridge's. The name in the field is the plan's. */
function linesOf({ button, form, answer }: Sending): readonly (string | null)[] {
  const always = [button, answer?.words ?? null, answer?.note ?? null, answer?.missing ?? null, answer?.changed ?? null, answer?.see?.label ?? null];
  if (form === null) return always;
  return [...always, form.title, ...form.lines, form.name?.label ?? null, form.name?.problem ?? null, ...(form.ask ?? []).flatMap(({ label, problem }) => [label, problem]), form.working, form.sendWords, form.putRight, form.closeWords, ...form.actions.map(({ label }) => label)];
}
function withoutTheName({ button, isThere, form, answer }: Sending): FormShown {
  if (form === null) return { button, isThere, form, answer };
  const { name, ask, ...rest } = form;
  return {
    button, isThere, answer,
    form: { ...rest, name: name === null ? null : { label: name.label, maxLength: name.maxLength, problem: name.problem }, ask: ask === null ? null : ask.map(({ field, label, maxLength, isNeeded, problem }) => ({ field, label, maxLength, isNeeded, problem })) },
  };
}

/** The plan with its first piece 5 cm further on. */
const aStepFurther = (document: PlanSentDocumentV1): PlanSentDocumentV1 => ({
  ...document, room: { ...document.room, pieces: document.room.pieces.map((piece, at) => (at === 0 ? { ...piece, positionX: piece.positionX + 0.05 } : piece)) },
});

export class Kit implements FakeControl {
  private readonly clock = new KitClock();
  private readonly company_ = new KitCompany((does) => { void Promise.resolve().then(does); });
  private readonly device_ = new Device();
  private tab: Tab = this.device_.tab();
  private readonly listeners = new Map<string, Set<() => void>>();
  private served: ServedPlan | null = null;
  private as: PlanReader = "owner";
  private forced: Forced | null = null;
  /** What `readOnly` has said. Undefined once the plan was sent or withdrawn on this page: from then on its review says how it stands. */
  private closed: ReadOnlyReason | null | undefined = "saving-not-open";
  private takes: "closed" | "open" | "answer-lost" = "closed";
  private begunBefore: 0 | 1 | 2 | null = null;
  private keepsGuests: { readonly how: "none" | "open" | "closed"; readonly kept: PlanGuestSet } = { how: "none", kept: NO_GUESTS.set };
  private server: ServerState = serverWith([], { names: NAMES });

  private first: { readonly ref: string; readonly answer: Promise<Outcome> } | null = null;
  private outcome: Outcome | null = null;
  private envelope: PlanEnvelopeV1 | null = null;
  private records: DeviceRecords | null = null;
  private busy: (() => boolean) | null = null;
  private readonly status_ = new Shown<Status>((status) => { this.says([status.words, status.detail, ...status.deviceOnly, ...(status.asks === null ? [] : [status.asks.words, ...status.asks.lines]), status.readOnly?.words ?? null, ...status.actions.map(({ label }) => label)]); });
  private readonly sending_ = new Shown<Sending>((sending) => { this.says(linesOf(sending)); });
  private sendCalls: ("open" | "send" | "close")[] = [];

  private calls: Call[] = [];
  private notices: Notice[] = [];
  private raw: { key: string; call: string }[] = [];
  private early = false;
  private tried = 0;
  private elsewhere = 0;
  private unheard = 0;
  private signs: Report["signs"] = null;
  private chosen: string[] = [];
  private left: string[] = [];
  /** The files that were taken away or handed on, by name. */
  readonly files: string[] = [];
  /** Whether this device has a way of its own to send a file. */
  sendsFiles = true;
  private readonly planted: number[] = [];
  private readonly said = new Set<string>();
  private standing: ReadonlyMap<string, string | null> = new Map();
  private readonly counted = new WeakSet();
  readonly unwatch: () => void;

  constructor() {
    this.unwatch = watchPage(globalThis, (key, call) => { this.rawCall(key, call); });
  }

  // --- What is served -------------------------------------------------------

  serve(plan: ServedPlan, as: PlanReader = "owner"): void {
    this.served = plan;
    this.as = as;
    this.forced = null;
    const owner = as === "owner" ? PLANNER : as === "venue" || as === "platform" ? COLLEAGUE : null;
    const stored: ServerPlan = {
      id: this.planId, code: null, name: plan.plan.name, spaceSlug: plan.room.spaceSlug, format: this.takes === "closed" ? plan.format ?? 2 : 2, owner, secret: owner === null ? SECRET : null,
      review: "draft", sentAt: null, removals: 1, notesRemovedAt: 0, saves: {},
      versions: [{ revision: 1, document: plan.document as PlanSentDocumentV1, by: "the kit", at: this.now(), saveId: null }],
    };
    this.server = serverWith([stored], { names: NAMES, staff: as === "venue" || as === "platform" ? [PLANNER] : [], floor: as === "platform" ? [PLANNER] : [] });
    this.guests(this.keepsGuests.how, this.keepsGuests.kept);
    this.close(this.closed ?? null);
  }

  answer(kind: OutcomeKind, code: OutcomeCode = USUAL[kind] ?? ""): void {
    const name = code === "" || kind === "newer" ? kind : `${kind} ${code}`;
    const forced = ANSWERS[name];
    if (forced === undefined) throw new Error(`No page comes to "${name}". There are: ${Object.keys(ANSWERS).join(", ")}`);
    this.forced = forced;
  }

  begun(plans: 0 | 1 | 2): void {
    this.begunBefore = plans;
  }

  readOnly(reason: ReadOnlyReason | null): void {
    const how = reason === null ? undefined : IN_THE_PLAN[reason];
    if (how !== undefined) throw new Error(`A plan is "${String(reason)}" by what is in it: ${how}`);
    this.close(reason);
    // As a page learns of it that is open already: it asks the platform how the plan stands, and is told.
    if (this.first !== null) this.tell("visible");
  }

  private close(reason: ReadOnlyReason | null): void {
    this.closed = reason;
    this.switched(reason === null ? "open" : "closed");
    this.server = acted(this.server, { type: "review", planId: this.planId, status: reason === null ? "draft" : REVIEWS[reason as keyof typeof REVIEWS] }, this.now());
  }

  private switched(open: "open" | "closed"): void {
    this.server = { ...this.server, switches: { saveRoute: open, adoption: open, newPlans: open, sendRoute: this.takes === "closed" ? "closed" : "open" } };
  }

  /** Only a plan that is kept as one document can be sent, so one that is served as rows is a document from here on. */
  sending(how: "closed" | "open" | "answer-lost"): void {
    this.takes = how;
    const plan = this.server.plans[this.planId];
    if (how !== "closed" && plan !== undefined) this.server = { ...this.server, plans: { ...this.server.plans, [plan.id]: { ...plan, format: 2 } } };
    this.switched(this.server.switches.saveRoute);
  }

  guests(how: "none" | "open" | "closed", kept: PlanGuestSet = NO_GUESTS.set): void {
    this.keepsGuests = { how, kept };
    const { guests: _before, guestsClosed: _closed, ...server } = this.server;
    const isNobody = kept.cards.length + kept.waiting.length === 0;
    const theirs = isNobody ? NO_GUESTS : { ...NO_GUESTS, revision: 1, set: kept, noticeVersion: PLAN_GUEST_NOTICE_VERSION, changedOn: this.now().slice(0, 10) };
    this.server = how === "none" ? server : { ...server, guests: { [this.planId]: theirs }, ...(how === "closed" ? { guestsClosed: true as const } : {}) };
  }

  private get planId(): string {
    return this.served?.plan.id ?? FIRST_ID;
  }

  private now(): string {
    return new Date(this.clock.wallNow()).toISOString();
  }

  // --- The page -------------------------------------------------------------

  open(request: OpenRequest): Promise<Outcome> {
    if (this.first !== null) return this.first.ref === request.ref ? this.first.answer : Promise.reject(new Error("This page has a plan open already"));
    const answer = this.opened(request);
    this.first = { ref: request.ref, answer };
    return answer;
  }

  private async opened(request: OpenRequest): Promise<Outcome> {
    const ports = this.portsFor(request), ref = this.forced?.begins ?? request.ref;
    const records = createDeviceRecords(ports);
    const isFound = ref === "last" && this.begunBefore !== 0 && this.forced?.keepsNothing !== true;
    if ((this.begunBefore ?? 0) > 0 || isFound) this.wereBegun(ports, records);
    if (isFound || (ref !== "last" && ref !== "new")) request.comesBack?.();
    this.records = this.forced?.keepsNothing === true ? Object.assign(Object.create(records) as DeviceRecords, { place: () => "refused" as const }) : records;
    const come: { outcome: Outcome | null } = { outcome: null };
    void createBridge(ports, this.records, { bridgeVersion: "the kit" }).open({ ...request, ref }).then((given) => { come.outcome = given; });
    // Only an answer that does not come takes any time, and nobody is here to let it go by.
    for (let step = 0; step < OPENING_STEPS && come.outcome === null; step += 1) await this.clock.pass(step === 0 ? 0 : OPENING_STEP_MS);
    if (come.outcome === null) throw new Error("The kit's bridge came to no answer");
    const heard = this.listenedTo(come.outcome);
    this.outcome = heard;
    this.stands();
    return heard;
  }

  /** The plan that is served was begun here the day before yesterday: by whoever is here, or by nobody and with a guest list in it. Another was a week ago. */
  private wereBegun({ device, signIn }: Ports, records: DeviceRecords): void {
    const here = signIn.state(), isNobodys = this.forced?.isNobodys === true;
    const person = isNobodys || here.kind !== "signed-in" ? NOBODY : here.personId;
    if (records.begun(person).length > 0) return;
    const ago = (days: number): string => new Date(this.clock.wallNow() - days * 86_400_000).toISOString();
    records.remember({ planId: this.planId, code: null, venueId: VENUE.id });
    records.begunAre(person, [{ planId: this.planId, at: ago(2), workedAt: ago(2) }, ...(this.begunBefore === 2 ? [{ planId: ANOTHER_ID, at: ago(7), workedAt: ago(7) }] : [])]);
    if (isNobodys) device.set("local", deviceKey(scopeOf(NOBODY, VENUE.id, this.planId), "studio", "list"), JSON.stringify({ rows: [] }));
  }

  private portsFor({ ref, decode, leave = (go): void => { go(); }, version = "not said" }: OpenRequest): Ports {
    const signedOut = this.forced?.signedOut === true || this.as === "maker" || this.as === "link";
    const signIn: SignInState = signedOut ? { kind: "signed-out" } : { kind: "signed-in", personId: PLANNER };
    const random = (bytes: Uint8Array): void => { crypto.getRandomValues(bytes); };
    const own = browserClaims(this.tab, random);
    const ask = (asked: Asked): Promise<NetworkAnswer> => this.ask("ref" in asked && asked.ref === ref ? { ...asked, ref: this.planId } : asked);
    const here = typeof location === "undefined" ? `https://venue.example/studio/?plan=${encodeURIComponent(ref)}` : location.href;
    const goes = (to: string | null): void => { leave(() => { this.left.push(to ?? "again"); }, to); };
    const device: Ports["device"] = this.forced?.begins === undefined || this.forced.keepsNothing !== true ? this.tab : {
      get: () => null, set: () => { throw new DeviceError("refused"); }, remove: () => undefined, keys: () => [], onOtherTab: () => () => undefined,
    };
    return {
      device, large: this.tab.large, clock: this.clock,
      network: {
        history: (of, does, auth) => ask({ what: "history", ref: of, does, auth }), links: (of, does, auth) => ask({ what: "links", ref: of, does, auth }), paper: (of, auth) => ask({ what: "paper", ref: of, auth }), around: (of, auth) => ask({ what: "around", ref: of, auth }), choose: (of, act, auth) => ask({ what: "choose", ref: of, auth, ...act }), load: (of, auth) => ask({ what: "load", ref: of, auth }), state: (of, auth) => ask({ what: "state", ref: of, auth }), withdraw: (of, auth) => ask({ what: "withdraw", ref: of, auth }), claim: (of, auth) => ask({ what: "claim", ref: of, auth }),
        guests: (of, body, auth) => ask({ what: "guests", ref: of, auth, body }), guestsDay: (of, day, auth) => ask({ what: "guests-day", ref: of, auth, day }),
        save: (of, saveId, body, auth) => ask({ what: "save", ref: of, saveId, body, auth }), send: (of, key, body, auth) => ask({ what: "send", ref: of, key, body, auth }), enquire: (key, body, auth) => ask({ what: "enquire", ref: body.configurationId, key, body, auth }), newOpen: () => ask({ what: "new-open" }), make: (body, auth) => ask({ what: "make", body, auth }),
      },
      line: this.company_.port,
      lock: {
        available: true,
        hold: (_name, told) => {
          let waits = true;
          void Promise.resolve().then(() => { if (waits) told(true); });
          return () => { waits = false; };
        },
      },
      signIn: {
        state: () => signIn, onChange: () => () => undefined, here: () => (signedOut ? "nobody" : "unsure"),
        token: () => Promise.resolve(signedOut ? { kind: "signed-out" } : { kind: "token", token: `token of ${PLANNER}` }),
      },
      page: {
        visible: () => true, online: () => this.forced?.offline !== true, on: (event, listener) => this.hears(event, listener),
        askBeforeLeaving: () => undefined, askToKeepStorage: () => undefined, becomes: () => undefined,
        reload: () => { goes(null); }, go: (to) => { goes(addressOf(to, here)); }, viewAddress: (token) => viewAddressOf(token, here), wholeAddress: (ref) => wholeAddressOf(ref, here), planAddress: (planId, opensHere, actId) => planAddressOf(planId, opensHere, here, actId), detailsAddress: detailsAddressOf, sheetAddress: sheetAddressOf,
        savesFile: ({ name }) => { this.files.push(name); }, canSendFile: () => this.sendsFiles, sendsFile: ({ name }) => { this.files.push(name); return Promise.resolve(true); },
      },
      studio: { decode, busy: null, version },
      claims: { ...own, makeNew: () => (this.forced?.keepsNothing === true ? null : own.makeNew()), forPlan: (planId) => (this.as === "maker" && planId === this.planId ? SECRET : own.forPlan(planId)) },
      newId: () => randomId(random), newLinkToken: () => randomToken(random),
    };
  }

  private hears(event: Parameters<PagePort["on"]>[0], listener: () => void): () => void {
    const listeners = this.listeners.get(event) ?? new Set();
    this.listeners.set(event, listeners.add(listener));
    return () => { listeners.delete(listener); };
  }

  private tell(event: Parameters<PagePort["on"]>[0]): void {
    for (const listener of [...this.listeners.get(event) ?? []]) listener();
  }

  /** One request, and the platform's answer to it at once. */
  private async ask(asked: Asked): Promise<NetworkAnswer> {
    await Promise.resolve();
    const { forced } = this;
    if (forced?.offline === true) return { kind: "none", why: "failed" };
    if (forced?.answer !== undefined && (asked.what === "load" || asked.what === "make" || (asked.what === "state" && forced.begins !== undefined))) return forced.answer;
    const { server, answer } = handle(this.server, asked, "this page", this.now());
    this.server = server;
    if (asked.what === "enquire" && this.takes === "answer-lost") {
      this.takes = "open";
      return { kind: "none", why: "failed" };
    }
    if (answer.kind !== "response" || answer.status !== 200) return answer;
    if (asked.what === "send" || asked.what === "withdraw") {
      this.closed = undefined;
      this.switched("open");
      if (asked.what === "withdraw" || this.takes !== "answer-lost") return answer;
      this.takes = "open";
      return { kind: "none", why: "failed" };
    }
    if (asked.what !== "load" && asked.what !== "state") return answer;
    const { data } = answer.json as { readonly data: PlanEnvelopeV1 };
    const { closed } = this;
    const access = {
      ...data.access, as: this.as === "platform" ? this.as : data.access.as,
      ...(closed === undefined ? {} : { mode: closed === null ? "edit" as const : "view" as const, viewReason: closed as PlanViewReason | null }),
    };
    if (asked.what === "state") {
      const { as: _as, can: _can, ...stands } = access;
      return { ...answer, json: { data: { ...data, access: stands } } };
    }
    const { widthM: x, lengthM: y } = HALL;
    const envelope: PlanEnvelopeV1 = {
      // The name in the address is the plan's own short one where it can be: by that the bridge knows the plan again on this device.
      // The platform gives every plan that is begun without an account a short one.
      ...data, access, decisions: this.served?.decisions === undefined || data.plan.revision > 1 ? [] : [...this.served.decisions],
      plan: { ...data.plan, code: ShortCodeSchema.safeParse(this.first?.ref).data ?? (this.as === "maker" || this.as === "link" ? A_CODE : null), guestCount: this.served?.plan.guestCount ?? 0 },
      space: { ...data.space, ...HALL, floorPlanOutline: [{ x: 0, y: 0 }, { x, y: 0 }, { x, y }, { x: 0, y }] },
    };
    this.envelope = envelope;
    return { ...answer, json: { data: forced?.change === undefined ? envelope : forced.change(envelope) } };
  }

  company(names: readonly string[]): void { this.company_.are(names); }

  colleague(change: (document: PlanSentDocumentV1) => PlanSentDocumentV1 = aStepFurther): void {
    const document = this.server.plans[this.planId]?.versions.at(-1)?.document;
    if (document === undefined) throw new Error("The platform has no plan here for a colleague to change");
    this.server = acted(this.server, { type: "colleague-saves", planId: this.planId, document: change(document) }, this.now());
    this.tell("visible");
  }

  reload(): void {
    this.tab = this.tab.reload();
    this.clock.empty();
    this.listeners.clear();
    this.status_.empty();
    this.sending_.empty();
    [this.first, this.outcome, this.records, this.busy, this.signs] = [null, null, null, null, null];
  }

  async tick(ms: number): Promise<void> {
    await this.clock.pass(ms);
    await settled();
  }

  // --- The device -----------------------------------------------------------

  device(fault: DeviceFault, write = 1): void {
    switch (fault) {
      case "refuse":
        this.device_.refuses = true;
        return;
      case "drop-next-write":
      case "full":
        this.planted.push(this.tab.writes + write);
        this.tab.trouble(fault === "full" ? "full from here" : "dropped", write);
        return;
      case "clear":
        this.device_.clear({ told: true });
        break;
      case "other-tab-commit-asleep":
        this.otherTab(false);
        this.unheard += 1;
        return;
      case "other-tab-commit":
      case "other-tab-load":
        this.otherTab(fault === "other-tab-load");
    }
    this.tab.hear();
  }

  /** A second tab of the same person's at the same plan: it moves the first piece, or reads the plan afresh and is told of one more held note. */
  private otherTab(loads: boolean): void {
    const tab = this.device_.tab();
    const records = createDeviceRecords({ device: tab, large: tab.large, clock: this.clock });
    const scope = scopeOf(this.as === "maker" || this.as === "link" ? "anonymous" : PLANNER, VENUE.id, this.planId);
    const look = records.look(scope);
    const base = look.bridge.kind === "record" ? look.bridge.record.base : null;
    if (look.bridge.kind !== "record" || base === null || look.copy?.kind !== "document") throw new Error("No plan is open here for another tab to change");
    if (loads) {
      const { document } = look.copy;
      const one = document.room.pieces.find(({ id }) => !base.heldIds.includes(id));
      if (one === undefined) throw new Error("The plan has no piece that is not held");
      records.write(scope, { ...look.bridge.record, base: { ...base, heldIds: [...base.heldIds, one.id], heldToken: `${base.heldToken}, and one more` } });
    } else {
      const none = (): void => undefined;
      const other = records.openStore({ scope, held: { token: base.heldToken, ids: base.heldIds }, readOnly: () => false, onCommit: none, onKeptOn: none, onOtherTab: none, onSaid: none });
      const room = JSON.parse(other.store.read("room") ?? "null") as { readonly rev: number; readonly objects: readonly { readonly positionX: number }[] };
      other.store.write("room", JSON.stringify({ ...room, rev: room.rev + 1, when: this.now(), objects: room.objects.map((one, at) => (at === 0 ? { ...one, positionX: one.positionX + 0.05 } : one)) }));
      other.end();
      this.elsewhere += 1;
    }
    tab.close();
  }

  // --- What Studio is handed, listened to ------------------------------------

  private listenedTo(outcome: Outcome): Outcome {
    this.says([outcome.words, outcome.detail, ...outcome.actions.map(({ label }) => label)]);
    return {
      ...outcome, plan: outcome.plan === null ? null : this.planOf(outcome.plan),
      act: (id) => {
        this.chosen.push(id);
        return outcome.act(id);
      },
    };
  }

  private planOf(plan: Plan): Plan {
    const { sending } = plan;
    // These two buttons stand on the plan's line as well. What is on their sheets is judged by nobody here.
    plan.sharing.subscribe(({ button }) => { this.says([button]); });
    plan.history.subscribe(({ button }) => { this.says([button]); });
    return {
      ...plan, store: this.storeOf(plan.store, true), tab: this.storeOf(plan.tab, false),
      // Read again each time, as from the bridge itself.
      get about() { return plan.about; },
      get olderTableNumbers() { return plan.olderTableNumbers; },
      get tableNumbering() { return plan.tableNumbering; },
      signs: (signs) => {
        this.signs = signs.map(({ id, sign }) => ({ id, number: Number(/^Table (\d+)$/u.exec(sign)?.[1] ?? 0) || null }));
        plan.signs(signs);
      },
      status: this.status_.over(plan.status),
      sending: {
        ...this.sending_.over(sending),
        open: (questions) => {
          this.sendCalls.push("open");
          sending.open(questions);
        },
        keep: (ask) => { sending.keep(ask); },
        putRight: () => { sending.putRight(); },
        send: (typed) => {
          this.sendCalls.push("send");
          return sending.send(typed);
        },
        close: () => {
          this.sendCalls.push("close");
          sending.close();
        },
      },
      choose: (id) => {
        this.chosen.push(id);
        return plan.choose(id);
      },
      registerBusy: (busy) => {
        this.busy = busy;
        plan.registerBusy(busy);
      },
    };
  }

  private says(lines: readonly (string | null)[]): void {
    for (const line of lines) if (line !== null) this.said.add(line);
  }

  status(state?: Status["state"], cause = ""): void {
    const plan = this.outcome?.plan ?? null;
    if (plan === null || this.envelope === null) throw new Error("No plan is open, so there is no status to show");
    this.status_.show(null);
    // What is only on this device, or only in this tab, the bridge says of the records there are.
    const { deviceOnly } = plan.status.get();
    if (state !== undefined) this.status_.show({ ...rowOf(cause === "" ? state : `${state} ${cause}`, this.envelope, plan.store.keptOn, this.clock.wallNow()), deviceOnly });
  }

  form(name?: string): void {
    if ((this.outcome?.plan ?? null) === null || this.envelope === null) throw new Error("No plan is open, so there is no form to show");
    this.sending_.show(name === undefined ? null : formNamed(name, this.envelope, this.clock.wallNow()));
  }

  /** What Studio keeps for this tab alone is counted, and is no change of the plan. */
  private storeOf(store: PlanStore, ofThePlan: boolean): PlanStore {
    const through = (inner: StoreCalls): StoreCalls => ({
      read: (name) => this.called(name, "read", () => inner.read(name)),
      write: (name, text, options) => this.called(name, "write", () => inner.write(name, text, options)),
      remove: (name) => this.called(name, "remove", () => inner.remove(name)),
      names: (prefix) => this.called(prefix ?? "", "names", () => inner.names(prefix)),
    });
    const outer = through(store);
    const noted = <Given extends Receipt | null>(label: string, act: () => Given): Given => {
      if (!ofThePlan) return act();
      const before = this.room(store);
      const receipt = act();
      if (receipt !== null && !receipt.joined && receipt.names.length > 0) this.notices.push({ label, names: receipt.names, room: whatChanged(before, this.room(store)) });
      return receipt;
    };
    return {
      ...outer,
      write: (name, text, options) => noted("one write", () => outer.write(name, text, options)),
      remove: (name) => noted("one removal", () => outer.remove(name)),
      transaction: (label, work) => noted(label, () => {
        try {
          return store.transaction(label, (tx) => work(through(tx)));
        } catch (error) {
          this.refused(error, "write");
          throw error;
        }
      }),
      subscribe: (listener) => store.subscribe(listener),
      onKeptOn: (listener) => store.onKeptOn(listener),
      get keptOn() { return store.keptOn; },
      get lastRefusal() { return store.lastRefusal; },
    };
  }

  private room(store: PlanStore): Room {
    const read = (name: string): string | null => {
      try {
        return store.read(name);
      } catch {
        return null;
      }
    };
    return roomOf(read("room"), read("groups"));
  }

  private called<Given>(name: string, call: Call["call"], act: () => Given): Given {
    const known = recordNamed(name);
    const changes = known?.looking !== true && (call === "write" || (call === "remove" && known?.use !== "device-only"));
    if (changes && (this.outcome?.plan?.status.get().readOnly ?? null) !== null) this.tried += 1;
    try {
      const given = act();
      this.calls.push({ name, call, refused: null });
      return given;
    } catch (error) {
      if (!this.refused(error, call, name)) this.calls.push({ name, call, refused: null });
      throw error;
    }
  }

  /** A refusal is told once, however far out it is thrown on. */
  private refused(error: unknown, call: Call["call"], name?: string): boolean {
    if (!(error instanceof StoreRefusal)) return false;
    if (this.counted.has(error)) return true;
    this.counted.add(error);
    const names = name === undefined ? (error.names.length === 0 ? [""] : error.names) : [name];
    this.calls.push(...names.map((one) => ({ name: one, call, refused: error.reason })));
    return true;
  }

  private rawCall(key: string, call: string): void {
    this.raw.push({ key, call });
    if (this.outcome === null) this.early = true;
  }

  watch(storage: Storage): Storage {
    return watched(storage, (key, call) => { this.rawCall(key, call); });
  }

  // --- The report -----------------------------------------------------------

  /** The store as it is under Studio's hands, asked without being counted. */
  private texts(): ReadonlyMap<string, string | null> {
    const { tab } = this;
    const scope = scopeOf(this.as === "maker" || this.as === "link" || this.forced?.signedOut === true ? "anonymous" : PLANNER, VENUE.id, this.planId);
    if (this.records === null || (this.outcome?.plan ?? null) === null || tab.dead) return new Map();
    const none = (): void => undefined;
    const opened = this.records.openStore({ scope, held: { token: "", ids: [] }, readOnly: () => true, onCommit: none, onKeptOn: none, onOtherTab: none, onSaid: none });
    const names = new Set(["room", "groups", "count", "seed", ...opened.store.names()]);
    const texts = new Map([...names].map((name) => [name, opened.store.read(name)] as const));
    opened.end();
    return texts;
  }

  private stands(): void {
    this.standing = this.texts();
  }

  forget(): void {
    [this.calls, this.notices, this.raw, this.chosen, this.sendCalls, this.left, this.tried, this.elsewhere, this.unheard] = [[], [], [], [], [], [], 0, 0, 0];
    this.stands();
  }

  report(): Report {
    const now = this.texts();
    const room = roomOf(now.get("room") ?? null, now.get("groups") ?? null);
    const plan = this.outcome?.plan ?? null;
    const held = plan?.held.ids() ?? [];
    const words = this.served === null ? [] : planListedTexts(this.served.document).filter(({ field, text }) => (field === "notes" || field === "label") && text.trim() !== "").map(({ text }) => text);
    const { outcome } = this;
    return {
      ref: this.first?.ref ?? null, expect: this.served?.expect ?? null,
      outcome: outcome === null ? null : { kind: outcome.kind, code: outcome.code, issues: outcome.issues, hasPlan: plan !== null },
      calls: [...this.calls], notices: [...this.notices], rawStorage: [...this.raw], entryBeforeOpen: this.early,
      records: [...new Set([...this.standing.keys(), ...now.keys()])].map((name) => ({ name, same: (this.standing.get(name) ?? null) === (now.get(name) ?? null) })),
      pieces: room.pieces.map(({ id, base, positionX, positionZ, rotationY }) => ({ id, base, positionX, positionZ, rotationY })),
      held, notes: new Set([...held, ...room.pieces.filter(({ noted }) => noted).map(({ id }) => id)]).size,
      limit: plan?.limits.pieces ?? 0, olderTableNumbers: (plan?.olderTableNumbers ?? []).flatMap(({ id, number }) => (number === null ? [] : [{ id, number }])), status: plan?.status.get() ?? null,
      sending: plan === null ? null : withoutTheName(plan.sending.get()), isNameGiven: (text) => plan?.sending.get().form?.name?.value === text,
      isAnswerGiven: (label, text) => plan?.sending.get().form?.ask?.some((one) => one.label === label && one.value === text) === true,
      sendCalls: [...this.sendCalls], said: [...this.said].filter((line) => line !== ""),
      signs: this.signs, changedElsewhere: this.elsewhere, changedUnheard: this.unheard, triedWhileViewOnly: this.tried, busy: this.busy === null ? null : this.busy(), chosen: [...this.chosen], left: [...this.left],
      faultsMet: this.planted.filter((write) => write <= this.tab.writes).length,
      holdsWords: (text) => words.some((one) => text.includes(one)),
    };
  }
}

let kit: Kit | null = null;

/** A page of its own, with nothing served yet. The one before it is over. */
export function control(): FakeControl {
  return afresh();
}

function afresh(): Kit {
  kit?.unwatch();
  kit = new Kit();
  return kit;
}

/** As the real bridge's `open`, and for the page that the last `control` made. */
export const open: Open = (request) => (kit ?? afresh()).open(request);
