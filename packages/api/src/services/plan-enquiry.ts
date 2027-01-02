import { and, eq, sql } from "drizzle-orm";
import { ConfigurationReviewStatusSchema } from "@omnitwin/types";
import type { PlanSendAnswer, PlanSendRequest } from "@omnitwin/types/plan-send";
import { FROZEN_PLAN_KEY } from "@omnitwin/types/plan-snapshot";
import { configurationSheetSnapshots, configurations } from "../db/schema.js";
import { openPlanFor, storedValue, type PlanRecord, type ReadPlanSwitches, type Transaction } from "./plan-access.js";
import { UNNAMED } from "./plan-document-make.js";
import { keepGangways } from "./plan-gangways.js";
import { frozenPlanOf, keptSend, recordSend, sendAnswer, standsAsSeen, type KeptSend } from "./plan-send.js";
import {
  SENDING_NOT_OPEN, SEND_FORBIDDEN, SEND_KEY_REUSED, SEND_NOT_FOUND, notAsSeen, notFromThisState, type SendRefusal,
} from "./plan-send-refusals.js";
import { planEnquiryVerdict } from "./plan-send-verdict.js";
import { createSnapshot } from "./sheet-snapshot.js";

// ---------------------------------------------------------------------------
// The plan that a visitor sends with their enquiry
// (docs/engineering/studio-bridge.md, 6.1 and 6.2).
//
// Somebody who drew a plan without an account sends it with their name and
// address (routes/public-enquiries.ts), and the venue is given the version
// they had on screen: a version of the sheet, frozen with the plan as a send
// for review freezes it. Unlike that send it asks nobody to decide anything.
// The plan stays its maker's to change, its review stays where it is, and what
// they draw afterwards is not in what the venue was given.
//
// It is two steps of the enquiry's own transaction, so that neither is ever
// kept without the other. The first holds the plan's row and says whether the
// version may go, before a word of the enquiry is written; the second freezes
// it, once the enquiry is. Both the plan and the enquiry are kept under the one
// key of the press, which is how a lost answer is asked for again.
// ---------------------------------------------------------------------------

export interface PlanEnquiryAsk {
  readonly planId: string;
  /** The key of the press: the enquiry's, and this send's. */
  readonly key: string;
  readonly request: PlanSendRequest;
  /** What the request presented as the secret of the browser that made the plan. */
  readonly claimSecret: string | null;
  readonly baseUrl: string;
}

export type PlanForEnquiry =
  /** It went under this key before: here is what was answered then, with the plan as it stands. */
  | { readonly kind: "sent"; readonly answer: PlanSendAnswer["data"] }
  | { readonly kind: "ready"; readonly freeze: () => Promise<PlanSendAnswer["data"]> }
  | SendRefusal;

async function answerOf(tx: Transaction, planId: string, send: KeptSend, replayed: boolean): Promise<PlanSendAnswer["data"]> {
  const [plan] = await tx.select({ name: configurations.name, reviewStatus: configurations.reviewStatus }).from(configurations).where(eq(configurations.id, planId)).limit(1);
  if (plan === undefined) throw new Error("A plan that is held cannot be read");
  return sendAnswer(send, { name: plan.name, reviewStatus: storedValue(ConfigurationReviewStatusSchema, plan.reviewStatus, "A plan's review status") }, replayed);
}

/**
 * Whether nobody has given the plan a name of its own: it has none, or goes by the one that its event had in a version that
 * went. The planner sends the event's title and asks nobody for a name, so it takes the place of no name that somebody chose.
 */
async function goesByItsEvent(tx: Transaction, { id, name }: Pick<PlanRecord, "id" | "name">): Promise<boolean> {
  if (name === UNNAMED) return true;
  const title = sql`btrim(${configurationSheetSnapshots.payload} -> ${FROZEN_PLAN_KEY}::text -> 'document' -> 'brief' ->> 'title')`;
  const [version] = await tx.select({ id: configurationSheetSnapshots.id }).from(configurationSheetSnapshots)
    .where(and(eq(configurationSheetSnapshots.configurationId, id), sql`${title} = ${name}`)).limit(1);
  return version !== undefined;
}

/**
 * Holds the plan and says whether this version of it may go with the enquiry. The questions and their order are those of a
 * send for review: who sends, then the key, then the switch and the state, then the revision, the words taken out and the
 * digest. Whoever is signed in is not asked about: a plan that is somebody's, or the venue's own, is sent for review.
 */
export async function planForEnquiry(tx: Transaction, ask: PlanEnquiryAsk, switches: ReadPlanSwitches): Promise<PlanForEnquiry> {
  const { planId, key, request } = ask;
  const opening = await openPlanFor(tx, { id: planId }, { user: null, claimSecret: ask.claimSecret }, { forUpdate: true });
  if (opening.kind !== "open") return SEND_NOT_FOUND;
  const { plan, reader } = opening;
  if (reader !== "maker") return SEND_FORBIDDEN;

  const before = await keptSend(tx, plan.id, key);
  if (before !== null) {
    return before.kind === "enquiry" && before.revision === request.revision ? { kind: "sent", answer: await answerOf(tx, plan.id, before, true) } : SEND_KEY_REUSED;
  }

  const reviewStatus = storedValue(ConfigurationReviewStatusSchema, plan.reviewStatus, "A plan's review status");
  const verdict = planEnquiryVerdict({ format: plan.planFormat, sendRoute: (await switches(tx)).sendRoute, reviewStatus, reader });
  if (!verdict.accept) {
    if (verdict.code === "INVALID_TRANSITION") return notFromThisState(reviewStatus, plan.submittedAt);
    return verdict.code === "FORBIDDEN" ? SEND_FORBIDDEN : SENDING_NOT_OPEN;
  }
  const seen = await standsAsSeen(tx, plan, request);
  if (seen.kind !== "stands") return notAsSeen(request, seen);

  return { kind: "ready", freeze: async () => {
    // Before the version is made, which carries both.
    if (request.name !== undefined && await goesByItsEvent(tx, plan)) await tx.update(configurations).set({ name: request.name }).where(eq(configurations.id, plan.id));
    await keepGangways(tx, plan, seen.document);
    const at = new Date();
    const { snapshot, created } = await createSnapshot(tx, {
      configId: plan.id, createdBy: null, baseUrl: ask.baseUrl,
      plan: await frozenPlanOf(tx, plan, seen.document, { userId: null, role: "visitor" }, at),
    });
    await recordSend(tx, { planId: plan.id, key, revision: plan.revision, snapshotId: snapshot.id, created, sentBy: null, sentAt: at });
    // Answered from what was stored, as a replay is, so that the two cannot differ.
    const send = await keptSend(tx, plan.id, key);
    if (send === null) throw new Error("A send was stored and cannot be read");
    return answerOf(tx, plan.id, send, false);
  } };
}
