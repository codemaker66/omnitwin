import { A_NAME } from "./review.js";
import type { PlanPaper } from "@omnitwin/types/plan-paper";
import { MakePlanLinkSchema, PLAN_VIEW_LINK_DAYS, PLAN_VIEW_LINK_LIMIT, type PlanReader, type PlanViewLink } from "@omnitwin/types";
import type { LinksRequest, NetworkAnswer } from "../../ports/index.js";
import type { ServerPlan, ServerState, ServerVersion } from "./server.js";

// ---------------------------------------------------------------------------
// Links that only show a plan, in the made-up platform: in the order of the
// real one (packages/api/src/services/plan-share-links.ts).
// ---------------------------------------------------------------------------

export interface ServerLink {
  readonly id: string; readonly planId: string; readonly token: string; readonly at: string; readonly until: string; readonly stopped: boolean;
  /** One of the older planner's: it ends when the plan is saved to an account. */
  readonly endsAtTheClaim?: boolean;
}

/** A visitor's plan its maker shares, a client's nobody but the client. The made-up venue has no plan of its own. */
export const mayShare = (plan: ServerPlan, reader: PlanReader, person: string | null): boolean =>
  reader === "maker" || (reader !== "link" && plan.owner !== null && plan.owner === person);

export const worksAt = ({ stopped, until }: ServerLink, now: string): boolean => !stopped && until > now;

const answer = (status: number, json: unknown): NetworkAnswer => ({ kind: "response", status, isJson: true, json });
const shown = ({ id, token, at, until, endsAtTheClaim }: ServerLink): PlanViewLink => ({ id, prefix: token.slice(0, 8), createdAt: at, expiresAt: until, outlivesClaim: endsAtTheClaim !== true, timezone: "Europe/London" });

/** What stands on the made-up paper: which version of which plan it is, whether the venue has approved it, and its name. */
export const paperText = (planId: string, revision: number, isApproved = false, name = A_NAME): string => `%PDF-1.3 ${planId} as in version ${String(revision)}, ${isApproved ? "" : "not "}approved, called ${encodeURIComponent(name)}`;

/** The same, as whoever opens the file reads it. */
export function paperOf({ pdf }: { readonly pdf: string }): { readonly planId: string; readonly revision: number; readonly isApproved: boolean; readonly name: string } {
  const [, planId = "", revision = "", not = "", name = ""] = /^%PDF-1\.3 (\S+) as in version (\d+), (not )?approved, called (.*)$/u.exec(atob(pdf)) ?? [];
  return { planId, revision: Number(revision), isApproved: not === "", name: decodeURIComponent(name) };
}

/** The plan on paper, as it was last saved, in the order of the real one (packages/api/src/services/plan-paper.ts). */
export function askedOfPaper(plan: ServerPlan, may: boolean, { revision, at }: ServerVersion): NetworkAnswer {
  if (!may) return answer(403, { error: "Only whoever this plan belongs to can share it.", code: "PLAN_NOT_YOURS_TO_SHARE" });
  const data: PlanPaper = { name: "Grand Hall plan.pdf", pdf: btoa(paperText(plan.id, revision, plan.review === "approved", plan.name)), revision, savedAt: at, timezone: "Europe/London" };
  return answer(200, { data });
}

export function askedOfLinks(server: ServerState, plan: ServerPlan, may: boolean, does: LinksRequest, now: string): { readonly server: ServerState; readonly answer: NetworkAnswer } {
  const no = (status: number, code: string, error: string): { readonly server: ServerState; readonly answer: NetworkAnswer } => ({ server, answer: answer(status, { error, code }) });
  if (!may) return no(403, "PLAN_NOT_YOURS_TO_SHARE", "Only whoever this plan belongs to can share it.");
  const links = server.links ?? [];
  const ofPlan = links.filter((link) => link.planId === plan.id && (plan.owner === null || link.endsAtTheClaim !== true));
  if (does.what === "read") return { server, answer: answer(200, { data: ofPlan.filter((link) => worksAt(link, now)).map(shown).reverse(), roomInUse: true }) };
  if (does.what === "stop") {
    if (!ofPlan.some(({ id }) => id === does.link)) return no(404, "PLAN_LINK_NOT_FOUND", "That link was not found.");
    return { server: { ...server, links: links.map((link) => (link.id === does.link ? { ...link, stopped: true } : link)) }, answer: { kind: "response", status: 204, isJson: false, json: null } };
  }
  const { id, token } = MakePlanLinkSchema.parse(does.body);
  const before = links.find((link) => link.id === id || link.token === token);
  if (before !== undefined) {
    const isThis = before.id === id && before.token === token && before.planId === plan.id && worksAt(before, now);
    return isThis ? { server, answer: answer(201, { data: shown(before) }) } : no(409, "PLAN_LINK_ID_TAKEN", "This link was made before. Make a new one.");
  }
  if (ofPlan.filter((link) => worksAt(link, now)).length >= PLAN_VIEW_LINK_LIMIT) return no(409, "VIEW_LINK_LIMIT", "This plan has as many links as it can have.");
  const made: ServerLink = { id, planId: plan.id, token, at: now, until: new Date(Date.parse(now) + PLAN_VIEW_LINK_DAYS * 86_400_000).toISOString(), stopped: false };
  return { server: { ...server, links: [...links, made] }, answer: answer(201, { data: shown(made) }) };
}
