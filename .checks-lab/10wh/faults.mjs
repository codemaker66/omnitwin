// Plants one fault at a time in the finished change, so that the tests have to notice it. node faults.mjs <name>; run from the root of the checkout.
import { readFileSync, writeFileSync } from "node:fs";
const S = "packages/api/src/";
const I = S + "middleware/rate-limit-identity.ts", L = S + "middleware/rate-limits.ts", T = S + "middleware/team-token.ts", K = S + "middleware/clerk-keys.ts";
const G = S + "middleware/sign-in-ready.ts", D = S + "ws/diary-live.ts", C = S + "ws/layout-socket.ts", X = S + "index.ts", E = S + "routes/public-enquiries.ts";
const faults = {
  "as-before": [[I, "if (named === null) return null;", "if (named !== undefined) return null;"], [D, ", ...options.limits?.opening }", " }"], [C, ", ...options.limits?.opening }", " }"]],
  "asks-for-a-key-it-does-not-hold": [[T, "import { heldSigningKey }", "import { verifySessionToken }"], [T, "  const key = heldSigningKey(header.kid);\n", ""],
    [T, "return key === undefined ? null : { userId, stands: () => judged(verifyJwt(token, { ...options, key })) };", "return { userId, stands: () => judged(verifySessionToken(token, options)) };"]],
  "whoever-comes-is-on-the-team": [[G, "return team.get(clerkId);", "return team.get(clerkId) ?? clerkId;"]],
  "signature-not-checked": [[I, "if (!await named.stands()) return null;", "void named.stands();"]],
  "time-over-is-no-matter": [[T, "userId === undefined || payload.exp * 1000 <= nowMs", "userId === undefined || nowMs < 0"]],
  "keys-held-for-good": [[K, "held !== null && Date.now() - held.askedAt < PROVIDER_ANSWER_HELD_MS ?", "held !== null ?"]],
  "key-of-the-settings-not-used": [[T, "options.jwtKey !== undefined", 'options.jwtKey === "never"']],
  "key-function-fails": [[I, "      // Words that are no token, or whatever else goes wrong: nobody known.\n      return null;", '      throw new Error("no token");']],
  "checks-without-end": [[I, "if (minute.count >= TOKEN_CHECKS_A_MINUTE) return null;", ""]],
  "checks-counted-when-they-are-over": [[I, "      minute.count += 1;\n      if (!await named.stands()) return null;\n      minute.count -= 1;\n", "      if (!await named.stands()) { minute.count += 1; return null; }\n"]],
  "good-checks-count-too": [[I, "      minute.count -= 1;\n", ""]],
  "one-check-for-all-that-wait": [[I, "const userId = await colleague(request.ip, token);", "const waiting = (globalThis.waitingChecks ??= new Map()); if (!waiting.has(key)) waiting.set(key, colleague(request.ip, token)); const userId = await waiting.get(key);"]],
  "the-minute-never-ends": [[I, "running.endsAtMs > nowMs", "running.endsAtMs > 0"]],
  "one-person-two-names": [[G, "named.set(row.clerkId, row.id)", "named.set(row.clerkId, row.clerkId)"]],
  "probes-are-looked-at": [[L, "PROBES.has(request.url) ? networkAddressKey(request) : ", ""]],
  "no-limits-for-the-diary-line": [[X, "registerDiaryLive(websocketScope, db, { limits: liveLineLimits })", "registerDiaryLive(websocketScope, db)"]],
  "no-limits-for-the-layout-line": [[X, "registerLayoutSocket(websocketScope, db, { limits: liveLineLimits })", "registerLayoutSocket(websocketScope, db)"]],
  "a-number-for-each-line": [[C, ", ...options.limits?.opening }", ", config: { rateLimit: { max: 300 } } }"]],
  "line-sign-ins-not-counted": [[I, "if (minute.count >= LINE_SIGN_INS_A_MINUTE) return false;", ""]],
  "line-sign-ins-refused-after-the-look-up": [[D, "            if (await options.limits?.mayJudgeSignIn(", "            await resolveWsUser(db, auth.data.token);\n            if (await options.limits?.mayJudgeSignIn("]],
  "line-sign-ins-of-the-team-counted": [[I, "      if (await colleague(address, token) !== null) return true;\n", ""]],
  "layout-line-never-asks": [[C, "(options.limits?.mayJudgeSignIn(address, token) ?? Promise.resolve(true))", "Promise.resolve(true)"]],
  "enquiries-by-person": [[E, "        keyGenerator: networkAddressKey,\n", ""]],
  "db-the-wrong-column": [[G, "db.select({ id: users.id, clerkId", "db.select({ id: users.email, clerkId"]],
};
const name = process.argv[2];
if (name === "names") { console.log(Object.keys(faults).filter((one) => one !== "as-before" && !one.startsWith("db-")).join(" ")); process.exit(0); }
if (name === "all") { // every fault still plants on this tree; nothing is written
  let bad = 0;
  for (const [one, edits] of Object.entries(faults)) for (const [file, a] of edits) if (readFileSync(file, "utf8").replaceAll("\r\n", "\n").split(a).length !== 2) { console.log(`${one}: ${file} does not hold it once: ${a.slice(0, 70)}`); bad += 1; }
  console.log(`${Object.keys(faults).length} faults, ${bad} do not plant`); process.exit(bad ? 1 : 0);
}
for (const [file, a, b] of faults[name]) {
  const text = readFileSync(file, "utf8").replaceAll("\r\n", "\n");
  if (text.split(a).length !== 2) { console.error(`${name}: ${file} does not hold it once: ${a.slice(0, 60)}`); process.exit(1); }
  writeFileSync(file, text.replace(a, () => b));
}
