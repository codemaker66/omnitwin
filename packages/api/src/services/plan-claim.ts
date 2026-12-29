import { eq, sql } from "drizzle-orm";
import type { PlanReader } from "@omnitwin/types";
import { eventConfigurationLinks, handoffPacks, proposals } from "../db/schema.js";
import { madeThisPlan, type PlanCaller, type PlanRecord, type Transaction } from "./plan-access.js";

// ---------------------------------------------------------------------------
// Taking a plan that is nobody's into an account.
//
// The claim itself is routes/claim-config.ts. What is here is the part of its
// rule that the load tells a page beforehand, so that a button is never
// offered that the claim would refuse.
// ---------------------------------------------------------------------------

/**
 * Whether the venue has taken the plan into its work: linked it to an event, compiled it into a handoff pack, or put it
 * in a proposal. Such a plan is never claimed: owning a layout that is linked to an event is what gives a client that
 * event's schedule.
 */
export async function isInVenueWork(tx: Transaction, planId: string): Promise<boolean> {
  const [work] = await tx.select({
    evented: sql<boolean>`exists (${tx.select({ one: sql`1` }).from(eventConfigurationLinks).where(eq(eventConfigurationLinks.configurationId, planId))})`,
    handedOff: sql<boolean>`exists (${tx.select({ one: sql`1` }).from(handoffPacks).where(eq(handoffPacks.configId, planId))})`,
    proposed: sql<boolean>`exists (${tx.select({ one: sql`1` }).from(proposals).where(eq(proposals.configurationId, planId))})`,
  }).from(sql`(select 1) as probe`);
  return work === undefined || work.evented || work.handedOff || work.proposed;
}

/**
 * Whether this browser may take the plan into an account now. Nobody has to be signed in to be told so: it says what the
 * browser may do, and who it is done for is known once they have signed in. Whoever reads the plan as its venue's may
 * have made it too, signed out, and then the browser holds its secret all the same.
 */
export async function mayClaim(tx: Transaction, plan: Pick<PlanRecord, "id" | "isPublicPreview" | "ownerId">, reader: PlanReader, caller: PlanCaller): Promise<boolean> {
  if (!plan.isPublicPreview || plan.ownerId !== null || reader === "link") return false;
  if (reader !== "maker" && !await madeThisPlan(tx, plan.id, caller.claimSecret)) return false;
  return !await isInVenueWork(tx, plan.id);
}
