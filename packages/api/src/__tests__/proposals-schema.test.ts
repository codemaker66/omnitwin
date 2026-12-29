import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { getTableColumns } from "drizzle-orm";
import {
  PROPOSAL_STATUSES,
  PROPOSAL_VERSION_PAYLOAD_SCHEMA_VERSION,
  QUOTE_STATUSES,
} from "@omnitwin/types";
import {
  quoteLineItems,
  quotes,
} from "../db/schema.js";

// ---------------------------------------------------------------------------
// T-427 phase 1 — schema/migration contract tests.
//
// These are drift guards: the Drizzle table objects, the hand-written
// migration 0026, and the @omnitwin/types vocabularies must agree. A status
// added in types without updating the SQL CHECK (or vice versa) fails here,
// not in production.
// ---------------------------------------------------------------------------

const migrationSql = readFileSync(
  fileURLToPath(new URL("../../drizzle/0026_proposals_quotes.sql", import.meta.url)),
  "utf8",
);

describe("proposal/quote Drizzle tables", () => {
  it("stores all money as integer minor units — no floating-point columns", () => {
    const quoteCols = getTableColumns(quotes);
    expect(quoteCols.subtotalMinor.getSQLType()).toBe("integer");
    expect(quoteCols.totalMinor.getSQLType()).toBe("integer");

    const lineCols = getTableColumns(quoteLineItems);
    expect(lineCols.unitAmountMinor.getSQLType()).toBe("integer");
    expect(lineCols.lineTotalMinor.getSQLType()).toBe("integer");
    expect(lineCols.quantity.getSQLType()).toBe("integer");
  });
});

describe("migration 0026_proposals_quotes", () => {
  it("keeps the proposal status CHECK in lockstep with @omnitwin/types", () => {
    const expected = PROPOSAL_STATUSES.map((status) => `'${status}'`).join(", ");
    expect(migrationSql).toContain(`CHECK ("status" IN (${expected}))`);
  });

  it("keeps the quote status CHECK in lockstep with @omnitwin/types", () => {
    const expected = QUOTE_STATUSES.map((status) => `'${status}'`).join(", ");
    expect(migrationSql).toContain(`CHECK ("status" IN (${expected}))`);
  });

  it("pins the payload shape to the types schema version", () => {
    expect(migrationSql).toContain(
      `CHECK ("payload"->>'schemaVersion' = '${PROPOSAL_VERSION_PAYLOAD_SCHEMA_VERSION}')`,
    );
  });
});
