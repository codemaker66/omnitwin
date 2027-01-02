import type { ConfigurationReviewStatus, PlanEnvelopeV1, PlanReader } from "@omnitwin/types";
import { isPlannerEditable } from "@omnitwin/types";
import { planContentDigest, withNotesWithheld } from "@omnitwin/types/plan-document";
import type { PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import { PlanSendRequestSchema, type PlanSendAnswer, type PlanSendRefusalCode, type PlanSendRequest } from "@omnitwin/types/plan-send";
import type { NetworkAnswer } from "../../ports/index.js";
import type { ServerEnquiry } from "./enquiries.js";
import type { ServerPlan, ServerState, ServerVersion } from "./server.js";

// ---------------------------------------------------------------------------
// The made-up platform's half of a review: a plan is sent to its venue, taken
// back, and said to be there (contract, section 6).
//
// The order of the questions, the answers and the messages are those of
// packages/api/src/routes/configuration-reviews.ts and services/plan-send.ts.
// What this platform cannot be is busy: it does one thing at a time, so a
// session that is about RETRY hands that answer out itself.
// ---------------------------------------------------------------------------

/** A version as it went to the venue: with no note, and under the name the plan had. */
export interface FrozenVersion {
  readonly version: number;
  readonly revision: number;
  readonly document: PlanSentDocumentV1;
  /** Of the document as it went: an erasure rewords the document, and leaves this. */
  readonly contentDigest: string;
  readonly frozenAt: string;
  readonly name: string;
  readonly approved: boolean;
}
/** A send as its record keeps it. */
export interface PlanSent {
  readonly key: string;
  readonly revision: number;
  readonly version: number;
  readonly created: boolean;
  readonly sentBy: string;
  readonly sentAt: string;
}
/** The venue has asked for changes, or turned the plan down, and wrote this with it. */
export interface PlanAnswered { readonly status: ConfigurationReviewStatus; readonly at: string; readonly note: string | null }
/** What a review adds to a plan. A plan that was never sent has none of it. */
export interface ReviewParts {
  readonly answers?: readonly PlanAnswered[];
  /** With none it is A_NAME. */
  readonly name?: string;
  readonly sends?: readonly PlanSent[];
  readonly frozen?: readonly FrozenVersion[];
  /** The keys of the messages the venue was sent. One that is asked for again under its own key goes once. */
  readonly notices?: readonly string[];
  /** What visitors sent it with. */
  readonly enquiries?: readonly ServerEnquiry[];
}

export const A_NAME = "A made-up plan";
/** Somebody at the venue who decides on plans, and whom no session signs in as. */
const REVIEWER = "the venue's reviewer";

const SENDABLE: ReadonlySet<ConfigurationReviewStatus> = new Set(["draft", "changes_requested", "rejected", "withdrawn"]);
const WITH_THE_VENUE: ReadonlySet<ConfigurationReviewStatus> = new Set(["submitted", "under_review", "changes_requested"]);
/** Somebody who is signed in, and whose plan it is or whose venue. A plan's link and a browser's secret are not enough. */
const theirs = (reader: PlanReader): boolean => reader === "owner" || reader === "venue";

export function mayOf(plan: ServerPlan, reader: PlanReader, { sendRoute = "closed" }: ServerState["switches"]): Pick<PlanEnvelopeV1["access"]["can"], "send" | "withdraw"> {
  return {
    send: plan.format !== 2 || sendRoute !== "open" || !SENDABLE.has(plan.review) ? null : theirs(reader) ? "review" : reader === "maker" ? "enquiry" : null,
    withdraw: theirs(reader) && WITH_THE_VENUE.has(plan.review),
  };
}

const sentAtOf = (plan: ServerPlan): string | null => (isPlannerEditable(plan.review) ? null : plan.sentAt);

/** What the venue has of a plan, and nothing of it to somebody who has only its link. The send that stands is known by its time. */
export function sentOf(plan: ServerPlan, revision: number, reader: PlanReader): Omit<PlanEnvelopeV1["review"], "status"> {
  if (reader === "link") return { note: null, answeredAt: null, sentAt: null, savedSinceSent: null, sentVersion: null, approvedVersion: null };
  const last = plan.answers?.at(-1), answer = last?.status === plan.review ? last : null;
  const sentAt = sentAtOf(plan);
  const send = sentAt === null ? undefined : plan.sends?.filter((one) => one.sentAt === sentAt).at(-1);
  return {
    note: answer?.note ?? null, answeredAt: answer?.at ?? null, sentAt, savedSinceSent: send === undefined ? null : revision !== send.revision, sentVersion: send?.version ?? null,
    approvedVersion: plan.frozen?.filter((one) => one.approved).at(-1)?.version ?? null,
  };
}

const json = (status: number, body: unknown): NetworkAnswer => ({ kind: "response", status, isJson: true, json: body });
export const refusal = (status: number, code: PlanSendRefusalCode, error: string, more: { readonly details?: unknown; readonly currentStatus?: string } = {}): NetworkAnswer => json(status, { error, code, ...more });
export const isId = (text: string): boolean => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(text);

/** The version as it goes, and the plan with it: the one before is kept where nothing has changed since. */
export function frozenWith(plan: ServerPlan, current: ServerVersion, now: string): { readonly plan: ServerPlan; readonly version: FrozenVersion; readonly created: boolean } {
  const { frozen = [], name = A_NAME } = plan;
  const document = withNotesWithheld(current.document);
  const contentDigest = planContentDigest(document);
  const latest = frozen.at(-1);
  const same = latest !== undefined && latest.name === name && planContentDigest(latest.document) === contentDigest;
  const version: FrozenVersion = same ? latest : { version: (latest?.version ?? 0) + 1, revision: current.revision, document, contentDigest, frozenAt: now, name, approved: false };
  return { plan: { ...plan, frozen: same ? frozen : [...frozen, version] }, version, created: !same };
}

function sentWith(plan: ServerPlan, current: ServerVersion, by: string, key: string, now: string): ServerPlan {
  const { plan: frozen, version, created } = frozenWith(plan, current, now);
  return { ...frozen, review: "submitted", sentAt: now, sends: [...plan.sends ?? [], { key, revision: current.revision, version: version.version, created, sentBy: by, sentAt: now }] };
}

/** Whether the plan is another than the one its sender had on screen. */
export function notAsItStands(plan: ServerPlan, body: PlanSendRequest, current: ServerVersion, digest: string): NetworkAnswer | null {
  const moved = refusal(409, "PLAN_MOVED", "The plan changed after you opened it, so it was not sent.", { details: { expectedRevision: body.revision, currentRevision: current.revision } });
  if (body.revision !== current.revision) return moved;
  if (body.removals !== plan.removals) return refusal(409, "WORDS_REMOVED", "Words were removed from this plan for privacy, so it was not sent.", { details: { removals: plan.removals, notesRemovedAt: plan.notesRemovedAt } });
  return body.digest === digest ? null : moved;
}

/** The venue is told of a send while it is the one that stands, whether it was just made or is asked for again. */
function told(plan: ServerPlan, send: PlanSent, staff: readonly string[]): ServerPlan {
  if (plan.review !== "submitted" || plan.sentAt !== send.sentAt) return plan;
  const to = [REVIEWER, ...staff.filter((one) => one !== send.sentBy)].map((one) => `${String(send.version)} ${send.sentAt} to ${one}`);
  return { ...plan, notices: [...new Set([...plan.notices ?? [], ...to])] };
}

function answerTo(plan: ServerPlan, send: PlanSent, replayed: boolean): NetworkAnswer {
  const version = plan.frozen?.find((one) => one.version === send.version);
  if (version === undefined) throw new Error("A send of the made-up platform's has no version");
  const { contentDigest, frozenAt } = version;
  const data: PlanSendAnswer["data"] = {
    snapshot: { version: send.version, revision: send.revision, contentDigest, frozenAt, created: send.created },
    sentAt: send.sentAt, name: plan.name ?? A_NAME, reviewStatus: plan.review, replayed,
  };
  return json(200, { data });
}

interface Send { readonly key: string; readonly body: PlanSendRequest; readonly by: string }
type Standing = Pick<ServerState, "staff"> & { readonly current: ServerVersion; readonly digest: string; readonly can: boolean; readonly open: boolean };

/** Under the plan's lock: the key, whether it may be sent, whether it is what the sender saw, and then the send (services/plan-send.ts). */
function send(plan: ServerPlan, { key, body, by }: Send, { staff, current, digest, can, open }: Standing, now: string): { readonly plan: ServerPlan; readonly answer: NetworkAnswer } {
  const no = (answer: NetworkAnswer): { readonly plan: ServerPlan; readonly answer: NetworkAnswer } => ({ plan, answer });
  const known = plan.sends?.find((one) => one.key === key);
  if (known !== undefined) {
    if (known.sentBy !== by || known.revision !== body.revision) return no(refusal(409, "IDEMPOTENCY_KEY_REUSED", "This key was already used for another send."));
    return { plan: told(plan, known, staff), answer: answerTo(plan, known, true) };
  }
  if (!open) return no(notOpen);
  if (!can) return no(refusal(409, "INVALID_TRANSITION", `Cannot submit from state '${plan.review}'`, { currentStatus: plan.review, details: { sentAt: sentAtOf(plan) } }));
  const wrong = notAsItStands(plan, body, current, digest);
  if (wrong !== null) return no(wrong);
  const sent = sentWith(body.name === undefined ? plan : { ...plan, name: body.name }, current, by, key, now);
  const made = sent.sends?.at(-1);
  if (made === undefined) throw new Error("A send of the made-up platform's left no record");
  return { plan: told(sent, made, staff), answer: answerTo(sent, made, false) };
}
export const notOpen = refusal(409, "SENDING_NOT_OPEN", "This plan is saved. Sending it to the venue from here is not open yet.");

export type ReviewAsked =
  | { readonly what: "withdraw"; readonly ref: string }
  | { readonly what: "send"; readonly ref: string; readonly key: string; readonly body: unknown };
/** Who asks, with a token or without one, and what they are to this plan. */
export interface Asker { readonly person: string | null; readonly hasToken: boolean; readonly reader: PlanReader | null }

/** The two routes of a review, which are older than the plan's own: they know people by their token alone, plans by their id alone, and have codes of their own. */
export function reviewed(server: ServerState, plan: ServerPlan | undefined, asked: ReviewAsked, { person, hasToken, reader }: Asker, seen: { readonly current: ServerVersion; readonly digest: string } | null, now: string): { readonly plan: ServerPlan | null; readonly answer: NetworkAnswer } {
  const no = (answer: NetworkAnswer): { readonly plan: null; readonly answer: NetworkAnswer } => ({ plan: null, answer });
  if (person === null) return no(refusal(401, "UNAUTHORIZED", hasToken ? "Invalid or expired token" : "Authentication required"));
  if (!isId(asked.ref)) return no(refusal(400, "VALIDATION_ERROR", "Invalid config ID"));
  if (plan === undefined || plan.id !== asked.ref || seen === null) return no(refusal(404, "NOT_FOUND", "Configuration not found"));
  if (reader === null || !theirs(reader)) return no(refusal(403, "FORBIDDEN", "Insufficient permissions"));
  const can = mayOf(plan, reader, { ...server.switches, sendRoute: "open" });
  if (asked.what === "withdraw") {
    if (!can.withdraw) return no(refusal(409, "INVALID_TRANSITION", `Cannot withdraw from state '${plan.review}'`, { currentStatus: plan.review }));
    return { plan: { ...plan, review: "withdrawn" }, answer: json(200, { data: { reviewStatus: "withdrawn" } }) };
  }
  if (plan.format === 1) return no(notOpen);
  if (!isId(asked.key)) return no(refusal(400, "VALIDATION_ERROR", "Validation failed"));
  const body = PlanSendRequestSchema.safeParse(asked.body);
  if (!body.success) return no(refusal(400, "VALIDATION_ERROR", "Invalid body"));
  return send(plan, { key: asked.key, body: body.data, by: person }, { staff: server.staff, ...seen, can: can.send !== null, open: server.switches.sendRoute === "open" }, now);
}

/** The review moves in a session with nobody here asking for it: somebody else sends the plan from their own browser, or the venue decides. */
export function movedTo(plan: ServerPlan, status: ConfigurationReviewStatus, current: ServerVersion, now: string, note?: string | null): ServerPlan {
  if (status === "changes_requested" || status === "rejected") {
    const { answers = [] } = plan;
    // No two of them are alike, so that the judge can tell which one a page shows.
    return { ...plan, review: status, answers: [...answers, { status, at: now, note: note === undefined ? `Answer ${String(answers.length + 1)}: please leave the fire door clear.` : note }] };
  }
  if (status === "submitted") {
    // A plan that is kept as its rows is sent as it always was, with no record of which version went.
    if (plan.format === 1) return { ...plan, review: status, sentAt: now };
    const key = `sent by somebody else, ${String((plan.sends?.length ?? 0) + 1)}`;
    const sent = sentWith(plan, current, "somebody else", key, now);
    const made = sent.sends?.at(-1);
    return made === undefined ? sent : told(sent, made, []);
  }
  const approved = status === "approved" ? plan.frozen?.at(-1)?.version : undefined;
  return approved === undefined ? { ...plan, review: status } : { ...plan, review: status, frozen: plan.frozen?.map((one) => (one.version === approved ? { ...one, approved: true } : one)) };
}

/** Words leave what was sent too, and the plan's name. */
export function rewordedParts(plan: ServerPlan, document: (document: PlanSentDocumentV1) => PlanSentDocumentV1, name: (text: string) => string): ReviewParts {
  return {
    ...(plan.name === undefined ? {} : { name: name(plan.name) }),
    ...(plan.frozen === undefined ? {} : { frozen: plan.frozen.map((one) => ({ ...one, name: name(one.name), document: document(one.document) })) }),
  };
}
