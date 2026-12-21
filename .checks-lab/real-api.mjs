// The product's own API, started on this runner against the runner's own disposable database: migrated, seeded with the
// venue, its rooms and made-up staff, and with no email provider, so every email is only recorded (status dev_mode).
import { spawn, spawnSync } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

const API_FOLDER = resolve("packages/api");
const PORT = 3001;
export const API = `http://localhost:${String(PORT)}`;
const require = createRequire(join(API_FOLDER, "package.json"));
const { Pool } = require("pg");

const databaseUrl = `${process.env.LAB_PG ?? ""}/venviewer_send_frames`;
const target = new URL(databaseUrl);
if (target.hostname !== "127.0.0.1" || process.env.GITHUB_ACTIONS !== "true") throw new Error("only the runner's own disposable database");

/** Starts it for a site served at `site`. Resolves once it answers. */
export async function startApi(site, logs) {
  const { drizzle } = require("drizzle-orm/node-postgres");
  const { migrate } = require("drizzle-orm/node-postgres/migrator");
  const pool = new Pool({ connectionString: databaseUrl, max: 3 });
  await migrate(drizzle(pool), { migrationsFolder: join(API_FOLDER, "drizzle") });
  const env = { ...process.env, DATABASE_URL: databaseUrl, NODE_ENV: "development", PORT: String(PORT), CORS_ORIGINS: site, RESEND_API_KEY: "" };
  delete env.RESEND_API_KEY;
  const seedLog = openSync(join(logs, "api-seed.log"), "w");
  const seeded = spawnSync(process.execPath, ["--import", "tsx", "src/db/seed.ts"], { cwd: API_FOLDER, env, stdio: ["ignore", seedLog, seedLog] });
  closeSync(seedLog);
  if (seeded.status !== 0) throw new Error(`the seed ended with ${String(seeded.status)}: see api-seed.log`);
  const log = openSync(join(logs, "api.log"), "w");
  const server = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], { cwd: API_FOLDER, env, stdio: ["ignore", log, log] });
  const began = Date.now();
  for (;;) {
    const up = await fetch(`${API}/health/live`).then((answer) => answer.ok, () => false);
    if (up) break;
    if (server.exitCode !== null || Date.now() - began > 120_000) throw new Error("the API did not start: see api.log");
    await new Promise((wake) => setTimeout(wake, 500));
  }
  const rows = async (text, values = []) => (await pool.query(text, values)).rows;
  // The API trusts its proxy's forwarded address, and limits by address: each set-up request here comes from an
  // address of its own, so the journey's own preparations never use the hour's allowance of the browser it photographs.
  let setUps = 0;
  const post = async (path, body) => {
    setUps += 1;
    const from = `10.77.${String(Math.floor(setUps / 250))}.${String(1 + (setUps % 250))}`;
    const answer = await fetch(`${API}${path}`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": from }, body: JSON.stringify(body) });
    const json = await answer.json().catch(() => null);
    if (!answer.ok) throw new Error(`POST ${path} answered ${String(answer.status)}: ${JSON.stringify(json).slice(0, 300)}`);
    return json.data;
  };
  const [hall] = await rows("SELECT id FROM spaces WHERE slug = 'grand-hall'");
  return {
    rows,
    /** A visitor's new plan in the Grand Hall, made as the planner makes one, with these pieces saved on it. */
    newPlan: async (name, pieces) => {
      const plan = await post("/public/configurations", { spaceId: hall.id, name });
      await post(`/public/configurations/${plan.id}/objects/batch`, {
        expectedRevision: plan.revision,
        objects: pieces(plan.id).map((one) => ({
          assetDefinitionId: one.assetDefinitionId,
          positionX: Number(one.positionX), positionY: Number(one.positionY), positionZ: Number(one.positionZ),
          rotationX: 0, rotationY: Number(one.rotationY), rotationZ: 0, scale: 1, sortOrder: one.sortOrder, metadata: one.metadata,
        })),
      });
      return plan.id;
    },
    makeLink: (planId) => post(`/public/configurations/${planId}/view-tokens`, {}),
    /** Uses up the enquiry route's hourly allowance for one address, with requests it refuses before reading them:
     *  how many it took until the API answered 429. Nothing is stored. */
    exhaust: async (from) => {
      for (let n = 1; n <= 20; n += 1) {
        const answer = await fetch(`${API}/public/enquiries`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": from }, body: "{}" });
        await answer.arrayBuffer();
        if (answer.status === 429) return n;
      }
      throw new Error(`the enquiry route never refused ${from}`);
    },
    /** What the venue holds of the enquiries made from a plan, oldest first. */
    enquiries: (planId) => rows("SELECT guest_email AS email, estimated_guests AS guests, event_type AS type, message FROM enquiries WHERE configuration_id = $1 ORDER BY created_at", [planId]),
    /** Every email the API decided on, oldest first, by whom it is for and what became of it. */
    emails: () => rows("SELECT split_part(idempotency_key, ':', 1) AS about, recipient, status FROM email_sends ORDER BY created_at, idempotency_key"),
    stop: async () => { server.kill("SIGTERM"); await pool.end(); },
  };
}
