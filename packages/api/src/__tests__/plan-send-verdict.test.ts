import { randomUUID } from "node:crypto";
import { CONFIGURATION_REVIEW_STATUSES, USER_ROLES, type ConfigurationReviewStatus } from "@omnitwin/types";
import { describe, expect, it } from "vitest";
import type { JwtUser } from "../middleware/auth.js";
import { planSendFactsOf, planSendVerdict, reviewRole, type PlanSendFacts, type PlanSendVerdict } from "../services/plan-send-verdict.js";

// ---------------------------------------------------------------------------
// Whether a plan may be sent to its venue, over every state, role, format and
// position of the switch, and over every kind of person who can meet a plan.
// Both tables are written out here, and not made from the rule they check.
// ---------------------------------------------------------------------------

/** The states a plan is its planner's in, and so may be sent from: it has not gone, or it came back. */
const SENDABLE: Readonly<Record<ConfigurationReviewStatus, boolean>> = {
  draft: true, changes_requested: true, rejected: true, withdrawn: true,
  submitted: false, under_review: false, approved: false, archived: false,
};
/** Who may send: whoever plans, and the venue on their behalf. The hallkeeper reads; sales and a caterer have no part of their own in a review. */
const SENDS: Readonly<Record<(typeof USER_ROLES)[number], boolean>> = {
  client: true, planner: true, staff: true, manager: true, admin: true,
  hallkeeper: false, sales: false, caterer: false,
};
const NOT_THEIRS: PlanSendVerdict = { accept: false, code: "FORBIDDEN" };
const NOT_OPEN: PlanSendVerdict = { accept: false, code: "SENDING_NOT_OPEN" };
const NOT_NOW: PlanSendVerdict = { accept: false, code: "INVALID_TRANSITION" };

const FACTS: PlanSendFacts = { format: 2, sendRoute: "open", mayAct: true, role: "client", reviewStatus: "draft" };

describe("whether a plan may be sent", () => {
  it("is what the table says, for every state, role, format and position of the switch", () => {
    let asked = 0;
    for (const reviewStatus of CONFIGURATION_REVIEW_STATUSES) {
      for (const role of USER_ROLES) {
        for (const format of [1, 2] as const) {
          for (const sendRoute of ["closed", "open"] as const) {
            for (const mayAct of [true, false]) {
              const expected = !mayAct ? NOT_THEIRS
                : format === 1 || sendRoute === "closed" ? NOT_OPEN
                : !(SENDABLE[reviewStatus] && SENDS[role]) ? NOT_NOW
                : { accept: true };
              const facts: PlanSendFacts = { format, sendRoute, mayAct, role, reviewStatus };
              expect(planSendVerdict(facts), JSON.stringify(facts)).toEqual(expected);
              asked += 1;
            }
          }
        }
      }
    }
    expect(asked).toBe(8 * 8 * 2 * 2 * 2);
  });

  it("a plan kept as rows is never sent here, though sending is open and today's submit would take it", () => {
    for (const role of ["client", "planner", "staff", "manager", "admin"]) expect(planSendVerdict({ ...FACTS, format: 1, role }), role).toEqual(NOT_OPEN);
  });

  it("a hallkeeper sends nothing, from any state", () => {
    for (const reviewStatus of CONFIGURATION_REVIEW_STATUSES) expect(planSendVerdict({ ...FACTS, role: "hallkeeper", reviewStatus }), reviewStatus).toEqual(NOT_NOW);
  });

  it("whoever may not act for the plan is told that first, and learns nothing of its state or of the switch", () => {
    for (const reviewStatus of CONFIGURATION_REVIEW_STATUSES) {
      for (const sendRoute of ["closed", "open"] as const) expect(planSendVerdict({ ...FACTS, mayAct: false, reviewStatus, sendRoute })).toEqual(NOT_THEIRS);
    }
  });

  it("a role or a state nobody knows sends nothing", () => {
    for (const role of ["", "owner", "Client", "platform"]) expect(planSendVerdict({ ...FACTS, role }), role).toEqual(NOT_NOW);
    expect(planSendVerdict({ ...FACTS, reviewStatus: "sent" as ConfigurationReviewStatus })).toEqual(NOT_NOW);
  });
});

describe("who may send which plan", () => {
  const venueId = randomUUID();
  const elsewhere = randomUUID();
  const person = (role: string, at: string | null = null, platformRole: JwtUser["platformRole"] = "none"): JwtUser =>
    ({ id: randomUUID(), email: "somebody@example.test", name: "TEST ONLY somebody", role, venueId: at, platformRole });
  const venue = { id: venueId, slug: "test-only", name: "TEST ONLY" };
  /** As the load and the send ask it, of a plan kept as a document, a draft, with sending open. */
  const asked = (user: JwtUser | null, ownerId: string | null): PlanSendVerdict =>
    planSendVerdict(planSendFactsOf({ planFormat: 2, ownerId, venue }, user, { sendRoute: "open" }, "draft"));

  it("goes by the plan's own format and state and by the switch, whoever asks", () => {
    const owner = person("client");
    for (const planFormat of [1, 2] as const) {
      for (const sendRoute of ["closed", "open"] as const) {
        for (const reviewStatus of CONFIGURATION_REVIEW_STATUSES) {
          expect(planSendFactsOf({ planFormat, ownerId: owner.id, venue }, owner, { sendRoute }, reviewStatus))
            .toEqual({ format: planFormat, sendRoute, mayAct: true, role: "client", reviewStatus });
        }
      }
    }
  });

  it("its owner, whatever their role elsewhere, and the venue's floor less the hallkeeper", () => {
    for (const role of USER_ROLES) {
      // Another venue's team, sales and a caterer plan in this venue's room as anybody may: there they are its planner.
      for (const at of [null, elsewhere]) {
        const owner = person(role, at);
        expect(reviewRole(owner, venueId), role).toBe("client");
        expect(asked(owner, owner.id), role).toEqual({ accept: true });
      }
    }
    const somebody = randomUUID();
    for (const [role, expected] of [["staff", { accept: true }], ["manager", { accept: true }], ["admin", { accept: true }], ["hallkeeper", NOT_NOW], ["sales", NOT_THEIRS], ["caterer", NOT_THEIRS]] as const) {
      const colleague = person(role, venueId);
      expect(asked(colleague, somebody), `${role}, a plan of somebody's`).toEqual(expected);
      expect(asked(colleague, null), `${role}, a plan of nobody's`).toEqual(expected);
      expect(asked(person(role, elsewhere), somebody), `${role} of another venue`).toEqual(NOT_THEIRS);
    }
  });

  it("a hallkeeper of this venue does not send their own plan either, as they do not submit one today", () => {
    const hallkeeper = person("hallkeeper", venueId);
    expect(reviewRole(hallkeeper, venueId)).toBe("hallkeeper");
    expect(asked(hallkeeper, hallkeeper.id)).toEqual(NOT_NOW);
  });

  it("nobody sends a plan with no owner by having made it, or by holding its link: signed in or not, it is not theirs yet", () => {
    // A public preview has no owner until its maker claims it, and having no owner lets nobody act for a plan.
    for (const role of ["client", "planner", "sales", "caterer"]) expect(asked(person(role), null), role).toEqual(NOT_THEIRS);
    for (const ownerId of [null, randomUUID()]) expect(asked(null, ownerId)).toEqual(NOT_THEIRS);
  });

  it("a platform administrator sends in the role they have, and never as a stranger", () => {
    for (const role of ["planner", "client", "admin"]) expect(asked(person(role, null, "admin"), randomUUID()), role).toEqual({ accept: true });
    expect(asked(person("hallkeeper", null, "admin"), randomUUID())).toEqual(NOT_NOW);
  });
});
