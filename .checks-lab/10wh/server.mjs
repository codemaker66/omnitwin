// One server of one checkout, driven from the measuring scripts.
import { fork } from "node:child_process";
import { createSign } from "node:crypto";
import { openSync, readFileSync } from "node:fs";
import { Agent, request } from "node:http";
import { dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const here = dirname(fileURLToPath(import.meta.url));
export const HOME = (process.env.TENX_HOME ?? here).replaceAll("\\", "/");
export const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.join("=")]; }));
export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const SIX = ["/notifications/unread-count", "/notifications", "/enquiries/reply-alarm", "/enquiries?limit=50", "/crm/pipeline?order=due", "/crm/pipeline/value"];
const b64 = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
let turn = 0;
export async function start(name, tree, port, { pool = 60_000, db = args.db, web } = {}) {
  const began = performance.now();
  const child = fork(`${HOME}/bench/stack-ready.mjs`, [`--db=${db}`, `--port=${port}`, "--clerk=298,294", `--delay=${args.delay ?? 11}`, `--connect=${args.connect ?? 37}`, `--prod-pool=${pool}`, ...(web ? [`--web=${web}`] : [])],
    { cwd: `${tree}/packages/api`, execArgv: ["--expose-gc", "--import", "tsx", "--import", pathToFileURL(`${here}/clock.mjs`).href], stdio: ["ignore", "pipe", openSync(`${HOME}/logs/stack-${port}.log`, "a"), "ipc"] });
  let ahead = 0, next = 0; const waiting = new Map();
  child.on("message", (m) => { waiting.get(m.re)?.(m); waiting.delete(m.re); });
  await new Promise((ok, no) => { let text = ""; child.stdout.on("data", (d) => { text += d; if (text.includes('"ready":true')) ok(); }); child.on("exit", (c) => no(new Error(`the stack ${name} ended (${c}): ${text.slice(-600)}`))); });
  const readyMs = performance.now() - began;
  const key = readFileSync(`${HOME}/bench/made-up-signing-key-${port}.pem`, "utf8");
  const agent = new Agent({ keepAlive: true, maxSockets: 64 });
  const tell = (m) => new Promise((done) => { const id = ++next; waiting.set(id, done); child.send({ ...m, id }); }).then((r) => { ahead = r.ahead; return r; });
  const token = (member) => {
    const now = Math.floor((Date.now() + ahead) / 1000);
    const words = `${b64({ alg: "RS256", kid: "made-up-kid", typ: "JWT" })}.${b64({ sub: `user_made_up_1_${member}`, iss: "https://clerk.made-up.test", sid: `sess_made_up_${member}`, iat: now - 5, nbf: now - 5, exp: now + 60 })}`;
    return `${words}.${createSign("RSA-SHA256").update(words).sign(key, "base64url")}`;
  };
  const ask = (path, bearer, limit = 30_000) => { turn += 1; const t = turn; return new Promise((done) => {
    const at = performance.now();
    const over = (status, code) => { clearTimeout(timer); done({ status, code, ms: performance.now() - at }); };
    const r = request({ host: "127.0.0.1", port, path, agent, headers: { authorization: `Bearer ${bearer}`, "x-forwarded-for": `10.${(t >> 16) & 255}.${(t >> 8) & 255}.${t & 255}` } }, (res) => {
      let text = ""; res.on("data", (d) => { text += d; }); res.on("end", () => { let code = ""; try { code = JSON.parse(text).code ?? ""; } catch { /* no JSON */ } over(res.statusCode, code); }); });
    const timer = setTimeout(() => { r.destroy(); over(0, "no answer"); }, limit);
    r.on("error", () => over(0, "no answer")); r.end(); }); };
  /** one = who am I; desk = six reads at one moment; page = who am I, then the six. */
  const go = async (shape, member) => {
    await tell({ clear: true }); const bearer = token(member), at = performance.now();
    const me = shape === "desk" ? null : await ask("/auth/me", bearer);
    const six = shape === "one" ? [] : await Promise.all(SIX.map((p) => ask(p, bearer)));
    const whole = performance.now() - at; const seen = await tell({});
    return { whole, me: me?.ms ?? null, refused: [...(me === null ? [] : [me]), ...six].filter((x) => x.status !== 200).length, asked: counted(seen.calls) };
  };
  return { name, readyMs, tell, token, ask, go, stop: () => new Promise((done) => { agent.destroy(); child.removeAllListeners("exit"); child.on("exit", done); child.kill(); }) };
}
export const counted = (calls) => ({ keys: calls.filter((c) => c === "keys").length, person: calls.filter((c) => c === "person").length, team: calls.filter((c) => c === "team").length });
export const tidy = (all) => { const s = all.filter((x) => x !== null && x !== undefined).sort((a, b) => a - b); if (s.length === 0) return "-"; const at = (q) => Math.round(s[Math.max(0, Math.min(s.length - 1, Math.ceil(q * s.length) - 1))]); return `${at(0.5)} (${at(0)}-${at(0.9)}-${at(1)})`; };
export const mean = (all) => Math.round(all.reduce((a, b) => a + b, 0) / all.length * 10) / 10;
