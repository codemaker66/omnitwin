// Shared by the search measurements: asks the API as one of the made-up team, a different one each time.
import { createRequire } from "node:module";
import { request, Agent } from "node:http";
import { brotliDecompressSync } from "node:zlib";
import { mkdirSync } from "node:fs";
const need = createRequire(`${process.env.TENX_TREE}/packages/api/package.json`);
const { Client } = need("pg");
export const V = "7a000000-0000-4000-8000-000000000001";
export const RESULTS = `${process.env.TENX_HOME}/results`; mkdirSync(RESULTS, { recursive: true });
export const args = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith("--")).map((one) => { const [k, ...v] = one.slice(2).split("="); return [k, v.join("=")]; }));
export async function connect(database) { if (!/^tenx_[a-z0-9_]+$/u.test(database)) throw new Error("only tenx_*"); const c = new Client({ connectionString: `postgresql://postgres:postgres@127.0.0.1:55631/${database}` }); await c.connect(); return c; }
export async function teamOf(db) { return (await db.query("SELECT id FROM tenx.team WHERE v = 1 AND role = 'admin' ORDER BY n")).rows.map((r) => r.id); }
const agent = new Agent({ keepAlive: true, maxSockets: 64 });
let turn = 0;
export function ask(port, path, team, as = {}) {
  turn += 1;
  const token = JSON.stringify({ id: team[turn % team.length], email: `team1.${1 + (turn % 200)}@example.test`, name: "Made up", role: "admin", platformRole: "none", venueId: V, ...as });
  return new Promise((done) => {
    const at = performance.now();
    const r = request({ host: "127.0.0.1", port, path, agent, headers: { authorization: `Bearer ${token}`, "accept-encoding": "br", "x-forwarded-for": `10.${(turn >> 16) & 255}.${(turn >> 8) & 255}.${turn & 255}` } }, (res) => {
      const parts = []; res.on("data", (c) => parts.push(c)); res.on("end", () => { const wire = Buffer.concat(parts); const body = res.headers["content-encoding"] === "br" ? brotliDecompressSync(wire) : wire; done({ status: res.statusCode, ms: performance.now() - at, body: body.toString("utf8") }); });
    });
    r.on("error", (e) => done({ status: 0, ms: performance.now() - at, body: String(e.message) }));
    r.setTimeout(120_000, () => r.destroy(new Error("no answer in time"))); r.end();
  });
}
export const spread = (l) => { const s = [...l].sort((a, b) => a - b); const at = (p) => Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? NaN); return { middle: at(0.5), least: at(0), most95: at(0.95), worst: at(1) }; };
export const search = (q) => `/clients/search?q=${encodeURIComponent(q)}`;
export const end = () => agent.destroy();
