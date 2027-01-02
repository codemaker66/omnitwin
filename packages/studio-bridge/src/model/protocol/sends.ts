import { ConfigurationReviewStatusSchema, isPlannerEditable, type ConfigurationReviewStatus, type PlanReader } from "@omnitwin/types";
import type { PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import type { PlanSendRequest } from "@omnitwin/types/plan-send";
import { TIMING } from "../../core/protocol/timing.js";
import { NOTICE_WORDS, whenOf } from "../../core/protocol/words.js";
import type { NetworkAnswer } from "../../ports/index.js";
import type { SendingForm, Status, VenueAnswered } from "../../ports/studio-surface.js";
import { layoutOf } from "./account.js";
import type { ServerPlan, ServerState } from "./server.js";

// ---------------------------------------------------------------------------
// The judge's own account of sending a plan: who pressed "Send it now", when,
// and what was on their screen. Everything that leaves, everything the venue
// gets and everything a page says of it is held to that.
// ---------------------------------------------------------------------------

/** One press on a form that could be pressed, written down as it is made. */
export interface Pressed {
  /** The one id that the page made for it. */
  readonly key: string;
  readonly planId: string;
  readonly device: number;
  readonly person: string;
  /** The page it was pressed in; and whether that one sends for itself, with no lock to give or with its work in that tab only. Then it says so of itself alone. */
  readonly by: string;
  readonly isAlone: boolean;
  readonly room: string;
  /** What stood in the field before they typed, and what stood there as they pressed. */
  readonly field: string;
  readonly name: string;
  /** In milliseconds. */
  readonly at: number;
  /** The pages that had the plan open at that device then. One that is opened later sends nothing of it. */
  readonly pages: readonly string[];
}

/**
 * Of a send that has left: what it said; who waits to hear of it, until an answer to it or the plan itself has been read
 * there; and whether the platform has said that it does not have it. A copy of it that lay about for minutes and is taken
 * after that is nobody's fault here: the plan's next reading says so.
 */
interface Left { readonly body: string; readonly by: string; readonly waits: string | null; readonly isRefused: boolean; /** Who read the plan last since, and where its review stood. Beside another page's later reading, what one had read before says nothing. */ readonly read: { readonly page: string; readonly status: string } | null }

export interface SendsAccount {
  readonly pressed: readonly Pressed[];
  readonly left: Readonly<Record<string, Left>>;
  /** Every time at which the plan went to its venue, whoever sent it. */
  readonly times: readonly string[];
  /** What each page of a session was told last of the plan's review, and how it had gone by then (`goneBy`). The searches keep none of it: it would make two worlds of one. */
  readonly told: Readonly<Record<string, { readonly status: ConfigurationReviewStatus; readonly answeredAt: string | null; readonly isRead: boolean; readonly gone: string }>>;
  readonly faults: readonly string[];
}
export const NO_SENDS: SendsAccount = { pressed: [], left: {}, times: [], told: {}, faults: [] };

const withFaults = (account: SendsAccount, faults: readonly string[]): SendsAccount => (faults.length === 0 ? account : { ...account, faults: [...account.faults, ...faults] });
export const withPress = (account: SendsAccount, press: Pressed): SendsAccount => ({ ...account, pressed: [...account.pressed, press] });

/** What somebody means who types a name: nothing before it or after it, and no null character, which only a paste can bring. */
const meant = (name: string): string => name.replaceAll("\u0000", "").trim();

/** A send leaves. `who` is everybody that one tab sends for; `isBehind`: another tab has written something that this one has still to hear of. */
export function leaves(account: SendsAccount, { key, body }: { readonly key: string; readonly body: unknown }, { page, person, who, at, isBehind }: { readonly page: string; readonly person: string; readonly who: string; readonly at: number; readonly isBehind: boolean }): SendsAccount {
  const press = account.pressed.find((one) => one.key === key);
  const said = JSON.stringify(body);
  const before = account.left[key];
  const { name } = body as PlanSendRequest;
  const faults = press === undefined ? [`${page} sent the plan, and nobody had pressed`] : [
    ...(press.person === person ? [] : [`${page} sent the plan for somebody else than pressed`]),
    ...(press.pages.includes(page) ? [] : [`${page} was opened after the press, and sent the plan`]),
    ...(at - press.at < TIMING.sendForMs ? [] : [`${page} sent the plan ${String((at - press.at) / 1000)} seconds after the press`]),
    ...(before === undefined || before.body === said ? [] : [`${page} asked for one send in two ways`]),
    ...(name === undefined || name === meant(press.name) ? [] : [`${page} sent the plan under a name that nobody had typed`]),
    ...(name === undefined && meant(press.name) !== meant(press.field) ? [`${page} sent the plan without the name that was typed`] : []),
    // Where it could not know of the first, the platform keeps the two apart.
    ...Object.entries(account.left).filter(([other, { waits }]) => !isBehind && other !== key && waits === who).map(() => `${page} began a second send, and nobody knew what became of the first`),
  ];
  return withFaults({ ...account, left: { ...account.left, [key]: { body: said, by: who, waits: who, isRefused: before?.isRefused ?? false, read: before?.read ?? null } } }, faults);
}

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null;

/** Something was read there that says what became of a send: its own answer, or the plan. `page`: the one that waited for it; null where nobody did any more. */
export function readThere(account: SendsAccount, who: string, page: string | null, answer: Extract<NetworkAnswer, { readonly kind: "response" }>): SendsAccount {
  if (!Object.values(account.left).some(({ by }) => by === who)) return account;
  const data = isObject(answer.json) ? answer.json["data"] : null;
  const review = isObject(data) ? data["review"] : null;
  const read = page !== null && isObject(review) && typeof review["status"] === "string" ? { page, status: review["status"] } : null;
  return { ...account, left: Object.fromEntries(Object.entries(account.left).map(([key, one]) => [key, one.by === who ? { ...one, waits: null, read: read ?? one.read } : one])) };
}

/** Which of its sends to its venue was a plan's last. By the time alone two in one second would be the same. */
export const goneBy = (plan: ServerPlan | undefined): string => `${plan?.sentAt ?? "never"}, ${String(plan?.sends?.length ?? 0)}`;

/** A page has heard where the review stands: from the plan, or from the answer to a withdrawal. After the minute's question it reads the plan; and one that opens, for which `answer` is null, can go by what the device keeps beside another, for a minute at most. */
export function toldThere(account: SendsAccount, page: string, answer: Extract<NetworkAnswer, { readonly kind: "response" }> | null, gone: string): SendsAccount {
  if (answer === null) return { ...account, told: Object.fromEntries(Object.entries(account.told).filter(([name]) => name !== page)) };
  const json = isObject(answer.json) ? answer.json : {};
  const data = isObject(json["data"]) ? json["data"] : {};
  const review = isObject(data["review"]) ? data["review"] : {};
  const said = ConfigurationReviewStatusSchema.safeParse(review["status"] ?? data["reviewStatus"] ?? json["currentStatus"]);
  const answeredAt = typeof review["answeredAt"] === "string" ? review["answeredAt"] : null;
  return said.success ? { ...account, told: { ...account.told, [page]: { status: said.data, answeredAt, isRead: review["status"] !== undefined, gone } } } : account;
}

/** The platform has answered one. What it says before it has looked for the key, and when it is busy, says nothing of an earlier copy. */
export function answeredThere(account: SendsAccount, key: string, answer: NetworkAnswer): SendsAccount {
  const left = account.left[key];
  if (left === undefined || answer.kind !== "response" || answer.status !== 409 || (answer.json as { readonly code?: unknown }).code === "RETRY") return account;
  return { ...account, left: { ...account.left, [key]: { ...left, isRefused: true } } };
}

/** The platform has gone from one state to the next: what the venue has got is what was on the screen of whoever pressed. */
export function reached(account: SendsAccount, before: ServerState, after: ServerState): SendsAccount {
  if (before.plans === after.plans) return account;
  const faults: string[] = [];
  const times = new Set(account.times);
  for (const [planId, plan] of Object.entries(after.plans)) {
    if (plan.sentAt !== null) times.add(plan.sentAt);
    for (const { key, revision } of (plan.sends ?? []).slice(before.plans[planId]?.sends?.length ?? 0)) {
      const press = account.pressed.find((one) => one.key === key);
      // Somebody else's, from their own browser.
      if (press === undefined) continue;
      const sent = plan.versions.find((version) => version.revision === revision);
      if (sent === undefined || layoutOf(sent.document) !== layoutOf(JSON.parse(press.room) as PlanSentDocumentV1)) faults.push("the venue has another plan than the one that was on screen at the press");
    }
  }
  return withFaults(times.size === account.times.length ? account : { ...account, times: [...times] }, faults);
}

const AWAY: ReadonlySet<Status["cause"]> = new Set<Status["cause"]>(["signed-out", "gone", "no-access", "sign-in-or-not-found"]);

/** Whether a status tells somebody that they are not signed in any more, or may not open the plan. Asked to choose between two versions, they are told so beside that. */
export const saysAway = ({ cause, detail }: Pick<Status, "cause" | "detail">): boolean => AWAY.has(cause) || detail?.includes("Your sign-in has ended.") === true;

export interface SendShown {
  readonly name: string;
  /** It sends for itself: what is pressed in another tab it does not hear of. */
  readonly isAlone: boolean;
  readonly device: number;
  readonly person: string;
  readonly planId: string;
  readonly form: SendingForm | null;
  /** The form was opened anew, and nothing has been pressed in it. */
  readonly asksAnew?: boolean;
  /** What it says of the venue's answer. */
  readonly answer: VenueAnswered | null;
  /** Who they are to the plan by the page's own record. Whoever has only its link is not told what the venue wrote. */
  readonly knownAs: () => PlanReader | null;
  /** Whoever is at it may not open the plan any more, or is not signed in now. */
  readonly isAway: boolean;
  /** What the status says beside its words. */
  readonly detail: string | null;
  /** It has asked for the plan, and has not been answered yet. */
  readonly isReading: boolean;
  /** They are signed out, or the plan is not open to them now: whatever the status says first, what the venue answered is not shown. */
  readonly mayNotSee: boolean;
}

/** What the page says of each answer. */
const ANSWERED: Readonly<Partial<Record<ConfigurationReviewStatus, RegExp>>> = { changes_requested: /\basked for changes\b/u, rejected: /\bturned this plan down\b/u, approved: /\bapproved this plan\b/u };

/** The venue's answer is the one the page was told of last, and what the venue wrote with that one: no earlier round's, and nobody else's plan's. Whoever may not see the plan any more is shown nothing of it. */
function untrueOfAnswer(heard: SendsAccount["told"][string] | undefined, { plans }: Pick<ServerState, "plans">, { name, planId, answer, knownAs, isAway, mayNotSee }: Pick<SendShown, "name" | "planId" | "answer" | "knownAs" | "isAway" | "mayNotSee">, wallNow: number): readonly string[] {
  const given = heard !== undefined && (heard.status === "changes_requested" || heard.status === "rejected");
  if (isAway) return answer === null ? [] : [`sent: ${name} says "${answer.words}", and the plan is not theirs to see now`];
  // Told by the answer to a withdrawal alone, a page with work of its own waits for the plan itself. And the window beside it can have read since that the plan was sent again.
  const stands = heard !== undefined && plans[planId]?.review === heard.status && goneBy(plans[planId]) === heard.gone;
  if (answer === null) return (given || heard?.status === "approved") && heard.isRead && stands && !mayNotSee ? [`sent: ${name} says nothing of the venue's answer, and had been told that the plan was ${heard.status}`] : [];
  const { words, note, missing, approved } = answer;
  // It hears from the device too, of what the window beside it has read: an answer that stands at the venue is never one of before.
  const isSo = ANSWERED[plans[planId]?.review ?? "draft"]?.test(words) === true;
  if (approved) return heard === undefined || heard.status === "approved" || isSo || !heard.isRead ? [] : [`sent: ${name} says "${words}", and had been told that the plan was ${heard.status}`];
  const known = plans[planId]?.answers ?? [];
  const isTheLast = isSo && known.length > 0 && words.includes(whenOf(known[known.length - 1]?.at ?? "", wallNow));
  const its = known.find((one) => one.note !== null && one.note === note);
  const then = note === null && missing === null ? known.filter((one) => words.includes(whenOf(one.at, wallNow))) : [];
  return [
    // Told so by the answer to a withdrawal alone, it can still hear an older reading from the tab beside it, until the plan is read.
    ...(heard === undefined || given || isSo || !heard.isRead ? [] : [`sent: ${name} says "${words}", and had been told that the plan was ${heard.status}`]),
    ...(note === null || its !== undefined ? [] : [`sent: ${name} shows a note that the venue never wrote on this plan`]),
    ...(its === undefined || words.includes(whenOf(its.at, wallNow)) ? [] : [`sent: ${name} says "${words}", over what the venue wrote ${whenOf(its.at, wallNow)}`]),
    ...(!given || heard.answeredAt === null || isTheLast || words.includes(whenOf(heard.answeredAt, wallNow)) ? [] : [`sent: ${name} says "${words}", and had been told of the answer given ${whenOf(heard.answeredAt, wallNow)}`]),
    ...(then.length === 0 || then.some((one) => one.note === null) || knownAs() === "link" ? [] : [`sent: ${name} says "${words}", and neither what the venue wrote nor that it is not there`]),
    ...(missing === null || !given || !heard.isRead ? [] : [`sent: ${name} says that what the venue wrote is not there, and had read it`]),
  ];
}

/** What a page says of a send that is not so. `coming` are the keys of those that have not reached the platform yet. */
export function untrueOfSends(account: SendsAccount, { plans }: ServerState, coming: readonly string[], { name, isAlone, device, person, planId, form, asksAnew = false, answer, knownAs, isAway, mayNotSee, detail, isReading }: SendShown, wallNow: number): readonly string[] {
  const texts = [...(form === null ? [] : [form.title, ...form.lines]), ...(detail === null ? [] : [detail])];
  const times = new Set([...account.times, ...Object.values(plans).flatMap(({ sentAt }) => (sentAt === null ? [] : [sentAt]))].map((one) => whenOf(one, wallNow)));
  // One pressed with a name that no plan can have goes nowhere. What this page says after that is of it; the others do not hear of it.
  const last = account.pressed.filter((one) => one.device === device && one.person === person && one.planId === planId && (one.by === name || (!(one.isAlone || isAlone) && meant(one.name) !== "" && meant(one.name).length <= TIMING.sendNameMax))).at(-1);
  const went = last !== undefined && account.left[last.key]?.isRefused !== true && (coming.includes(last.key) || plans[planId]?.sends?.some((one) => one.key === last.key) === true);
  const read = last === undefined ? null : account.left[last.key]?.read ?? null;
  // Told that the plan is theirs again, and nobody has sent it since: nothing it says of a withdrawal, or of the time it went, is of now.
  // While it reads the plan once more, because this device knew something else of it than what it was told, neither of the two is known to be the later.
  const told = isReading && account.told[name]?.isRead === true ? undefined : account.told[name];
  const isTheirs = told !== undefined && isPlannerEditable(told.status) && goneBy(plans[planId]) === told.gone;
  const ofBefore = !isTheirs || detail === null ? [] : [NOTICE_WORDS.notWithdrawn, NOTICE_WORDS.withdrawnUnknown, "Sent to ", "Sent today at ", "Sent on "].filter((words) => detail.includes(words));
  // Where it can be sent again, nothing stands in the way of it any more, whatever did when they pressed.
  const over = form === null || form.sendWords === null ? [] : form.lines.filter((line) => /nothing in the room yet|is not open yet|Sign in to send|can no longer send|no longer on Venviewer|with them already/u.test(line));
  return [...untrueOfAnswer(told, { plans }, { name, planId, answer, knownAs, isAway, mayNotSee }, wallNow), ...ofBefore.map(() => `sent: ${name} says "${detail ?? ""}", and had been told that the plan was ${told?.status ?? ""}`), ...over.map((line) => `sent: ${name} says "${line}", and offers to send it`), ...texts.flatMap((text) => {
    const when = /(?:\bSent(?: to .+?)?|\bIt was sent) ((?:today at|on) [^.]+?)(?:\.|$)/u.exec(text)?.[1];
    return [
      ...(when === undefined || times.has(when) ? [] : [`sent: ${name} says "${text}", and no plan went then`]),
      // Nothing but a plan that went is ever anything else than a draft.
      ...(read !== null && read.page === name && read.status !== "draft" && text.includes("was not finished") ? [`sent: ${name} says "${text}", and had read that the plan was ${read.status}`] : []),
      // "Not sent again" is of a second press, or of none, and does not say that the first one did not go.
      ...(went && !asksAnew && /\bnot sent\b(?! again)/iu.test(text) ? [`sent: ${name} says "${text}", and it ${coming.includes(last.key) ? "can still arrive" : "went"}`] : []),
    ];
  })];
}
