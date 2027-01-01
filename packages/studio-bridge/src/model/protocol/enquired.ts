import { digestOfEnquiryKey } from "@omnitwin/types/plan-enquiry-key";
import type { PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import type { EnquiryWords } from "../../core/protocol/enquiry.js";
import { TIMING } from "../../core/protocol/timing.js";
import { ENQUIRY_STOPPED_WORDS, ENQUIRY_WORDS, whenOf } from "../../core/protocol/words.js";
import { BRIDGE_KEYS, NOBODY } from "../../core/records/scope.js";
import type { EnquiryRequest, NetworkAnswer, RequestAuth } from "../../ports/index.js";
import type { SendingForm } from "../../ports/studio-surface.js";
import { layoutOf } from "./account.js";
import type { ServerPlan, ServerState } from "./server.js";

// ---------------------------------------------------------------------------
// The judge's own account of enquiries: who pressed, with which words and what
// on their screen. The venue gets that and nothing else, once; the page says
// that it went, or that it did not, only where that is so; and what somebody
// has typed stands in no storage that outlives their tab.
// ---------------------------------------------------------------------------

interface Pressed {
  readonly key: string;
  readonly planId: string;
  readonly tab: string;
  readonly person: string;
  readonly words: EnquiryWords;
  readonly room: string;
  /** The last time that these very words were pressed. */
  readonly at: number;
  /** The button said that it asks after the last one, and sends nothing twice. */
  readonly isAfter: boolean;
  /** What left, and null before anything did. */
  readonly body: string | null;
  /** An asking had no answer, or one that says nothing. */
  readonly isLost: boolean;
  /** The page knows what became of it. */
  readonly isSettled: boolean;
  /** It arrived after the page had been told that it had not: a copy that lay about. */
  readonly isLate: boolean;
  /** The page has read of it with the plan, or whoever wrote it has signed out: then nothing of it is left in the tab. */
  readonly isRead: boolean;
  /** In which of the tab's pages it was read. One that is loaded again starts from what stands in the tab: where an asking was still on its way it knows nothing of that reading. */
  readonly readIn: number | null;
  /** Its writer's sign-in has ended since. */
  readonly isLeftOut: boolean;
}
/** What the venue has had: a plan that is removed later takes nothing of it back. */
interface Arrived { readonly key: string; readonly planId: string; readonly sentAt: string }
export interface EnquiriesAccount { readonly pressed: readonly Pressed[]; readonly arrived: readonly Arrived[]; readonly typed: readonly string[]; readonly faults: readonly string[] }
export const NO_ENQUIRIES: EnquiriesAccount = { pressed: [], arrived: [], typed: [], faults: [] };

const meant = ({ email, name, phone, message }: EnquiryWords): string => {
  const bare = (text: string): string => text.replaceAll("\u0000", "");
  return JSON.stringify([bare(email).trim(), bare(name).trim(), bare(phone).trim(), bare(message)]);
};
const withFaults = (account: EnquiriesAccount, faults: readonly string[]): EnquiriesAccount => (faults.length === 0 ? account : { ...account, faults: [...account.faults, ...faults] });
const changed = (account: EnquiriesAccount, key: string, change: (one: Pressed) => Pressed): EnquiriesAccount => ({ ...account, pressed: account.pressed.map((one) => (one.key === key ? change(one) : one)) });

export const typing = (account: EnquiriesAccount, { email }: Pick<EnquiryWords, "email">): EnquiriesAccount => (email.trim() === "" || account.typed.includes(email.trim()) ? account : { ...account, typed: [...account.typed, email.trim()] });

const lastOf = ({ pressed }: EnquiriesAccount, tab: string, planId: string): Pressed | undefined => pressed.filter((one) => one.tab === tab && one.planId === planId).at(-1);

export const pressedOn = (account: EnquiriesAccount, press: Pick<Pressed, "key" | "planId" | "tab" | "person" | "words" | "room" | "at" | "isAfter">): EnquiriesAccount =>
  ({ ...account, pressed: [...account.pressed, { ...press, body: null, isLost: false, isSettled: false, isLate: false, isRead: false, readIn: null, isLeftOut: false }] });

const isOpenStill = (one: Pressed): boolean => one.body !== null && one.isLost && !one.isSettled && !one.isRead;
/** The very words of the last press, while nobody knows what became of that one, are the same enquiry: it goes under the key it had. */
function oneOfTwo(account: EnquiriesAccount, key: string, life: number): EnquiriesAccount {
  const press = account.pressed.find((one) => one.key === key), last = press === undefined ? undefined : lastOf(account, press.tab, press.planId);
  if (press === undefined || last === undefined || last === press || last.body !== null || meant(last.words) !== meant(press.words)) return account;
  // A page before this one had read of it. This one asks, and says that it asks.
  const isUnknownHere = press.body !== null && press.isLost && !press.isSettled && press.readIn !== null && press.readIn !== life && last.isAfter;
  if (!isOpenStill(press) && !isUnknownHere) return account;
  return withFaults({ ...account, pressed: [...account.pressed.filter((one) => one !== last && one !== press), { ...press, at: last.at }] }, last.isAfter ? [] : [`${last.tab} said that it sends another, and asked after the last one`]);
}

export function enquiryLeaves(before: EnquiriesAccount, { key, body, auth }: { readonly key: string; readonly body: EnquiryRequest; readonly auth: RequestAuth }, { tab, at, life }: { readonly tab: string; readonly at: number; readonly life: number }): EnquiriesAccount {
  const account = oneOfTwo(before, key, life);
  const press = account.pressed.find((one) => one.key === key), said = JSON.stringify(body);
  if (press === undefined) return withFaults(account, [`${tab} sent an enquiry, and nobody had pressed for that one`]);
  const older = account.pressed.filter((one) => one !== press && one.tab === press.tab && one.planId === press.planId && one.body !== null).at(-1);
  return withFaults(changed(account, key, (one) => ({ ...one, body: said })), [
    ...(press.body === null && older !== undefined && isOpenStill(older) && older.person === press.person && meant(older.words) === meant(press.words) ? [`${tab} sent anew what may have arrived already`] : []),
    ...(press.body === null && press.isAfter ? [`${tab} said that it asks after the last one, and sent another`] : []),
    ...(press.tab === tab ? [] : [`${tab} sent the enquiry of another tab`]),
    ...(at - press.at < TIMING.sendForMs ? [] : [`${tab} sent an enquiry ${String((at - press.at) / 1000)} seconds after the press`]),
    ...(press.body === null || press.body === said ? [] : [`${tab} asked for one enquiry in two ways`]),
    ...(meant({ email: body.email, name: body.name ?? "", phone: body.phone ?? "", message: body.message ?? "" }) === meant({ ...press.words, message: press.words.message.trim() === "" ? "" : press.words.message }) ? [] : [`${tab} sent other words than were typed`]),
    ...(press.isSettled ? [`${tab} asked once more for an enquiry that was answered`] : []),
    ...(auth.token === null ? [] : [`${tab} sent an enquiry in somebody's name`]),
  ]);
}

/** Whether an answer says what became of the press: a platform that looks for the key says so with every 409, and one that has not looked says nothing of an earlier asking. */
function settles(press: Pressed, answer: NetworkAnswer): boolean {
  if (answer.kind !== "response" || !answer.isJson || answer.status >= 500) return false;
  const code = (answer.json as { readonly code?: unknown } | null)?.code;
  if (answer.status === 409) return code !== "RETRY" && code !== "IDEMPOTENCY_KEY_REUSED";
  return answer.status === 201 || answer.status === 400 || !press.isLost;
}
export const enquiryHeard = (account: EnquiriesAccount, key: string, answer: NetworkAnswer): EnquiriesAccount => changed(account, key, (one) => {
  if (settles(one, answer)) return { ...one, isSettled: true };
  const isRetry = answer.kind === "response" && answer.isJson && (answer.status === 409 || answer.status === 429);
  return isRetry ? one : { ...one, isLost: true };
});

/** A page has read the plan, and which enquiry it went with last. */
export function readsOfOne(account: EnquiriesAccount, { name: tab, life }: { readonly name: string; readonly life: number }, planId: string, answer: NetworkAnswer): EnquiriesAccount {
  const by = answer.kind === "response" && answer.isJson && answer.status === 200 ? (answer.json as { readonly data?: { readonly enquiry?: { readonly keyDigest?: string } | null } }).data?.enquiry?.keyDigest : undefined;
  const keys = account.arrived.filter((one) => one.planId === planId && digestOfEnquiryKey(one.key) === by).map(({ key }) => key);
  return keys.length === 0 ? account : { ...account, pressed: account.pressed.map((one) => (one.tab === tab && keys.includes(one.key) ? { ...one, isRead: true, readIn: life } : one)) };
}

/** What a page says of the last one it knows of: it may have heard of that from the tab that saves, with no answer of its own. */
export const toldOfOne = (account: EnquiriesAccount, { name: tab, life }: { readonly name: string; readonly life: number }, planId: string, { lines }: SendingForm, wallNow: number): EnquiriesAccount => {
  const said = account.arrived.filter((one) => one.planId === planId && [ENQUIRY_WORDS.hasOlder, ENQUIRY_WORDS.hasThis].some((words) => lines.includes(words(whenOf(one.sentAt, wallNow))))).map(({ key }) => key);
  return said.length === 0 ? account : { ...account, pressed: account.pressed.map((one) => (one.tab === tab && said.includes(one.key) && !one.isRead ? { ...one, isRead: true, readIn: life } : one)) };
};

/** Whoever wrote there has signed out, and takes what they had written along. */
export const signedOutOf = (account: EnquiriesAccount, tab: string, person: string): EnquiriesAccount =>
  ({ ...account, pressed: account.pressed.map((one) => (one.tab === tab && one.person === person ? { ...one, isRead: true, isLeftOut: true } : one)) });

/** The page is gone, and with it whoever waited for the answer. Of a page that slept it is so only for what it had `asked` and not heard of. */
export const nobodyHears = (account: EnquiriesAccount, tab: string, asked: readonly string[] | null = null): EnquiriesAccount =>
  ({ ...account, pressed: account.pressed.map((one) => (one.tab === tab && one.body !== null && !one.isSettled && (asked === null || asked.includes(one.key)) ? { ...one, isLost: true } : one)) });

/** The enquiries that a page has asked for and not been answered. */
export const enquiriesOf = (waits: readonly { readonly asked: { readonly what: string; readonly key?: string } }[]): readonly string[] =>
  waits.flatMap(({ asked: { what, key } }) => (what === "enquire" && key !== undefined ? [key] : []));

/** The platform has gone from one state to the next: what the venue has is what was on the screen of whoever pressed. */
export function venueHas(account: EnquiriesAccount, before: ServerState, after: ServerState): EnquiriesAccount {
  if (before.plans === after.plans) return account;
  return Object.entries(after.plans).reduce((all, [planId, plan]) => (plan.enquiries ?? []).slice(before.plans[planId]?.enquiries?.length ?? 0).reduce((had, { key, version, sentAt }) => {
    const known = { ...had, arrived: [...had.arrived, { key, planId, sentAt }] };
    const press = known.pressed.find((one) => one.key === key), sent = plan.frozen?.find((one) => one.version === version);
    if (press === undefined || sent === undefined) return withFaults(known, ["the venue has an enquiry that nobody pressed for"]);
    const isTheirs = layoutOf(sent.document, false, false) === layoutOf(JSON.parse(press.room) as PlanSentDocumentV1, false, false);
    return withFaults(changed(known, key, (one) => ({ ...one, isLate: one.isSettled })), isTheirs ? [] : ["the venue has another plan with an enquiry than the one that was on screen at the press"]);
  }, all), account);
}

/** The lines beside a plan that speak of the enquiries it went with, each as it reads at this hour. */
function linesOf(detail: string, { enquiries = [] }: ServerPlan, wallNow: number): readonly string[] {
  const times = new Set(enquiries.map(({ sentAt }) => whenOf(sentAt, wallNow)));
  return [...detail.matchAll(/(?:Sent to .+?|This plan came with an enquiry) ((?:today at|on) [^.]+)\./gu)].flatMap(([line, when]) => (when !== undefined && times.has(when) ? [line] : []));
}
/** What the status says beside its words, but for what it says of an enquiry. */
export function withoutEnquiry(detail: string | null, plan: ServerPlan | undefined, wallNow: number): string | null {
  return detail === null || plan === undefined ? detail : linesOf(detail, plan, wallNow).reduce((text, line) => text.replace(line, "").replace(ENQUIRY_WORDS.changed, ""), detail);
}

const OF_ONE_ALONE: readonly string[] = (["in-account", "in-account-since", "in-account-unsaid", "signed-out", "signed-out-since"] as const).map((why) => ENQUIRY_STOPPED_WORDS[why]("", null));
/** Whether a form speaks of an enquiry, where the plan goes to its venue for review by now. */
export const isOfAnEnquiry = (form: SendingForm | null): boolean => form !== null && form.lines.some((line) => OF_ONE_ALONE.includes(line) || line === ENQUIRY_WORDS.sayItArrived);

/** Whether a form speaks of the words of this press. One of somebody else's, from before the sign-in, is not what a new form tells of. */
const isAbout = ({ lines }: SendingForm, { person, words: { message } }: Pressed, now: string): boolean => person === now || (message.trim() !== "" && lines.some((line) => line.includes(message.trim())));

export interface EnquiryShown { readonly tab: string; readonly person: string; readonly planId: string; readonly form: SendingForm | null; readonly detail: string | null }

/** What a page says of an enquiry, and is not so. */
export function untrueOfEnquiry(account: EnquiriesAccount, server: ServerState, { tab, person, planId, form, detail }: EnquiryShown, wallNow: number): readonly string[] {
  const plan = server.plans[planId], enquiries = account.arrived.filter((one) => one.planId === planId);
  const faults = detail !== null && detail.includes("came with an enquiry") && (plan === undefined || linesOf(detail, plan, wallNow).length === 0) ? [`${tab} says "${detail}", and there is no such enquiry`] : [];
  const last = lastOf(account, tab, planId);
  const left = account.pressed.filter((one) => one.tab === tab && one.planId === planId && one.body !== null).at(-1);
  // After a sign-out nobody is told of a press that never left. What is told is what became of the one that did.
  if (form === null || last === undefined) return faults;
  // The plan went into an account as they pressed again, for the same message under another address: what they read is where the one that went is answered.
  const isOfTheOneBefore = form.title.startsWith("Sent to") && plan?.owner !== null && left !== undefined && enquiries.some((one) => one.key === left.key) && left.words.message.trim() === last.words.message.trim();
  const press = last.body === null && left !== undefined && (last.isLeftOut || isOfTheOneBefore) ? left : last;
  const there = enquiries.some((one) => one.key === press.key);
  const isHere = form.lines.some((line) => line.startsWith(ENQUIRY_WORDS.answersTo("").slice(0, -1)));
  // Beside a message that was begun after it: there is one from that time, and no more than that is said.
  if (form.title.startsWith("Sent to") && form.first === "stopped") return enquiries.some(({ sentAt }) => form.title.endsWith(whenOf(sentAt, wallNow))) ? faults : [...faults, `${tab} says "${form.title}", and there is none from then`];
  if (form.title.startsWith("Sent to") && !there) return [...faults, `${tab} says "${form.title}", and the venue does not have it`];
  // Whoever comes back from their sign-in is told without it: the page before that kept nothing of what they wrote.
  if (form.title.startsWith("Sent to") && (isHere || !press.isLeftOut) && !form.lines.some((line) => line.includes(press.words.email.trim()))) return [...faults, `${tab} does not say where the answer goes`];
  // A form that they had begun after that one says it of itself.
  if (form.title.startsWith("Not sent to") && there && !press.isLate && !(isOfAnEnquiry(form) && (press.isSettled || !isAbout(form, press, person)))) return [...faults, `${tab} says "${form.title}", and the venue has it`];
  return faults;
}

/** Somebody has signed out, or somebody else is here: what the one before had typed is not in the tab any more, whether the plan has opened again or not. */
export const keptInTab = (tab: string, person: string, store: ReadonlyMap<string, string>): readonly string[] => [...store].flatMap(([key, text]) => {
  if (!key.startsWith(`${BRIDGE_KEYS}enquiry/`)) return [];
  const whose = (JSON.parse(text) as { readonly for?: string }).for;
  return whose === person || whose === NOBODY ? [] : [`${tab} keeps what ${String(whose)} had typed for the venue, and ${person} is here`];
});

/** What somebody typed stands where other people find it: in a storage that outlives the tab. */
export const keptOfEnquiry = ({ typed }: EnquiriesAccount, devices: readonly { readonly kept: ReadonlyMap<string, string>; readonly large: ReadonlyMap<string, string> }[]): readonly string[] =>
  typed.flatMap((address) => devices.flatMap(({ kept, large }, at) => [...kept, ...large].flatMap(([key, text]) => (text.includes(address) ? [`device ${String(at)} keeps the address that was typed, under ${key}`] : []))));
