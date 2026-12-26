// Plants one fault at a time in the finished change, so that the tests have to notice it. node faults.mjs <name>; run from the root of the checkout.
import { readFileSync, writeFileSync } from "node:fs";
const S = "packages/api/src/";
const I = S + "middleware/rate-limit-identity.ts", L = S + "middleware/rate-limits.ts", T = S + "middleware/team-token.ts", K = S + "middleware/clerk-keys.ts";
const G = S + "middleware/sign-in-ready.ts", D = S + "ws/diary-live.ts", C = S + "ws/layout-socket.ts", X = S + "index.ts", E = S + "routes/public-enquiries.ts";
const N = S + "middleware/minute-counts.ts";
// A line's deadline as it stands in the file, to be put in front of its handlers.
const deadlineOf = (file) => /    const cancelSignInDeadline = startSignInDeadline\([\s\S]*?\n    \);\n/u.exec(readFileSync(file, "utf8").replaceAll("\r\n", "\n"))?.[0] ?? "no deadline";
const LISTENS = '    socket.on("message", (raw: Buffer | string) => {\n';
const COUNTED = "      return counts.add(key).current <= mostInAMinute(key);";
const faults = {
  "as-before": [[I, "if (named === null) return undefined;", "if (named !== undefined) return undefined;"], [D, ", ...options.limits?.opening }", " }"], [C, ", ...options.limits?.opening }", " }"]],
  "asks-for-a-key-it-does-not-hold": [[T, "import { heldSigningKey }", "import { verifySessionToken }"], [T, "  const key = heldSigningKey(header.kid);\n", ""],
    [T, "return key === undefined ? null : { userId, stands: () => judged(verifyJwt(token, { ...options, key })) };", "return { userId, stands: () => judged(verifySessionToken(token, options)) };"]],
  "whoever-comes-is-on-the-team": [[G, "return team.get(clerkId);", "return team.get(clerkId) ?? clerkId;"]],
  "signature-not-checked": [[I, "if (!await named.stands()) {", "await named.stands(); if (userId === '') {"]],
  "time-over-is-no-matter": [[T, "userId === undefined || payload.exp * 1000 <= nowMs", "userId === undefined || nowMs < 0"]],
  "keys-held-for-good": [[K, "held !== null && Date.now() - held.askedAt < PROVIDER_ANSWER_HELD_MS ?", "held !== null ?"]],
  "key-of-the-settings-not-used": [[T, "options.jwtKey !== undefined", 'options.jwtKey === "never"']],
  "key-function-fails": [[I, "      // Words that are no token, or whatever else goes wrong: nobody known.\n      return undefined;", '      throw new Error("no token");']],
  "failed-checks-without-end": [[I, "failedChecks.reached(address, FAILED_CHECKS_A_MINUTE) || ", ""]],
  "good-checks-count-as-failed": [[I, "        remember(key, userId, token);\n        return userId;", "        remember(key, userId, token);\n        failedChecks.add(address);\n        return userId;"]],
  "made-up-tokens-count-for-whom-they-name": [[I, "        if (!await named.stands()) {", "        if (rememberedAs(key) !== userId) newTokens.add(userId);\n        if (!await named.stands()) {"],
    [I, "all the same.\n        if (rememberedAs(key) !== userId) newTokens.add(userId);\n", "all the same.\n"]],
  "a-new-token-counts-with-each-check": [[I, "        if (rememberedAs(key) !== userId) newTokens.add(userId);\n", "        newTokens.add(userId);\n"]],
  "a-hundred-failed-checks": [[I, "FAILED_CHECKS_A_MINUTE = 5;", "FAILED_CHECKS_A_MINUTE = 100;"]],
  "a-token-of-any-length-is-looked-at": [[I, "      if (token.length > LONGEST_TOKEN) return undefined;\n", "      if (LONGEST_TOKEN < 0) return undefined;\n"]],
  "new-tokens-of-one-person-without-end": [[I, " || newTokens.reached(userId, NEW_TOKENS_A_MINUTE)", ""]],
  "all-checks-at-the-same-moment": [[I, "if (lane.underWay < CHECKS_AT_ONCE) lane.underWay += 1;", "if (lane.underWay >= 0) lane.underWay += 1;"]],
  "one-line-for-all-addresses": [[I, "return await inTurn(address, async", 'return await inTurn("all", async']],
  "nobody-is-let-in-after-another": [[I, "if (next !== undefined) next();\n      else if", "if (next === undefined && lane.underWay < 0) next();\n      else if"]],
  "not-looked-at-again-in-its-turn": [[I, "may have been here meanwhile.\n        if (rememberedAs(key) === userId) return userId;\n", "may have been here meanwhile.\n"]],
  "good-tokens-not-remembered": [[I, "        remember(key, userId, token);\n", ""]],
  "no-number-for-the-team": [[I, "if (onTheTeam !== undefined && readsLightly(request)) return", 'if (onTheTeam === "never" && readsLightly(request)) return']],
  "changes-on-the-number-for-reads": [[I, '(method === "GET" || method === "HEAD") && ', ""]],
  "dear-reads-on-the-number-for-reads": [[I, " && (url === undefined || !DEAR_READS.has(url))", " && url !== ''"]],
  "a-dear-read-left-off-the-list": [[I, '  "/hallkeeper/:configId/sheet",\n', ""]],
  "a-dear-read-by-a-wrong-name": [[I, '  "/assets/runtime-assets/:assetVersionId",\n', '  "/assets/runtime-assets/:id",\n']],
  "one-person-two-names": [[G, "named.set(row.clerkId, row.id)", "named.set(row.clerkId, row.clerkId)"]],
  "probes-are-looked-at": [[L, "PROBES.has(request.url) ? networkAddressKey(request) : ", ""]],
  "no-limits-for-the-diary-line": [[X, "registerDiaryLive(websocketScope, db, { limits: liveLineLimits })", "registerDiaryLive(websocketScope, db)"]],
  "no-limits-for-the-layout-line": [[X, "registerLayoutSocket(websocketScope, db, { limits: liveLineLimits })", "registerLayoutSocket(websocketScope, db)"]],
  "a-number-for-each-line": [[C, ", ...options.limits?.opening }", ", config: { rateLimit: { max: 300 } } }"]],
  "line-sign-ins-not-counted": [[L, COUNTED, "      return !counts.reached(key, mostInAMinute(key));"]],
  "line-sign-ins-of-the-team-not-counted": [[L, COUNTED, `      if (isTeamBucket(key)) return true;\n${COUNTED}`]],
  "line-sign-ins-on-a-number-of-their-own": [[I, "networkAddressKey({ ip: address })", "`line:${address}`"]],
  "line-sign-ins-refused-after-the-look-up": [[D, "            if (await options.limits?.mayJudgeSignIn(", "            await resolveWsUser(db, auth.data.token);\n            if (await options.limits?.mayJudgeSignIn("]],
  "layout-line-never-asks": [[C, "(options.limits?.mayJudgeSignIn(address, token) ?? Promise.resolve(true))", "Promise.resolve(true)"]],
  "a-line-takes-a-token-of-any-length": [[C, "z.string().min(1).max(LONGEST_TOKEN)", "z.string().min(1)"]],
  "a-line-of-the-diary-is-timed-before-it-listens": [[D, deadlineOf(D), ""], [D, LISTENS, deadlineOf(D) + LISTENS]],
  "a-line-of-a-layout-is-timed-before-it-listens": [[C, deadlineOf(C), ""], [C, LISTENS, deadlineOf(C) + LISTENS]],
  "lines-shut-after-the-hundred": [[L, "max: LIVE_LINES_A_MINUTE,", "max: (request) => counts.reached(networkAddressKey(request), REQUESTS_A_MINUTE) ? 0 : LIVE_LINES_A_MINUTE,"]],
  "requests-and-lines-on-two-counts": [[L, "incr(...asked: Parameters<MinuteCounts[\"incr\"]>): void { counts.incr(...asked); }", "own = new MinuteCounts();\n      incr(...asked: Parameters<MinuteCounts[\"incr\"]>): void { this.own.incr(...asked); }"]],
  "all-are-told-the-last-number": [[N, "return { current: minute.count, ttl: minute.endsAtMs - nowMs };", "return Object.assign(minute, { current: minute.count, ttl: minute.endsAtMs - nowMs });"]],
  "the-minute-never-ends": [[N, "known.endsAtMs > nowMs ? known", "known.endsAtMs > 0 ? known"]],
  "the-minute-is-made-longer": [[N, "known.endsAtMs > nowMs ? known", "known.endsAtMs > nowMs ? { count: known.count, endsAtMs: nowMs + windowMs }"]],
  "keys-without-end": [[N, "    dropOldest(this.running, MAX_KEYS);\n", ""]],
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
