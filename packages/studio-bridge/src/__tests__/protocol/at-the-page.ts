import { expect } from "vitest";
import { wrongIn } from "../../model/protocol/account.js";
import type { Session, Tab } from "../../model/protocol/session.js";
import { currentOf, type ServerPlan } from "../../model/protocol/server.js";
import { PLAN, pieceId } from "../../model/protocol/made-up.js";
import type { PlanSentDocumentV1 } from "@omnitwin/types/plan-save";

/** The one plan as the platform has it now. */
export function planAt(session: Session, planId = PLAN): ServerPlan {
  const plan = session.server.plans[planId];
  if (plan === undefined) throw new Error("The plan is gone");
  return plan;
}
export const standing = (session: Session, planId = PLAN): PlanSentDocumentV1 => currentOf(planAt(session, planId)).document;
export const revision = (session: Session, planId = PLAN): number => currentOf(planAt(session, planId)).revision;
/** Where the first piece stands, on the platform. */
export const place = (session: Session, planId = PLAN): number | undefined => standing(session, planId).room.pieces[0]?.positionX;
/** The room the person sees. */
export function roomHere(tab: Tab): PlanSentDocumentV1["room"]["pieces"] {
  const room = tab.plan?.store.read("room") ?? null;
  return room === null ? [] : (JSON.parse(room) as PlanSentDocumentV1).room.pieces;
}
/** Where the first piece stands in it. */
export const placeHere = (tab: Tab): number | undefined => roomHere(tab)[0]?.positionX;
export const isHere = (tab: Tab, count: number): boolean => roomHere(tab).some(({ id }) => id === pieceId(count));
/** The judge finds nothing wrong: every case ends with this. */
export function allIsWell(session: Session): void {
  expect(wrongIn(session.seen())).toEqual([]);
}
/** What a person reads beside the plan: the words, and the lines under them. */
export const reads = (tab: Tab): string => [tab.shown.words, tab.shown.detail].filter((line) => line !== null).join(" | ");
