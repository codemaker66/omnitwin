import { isPlannerEditable, type PlanEnvelopeV1 } from "@omnitwin/types";
import { GuestEnquirySchema } from "@omnitwin/types/enquiry";
import { digestOfEnquiryKey } from "@omnitwin/types/plan-enquiry-key";
import type { PlanEnquiryAnswer } from "@omnitwin/types/plan-send";
import type { EnquiryRequest, NetworkAnswer } from "../../ports/index.js";
import { UNNAMED } from "../../core/protocol/send-form.js";
import { A_NAME, frozenWith, isId, notAsItStands, notOpen, refusal, type FrozenVersion } from "./review.js";
import type { ServerPlan, ServerState, ServerVersion } from "./server.js";

// ---------------------------------------------------------------------------
// The made-up platform's half of an enquiry that brings its plan (contract,
// 6.1). The order of the questions, the answers and the messages are those of
// packages/api/src/routes/public-enquiries.ts and services/plan-enquiry.ts.
// ---------------------------------------------------------------------------

/** An enquiry as the venue has it. */
export interface ServerEnquiry {
  readonly id: string;
  readonly key: string;
  readonly body: EnquiryRequest;
  readonly revision: number;
  readonly version: number;
  readonly created: boolean;
  readonly sentAt: string;
}

/** How many one plan sends in an hour (ENQUIRY_LIMITS.perSender). */
export const ENQUIRIES_AN_HOUR = 10;
const HOUR_MS = 3_600_000;

const json = (status: number, body: unknown): NetworkAnswer => ({ kind: "response", status, isJson: true, json: body });

function answerTo(plan: ServerPlan, one: ServerEnquiry, replayed: boolean): NetworkAnswer {
  const version: FrozenVersion | undefined = plan.frozen?.find((frozen) => frozen.version === one.version);
  if (version === undefined) throw new Error("An enquiry of the made-up platform's has no version");
  const answer: PlanEnquiryAnswer = { data: {
    enquiryId: one.id, message: "Thank you! We'll be in touch soon.",
    plan: {
      snapshot: { version: one.version, revision: one.revision, contentDigest: version.contentDigest, frozenAt: version.frozenAt, created: one.created },
      sentAt: one.sentAt, name: plan.name ?? A_NAME, reviewStatus: plan.review, replayed,
    },
  } };
  return json(201, answer);
}

const same = (one: EnquiryRequest, other: EnquiryRequest): boolean => {
  const words = ({ email, name, phone, message, eventDate, guestCount }: EnquiryRequest): string => JSON.stringify([email, name ?? null, phone ?? null, message ?? null, eventDate ?? null, guestCount ?? null]);
  return words(one) === words(other);
};

/** Nobody has given it a name of its own: it has none, or goes by the one that its event had in a version that went. */
const goesByItsEvent = ({ name, frozen = [] }: ServerPlan): boolean => name === UNNAMED || frozen.some(({ document }) => document.brief?.title.trim() === name);

/** `seen`: the plan as it stands, and the digest of it as its maker is given it. */
export function enquired(server: ServerState, { key, body, secret }: { readonly key: string; readonly body: unknown; readonly secret: string | null }, seen: (plan: ServerPlan) => { readonly current: ServerVersion; readonly digest: string }, now: string): { readonly plan: ServerPlan | null; readonly answer: NetworkAnswer } {
  const no = (answer: NetworkAnswer): { readonly plan: null; readonly answer: NetworkAnswer } => ({ plan: null, answer });
  const read = GuestEnquirySchema.safeParse(body);
  if (!read.success) return no(json(400, { error: "Validation failed", code: "VALIDATION_ERROR", details: read.error.issues.map(({ code, message, path }) => ({ code, message, path })) }));
  const { configurationId = "", plan: version } = read.data;
  // What this platform keeps is an enquiry with its plan: nothing here sends one alone.
  if (version === undefined || !isId(key)) return no(refusal(400, "VALIDATION_ERROR", "Validation failed"));
  const plan = server.plans[configurationId];
  if (plan?.owner !== null) return no(refusal(404, "NOT_FOUND", "Configuration not found"));
  const { enquiries = [] } = plan, known = enquiries.find((one) => one.key === key), asked = body as EnquiryRequest;
  const hour = enquiries.filter(({ sentAt }) => Date.parse(now) - Date.parse(sentAt) < HOUR_MS);
  if (hour.length >= ENQUIRIES_AN_HOUR && !(known !== undefined && same(known.body, asked))) {
    const retryAfterSeconds = Math.ceil((HOUR_MS - (Date.parse(now) - Date.parse(hour[0]?.sentAt ?? now))) / 1_000);
    return no(json(429, { error: `This plan has been sent ${String(ENQUIRIES_AN_HOUR)} times in the last hour.`, code: "RATE_LIMITED", details: { limit: "plan", max: ENQUIRIES_AN_HOUR, retryAfterSeconds } }));
  }
  if (plan.secret === null || plan.secret !== secret) return no(refusal(403, "FORBIDDEN", "Insufficient permissions"));
  if (known !== undefined) return no(known.revision === version.revision && same(known.body, asked) ? answerTo(plan, known, true) : refusal(409, "IDEMPOTENCY_KEY_REUSED", "This key was already used for another send."));
  if (plan.format !== 2 || server.switches.sendRoute !== "open") return no(notOpen);
  if (!isPlannerEditable(plan.review)) return no(refusal(409, "INVALID_TRANSITION", `Cannot submit from state '${plan.review}'`, { currentStatus: plan.review, details: { sentAt: plan.sentAt } }));
  const { current, digest } = seen(plan);
  const wrong = notAsItStands(plan, version, current, digest);
  if (wrong !== null) return no(wrong);
  const { plan: frozen, version: made, created } = frozenWith(version.name === undefined || !goesByItsEvent(plan) ? plan : { ...plan, name: version.name }, current, now);
  const enquiry: ServerEnquiry = { id: `b0000000-0000-4000-8000-${String(enquiries.length + 1).padStart(12, "0")}`, key, body: asked, revision: current.revision, version: made.version, created, sentAt: now };
  const sent: ServerPlan = { ...frozen, enquiries: [...enquiries, enquiry] };
  return { plan: sent, answer: answerTo(sent, enquiry, false) };
}

/** The last that went, as a load says it: to whoever has only the link, nothing. */
export function enquiryOf({ enquiries = [] }: ServerPlan, revision: number): PlanEnvelopeV1["enquiry"] {
  const last = enquiries.at(-1);
  return last === undefined ? null : { sentAt: last.sentAt, version: last.version, savedSince: revision !== last.revision, keyDigest: digestOfEnquiryKey(last.key) };
}
