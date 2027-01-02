import { Client } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { describe, expect, it } from "vitest";
import type { Database } from "../db/client.js";
import * as schema from "../db/schema.js";
import { removeVenueTeamMember } from "../services/venue-team-removal.js";

// ---------------------------------------------------------------------------
// What a removal from a venue's team (T-802) sends to PostgreSQL, through
// real drizzle on a recording stand-in for node-postgres, with no database:
// the venue's lock first, the remover read again under it, the person read
// unlocked (anyone not on this venue's team refused there, before any lock of
// theirs), then the person's email lock and their row FOR NO KEY UPDATE (the
// house order a first sign-in, an invitation and the user.deleted webhook
// keep), every check before any write, every statement after the demotion
// kept to the venue, and the record last. The outcome on real rows, and two
// removals at once, are venue-team-removal-postgres.test.ts (the platform gate).
// ---------------------------------------------------------------------------

type Step =
  | "begin" | "commit" | "rollback" | "lock venue" | "lock email" | "read remover" | "read person" | "read row"
  | "count admins" | "demote" | "own plans" | "links they made" | "links" | "layouts" | "enquiries" | "invitations" | "memberships" | "record";

const STEPS: readonly (readonly [Step, RegExp])[] = [
  ["begin", /^begin$/],
  ["commit", /^commit$/],
  ["rollback", /^rollback$/],
  ["lock venue", /pg_advisory_xact_lock\(hashtextextended\(/],
  ["lock email", /pg_advisory_xact_lock\(hashtext\(/],
  ["read remover", /^select "role", "venue_id", "platform_role" from "users" where "users"\."id" = \$1/],
  ["read person", /^select "email", "venue_id", "role" from "users" where "users"\."id" = \$1/],
  ["read row", /^select "id", "email", "role", "venue_id", "platform_role" from "users" .*for (no key )?update$/],
  ["count admins", /^select count\(\*\) from "users"/],
  ["demote", /^update "users" set /],
  ["own plans", /^select "id" from "configurations" where .*"user_id" = \$1 .*for no key update$/],
  ["links they made", /^update "configuration_view_tokens" set "revoked_at" = \$1 where \("configuration_view_tokens"\."made_by" = \$2 /],
  ["links", /^update "configuration_view_tokens" set /],
  ["layouts", /^update "configurations" set /],
  ["enquiries", /^update "enquiries" set /],
  ["invitations", /^update "user_invitations" set /],
  ["memberships", /^update "workspace_memberships" set /],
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

interface Remover { readonly role: string; readonly venueId: string | null; readonly platformRole: string }

/** What the database answers, in order: each remover read, each unlocked person read, each locked row read. */
interface Script {
  readonly removers: readonly (Remover | null)[];
  readonly people?: readonly (Row | null)[];
  readonly rows?: readonly (Row | null)[];
  readonly otherAdmins?: number;
  readonly ownPlanIds?: readonly string[];
  readonly layoutIds?: readonly string[];
  readonly invitationIds?: readonly string[];
  readonly membershipIds?: readonly string[];
}

function recordingDatabase(script: Script): { readonly db: Database; readonly sent: Sent[] } {
  const sent: Sent[] = [];
  let removerReads = 0, personReads = 0, rowReads = 0;
  const answer = (step: Step): unknown[][] => {
    switch (step) {
      case "read remover": {
        const remover = script.removers[removerReads++] ?? null;
        return remover === null ? [] : [[remover.role, remover.venueId, remover.platformRole]];
      }
      case "read person": {
        const person = script.people?.[personReads++] ?? null;
        return person === null ? [] : [[person.email, person.venueId, person.role]];
      }
      case "read row": {
        const row = script.rows?.[rowReads++] ?? null;
        return row === null ? [] : [[row.id, row.email, row.role, row.venueId, row.platformRole]];
      }
      case "count admins": return [[script.otherAdmins ?? 0]];
      case "own plans": return (script.ownPlanIds ?? []).map((id) => [id]);
      case "layouts": return (script.layoutIds ?? []).map((id) => [id]);
      case "invitations": return (script.invitationIds ?? []).map((id) => [id]);
      case "memberships": return (script.membershipIds ?? []).map((id) => [id]);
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
const address = (name: string): string => `${name}@removal.invalid`;

const VENUE = "venue-1";
const ADMIN: Remover = { role: "admin", venueId: VENUE, platformRole: "none" };
const LEAVING: Row = { id: "user-row-1", email: address("leaving"), role: "staff", venueId: VENUE, platformRole: "none" };
const WHEN = new Date("2026-12-06T09:00:00.000Z");
const REQUEST = { venueId: VENUE, userId: LEAVING.id, actorUserId: "actor-1" } as const;

/** The person's row, locked against every writer that changes it, but not against a foreign key's FOR KEY SHARE
 *  (their own layout save's revision row), since the removal changes no key column. */
const ROW_STATEMENT = 'select "id", "email", "role", "venue_id", "platform_role" from "users" where "users"."id" = $1 '
  + 'limit $2 for no key update';
const OWN_PLANS_STATEMENT = 'select "id" from "configurations" where ("configurations"."user_id" = $1 and '
  + '"configurations"."venue_id" = $2) order by "configurations"."id" for no key update';
const LINKS_STATEMENT = 'update "configuration_view_tokens" set "revoked_at" = $1 where ("configuration_view_tokens"."configuration_id" in ($2, $3) and '
  + '"configuration_view_tokens"."revoked_at" is null)';
const LINKS_THEY_MADE_STATEMENT = 'update "configuration_view_tokens" set "revoked_at" = $1 where ("configuration_view_tokens"."made_by" = $2 and '
  + '"configuration_view_tokens"."revoked_at" is null and "configuration_view_tokens"."configuration_id" in '
  + '(select "id" from "configurations" where "configurations"."venue_id" = $3))';
const LAYOUTS_STATEMENT = 'update "configurations" set "user_id" = $1 where ("configurations"."user_id" = $2 and '
  + '"configurations"."venue_id" = $3) returning "id"';
const ENQUIRIES_STATEMENT = 'update "enquiries" set "user_id" = $1 where ("enquiries"."user_id" = $2 and '
  + '"enquiries"."venue_id" = $3) returning "id"';
const INVITATIONS_STATEMENT = 'update "user_invitations" set "status" = $1, "updated_at" = $2 where ("user_invitations"."email" = $3 and '
  + '"user_invitations"."status" = $4 and "user_invitations"."accepted_at" is null and "user_invitations"."venue_id" = $5) returning "id"';
const MEMBERSHIPS_STATEMENT = 'update "workspace_memberships" set "status" = $1, "updated_at" = $2 where '
  + '((("workspace_memberships"."user_id" = $3 and "workspace_memberships"."status" in ($4, $5)) or '
  + '("workspace_memberships"."user_id" is null and "workspace_memberships"."email" = $6 and "workspace_memberships"."status" = $7)) '
  + 'and "workspace_memberships"."workspace_id" in (select "id" from "workspaces" where "workspaces"."primary_venue_id" = $8)) returning "id"';

function steps(sent: readonly Sent[]): Step[] {
  return sent.map((statement) => statement.step);
}

function only(sent: readonly Sent[], step: Step): Sent {
  const found = sent.filter((statement) => statement.step === step);
  const [statement] = found;
  if (found.length !== 1 || statement === undefined) throw new Error(`${String(found.length)} statements of step ${step}`);
  return statement;
}

const WRITES: readonly Step[] = ["demote", "links", "links they made", "layouts", "enquiries", "invitations", "memberships", "record"];

describe("removing someone from a venue's team, as sent to PostgreSQL", () => {
  it("takes the venue's lock, reads the remover again, then the email's lock and the row for no key update, and records last", async () => {
    const { db, sent } = recordingDatabase({ removers: [ADMIN], people: [LEAVING], rows: [LEAVING],
      ownPlanIds: ["layout-1", "layout-2"], layoutIds: ["layout-1"], invitationIds: ["invitation-1"], membershipIds: ["membership-1"] });

    const result = await removeVenueTeamMember(db, REQUEST, WHEN);

    expect(result).toEqual({ kind: "removed", taken: { role: "staff", layoutIds: ["layout-1"], enquiryIds: [],
      membershipIds: ["membership-1"], invitationIds: ["invitation-1"] } });
    expect(steps(sent)).toEqual(["begin", "lock venue", "read remover", "read person", "lock email", "read row", "demote",
      "own plans", "links", "links they made", "layouts", "enquiries", "invitations", "memberships", "record", "commit"]);
    expect(only(sent, "lock venue").params).toEqual([`venue-team:${VENUE}`]);
    expect(only(sent, "read remover").params).toEqual(["actor-1", 1]);
    expect(only(sent, "read person").params).toEqual([LEAVING.id, 1]);
    expect(only(sent, "lock email").params).toEqual([LEAVING.email]);
    expect(only(sent, "read row").text).toBe(ROW_STATEMENT);
    // A customer with no venue; the Clerk account, email and platform role are not written.
    expect(only(sent, "demote").text).toBe('update "users" set "role" = $1, "venue_id" = $2, "updated_at" = $3 where "users"."id" = $4');
    expect(only(sent, "demote").params).toEqual(["client", null, WHEN.toISOString(), LEAVING.id]);
    // Every statement after the demotion is kept to this venue: the work they own elsewhere stays theirs.
    // The links to those plans stop: what the venue draws in them from now on is not for whoever was sent one.
    expect(only(sent, "own plans").text).toBe(OWN_PLANS_STATEMENT);
    expect(only(sent, "own plans").params).toEqual([LEAVING.id, VENUE]);
    expect(only(sent, "links").text).toBe(LINKS_STATEMENT);
    expect(only(sent, "links").params).toEqual([WHEN.toISOString(), "layout-1", "layout-2"]);
    // Nor do they keep an address of the venue's own plans.
    expect(only(sent, "links they made").text).toBe(LINKS_THEY_MADE_STATEMENT);
    expect(only(sent, "links they made").params).toEqual([WHEN.toISOString(), LEAVING.id, VENUE]);
    expect(only(sent, "layouts").text).toBe(LAYOUTS_STATEMENT);
    expect(only(sent, "layouts").params).toEqual([null, LEAVING.id, VENUE]);
    expect(only(sent, "enquiries").text).toBe(ENQUIRIES_STATEMENT);
    expect(only(sent, "enquiries").params).toEqual([null, LEAVING.id, VENUE]);
    expect(only(sent, "invitations").text).toBe(INVITATIONS_STATEMENT);
    expect(only(sent, "invitations").params).toEqual(["revoked", WHEN.toISOString(), LEAVING.email, "pending", VENUE]);
    expect(only(sent, "memberships").text).toBe(MEMBERSHIPS_STATEMENT);
    expect(only(sent, "memberships").params).toEqual(["removed", WHEN.toISOString(), LEAVING.id, "active", "invited",
      LEAVING.email, "invited", VENUE]);
    expect(only(sent, "record").params).toEqual(["actor-1", "venue_team.member_removed", "user", LEAVING.id,
      `Removed ${LEAVING.email} (staff) from the venue's team`,
      JSON.stringify({ venueId: VENUE, role: "staff", layoutIds: ["layout-1"], enquiryIds: [], membershipIds: ["membership-1"],
        invitationIds: ["invitation-1"] })]);
  });

  it("counts the venue's other administrators before removing one, and refuses the last having written nothing", async () => {
    const admin: Row = { ...LEAVING, role: "admin" };
    const last = recordingDatabase({ removers: [ADMIN], people: [admin], rows: [admin], otherAdmins: 0 });
    expect(await removeVenueTeamMember(last.db, REQUEST, WHEN)).toEqual({ kind: "refused", code: "LAST_ADMIN" });
    expect(steps(last.sent)).toEqual(["begin", "lock venue", "read remover", "read person", "lock email", "read row",
      "count admins", "commit"]);
    expect(only(last.sent, "count admins").params).toEqual([VENUE, "admin", admin.id]);

    const another = recordingDatabase({ removers: [ADMIN], people: [admin], rows: [admin], otherAdmins: 1 });
    expect(await removeVenueTeamMember(another.db, REQUEST, WHEN)).toMatchObject({ kind: "removed" });
    expect(steps(another.sent)).toContain("record");
  });

  it.each([
    ["a remover no longer the venue's administrator", { removers: [{ ...ADMIN, role: "staff" }] }],
    ["a remover whose row is gone", { removers: [null] }],
  ] as const satisfies readonly (readonly [string, Script])[])("refuses %s before reading the person", async (_name, script) => {
    const { db, sent } = recordingDatabase(script);
    expect(await removeVenueTeamMember(db, REQUEST, WHEN)).toEqual({ kind: "refused", code: "FORBIDDEN" });
    expect(steps(sent)).toEqual(["begin", "lock venue", "read remover", "commit"]);
  });

  it.each([
    ["nobody by that id", { removers: [ADMIN], people: [null] }],
    ["someone at another venue", { removers: [ADMIN], people: [{ ...LEAVING, venueId: "venue-2" }] }],
    // The tenancy answer comes before the platform-role one: a venue administrator learns nothing of a stranger's platform access.
    ["a platform role holder at another venue", { removers: [ADMIN], people: [{ ...LEAVING, venueId: "venue-2", platformRole: "operator" }] }],
    ["a customer at this venue", { removers: [ADMIN], people: [{ ...LEAVING, role: "client" }] }],
  ] as const satisfies readonly (readonly [string, Script])[])("refuses %s as NOT_FOUND before taking any lock of theirs", async (_name, script) => {
    const { db, sent } = recordingDatabase(script);
    expect(await removeVenueTeamMember(db, REQUEST, WHEN)).toEqual({ kind: "refused", code: "NOT_FOUND" });
    expect(steps(sent)).toEqual(["begin", "lock venue", "read remover", "read person", "commit"]);
  });

  it.each([
    ["moved to another venue", { ...LEAVING, venueId: "venue-2" }],
    ["moved to another venue under a new email", { ...LEAVING, venueId: "venue-2", email: address("renamed") }],
    // Under the locks too, the tenancy answer comes before the platform-role one.
    ["moved to another venue and given a platform role", { ...LEAVING, venueId: "venue-2", platformRole: "operator" }],
    ["gone", null],
  ] as const satisfies readonly (readonly [string, Row | null])[])(
    "refuses someone %s between the unlocked read and the lock as NOT_FOUND, without trying again",
    async (_name, locked) => {
      const { db, sent } = recordingDatabase({ removers: [ADMIN], people: [LEAVING], rows: [locked] });
      expect(await removeVenueTeamMember(db, REQUEST, WHEN)).toEqual({ kind: "refused", code: "NOT_FOUND" });
      expect(steps(sent)).toEqual(["begin", "lock venue", "read remover", "read person", "lock email", "read row", "commit"]);
    },
  );

  it("refuses a platform role holder at this venue for a venue administrator, having written nothing", async () => {
    const operator: Row = { ...LEAVING, platformRole: "operator" };
    const { db, sent } = recordingDatabase({ removers: [ADMIN], people: [operator], rows: [operator] });
    expect(await removeVenueTeamMember(db, REQUEST, WHEN)).toEqual({ kind: "refused", code: "PLATFORM_ROLE_HOLDER" });
    expect(steps(sent)).toEqual(["begin", "lock venue", "read remover", "read person", "lock email", "read row", "commit"]);
  });

  it("lets a platform administrator remove a platform role holder", async () => {
    const operator: Row = { ...LEAVING, platformRole: "operator" };
    const { db, sent } = recordingDatabase({ removers: [{ role: "client", venueId: null, platformRole: "admin" }],
      people: [operator], rows: [operator] });
    expect(await removeVenueTeamMember(db, REQUEST, WHEN)).toMatchObject({ kind: "removed" });
    expect(only(sent, "demote").params).not.toContain("none");
  });

  it("refuses removing yourself before touching the database", async () => {
    const { db, sent } = recordingDatabase({ removers: [ADMIN] });
    expect(await removeVenueTeamMember(db, { ...REQUEST, actorUserId: LEAVING.id }, WHEN))
      .toEqual({ kind: "refused", code: "CANNOT_REMOVE_SELF" });
    expect(sent).toEqual([]);
  });

  it("writes nothing under a lock taken for an email the row no longer has, and starts again under the new one", async () => {
    const renamed: Row = { ...LEAVING, email: address("renamed") };
    const { db, sent } = recordingDatabase({ removers: [ADMIN, ADMIN], people: [LEAVING, renamed], rows: [renamed, renamed] });

    expect(await removeVenueTeamMember(db, REQUEST, WHEN)).toMatchObject({ kind: "removed" });

    expect(steps(sent)).toEqual(["begin", "lock venue", "read remover", "read person", "lock email", "read row", "commit",
      "begin", "lock venue", "read remover", "read person", "lock email", "read row", "demote", "own plans", "links they made", "layouts", "enquiries",
      "invitations", "memberships", "record", "commit"]);
    expect(sent.filter((statement) => statement.step === "lock email").map((statement) => statement.params))
      .toEqual([[LEAVING.email], [renamed.email]]);
  });

  it("gives up, having written nothing, when the email changes on every try", async () => {
    const { db, sent } = recordingDatabase({ removers: [ADMIN, ADMIN, ADMIN],
      people: [{ ...LEAVING, email: address("a") }, { ...LEAVING, email: address("b") }, { ...LEAVING, email: address("c") }],
      rows: [{ ...LEAVING, email: address("b") }, { ...LEAVING, email: address("c") }, { ...LEAVING, email: address("d") }] });

    expect(await removeVenueTeamMember(db, REQUEST, WHEN)).toEqual({ kind: "refused", code: "ACCOUNT_CHANGED" });
    expect(steps(sent).filter((step) => step === "read row")).toHaveLength(3);
    expect(steps(sent).filter((step) => WRITES.includes(step))).toEqual([]);
  });
});
