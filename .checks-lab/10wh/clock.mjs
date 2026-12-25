// Loaded before bench/stack.mjs. Lets the measuring script move this process's clock on, so that what is kept for minutes runs out without waiting,
// and says how long the sign-in check of each request took (from the request's arrival to the start of its handler). Control: the parent's IPC line.
import { subscribe } from "node:diagnostics_channel";
let ahead = 0;
const realNow = Date.now.bind(Date);
Date.now = () => realNow() + ahead;
const calls = []; const checks = [];
let pending = 0;
// Repeating timers of ten seconds or more also run when the clock is moved on, as they would have in that time.
const repeating = new Map();
const realSetInterval = globalThis.setInterval, realClearInterval = globalThis.clearInterval;
globalThis.setInterval = (run, every, ...rest) => {
  const timer = realSetInterval(run, every, ...rest);
  if (every >= 10_000) repeating.set(timer, { run: () => run(...rest), every, next: Date.now() + every });
  return timer;
};
globalThis.clearInterval = (timer) => { repeating.delete(timer); realClearInterval(timer); };
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const LIST_MS = Number(process.env.TENX_LIST_MS ?? 294);
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  if (!url.pathname.startsWith("/v1/")) return realFetch(input, init);
  calls.push(url.pathname.endsWith("/jwks") ? "keys" : /^\/v1\/users\/user_/u.test(url.pathname) ? "person" : "team");
  pending += 1;
  try {
    if (url.pathname === "/v1/users/count") { await sleep(LIST_MS); return Response.json({ object: "total_count", total_count: 1 }); }
    if (url.pathname === "/v1/users") {
      await sleep(LIST_MS);
      return Response.json(url.searchParams.getAll("user_id").map((id) => ({ id, object: "user", primary_email_address_id: "e1", banned: false, locked: false,
        email_addresses: [{ id: "e1", object: "email_address", email_address: `team${id.split("_").at(-2)}.${id.split("_").at(-1)}@example.test`, verification: { status: "verified", strategy: "email_code" }, linked_to: [] }],
        phone_numbers: [], web3_wallets: [], external_accounts: [], created_at: 1, updated_at: 1 })));
    }
    return await realFetch(input, init);
  } finally { pending -= 1; }
};
const arrived = new WeakMap();
subscribe("http.server.request.start", ({ request }) => { arrived.set(request, performance.now()); });
subscribe("tracing:fastify.request.handler:start", ({ request }) => { const at = arrived.get(request.raw); if (at !== undefined) checks.push({ path: request.raw.url, ms: performance.now() - at }); });
async function travel(ms) {
  // One long step, then half-minutes, so that a timer finds things as it would have.
  for (const step of ms > 90_000 ? [ms - 62_000, 31_000, 31_000] : [ms]) {
    ahead += step;
    for (const one of repeating.values()) if (Date.now() >= one.next) { one.next = Date.now() + one.every; try { one.run(); } catch { /* its own affair */ } }
    do { await sleep(12); } while (pending > 0);
  }
}
process.on("message", async (m) => {
  if (m.skip !== undefined) ahead += m.skip;
  if (m.travel !== undefined) await travel(m.travel);
  if (m.clear) { calls.length = 0; checks.length = 0; }
  process.send({ re: m.id, ahead, calls: [...calls], checks: [...checks] });
});
process.on("disconnect", () => process.exit(0));
