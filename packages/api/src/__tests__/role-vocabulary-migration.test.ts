import { EVENT_PLAN_AUDIENCE_ROLES, USER_ROLES, VENUE_INVITATION_ROLES, WORKSPACE_MEMBER_ROLES } from "@omnitwin/types";
import { describe, expect, it } from "vitest";
import { checkListValues, migrationText } from "./migration-text.js";

// The role vocabulary now lives in three places: USER_ROLES in
// @omnitwin/types, the CHECK constraints in the vocabulary migration, and the
// mirrored check() in db/schema.ts. A migration cannot import TypeScript, so
// the SQL copy is unavoidable — but an unpinned copy lets the database accept
// a value the Zod union rejects on read, or reject one the application is
// already issuing, and neither shows up until a real person hits it. This is
// the instrument the catalogue already has, pointed at the roles: it turns
// "these two PRs must merge together" from a paragraph in a report into a
// failing test.
//
// Audience roles are deliberately the LONGER list. EVENT_PLAN_AUDIENCE_ROLES
// is USER_ROLES plus `supplier` and `executive`, which remain valid audiences
// for a change feed or a notification even though neither is a user role and
// neither has a UI branch any more. Asserting against the exported constant
// keeps that distinction honest instead of hardcoding ten strings here.

const USER_ROLE_CHECKS = ["users_role_check", "user_invitations_role_check"];

const AUDIENCE_CHECKS = [
  "event_plan_changes_actor_role_check",
  "event_plan_notifications_role_check",
  "event_plan_change_ack_role_check",
  "event_mission_events_actor_role_check",
  "event_mission_ack_role_check",
  "event_mission_sessions_role_check",
];

const VOCABULARY = "_vocabulary_checks_and_hot_path_indexes";
const WORKSPACE_VOCABULARY = "_workspace_membership_role_vocabulary";

describe("the migration's role vocabulary is pinned to @omnitwin/types", () => {
  it("gives every user-role CHECK exactly USER_ROLES", async () => {
    const sql = await migrationText(VOCABULARY);
    for (const constraint of USER_ROLE_CHECKS) {
      expect([...checkListValues(sql, constraint)].sort(), constraint)
        .toEqual([...USER_ROLES].sort());
    }
  });

  it("gives the widened audience list exactly EVENT_PLAN_AUDIENCE_ROLES", async () => {
    const sql = await migrationText(VOCABULARY);
    // The six audience CHECKs are rebuilt from one `widened` constant, so the
    // constant is what to pin; the constraint names are checked separately so
    // the set cannot quietly shrink.
    const widened = /widened constant text :=\s*'([\s\S]*?)';/u.exec(sql)?.[1];
    expect(widened, "the audience widening should declare a single shared list").toBeDefined();
    const declared = [...(widened ?? "").matchAll(/''([^']+)''/gu)].map((match) => match[1] ?? "");
    expect([...declared].sort()).toEqual([...EVENT_PLAN_AUDIENCE_ROLES].sort());
    for (const constraint of AUDIENCE_CHECKS) {
      expect(sql, `${constraint} should be rebuilt from the shared list`).toContain(constraint);
    }
  });

  it("gives the jsonb audience containment exactly EVENT_PLAN_AUDIENCE_ROLES", async () => {
    const sql = await migrationText(VOCABULARY);
    const containment = /audience_roles" <@ '\[([^\]]*)\]'::jsonb/u.exec(sql)?.[1];
    expect(containment, "the jsonb audience check should declare a containment array").toBeDefined();
    const declared = [...(containment ?? "").matchAll(/"([^"]+)"/gu)].map((match) => match[1] ?? "");
    expect([...declared].sort()).toEqual([...EVENT_PLAN_AUDIENCE_ROLES].sort());
  });

  it("gives the workspace membership CHECKs exactly the onboarding vocabulary", async () => {
    // Onboarding invites every venue role and stores it on the membership, so
    // a CHECK narrower than these lists turns an offered invitation into a
    // PostgreSQL refusal. The workspace role adds "owner" to the venue roles.
    const sql = await migrationText(WORKSPACE_VOCABULARY);
    expect([...checkListValues(sql, "workspace_memberships_venue_role_check")].sort())
      .toEqual([...VENUE_INVITATION_ROLES].sort());
    expect([...checkListValues(sql, "workspace_memberships_role_check")].sort())
      .toEqual([...WORKSPACE_MEMBER_ROLES].sort());
    expect([...VENUE_INVITATION_ROLES].sort()).toEqual([...USER_ROLES].sort());
  });
});
