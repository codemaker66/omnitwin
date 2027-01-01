import { spawnSync } from "node:child_process";
import { connect } from "node:net";
import { devNull } from "node:os";
import { neonConfig } from "@neondatabase/serverless";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { deployLogNotice, migratePending } from "../scripts/migrate-before-deploy.js";
import { checkMigrationTail } from "../scripts/verify-migration-tail-readiness.js";

// The pre-deploy migrator on an isolated PostgreSQL: a database that has
// never been migrated reaches the whole journal in one run, a second run
// applies nothing and reports the same counts, and the ledger it keeps is
// the one drizzle-kit keeps (so the Deploy workflow's second pass finds the
// same rows). Needs a disposable cluster, as the other Postgres suites do:
// VENVIEWER_REQUESTS_TEST_DATABASE_URL names a database on it; this suite
// creates and drops its own database beside it.

const sourceUrl = process.env["VENVIEWER_REQUESTS_TEST_DATABASE_URL"];
const TEST_DATABASE = "venviewer_migrate_before_deploy_test";

function withDatabase(url: string, database: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${database}`;
  return parsed.toString();
}

/**
 * The address is the request tests' own disposable database on this machine, and nothing else. A client takes its
 * host from a query string over the address's own, so that and a fragment are refused too. The suite makes and
 * drops databases of its own beside that one, and opens a socket to the same server: this is its port.
 */
function requestsClusterPort(url: string): number {
  const parsed = new URL(url);
  if (parsed.protocol !== "postgresql:"
    || parsed.hostname !== "127.0.0.1"
    || parsed.pathname !== "/venviewer_lane9_test"
    || parsed.search !== ""
    || parsed.hash !== "") {
    throw new Error("The migrate-before-deploy tests require the explicit disposable database venviewer_lane9_test on 127.0.0.1");
  }
  return Number(parsed.port === "" ? "5432" : parsed.port);
}

const clusterPort = sourceUrl === undefined ? null : requestsClusterPort(sourceUrl);

/** What Neon's driver reads from the WebSocket it is given: a binary message, or an open, close or error. */
type SocketEvent = { readonly data: Buffer } | Error | null;

/**
 * Neon's driver carries PostgreSQL's protocol through a WebSocket to Neon's proxy. This stands in for that socket
 * in process: the same bytes over a plain TCP connection to the test cluster, so the driver's own pool, client and
 * notice handling run against a real server, and only the transport differs from production's.
 */
function clusterWebSockets(port: number): { readonly WebSocket: new () => object; readonly opened: () => number } {
  let opened = 0;
  class ClusterWebSocket {
    binaryType = "arraybuffer";
    private readonly listeners = new Map<string, ((event: SocketEvent) => void)[]>();
    private readonly socket = connect({ host: "127.0.0.1", port });
    constructor() {
      opened += 1;
      this.socket.on("connect", () => { this.dispatch("open", null); });
      this.socket.on("data", (data: Buffer) => { this.dispatch("message", { data }); });
      this.socket.on("error", (error: Error) => { this.dispatch("error", error); });
      this.socket.on("close", () => { this.dispatch("close", null); });
    }
    addEventListener(type: string, listener: (event: SocketEvent) => void): void {
      this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
    }
    send(data: Uint8Array): void {
      this.socket.write(data);
    }
    close(): void {
      this.socket.end();
    }
    private dispatch(type: string, event: SocketEvent): void {
      for (const listener of this.listeners.get(type) ?? []) listener(event);
    }
  }
  return { WebSocket: ClusterWebSocket, opened: () => opened };
}

describe.skipIf(sourceUrl === undefined)("migrate-before-deploy on isolated PostgreSQL", () => {
  const admin = sourceUrl === undefined ? null : withDatabase(sourceUrl, "postgres");
  const target = sourceUrl === undefined ? null : withDatabase(sourceUrl, TEST_DATABASE);

  beforeAll(async () => {
    if (admin === null) return;
    const pool = new Pool({ connectionString: admin });
    try {
      await pool.query(`DROP DATABASE IF EXISTS ${TEST_DATABASE}`);
      await pool.query(`CREATE DATABASE ${TEST_DATABASE}`);
    } finally {
      await pool.end();
    }
  }, 60_000);

  afterAll(async () => {
    if (admin === null) return;
    const pool = new Pool({ connectionString: admin });
    try {
      await pool.query(`DROP DATABASE IF EXISTS ${TEST_DATABASE}`);
    } finally {
      await pool.end();
    }
  }, 60_000);

  it("brings a fresh database to the whole journal, then applies nothing on a second run", async () => {
    if (target === null) throw new Error("no target database");
    // What the migrations say in NOTICEs reaches the reader the deployment log is given: here the spine's,
    // whose release run of the join has nothing to consider on a fresh database.
    const notices: string[] = [];
    const first = await migratePending(target, (message) => { notices.push(message); });
    expect(notices.filter((message) => message.startsWith("spine_join_old_records:")))
      .toEqual(["spine_join_old_records: 0 records to consider, at most 250: joining them now"]);
    expect(first.appliedBefore).toBe(0);
    expect(first.local).toBeGreaterThan(85);
    expect(first.appliedAfter).toBe(first.local);

    const pool = new Pool({ connectionString: target });
    try {
      // The living timetable's tables (0087) are there, so the API code that
      // selects them never runs ahead of its schema.
      const tables = await pool.query("SELECT to_regclass('public.threads') AS threads, to_regclass('public.messages') AS messages");
      const row = tables.rows[0] as { readonly threads: string | null; readonly messages: string | null };
      expect(row.threads).toBe("threads");
      expect(row.messages).toBe("messages");
      // The ledger is drizzle-kit's: one row per journal entry, each stamped
      // with the entry's `when`, which the Deploy workflow's gate compares.
      const ledger = await pool.query("SELECT count(*)::int AS count FROM drizzle.__drizzle_migrations");
      expect((ledger.rows[0] as { readonly count: number }).count).toBe(first.local);
    } finally {
      await pool.end();
    }

    const second = await migratePending(target);
    expect(second).toEqual({ appliedBefore: first.local, appliedAfter: first.local, local: first.local });
  }, 300_000);

  // The gate runs before the migrator. A database that is meant to be new is brought up only where somebody named it:
  // an address with a mistake in it leads to an empty database too, and the site must not go live on that one.
  describe("the gate before the migrator, on a database without a table", () => {
    const database = `${TEST_DATABASE}_gate`;
    const url = sourceUrl === undefined ? "" : withDatabase(sourceUrl, database);
    const run = async (text: string): Promise<void> => {
      const pool = new Pool({ connectionString: url });
      try { await pool.query(text); } finally { await pool.end(); }
    };
    const recreate = async (): Promise<void> => {
      const setup = new Pool({ connectionString: admin ?? "" });
      try {
        await setup.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
        await setup.query(`CREATE DATABASE ${database}`);
      } finally {
        await setup.end();
      }
    };
    beforeEach(recreate, 60_000);
    afterAll(async () => {
      const teardown = new Pool({ connectionString: admin ?? "" });
      try { await teardown.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`); } finally { await teardown.end(); }
    });
    const refusal = async (approvals: Parameters<typeof checkMigrationTail>[1] = {}): Promise<string | null> => (await checkMigrationTail(url, approvals)).refusal;

    it("refuses one that nobody named, says that it is empty, and what to set where it is meant to be", async () => {
      const said = "This database is empty: it has no table and no record of a migration. If it is meant to be a new one, set BRING_UP_NEW_DATABASE to its name for this one deployment. If not, the address is wrong.";
      expect(await refusal()).toBe(said);
      expect(await refusal({ newDatabase: "" })).toBe(said);
      expect(await refusal({ newDatabase: "true" })).toBe(said);
      expect(await refusal({ newDatabase: `${database}_2` })).toBe(said);
    });

    it("lets the one through that was named, and the migrator brings it to the whole journal", async () => {
      const { refusal: said, report } = await checkMigrationTail(url, { newDatabase: database });
      expect(said).toBeNull();
      expect(report).toMatchObject({ newDatabase: true, journal: { appliedCount: 0 }, gates: { catalogPreflightPassed: true } });
      const outcome = await migratePending(url);
      expect(outcome).toEqual({ appliedBefore: 0, appliedAfter: outcome.local, local: outcome.local });
      // From then on it is a database like any other, whether or not the name is still set.
      for (const approvals of [{}, { newDatabase: database }]) {
        const after = await checkMigrationTail(url, approvals);
        expect(after.refusal).toBeNull();
        expect(after.report).toMatchObject({ newDatabase: false, journal: { pendingCount: 0 } });
      }
    }, 300_000);

    it("says the same as the program that the deployment starts, which reads the name from its settings", async () => {
      // This suite's own database, and no settings file of the machine it runs on.
      const program = (settings: NodeJS.ProcessEnv): { status: number | null; said: string } => {
        const { status, stderr } = spawnSync(process.execPath, ["--import", "tsx", "src/scripts/verify-migration-tail-readiness.ts", "--deploy-gate"], {
          encoding: "utf8",
          env: { PATH: process.env["PATH"], SystemRoot: process.env["SystemRoot"], DOTENV_CONFIG_PATH: devNull, DATABASE_URL: url, ...settings },
        });
        return { status, said: stderr };
      };
      const refused = program({});
      expect(refused.status).toBe(1);
      expect(refused.said).toContain('"status":"failed","reason":"This database is empty');
      expect(program({ BRING_UP_NEW_DATABASE: database })).toEqual({ status: 0, said: "" });
      await run("CREATE TABLE events (id uuid)");
      const unknown = program({ BRING_UP_NEW_DATABASE: database });
      expect(unknown.status).toBe(1);
      expect(unknown.said).toContain('"reason":"This database has tables but no record of a migration');
    }, 180_000);

    it("lets it through again where the first migrate run left its empty ledger and nothing else", async () => {
      await run("CREATE SCHEMA drizzle; CREATE TABLE drizzle.__drizzle_migrations (id serial PRIMARY KEY, hash text NOT NULL, created_at bigint)");
      expect(await refusal()).toMatch(/^This database is empty/u);
      expect(await refusal({ newDatabase: database })).toBeNull();
    });

    it.each([
      ["a table and no ledger", "CREATE TABLE events (id uuid)"],
      ["a view and no ledger", "CREATE VIEW guests AS SELECT 1 AS id"],
      ["a table and an empty ledger", "CREATE TABLE events (id uuid); CREATE SCHEMA drizzle; CREATE TABLE drizzle.__drizzle_migrations (id serial PRIMARY KEY, hash text NOT NULL, created_at bigint)"],
    ])("refuses one with %s, named or not: whose records those are is not known", async (_case, made) => {
      await run(made);
      const said = "This database has tables but no record of a migration, so what stands in it is not known. Nothing was changed.";
      expect(await refusal()).toBe(said);
      expect(await refusal({ newDatabase: database })).toBe(said);
    });
  });

  it("another notice raised during the migrate run is not printed; the join's line still is", async () => {
    if (admin === null || sourceUrl === undefined) throw new Error("no admin database");
    const database = `${TEST_DATABASE}_log`;
    const setup = new Pool({ connectionString: admin });
    try {
      await setup.query(`DROP DATABASE IF EXISTS ${database}`);
      await setup.query(`CREATE DATABASE ${database}`);
    } finally {
      await setup.end();
    }
    try {
      // The deployment log's reader, as the script wires it. A fresh run raises the join's line; a second run
      // raises the migrator's own notices (its ledger's schema and table already exist), which are not the join's.
      const notices: string[] = [];
      const printed: string[] = [];
      const reader = (message: string): void => {
        notices.push(message);
        deployLogNotice(message, (line) => { printed.push(line); });
      };
      await migratePending(withDatabase(sourceUrl, database), reader);
      await migratePending(withDatabase(sourceUrl, database), reader);
      expect(notices.filter((message) => !message.startsWith("spine_join_old_records: ")).length).toBeGreaterThan(0);
      expect(printed).toEqual([
        JSON.stringify({ status: "notice", message: "spine_join_old_records: 0 records to consider, at most 250: joining them now" }),
      ]);
    } finally {
      const teardown = new Pool({ connectionString: admin });
      try {
        await teardown.query(`DROP DATABASE IF EXISTS ${database}`);
      } finally {
        await teardown.end();
      }
    }
  }, 300_000);

  it("through Neon's driver, the one a production URL takes, the join's notice reaches the deployment log and no other does", async () => {
    if (admin === null || sourceUrl === undefined || clusterPort === null) throw new Error("no admin database");
    const database = `${TEST_DATABASE}_neon`;
    // Any host but this machine's takes the script's Neon branch; the stand-in socket goes to the test cluster.
    const local = withDatabase(sourceUrl, database);
    const neonUrl = local.split("@127.0.0.1").join("@neon-driver.invalid");
    if (neonUrl === local) throw new Error("the test address names no host to stand in for");
    const sockets = clusterWebSockets(clusterPort);
    const socketBefore: unknown = neonConfig.webSocketConstructor;
    const pipelineBefore = neonConfig.pipelineConnect;
    const setup = new Pool({ connectionString: admin });
    try {
      await setup.query(`DROP DATABASE IF EXISTS ${database}`);
      await setup.query(`CREATE DATABASE ${database}`);
    } finally {
      await setup.end();
    }
    try {
      neonConfig.webSocketConstructor = sockets.WebSocket;
      // Neon's proxy takes a cleartext password sent with the start-up; the test cluster asks for its own method.
      neonConfig.pipelineConnect = false;
      const notices: string[] = [];
      const printed: string[] = [];
      const outcome = await migratePending(neonUrl, (message) => {
        notices.push(message);
        deployLogNotice(message, (line) => { printed.push(line); });
      });
      expect(sockets.opened()).toBeGreaterThan(0);
      expect(outcome.appliedAfter).toBe(outcome.local);
      expect(notices.filter((message) => !message.startsWith("spine_join_old_records: ")).length).toBeGreaterThan(0);
      expect(printed).toEqual([
        JSON.stringify({ status: "notice", message: "spine_join_old_records: 0 records to consider, at most 250: joining them now" }),
      ]);
    } finally {
      neonConfig.webSocketConstructor = socketBefore;
      neonConfig.pipelineConnect = pipelineBefore;
      const teardown = new Pool({ connectionString: admin });
      try {
        await teardown.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
      } finally {
        await teardown.end();
      }
    }
  }, 300_000);
});
