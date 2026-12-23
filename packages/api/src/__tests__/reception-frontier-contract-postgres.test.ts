import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDbConnection, type DatabaseConnection } from "../db/client.js";
import { createReceptionQualityFrontierReadStore } from "../scripts/register-reception-room-quality-frontier.js";

// ---------------------------------------------------------------------------
// The two Reception Room checks refuse to go on unless the database guards its
// published packages. They read that from the database's own catalogue, so this
// asks the migrated platform database: a check that looks where a guard is never
// listed could not pass anywhere.
// ---------------------------------------------------------------------------

const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || parsed.port !== "55477"
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search || parsed.hash) {
    throw new Error("Reception frontier tests require the explicit disposable platform database");
  }
}

const TRIGGERS = [
  "runtime_packages_no_delete",
  "runtime_packages_no_truncate",
  "runtime_packages_no_update",
  "runtime_packages_revision_monotonic",
];

describe.skipIf(target === undefined)("what the Reception Room checks read of the packages' table", () => {
  let connection: DatabaseConnection;

  beforeAll(() => {
    if (target === undefined) throw new Error("Explicit test database required");
    connection = createDbConnection(target);
  });

  afterAll(async () => {
    await connection.close();
  });

  it("finds every part of the revision contract on the migrated database", async () => {
    const contract = await createReceptionQualityFrontierReadStore(connection.db).readRuntimePackageRevisionContract();

    expect(contract).toEqual({
      columns: ["content_digest", "identity_kind", "revision"],
      constraints: [
        "runtime_packages_identity_coherent",
        "runtime_packages_revision_positive",
        "runtime_packages_venue_room_digest_unique",
        "runtime_packages_venue_room_revision_unique",
      ],
      triggers: TRIGGERS,
    });
  });

  it("does not count a guard that is switched off", async () => {
    await connection.db.execute(sql`ALTER TABLE runtime_packages DISABLE TRIGGER runtime_packages_no_update`);
    try {
      const { triggers } = await createReceptionQualityFrontierReadStore(connection.db).readRuntimePackageRevisionContract();
      expect(triggers).toEqual(TRIGGERS.filter((name) => name !== "runtime_packages_no_update"));
    } finally {
      await connection.db.execute(sql`ALTER TABLE runtime_packages ENABLE TRIGGER runtime_packages_no_update`);
    }
  });
});
