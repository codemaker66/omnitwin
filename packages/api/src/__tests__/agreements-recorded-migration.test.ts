import { PgDialect, getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { ACCEPTED_BY_HAND_WAYS, MAX_CONTRACT_TERMS_LENGTH, SIGNATURE_WITHDRAWAL_REASONS, SIGNED_BY_HAND_WAYS } from "@omnitwin/types";
import {
  proposalContractSignatureNotes, proposalContractSignatures, proposalContractSignatureWithdrawals, proposalStatusHistory, venueContractTerms,
} from "../db/schema.js";
import { checkListValues, migrationText, sqlWithoutComments } from "./migration-text.js";

// ---------------------------------------------------------------------------
// Agreements that prepare themselves, and signatures the office writes down
// (T-1115): the migration as written.
//
// Its checks, its triggers and one of its keys stand in no other file, so
// they are held here to the word: what keeps the venue's record apart from
// the client's own, and one signature on an agreement at a time. What the
// database then does with them is agreements-table-postgres.test.ts.
// Found through the journal by the stable half of its tag, so a renumber
// does not touch this file.
// ---------------------------------------------------------------------------

const MIGRATION = "_agreements_recorded";
const dialect = new PgDialect();
const oneLine = (text: string): string => text.replace(/\s+/gu, " ").trim();
/** Its statements as the migrator sends them, without their comments, each on one line. */
const written = async (): Promise<string[]> =>
  (await migrationText(MIGRATION)).split("--> statement-breakpoint").map((part) => oneLine(sqlWithoutComments(part)));
const whole = async (): Promise<string> => (await written()).join(" ");

/** The two tables that were there before, with what they held already. */
const WIDENED: readonly (readonly [PgTable, readonly string[]])[] = [
  [proposalContractSignatures, [
    "id", "venue_id", "contract_version_id", "document_hash", "signer_name", "signer_email", "consent_statement", "user_agent", "share_token_id",
    "share_token_prefix", "signed_at",
  ]],
  [proposalStatusHistory, ["id", "proposal_id", "from_status", "to_status", "changed_by", "note", "created_at"]],
];
const CREATED: readonly PgTable[] = [venueContractTerms, proposalContractSignatureWithdrawals, proposalContractSignatureNotes];

describe("migration agreements_recorded", () => {
  it("adds the columns the Drizzle schema declares, and three tables with every one of theirs", async () => {
    const statements = await written();
    for (const [table, before] of WIDENED) {
      const { name, columns } = getTableConfig(table);
      const alters = statements.filter((statement) => statement.startsWith(`ALTER TABLE "${name}"`)).join(" ");
      const added = [...alters.matchAll(/ADD COLUMN "([a-z_]+)" ([a-z]+(?:\(\d+\))?)/gu)].map((match) => [match[1], match[2]]);
      expect(added).toEqual(columns.filter((column) => !before.includes(column.name)).map((column) => [column.name, column.getSQLType()]));
    }
    for (const table of CREATED) {
      const { name, columns } = getTableConfig(table);
      const created = (statements.find((statement) => statement.startsWith(`CREATE TABLE "${name}"`)) ?? "").split(" CONSTRAINT ")[0] ?? "";
      for (const column of columns) {
        expect(created).toContain(`"${column.name}" ${column.getSQLType()}`);
        expect(new RegExp(`"${column.name}" [^,]*NOT NULL`, "u").test(created), column.name).toBe(column.notNull);
      }
    }
  });

  it("changes nothing in today's rows, and takes away only the rule that an agreement has one signature for good", async () => {
    const statements = await written();
    expect(statements.filter((statement) => /^(UPDATE|DELETE|INSERT|TRUNCATE)\b/u.test(statement))).toEqual([]);
    expect([...statements.join(" ").matchAll(/\bDROP (?:TABLE|COLUMN|CONSTRAINT|INDEX|NOT NULL)\b[^,;]*/gu)].map(([text]) => text)).toEqual([
      "DROP NOT NULL", "DROP NOT NULL", 'DROP CONSTRAINT "proposal_contract_signatures_one_per_version"',
    ]);
    // A row from before is the client's own without a word being written to it.
    expect(statements.join(" ")).toContain(`ADD COLUMN "given" varchar(10) NOT NULL DEFAULT 'link'`);
  });

  it("lets one signature stand on an agreement: one first, and one after each that was taken back", async () => {
    const statements = await written();
    const indexes = getTableConfig(proposalContractSignatures).indexes.map(({ config }) => {
      const on = config.columns.map((column) => `"${"name" in column ? String(column.name) : "?"}"`).join(", ");
      const where = config.where === undefined ? "" : dialect.sqlToQuery(config.where).sql.replaceAll('"proposal_contract_signatures".', "");
      return `CREATE ${config.unique ? "UNIQUE " : ""}INDEX "${config.name ?? ""}" ON "proposal_contract_signatures" (${on}) WHERE ${where};`;
    });
    expect(statements.filter((statement) => / INDEX /u.test(statement))).toEqual(indexes);
    expect(indexes).toHaveLength(2);
    // The one it follows is one that was taken back, on the same agreement: a key to the row that took it back.
    expect(statements).toContain(
      'ALTER TABLE "proposal_contract_signatures" ADD CONSTRAINT "proposal_contract_signatures_follows_fk" FOREIGN KEY ("follows_id", "contract_version_id") '
      + 'REFERENCES "proposal_contract_signature_withdrawals"("signature_id", "contract_version_id");');
  });

  it("keeps a signature the venue wrote down apart from the client's own, and lets only the venue's be taken back", async () => {
    const statements = await whole();
    expect(statements).toContain(
      `ADD CONSTRAINT "proposal_contract_signatures_kind_shape" CHECK ( CASE WHEN "given" = 'recorded' `
      + 'THEN num_nonnulls("how", "signed_on", "recorded_by", "idempotency_key") = 4 '
      + 'AND num_nonnulls("signer_email", "consent_statement", "user_agent", "share_token_id", "share_token_prefix") = 0 '
      + 'ELSE num_nonnulls("signer_email", "consent_statement") = 2 '
      + 'AND num_nonnulls("how", "signed_on", "recorded_by", "idempotency_key") = 0 END)');
    expect(checkListValues(statements, "proposal_contract_signatures_given_check")).toEqual(["link", "recorded"]);
    for (const table of ["withdrawals", "notes"]) {
      expect(statements).toContain(`CONSTRAINT "proposal_contract_signature_${table}_given_check" CHECK ("given" = 'recorded')`);
      expect(statements).toContain(
        `CONSTRAINT "proposal_contract_signature_${table}_signature_fk" FOREIGN KEY ("signature_id", "contract_version_id", "venue_id", "given") `
        + 'REFERENCES "proposal_contract_signatures"("id", "contract_version_id", "venue_id", "given")');
    }
  });

  it("knows the ways and the reasons the pages offer, and no day further ahead than tomorrow", async () => {
    const statements = await whole();
    expect(checkListValues(statements, "proposal_contract_signatures_how_check")).toEqual([...SIGNED_BY_HAND_WAYS]);
    expect(checkListValues(statements, "proposal_contract_signature_withdrawals_reason_check")).toEqual([...SIGNATURE_WITHDRAWAL_REASONS]);
    expect(statements).toContain(`CHECK ("signed_on" IS NULL OR "signed_on" <= ("signed_at" AT TIME ZONE 'UTC')::date + 1)`);
    expect(statements).toContain(`CHECK ("terms" IS NULL OR (btrim("terms") <> '' AND char_length("terms") <= ${String(MAX_CONTRACT_TERMS_LENGTH)}))`);
    expect(statements).toContain('CHECK ("reason" <> \'other\' OR "note" IS NOT NULL OR "words_removed_at" IS NOT NULL)');
  });

  it("keeps how an acceptance came, and its day, together and only on a line that is one", async () => {
    expect(await whole()).toContain(
      'ADD CONSTRAINT "proposal_status_history_accepted_check" CHECK ( num_nonnulls("accepted_how", "accepted_on") = 0 '
      + `OR ("to_status" = 'accepted' AND num_nonnulls("accepted_how", "accepted_on") = 2 AND "accepted_how" IN (${
        ACCEPTED_BY_HAND_WAYS.map((way) => `'${way}'`).join(", ")}) `
      + `AND "accepted_on" <= ("created_at" AT TIME ZONE 'UTC')::date + 1));`);
  });

  it("guards what is written beside a signature: nothing is changed but its words taken out once, and nothing is removed", async () => {
    const statements = await written();
    const guard = statements.find((statement) => statement.startsWith('CREATE FUNCTION "proposal_contract_signature_words_guard"()')) ?? "";
    expect(guard).toContain("words CONSTANT text[] := ARRAY['note', 'words_removed_at'];");
    expect(guard).toContain(
      'IF OLD."note" IS NOT NULL AND NEW."note" IS NULL AND NEW."words_removed_at" IS NOT NULL '
      + "AND (to_jsonb(NEW) - words) = (to_jsonb(OLD) - words) THEN RETURN NEW; END IF; RAISE EXCEPTION");
    const triggers = ["withdrawals", "notes"].flatMap((table) => {
      const [name, on] = [`"proposal_contract_signature_${table}`, `ON "proposal_contract_signature_${table}"`];
      const kept = 'EXECUTE FUNCTION "proposal_contract_signature_words_kept"();';
      return [
        `CREATE TRIGGER ${name}_guard_update" BEFORE UPDATE ${on} FOR EACH ROW EXECUTE FUNCTION "proposal_contract_signature_words_guard"();`,
        `CREATE TRIGGER ${name}_no_delete" BEFORE DELETE ${on} FOR EACH ROW ${kept}`,
        `CREATE TRIGGER ${name}_no_truncate" BEFORE TRUNCATE ${on} FOR EACH STATEMENT ${kept}`,
      ];
    });
    expect(statements.filter((statement) => statement.startsWith("CREATE TRIGGER"))).toEqual(triggers);
  });

  it("waits a bounded time for its locks, and leaves the limit as it was", async () => {
    const statements = await written();
    expect(statements[0]).toBe("SET LOCAL lock_timeout = '5s';");
    expect(statements.at(-1)).toBe("SET LOCAL lock_timeout TO DEFAULT;");
  });
});
