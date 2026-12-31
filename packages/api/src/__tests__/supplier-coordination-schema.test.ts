import { describe, expect, it } from "vitest";
import { getTableColumns, getTableName } from "drizzle-orm";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import {
  supplierAcknowledgements,
  supplierCoordinationPackItems,
  supplierCoordinationPacks,
  supplierCoordinationShareTokens,
} from "../db/schema.js";
import { migrationText, sqlWithoutComments } from "./migration-text.js";

/** The ON DELETE action of the single-column key on `column`. */
function onDeleteOf(table: PgTable, column: string): string | undefined {
  const keys = getTableConfig(table).foreignKeys
    .filter((key) => key.reference().columns.map((col) => col.name).join(",") === column);
  expect(keys, `exactly one key on ${column}`).toHaveLength(1);
  return keys[0]?.onDelete;
}

// What a supplier was told and what they confirmed must not be erasable by a
// cascade (0095). The Postgres proof, on the migrated schema, is
// supplier-records-kept-postgres.test.ts; these hold the schema and the SQL.
describe("supplier records kept (0095)", () => {
  it("declares a pass's handoff pack and a reply's pass as RESTRICT in the Drizzle schema", () => {
    expect(onDeleteOf(supplierCoordinationPacks, "handoff_pack_id")).toBe("restrict");
    expect(onDeleteOf(supplierAcknowledgements, "pack_id")).toBe("restrict");
  });

  it("rewrites both keys as ON DELETE RESTRICT in a journaled migration", async () => {
    const sql = sqlWithoutComments(await migrationText("_supplier_records_kept"));
    expect(sql).toMatch(/ADD CONSTRAINT "supplier_acknowledgements_pack_id_fkey"\s+FOREIGN KEY \("pack_id"\) REFERENCES "supplier_coordination_packs" \("id"\)\s+ON DELETE RESTRICT;/u);
    expect(sql).toMatch(/ADD CONSTRAINT "supplier_coordination_packs_handoff_pack_id_fkey"\s+FOREIGN KEY \("handoff_pack_id"\) REFERENCES "handoff_packs" \("id"\)\s+ON DELETE RESTRICT;/u);
    expect(sql).not.toMatch(/CASCADE/u);
  });
});

describe("supplier coordination Drizzle schema", () => {
  it("exposes supplier pack, item, token, and acknowledgement tables", () => {
    expect(getTableName(supplierCoordinationPacks)).toBe("supplier_coordination_packs");
    expect(getTableName(supplierCoordinationPackItems)).toBe("supplier_coordination_pack_items");
    expect(getTableName(supplierCoordinationShareTokens)).toBe("supplier_coordination_share_tokens");
    expect(getTableName(supplierAcknowledgements)).toBe("supplier_acknowledgements");
  });

  it("stores supplier share tokens as hashes and pack provenance as hashes", () => {
    const tokenCols = getTableColumns(supplierCoordinationShareTokens);
    expect(tokenCols.tokenHash.name).toBe("token_hash");
    expect(tokenCols.tokenHash.getSQLType()).toBe("varchar(64)");

    const packCols = getTableColumns(supplierCoordinationPacks);
    expect(packCols.sourceSnapshotHash.getSQLType()).toBe("varchar(64)");
    expect(packCols.sourceDigest.getSQLType()).toBe("varchar(64)");
    expect(packCols.safeStatus.name).toBe("safe_status");
  });

  it("links pack items back to frozen supplier instructions", () => {
    const itemCols = getTableColumns(supplierCoordinationPackItems);
    expect(itemCols.packId.name).toBe("pack_id");
    expect(itemCols.supplierInstructionId.name).toBe("supplier_instruction_id");
    expect(itemCols.arrivalWindow.name).toBe("arrival_window");
  });
});
