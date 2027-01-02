import type { PlanGuestsDayRequest, PlanGuestsSaveRequest } from "@omnitwin/types/plan-guests";
import type { RevisionConflictDetails } from "@omnitwin/types/plan-save";
import { RevisionConflictDetailsSchema } from "@omnitwin/types/plan-save";
import type { EnquiryRequest, HistoryRequest, LinksRequest, NetworkAnswer } from "../../ports/index.js";
import { handle, serverWith, tokenOf, type Asked, type ServerPlan, type ServerState, type WorldAct } from "./server.js";

// ---------------------------------------------------------------------------
// One session's requests as a file: what was asked, in the order it reached
// the platform, and what the made-up platform answered. The API's own suite
// sends the same requests to the real route and compares the answers, so the
// made-up platform cannot drift from the code unnoticed.
// ---------------------------------------------------------------------------

/** What an answer is compared by. */
export interface TraceExpect {
  readonly status: number;
  readonly code: string | null;
  readonly revision: number | null;
  readonly replayed: boolean | null;
  /** Of the document as this reader is given it. */
  readonly digest: string | null;
  /** The plan's count of removals, and what it was when notes were last taken out: of an answer that names them. */
  readonly removals: number | null;
  readonly notesRemovedAt: number | null;
  /** "edit", or why the plan is only shown. */
  readonly may: string | null;
  readonly conflict: RevisionConflictDetails | null;
}
export interface TraceRequest {
  readonly what: Asked["what"];
  /** Empty for a request that names no plan. */
  readonly ref: string;
  /** The person of the session, or null for a request with no token. */
  readonly as: string | null;
  /** The claim secret it went with, where it had one. Every one here is made up. */
  readonly secret?: string;
  readonly saveId?: string;
  /** Of a send: the key it went under. */
  readonly key?: string;
  readonly body?: unknown;
}
export type TraceStep = { readonly act: WorldAct } | { readonly request: TraceRequest; readonly expect: TraceExpect };
export interface SaveTraceV1 {
  readonly v: 1;
  readonly name: string;
  readonly bridge: string;
  /** Each plan as it stood at the start: its fixture is the plan itself, so a reader needs nothing of this package. */
  readonly plans: readonly { readonly fixture: string; readonly id: string }[];
  readonly steps: readonly TraceStep[];
}

type ActChoice = Pick<Extract<Asked, { readonly what: "choose" }>, "eventId" | "actId" | "revision">;
const field = (value: unknown, name: string): unknown => (typeof value === "object" && value !== null ? (value as Readonly<Record<string, unknown>>)[name] : undefined);

export function expectOf(answer: NetworkAnswer): TraceExpect {
  if (answer.kind !== "response") throw new Error("The platform always answers a request that reaches it");
  const data = field(answer.json, "data");
  const code = field(answer.json, "code");
  const details = field(answer.json, "details");
  // A load holds the plan's own numbers a step further in.
  const plan = field(data, "plan") ?? data;
  const access = field(data, "access");
  const replayed = field(data, "replayed");
  const number = (value: unknown): number | null => (typeof value === "number" ? value : null);
  const text = (value: unknown): string | null => (typeof value === "string" ? value : null);
  return {
    status: answer.status, code: text(code), revision: number(field(plan, "revision")), replayed: typeof replayed === "boolean" ? replayed : null, digest: text(field(data, "digest")),
    removals: number(field(plan, "removals") ?? field(details, "removals")), notesRemovedAt: number(field(data, "notesRemovedAt") ?? field(details, "notesRemovedAt")),
    may: text(field(access, "viewReason") ?? field(access, "mode")),
    conflict: code === "REVISION_CONFLICT" ? RevisionConflictDetailsSchema.parse(details) : null,
  };
}

export function stepOf(asked: Asked, person: (token: string) => string, answer: NetworkAnswer): TraceStep {
  const auth = "auth" in asked ? asked.auth : null;
  const token = auth?.token ?? null;
  return {
    request: {
      what: asked.what, ref: "ref" in asked ? asked.ref : "", as: token === null ? null : person(token), ...(typeof auth?.claimSecret === "string" ? { secret: auth.claimSecret } : {}),
      ...("saveId" in asked ? { saveId: asked.saveId } : {}), ...("key" in asked ? { key: asked.key } : {}), ...("body" in asked ? { body: asked.body } : {}), ...("does" in asked ? { body: asked.does } : {}),
      ...("day" in asked ? { body: { eventDay: asked.day } } : {}),
      ...("actId" in asked ? { body: { eventId: asked.eventId, actId: asked.actId, revision: asked.revision } } : {}),
    },
    expect: expectOf(answer),
  };
}

export function traceOf(name: string, start: ServerState, steps: readonly TraceStep[]): SaveTraceV1 {
  return { v: 1, name, bridge: "made-up", plans: Object.values(start.plans).map((plan) => ({ fixture: JSON.stringify(plan), id: plan.id })), steps };
}

/** The state a trace starts from, out of the trace alone. */
export const startOf = (trace: SaveTraceV1): ServerState => serverWith(trace.plans.map(({ fixture }) => JSON.parse(fixture) as ServerPlan));

/** As a file: a line for each step, so that two of them can be read side by side. */
export const written = ({ steps, ...head }: SaveTraceV1): string => `${JSON.stringify(head).slice(0, -1)},"steps":[\n${steps.map((step) => JSON.stringify(step)).join(",\n")}\n]}\n`;

/** All of an answer but the hour of the change that stood in its way, and who made it: a file says whether somebody is named, and not who sat at which device. */
const compared = ({ conflict, ...rest }: TraceExpect): string => JSON.stringify([rest, conflict === null ? null : { ...conflict, changedAt: null, changedBy: conflict.changedBy === null ? null : "somebody" }]);

/** The trace once more, through a made-up platform that starts where it did: each answer that is not the one written down. */
export function replayed(trace: SaveTraceV1, start: ServerState, now: string, acts: (server: ServerState, act: WorldAct) => ServerState): readonly string[] {
  let server = start;
  const wrong: string[] = [];
  for (const [index, step] of trace.steps.entries()) {
    if ("act" in step) {
      server = acts(server, step.act);
      continue;
    }
    const { what, ref, as, secret = null, saveId = "", key = "", body } = step.request;
    const auth = { token: as === null ? null : tokenOf(as), claimSecret: secret };
    const asked = what === "new-open" ? { what } : what === "choose" ? { what, ref, auth, ...body as ActChoice } : what === "guests" ? { what, ref, auth, body: body as PlanGuestsSaveRequest } : what === "guests-day" ? { what, ref, auth, day: (body as PlanGuestsDayRequest).eventDay } : what === "save" ? { what, ref, auth, saveId, body } : what === "send" ? { what, ref, auth, key, body } : what === "enquire" ? { what, ref, auth, key, body: body as EnquiryRequest } : what === "make" ? { what, auth, body } as Asked : what === "links" ? { what, ref, auth, does: body as LinksRequest } : what === "history" ? { what, ref, auth, does: body as HistoryRequest } : { what, ref, auth };
    const answer = handle(server, asked, as ?? "", now);
    ({ server } = answer);
    const got = expectOf(answer.answer);
    if (compared(got) !== compared(step.expect)) wrong.push(`${String(index)}, ${what}: ${compared(got)}, and not ${compared(step.expect)}`);
  }
  return wrong;
}
