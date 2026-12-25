// Loaded before the server. Lets the measuring script move this process's clock on, so that what is kept for minutes runs out without waiting, set how the
// stand-in for the sign-in provider behaves, and see how many questions it was asked. Control: the parent's IPC line.
let ahead = 0, mood = "well";
const realNow = Date.now.bind(Date);
Date.now = () => realNow() + ahead;
const calls = [];
let pending = 0, broken = false;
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
const LIST_MS = 294;
// A real answer about a person is two to three thousand characters long.
const FILLER = "y".repeat(2000);
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  if (!url.pathname.startsWith("/v1/")) return realFetch(input, init);
  if (url.pathname !== "/v1/users/count") calls.push(url.pathname.endsWith("/jwks") ? "keys" : /^\/v1\/users\/user_/u.test(url.pathname) ? "person" : "team");
  // Every second connection breaks.
  if (mood === "patchy" && url.pathname !== "/v1/users/count" && (broken = !broken)) { await sleep(50); throw new TypeError("fetch failed"); }
  if (mood === "silent") return new Promise(() => undefined);
  if (mood === "refusing") { await sleep(50); return Response.json({ errors: [{ code: "service_unavailable", message: "made-up outage" }] }, { status: 503 }); }
  if (mood === "slow") await sleep(3000);
  if (mood === "six") await sleep(5_700);
  pending += 1;
  try {
    if (url.pathname === "/v1/users/count") { await sleep(LIST_MS); return Response.json({ object: "total_count", total_count: 1 }); }
    if (url.pathname === "/v1/users") {
      await sleep(LIST_MS);
      return Response.json(url.searchParams.getAll("user_id").map((id) => ({ id, object: "user", primary_email_address_id: "e1", banned: false, locked: false,
        email_addresses: [{ id: "e1", object: "email_address", email_address: `team${id.split("_").at(-2)}.${id.split("_").at(-1)}@example.test`, verification: { status: "verified", strategy: "email_code" }, linked_to: [] }],
        phone_numbers: [], web3_wallets: [], external_accounts: [], created_at: 1, updated_at: 1, public_metadata: {}, private_metadata: {}, image_url: `https://img.example.test/${"x".repeat(180)}`, unsafe_metadata: { filler: FILLER } })));
    }
    return await realFetch(input, init);
  } finally { pending -= 1; }
};
async function travel(ms) {
  // One long step, then half-minutes, so that a timer finds things as it would have.
  for (const step of ms > 90_000 ? [ms - 62_000, 31_000, 31_000] : [ms]) {
    ahead += step;
    for (const one of repeating.values()) if (Date.now() >= one.next) { one.next = Date.now() + one.every; try { one.run(); } catch { /* its own affair */ } }
    do { await sleep(40); } while (pending > 0);
  }
}
process.on("message", async (m) => {
  if (m.mood !== undefined) mood = m.mood;
  if (m.travel !== undefined) await travel(m.travel);
  if (m.clear) calls.length = 0;
  process.send({ re: m.id, ahead, calls: [...calls], cpu: process.cpuUsage(), rss: process.memoryUsage().rss, ...(m.heap ? { heap: (globalThis.gc?.(), process.memoryUsage().heapUsed) } : {}) });
});
process.on("disconnect", () => process.exit(0));
