import { Client } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { describe, expect, it } from "vitest";
import type { Database } from "../db/client.js";
import * as schema from "../db/schema.js";
import { databasePersistence } from "../routes/webhooks.js";

// ---------------------------------------------------------------------------
// What the user.deleted persistence sends to PostgreSQL, through real drizzle
// on a recording stand-in for node-postgres, with no database: the locks in
// the house order (the email's, then the account's, as a first sign-in takes
// them), the row read FOR UPDATE, every write keyed by the row or its email,
// and the record written last with every id taken. The outcome on real rows
// is clerk-offboarding-postgres.test.ts (the platform gate).
// ---------------------------------------------------------------------------

type Step =
  | "read email" | "begin" | "lock email" | "lock account" | "read row" | "unlink" | "plans with guests" | "own plans" | "links they made" | "links" | "layouts" | "enquiries"
  | "invitations" | "memberships" | "allergy notes" | "recorded?" | "record" | "commit" | "rollback";

const STEPS: readonly (readonly [Step, RegExp])[] = [
  ["read email", /^select "email" from "users" where "users"\."clerk_id" = \$1/],
  ["begin", /^begin$/],
  ["commit", /^commit$/],
  ["rollback", /^rollback$/],
  ["lock account", /pg_advisory_xact_lock\(hashtextextended\(/],
  ["lock email", /pg_advisory_xact_lock\(hashtext\(/],
  ["read row", /^select .+ from "users" where "users"\."clerk_id" = \$1 .*for update$/],
  ["unlink", /^update "users" set /],
  ["plans with guests", /^select "configurations"\."id" from "configurations" inner join "plan_guests" .* where \("configurations"\."user_id" = \$1 /],
  ["own plans", /^select "id" from "configurations" where "configurations"\."user_id" = \$1 .*for no key update$/],
  ["links they made", /^update "configuration_view_tokens" set "revoked_at" = \$1 where \("configuration_view_tokens"\."made_by" = \$2 /],
  ["links", /^update "configuration_view_tokens" set "revoked_at" = \$1 where /],
  ["layouts", /^update "configurations" set /],
  ["enquiries", /^update "enquiries" set /],
  ["invitations", /^update "user_invitations" set /],
  ["memberships", /^update "workspace_memberships" set /],
  ["allergy notes", /^update "remembered_dietary_notes" set /],
  ["recorded?", /^select "id" from "general_audit_log"/],
  ["record", /^insert into "general_audit_log"/],
];

interface Sent { readonly step: Step; readonly text: string; readonly params: readonly unknown[] }

interface Row {
  readonly id: string;
  readonly email: string;
  readonly role: string;
  readonly venueId: string | null;
  readonly platformRole: string;
}

/** What the database answers, in order: each unlocked email read, each locked row read. */
interface Script {
  readonly emails: readonly (string | null)[];
  readonly rows: readonly (Row | null)[];
  readonly ownPlanIds?: readonly string[];
  readonly layoutIds?: readonly string[];
  readonly enquiryIds?: readonly string[];
  readonly invitationIds?: readonly string[];
  readonly membershipIds?: readonly string[];
  readonly recorded?: boolean;
}

function recordingDatabase(script: Script): { readonly db: Database; readonly sent: Sent[] } {
  const sent: Sent[] = [];
  let emailReads = 0, rowReads = 0;
  const answer = (step: Step): unknown[][] => {
    switch (step) {
      case "read email": {
        const email = script.emails[emailReads++] ?? null;
        return email === null ? [] : [[email]];
      }
      case "read row": {
        const row = script.rows[rowReads++] ?? null;
        return row === null ? [] : [[row.id, row.email, row.role, row.venueId, row.platformRole]];
      }
      case "own plans": return (script.ownPlanIds ?? script.layoutIds ?? []).map((id) => [id]);
      case "layouts": return (script.layoutIds ?? []).map((id) => [id]);
      case "enquiries": return (script.enquiryIds ?? []).map((id) => [id]);
      case "invitations": return (script.invitationIds ?? []).map((id) => [id]);
      case "memberships": return (script.membershipIds ?? []).map((id) => [id]);
      case "recorded?": return script.recorded === true ? [["record-1"]] : [];
      default: return [];
    }
  };
  const query = (config: string | { readonly text: string }, params: readonly unknown[] = []) => {
    const text = typeof config === "string" ? config : config.text;
    const step = STEPS.find(([, pattern]) => pattern.test(text))?.[0];
    if (step === undefined) throw new Error(`Unexpected statement: ${text}`);
    sent.push({ step, text, params });
    const rows = answer(step);
    return Promise.resolve({ rows, rowCount: rows.length });
  };
  // A client never connected: every statement goes to the stand-in above.
  const client = Object.assign(new Client(), { query });
  return { db: drizzle({ client, schema }), sent };
}

/** A synthetic address on a reserved domain. */
const address = (name: string): string => `${name}@offboarding.invalid`;

const STAFF: Row = { id: "user-row-1", email: address("leaving"), role: "staff", venueId: "venue-1", platformRole: "none" };
const WHEN = new Date("2026-12-05T09:00:00.000Z");
const INVITATIONS_STATEMENT = 'update "user_invitations" set "status" = $1, "updated_at" = $2 where ("user_invitations"."email" = $3 and '
  + '"user_invitations"."status" = $4 and "user_invitations"."accepted_at" is null) returning "id"';
const MEMBERSHIPS_STATEMENT = 'update "workspace_memberships" set "status" = $1, "updated_at" = $2 where '
  + '(("workspace_memberships"."user_id" = $3 and "workspace_memberships"."status" in ($4, $5)) or '
  + '("workspace_memberships"."user_id" is null and "workspace_memberships"."email" = $6 and '
  + '"workspace_memberships"."status" = $7)) returning "id"';
const NOTES_STATEMENT = 'update "remembered_dietary_notes" set "note" = $1, "removed_at" = $2, "removed_by" = $3 where '
  + '("remembered_dietary_notes"."user_id" = $4 and "remembered_dietary_notes"."removed_at" is null)';

function steps(sent: readonly Sent[]): Step[] {
  return sent.map((statement) => statement.step);
}

function only(sent: readonly Sent[], step: Step): Sent {
  const found = sent.filter((statement) => statement.step === step);
  const [statement] = found;
  if (found.length !== 1 || statement === undefined) throw new Error(`${String(found.length)} statements of step ${step}`);
  return statement;
}

function recordOf(sent: readonly Sent[]): unknown {
  const metadata = only(sent, "record").params.find((param) => typeof param === "string" && param.startsWith("{"));
  return typeof metadata === "string" ? JSON.parse(metadata) : null;
}

describe("the user.deleted persistence", () => {
  it("takes the email's lock, then the account's, reads the row for update, keys every write by it, and records last", async () => {
    const { db, sent } = recordingDatabase({ emails: [STAFF.email], rows: [STAFF], layoutIds: ["layout-1"],
      enquiryIds: ["enquiry-1"], invitationIds: ["invitation-1"], membershipIds: ["membership-1", "membership-2"] });

    await databasePersistence(db).unlinkUser("user_clerk_1", WHEN);

    expect(steps(sent)).toEqual(["read email", "begin", "lock email", "lock account", "read row", "unlink", "own plans", "links",
      "links they made", "layouts", "enquiries", "invitations", "memberships", "allergy notes", "recorded?", "record", "commit"]);
    expect(only(sent, "lock email").params).toEqual([STAFF.email]);
    expect(only(sent, "lock account").params).toContain("clerk-account:user_clerk_1");
    expect(only(sent, "unlink").params).toEqual(expect.arrayContaining(["client", "none", STAFF.id]));
    expect(only(sent, "unlink").text).toMatch(/where "users"\."id" = \$\d+$/);
    expect(only(sent, "layouts").text).toBe('update "configurations" set "user_id" = $1 where "configurations"."user_id" = $2 returning "id"');
    expect(only(sent, "layouts").params).toEqual([null, STAFF.id]);
    // The links to those plans stop while the plans are still known as the person's.
    expect(only(sent, "links").params).toEqual([WHEN.toISOString(), "layout-1"]);
    // And those they made to a venue's own plans, at every venue.
    expect(only(sent, "links they made").text).toBe('update "configuration_view_tokens" set "revoked_at" = $1 where ("configuration_view_tokens"."made_by" = $2 and "configuration_view_tokens"."revoked_at" is null)');
    expect(only(sent, "links they made").params).toEqual([WHEN.toISOString(), STAFF.id]);
    expect(only(sent, "enquiries").text).toBe('update "enquiries" set "user_id" = $1 where "enquiries"."user_id" = $2 returning "id"');
    expect(only(sent, "enquiries").params).toEqual([null, STAFF.id]);
    expect(only(sent, "invitations").params).toEqual(expect.arrayContaining(["revoked", STAFF.email, "pending"]));
    // Every pending invitation for the email, at any venue: the account is gone.
    expect(only(sent, "invitations").text).toBe(INVITATIONS_STATEMENT);
    expect(only(sent, "invitations").params).toEqual(["revoked", WHEN.toISOString(), STAFF.email, "pending"]);
    // The row's active and invited memberships by its id; by email, only invited ones no user ever connected.
    expect(only(sent, "memberships").text).toBe(MEMBERSHIPS_STATEMENT);
    expect(only(sent, "memberships").params).toEqual(["removed", WHEN.toISOString(), STAFF.id, "active", "invited",
      STAFF.email, "invited"]);
    // The allergy notes the account asked us to remember: its own, and only those not ended already.
    expect(only(sent, "allergy notes").text).toBe(NOTES_STATEMENT);
    expect(only(sent, "allergy notes").params).toEqual([null, WHEN.toISOString(), "retention", STAFF.id]);
    expect(recordOf(sent)).toEqual({ userId: STAFF.id, role: "staff", venueId: "venue-1", platformRole: "none",
      layoutIds: ["layout-1"], enquiryIds: ["enquiry-1"], membershipIds: ["membership-1", "membership-2"],
      invitationIds: ["invitation-1"] });
    expect(only(sent, "record").params).toContain(
      "Clerk deleted this account; its user was unlinked, lost the access this record lists, and cannot be linked to it again.");
  });

  it("leaves a customer's own layouts and enquiries with them", async () => {
    const client: Row = { id: "user-row-2", email: address("customer"), role: "client", venueId: null, platformRole: "none" };
    const { db, sent } = recordingDatabase({ emails: [client.email], rows: [client] });

    await databasePersistence(db).unlinkUser("user_clerk_2", WHEN);

    expect(steps(sent)).not.toContain("layouts");
    expect(steps(sent)).not.toContain("enquiries");
    expect(steps(sent)).not.toContain("links");
    // A customer is who has allergy notes remembered, and theirs end with the account too.
    expect(only(sent, "allergy notes").params).toContain(client.id);
    // And so do the guests of their own plans; whoever had access at a venue leaves those with the venue.
    expect(only(sent, "plans with guests").params[0]).toBe(client.id);
    expect(recordOf(sent)).toMatchObject({ layoutIds: [], enquiryIds: [], membershipIds: [], invitationIds: [] });
    expect(only(sent, "record").params).toContain("Clerk deleted this account; its user was unlinked and cannot be linked to it again.");
  });

  it("stops the links to a customer's own plans, which nobody would be left to stop", async () => {
    const client: Row = { id: "user-row-2", email: address("customer"), role: "client", venueId: null, platformRole: "none" };
    const { db, sent } = recordingDatabase({ emails: [client.email], rows: [client], ownPlanIds: ["plan-1", "plan-2"] });

    await databasePersistence(db).unlinkUser("user_clerk_2", WHEN);

    expect(only(sent, "own plans").params).toEqual([client.id]);
    expect(only(sent, "links").params).toEqual([WHEN.toISOString(), "plan-1", "plan-2"]);
    expect(steps(sent)).not.toContain("layouts");
  });

  it("takes a platform administrator's platform role, layouts and enquiries even with a customer's role", async () => {
    const operator: Row = { id: "user-row-3", email: address("operator"), role: "client", venueId: null, platformRole: "admin" };
    const { db, sent } = recordingDatabase({ emails: [operator.email], rows: [operator] });

    await databasePersistence(db).unlinkUser("user_clerk_3", WHEN);

    expect(only(sent, "unlink").params).toEqual(expect.arrayContaining(["client", "none", operator.id]));
    expect(only(sent, "unlink").params).not.toContain("admin");
    expect(steps(sent)).toContain("layouts");
    expect(steps(sent)).toContain("enquiries");
    expect(steps(sent)).not.toContain("plans with guests");
  });

  it("writes nothing under a lock taken for an email the row no longer has, and starts again under the new one", async () => {
    const renamed: Row = { ...STAFF, email: address("renamed") };
    const { db, sent } = recordingDatabase({ emails: [STAFF.email, renamed.email], rows: [renamed, renamed] });

    await databasePersistence(db).unlinkUser("user_clerk_1", WHEN);

    expect(steps(sent)).toEqual(["read email", "begin", "lock email", "lock account", "read row", "commit",
      "read email", "begin", "lock email", "lock account", "read row", "unlink", "own plans", "links they made", "layouts", "enquiries", "invitations",
      "memberships", "allergy notes", "recorded?", "record", "commit"]);
    expect(sent.filter((statement) => statement.step === "lock email").map((statement) => statement.params)).toEqual([
      [STAFF.email], [renamed.email]]);
  });

  it("gives up, having written nothing, when the email changes on every try, so the delivery is answered 503 and retried", async () => {
    const { db, sent } = recordingDatabase({ emails: [address("a"), address("b"), address("c")],
      rows: [{ ...STAFF, email: address("b") }, { ...STAFF, email: address("c") }, { ...STAFF, email: address("d") }] });

    await expect(databasePersistence(db).unlinkUser("user_clerk_1", WHEN)).rejects.toThrow("email changed");

    expect(steps(sent).filter((step) => step === "read row")).toHaveLength(3);
    expect(steps(sent).some((step) => step === "unlink" || step === "record")).toBe(false);
  });

  it("records an account no row was linked to under the account's lock alone, and a retried delivery once", async () => {
    const first = recordingDatabase({ emails: [null], rows: [null] });
    await databasePersistence(first.db).unlinkUser("user_clerk_4", WHEN);
    expect(steps(first.sent)).toEqual(["read email", "begin", "lock account", "read row", "recorded?", "record", "commit"]);
    expect(recordOf(first.sent)).toBeNull();
    expect(only(first.sent, "record").params).toContain("Clerk deleted this account; no user was linked to it, and none can be.");

    const retried = recordingDatabase({ emails: [null], rows: [null], recorded: true });
    await databasePersistence(retried.db).unlinkUser("user_clerk_4", WHEN);
    expect(steps(retried.sent)).toEqual(["read email", "begin", "lock account", "read row", "recorded?", "commit"]);
  });
});
