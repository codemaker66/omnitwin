import type { PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import type { PlanSendRequest } from "@omnitwin/types/plan-send";
import { TIMING } from "../../core/protocol/timing.js";
import { whenOf } from "../../core/protocol/words.js";
import type { NetworkAnswer } from "../../ports/index.js";
import type { SendingForm } from "../../ports/studio-surface.js";
import { layoutOf } from "./account.js";
import type { ServerState } from "./server.js";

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
interface Left { readonly body: string; readonly waits: string | null; readonly isRefused: boolean }

export interface SendsAccount {
  readonly pressed: readonly Pressed[];
  readonly left: Readonly<Record<string, Left>>;
  /** Every time at which the plan went to its venue, whoever sent it. */
  readonly times: readonly string[];
  readonly faults: readonly string[];
}
export const NO_SENDS: SendsAccount = { pressed: [], left: {}, times: [], faults: [] };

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
  return withFaults({ ...account, left: { ...account.left, [key]: { body: said, waits: who, isRefused: before?.isRefused ?? false } } }, faults);
}

/** Something was read there that says what became of a send: its own answer, or the plan. */
export function readThere(account: SendsAccount, who: string): SendsAccount {
  if (!Object.values(account.left).some(({ waits }) => waits === who)) return account;
  return { ...account, left: Object.fromEntries(Object.entries(account.left).map(([key, one]) => [key, one.waits === who ? { ...one, waits: null } : one])) };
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

export interface SendShown {
  readonly name: string;
  /** It sends for itself: what is pressed in another tab it does not hear of. */
  readonly isAlone: boolean;
  readonly device: number;
  readonly person: string;
  readonly planId: string;
  readonly form: SendingForm | null;
  /** What the status says beside its words. */
  readonly detail: string | null;
}

/** What a page says of a send that is not so. `coming` are the keys of those that have not reached the platform yet. */
export function untrueOfSends(account: SendsAccount, { plans }: ServerState, coming: readonly string[], { name, isAlone, device, person, planId, form, detail }: SendShown, wallNow: number): readonly string[] {
  const texts = [...(form === null ? [] : [form.title, ...form.lines]), ...(detail === null ? [] : [detail])];
  const times = new Set([...account.times, ...Object.values(plans).flatMap(({ sentAt }) => (sentAt === null ? [] : [sentAt]))].map((one) => whenOf(one, wallNow)));
  const last = account.pressed.filter((one) => one.device === device && one.person === person && one.planId === planId && (one.by === name || !(one.isAlone || isAlone)) && meant(one.name) !== "" && meant(one.name).length <= TIMING.sendNameMax).at(-1);
  const went = last !== undefined && account.left[last.key]?.isRefused !== true && (coming.includes(last.key) || plans[planId]?.sends?.some((one) => one.key === last.key) === true);
  return texts.flatMap((text) => {
    const when = /(?:\bSent to .+?|\bIt was sent) ((?:at|on) [^.]+)/u.exec(text)?.[1];
    return [
      ...(when === undefined || times.has(when) ? [] : [`sent: ${name} says "${text}", and no plan went then`]),
      // "Not sent again" is of a second press, or of none, and does not say that the first one did not go.
      ...(went && /\bnot sent\b(?! again)/iu.test(text) ? [`sent: ${name} says "${text}", and it ${coming.includes(last.key) ? "can still arrive" : "went"}`] : []),
    ];
  });
}
