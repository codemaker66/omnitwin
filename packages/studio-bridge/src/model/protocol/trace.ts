import type { RevisionConflictDetails } from "@omnitwin/types/plan-save";
import { RevisionConflictDetailsSchema } from "@omnitwin/types/plan-save";
import type { NetworkAnswer } from "../../ports/index.js";
import { handle, tokenOf, type Asked, type ServerState, type WorldAct } from "./server.js";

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

const field = (value: unknown, name: string): unknown => (typeof value === "object" && value !== null ? (value as Readonly<Record<string, unknown>>)[name] : undefined);

export function expectOf(answer: NetworkAnswer): TraceExpect {
  if (answer.kind !== "response") throw new Error("The platform always answers a request that reaches it");
  const data = field(answer.json, "data");
  const code = field(answer.json, "code");
  const revision = field(data, "revision");
  const replayed = field(data, "replayed");
  const conflict = code === "REVISION_CONFLICT" ? RevisionConflictDetailsSchema.parse(field(answer.json, "details")) : null;
  return { status: answer.status, code: typeof code === "string" ? code : null, revision: typeof revision === "number" ? revision : null, replayed: typeof replayed === "boolean" ? replayed : null, conflict };
}

export function stepOf(asked: Asked, person: (token: string) => string, answer: NetworkAnswer): TraceStep {
  const auth = "auth" in asked ? asked.auth : null;
  const token = auth?.token ?? null;
  return {
    request: {
      what: asked.what, ref: "ref" in asked ? asked.ref : "", as: token === null ? null : person(token), ...(typeof auth?.claimSecret === "string" ? { secret: auth.claimSecret } : {}),
      ...("saveId" in asked ? { saveId: asked.saveId } : {}), ...("key" in asked ? { key: asked.key } : {}), ...("body" in asked ? { body: asked.body } : {}),
    },
    expect: expectOf(answer),
  };
}

export function traceOf(name: string, start: ServerState, steps: readonly TraceStep[]): SaveTraceV1 {
  return { v: 1, name, bridge: "made-up", plans: Object.values(start.plans).map((plan) => ({ fixture: JSON.stringify(plan), id: plan.id })), steps };
}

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
    const asked = what === "new-open" ? { what } : what === "save" ? { what, ref, auth, saveId, body } : what === "send" ? { what, ref, auth, key, body } : what === "make" ? { what, auth, body } as Asked : { what, ref, auth };
    const answer = handle(server, asked, as ?? "", now);
    ({ server } = answer);
    const got = expectOf(answer.answer);
    if (got.status !== step.expect.status || got.code !== step.expect.code || got.revision !== step.expect.revision) wrong.push(`${String(index)}: ${JSON.stringify(got)}`);
  }
  return wrong;
}
