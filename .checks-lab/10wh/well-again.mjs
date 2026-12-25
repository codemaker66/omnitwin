// Somebody presses again and again until they are in, by a moved clock: a question that dies without a word, a silence, an outage. With the server's own end of a request that says nothing for 30 s (index.ts connectionTimeout), so that virtual time runs on.
import { load, provider, token, timed, out, end, tree, clock, advance, db } from "./moved-clock.mjs";
const m = await load(); const quiet = { info() {}, warn() {} };
const start = () => tree === "after" ? m.ready.startSignInReady({ db, secretKey: "sk_test_stand_in", log: quiet }) : () => undefined;
const fresh = async () => { m.clearClerkEmailCache(); if (tree === "after") m.keys.clearSigningKeys(); await advance(400_000); provider.mood = "well"; provider.after = 300; provider.afterOf = {}; provider.people.clear(); provider.person("user_a"); provider.person("user_b"); };
const DROPPED = Symbol("dropped");
const request = (who) => { const asked = m.ask(token(who)); asked.catch(() => undefined); let t; return Promise.race([asked, new Promise((r) => { t = setTimeout(() => r(DROPPED), 30_000); })]).finally(() => clearTimeout(t)); };
const tries = async (who, most = 400_000) => { const T = clock(); const row = []; for (;;) { const r = await timed(request(who)); const word = r.value === DROPPED ? "dropped by the server" : m.word(r); row.push(`${word} after ${(r.ms / 1000).toFixed(1)} s`); if (r.value?.ok || clock() - T > most) break; await advance(1_000); } return `${row.length} tries, ${row.at(-1).startsWith("IN") ? "in" : "NOT in"} after ${((clock() - T) / 1000).toFixed(1)} s (${[...new Set(row)].slice(0, 5).join("; ")})`; };
const which = process.argv[2] ?? "123";
if (which.includes("1")) {
  await fresh(); provider.mood = "silent"; const stop = start(); if (tree === "before") void m.ask(token("user_b")).catch(() => undefined); await advance(50); provider.mood = "well";
  out(`${tree} | 1. the first question for the keys dies, all else is well | somebody of the team: ${await tries("user_a")}`); stop();
}
if (which.includes("2")) {
  await fresh(); const stop = start(); await advance(1_000); await timed(m.ask(token("user_a"))); provider.mood = "silent"; void m.ask(token("user_b")).catch(() => undefined); await advance(50); provider.mood = "well";
  out(`${tree} | 2. the question about one customer dies, all else is well | that customer: ${await tries("user_b")}`); stop();
}
if (which.includes("3")) {
  await fresh(); const stop = start(); await advance(1_000); await timed(m.ask(token("user_a"))); provider.mood = "silent";
  for (let i = 0; i < 30; i++) { void m.ask(token("user_a")).catch(() => undefined); await advance(20_000); }
  void m.ask(token("user_a")).catch(() => undefined); await advance(1_000); provider.mood = "well";
  out(`${tree} | 3. ten silent minutes, somebody asking all the while, then well | they: ${await tries("user_a")}`); stop();
}
if (which.includes("4")) {
  await fresh(); const stop = start(); await advance(1_000); await timed(m.ask(token("user_a"))); provider.mood = { status: 503 };
  for (let i = 0; i < 30; i++) { void m.ask(token("user_a")).catch(() => undefined); await advance(20_000); }
  provider.mood = "well";
  out(`${tree} | 4. ten minutes of 5xx, then well | they: ${await tries("user_a")}`); stop();
}
end();
