// Run from packages/api. Takes one rule out of the finished code, runs the tests that should notice, puts the file back.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const T = { keys: "src/__tests__/middleware/clerk-keys.test.ts", team: "src/__tests__/middleware/clerk-email-team.test.ts", ready: "src/__tests__/middleware/sign-in-ready.test.ts",
  refusal: "src/__tests__/sign-in-unavailable.test.ts", db: "src/__tests__/sign-in-ready-postgres.test.ts" };
const M = "src/middleware/", S = "../web/src/";
// The web's, run from its own package.
const V = { landed: "../web/src/lib/__tests__/unheard-save.test.ts", unknown: "../web/src/components/dashboard/__tests__/answer-unknown.test.ts",
  preview: "../web/src/stores/__tests__/editor-store-preview-routes.test.ts", drawer: "../web/src/pages/diary/components/__tests__/BookingDrawer.unheard.test.tsx",
  card: "../web/src/components/auth/__tests__/WorkspaceAccess.test.tsx" };
const rules = [
  ["a reading of the keys replaces the one before it", M + "clerk-keys.ts", "const byName = new Map<string, SigningKey>();", "const byName = new Map<string, SigningKey>(held?.byName ?? []);", [T.keys]],
  ["the keys' time counts from the question", M + "clerk-keys.ts", "byName: namedKeys(answer), askedAt }", "byName: namedKeys(answer), askedAt: Date.now() + 0 * askedAt }", [T.keys]],
  ["the keys are used for five minutes", M + "clerk-keys.ts", "Date.now() - held.askedAt < PROVIDER_ANSWER_HELD_MS", "Date.now() - held.askedAt < 9 * PROVIDER_ANSWER_HELD_MS", [T.keys]],
  ["one question for the keys at a time", M + "clerk-keys.ts", "reading ??= ", "reading = ", [T.keys]],
  ["a set without a key does not count", M + "clerk-keys.ts", "if (byName.size === 0) throw", "if (byName.size < 0) throw", [T.keys]],
  ["a key without a name is passed over", M + "clerk-keys.ts", "keys: z.array(z.unknown()) })", "keys: z.array(z.looseObject({ kid: z.string() })) })", [T.keys]],
  ["an answer handed on as words is read", M + "clerk-keys.ts", "typeof answer === \"string\" ? JSON.parse(answer) as unknown : answer", "answer", [T.keys]],
  ["an answer that cannot be read is put to the library", M + "clerk-keys.ts", "just as strict.\n    return verifyToken(token, options);", "just as strict.\n    throw error;", [T.keys]],
  ["every condition is handed to the library", M + "clerk-keys.ts", "verifyJwt(token, { ...options, key })", "verifyJwt(token, { key })", [T.keys]],
  ["a lost question for the keys is put again", M + "clerk-keys.ts", "await askProvider(() =>", "await (async (ask: () => Promise<unknown>) => ask())(() =>", [T.keys]],
  ["a lost question for a person is put again", M + "clerk-email.ts", "await askProvider(() =>", "await withinLimit(PROVIDER_LIMIT_MS, () =>", [T.team]],
  ["a refusal is not asked again", M + "sign-in-provider.ts", "if ((statusOf(error) ?? 500) < 500) throw error;", "", [T.keys, T.team, T.ready]],
  ["no second question once the first is given up", M + "sign-in-provider.ts", "      if (over) throw error;\n", "", [T.keys]],
  ["a question without an outcome is put again", M + "sign-in-provider.ts", "        again = setTimeout(putAndGoOn, PROVIDER_WAIT_MS);\n", "", [T.keys, T.team, T.ready]],
  ["...and no more once there is one", M + "sign-in-provider.ts", "    clearTimeout(again);\n", "", [T.keys, T.team]],
  ["...and the first answer counts, the oldest question's too", M + "sign-in-provider.ts", "put().then(resolve, (error", "const mine = again; put().then((one) => { if (mine === again) resolve(one); }, (error", [T.team]],
  ["a failure ends nothing while an older question is open", M + "sign-in-provider.ts", "if (open === 0 || isAnAnswer(error)) reject(", "reject(", [T.keys, T.team]],
  ["...the last one ends it", M + "sign-in-provider.ts", "if (open === 0 || isAnAnswer(error)) reject(", "if (isAnAnswer(error)) reject(", [T.keys, T.team]],
  ["\"too many\" is no answer", M + "sign-in-provider.ts", "return status < 500 && status !== 429;", "return status < 500;", [T.keys, T.team]],
  ["nor is a lost question, or a fault of the provider's own", M + "sign-in-provider.ts", "return status < 500 && status !== 429;", "return status !== 429;", [T.keys, T.team]],
  ["\"no such person\" and \"not allowed\" are, and end it at once", M + "sign-in-provider.ts", "if (open === 0 || isAnAnswer(error)) reject(", "if (open === 0) reject(", [T.keys, T.team]],
  ["nobody waits longer than five seconds", M + "sign-in-provider.ts", "withinLimit(PROVIDER_WAIT_MS, () => answer)", "withinLimit(100 * PROVIDER_WAIT_MS, () => answer)", [T.keys, T.team]],
  ["a question is given up after twenty-five seconds", M + "sign-in-provider.ts", "export const PROVIDER_LIMIT_MS = 25_000;", "export const PROVIDER_LIMIT_MS = 28_000;", [T.team]],
  ["a late answer about the keys or a person is held", M + "sign-in-provider.ts", "withinLimit(PROVIDER_LIMIT_MS, () => new Promise<T>", "withinLimit(PROVIDER_WAIT_MS, () => new Promise<T>", [T.keys, T.team]],
  ["a late answer about the team is held", M + "clerk-email.ts", "withinLimit(PROVIDER_LIMIT_MS, () => client", "withinLimit(PROVIDER_LIMIT_MS / 5, () => client", [T.team, T.ready]],
  ["whoever waited in vain for a person is told so", M + "clerk-email.ts", "if (error instanceof SignInProviderUnreachable) return NOT_ASKED;", "", [T.team]],
  ["the hundreds are asked for side by side", M + "clerk-email.ts", "questions.push(askForSome(clerkIds.slice(from, from + PEOPLE_IN_ONE_QUESTION), fetchTeam));", "await askForSome(clerkIds.slice(from, from + PEOPLE_IN_ONE_QUESTION), fetchTeam);", [T.team]],
  ["after a notice the list does not count", M + "clerk-email.ts", "    if (noticedAt.has(clerkId)) continue;\n", "", [T.team]],
  ["a refusal of somebody asked for alone stands against the list", M + "clerk-email.ts", "  noticedAt.set(clerkId, Math.max(noticedAt.get(clerkId) ?? 0, askedAt));\n", "", [T.team]],
  ["...also against one that came before it", M + "clerk-email.ts", "  if ((cache.get(clerkId)?.askedAloneAt ?? 0) <= askedAt) cache.delete(clerkId);\n", "", [T.team]],
  ["...and undoes no newer answer about them alone", M + "clerk-email.ts", "  if ((cache.get(clerkId)?.askedAloneAt ?? 0) <= askedAt) cache", "  cache", [T.team]],
  ["the first look has a scope of its own", M + "sign-in-ready.ts", "  void inOwnScope(look);\n", "  void look();\n", [T.ready]],
  ["...and so has every later one", M + "sign-in-ready.ts", "setInterval(() => { void inOwnScope(look); }", "setInterval(() => { void look(); }", [T.ready]],
  ["the real start hands it over", "src/index.ts", "await buildServer(env, START_OPTIONS);", "await buildServer(env);", [T.ready]],
  ["a line goes by the answer about that person alone", M + "clerk-email.ts", "staysOpen ? cached.askedAloneAt : cached.usedAt", "cached.usedAt", [T.team]],
  ["...and waits for it after a silence", M + "clerk-email.ts", "if (!staysOpen && now", "if (now", [T.team]],
  ["...which the team's answer is not", M + "clerk-email.ts", "hold(clerkId, resolution, askedAt, 0);", "hold(clerkId, resolution, askedAt, askedAt);", [T.team]],
  ["both live lines ask for that", "src/ws/layout-socket.ts", "{ staysOpen: true },", "{},", [T.db]],
  ["the real start asks for all this", "src/index.ts", "START_OPTIONS: BuildServerOptions = { signInReady: true };", "START_OPTIONS: BuildServerOptions = {};", [T.ready]],
  ["a save whose sender was not checked did not land", S + "lib/may-have-landed.ts", "  if (senderNotChecked(failure)) return false;\n", "", [V.landed]],
  ["...and says nothing of the one before it", S + "lib/may-have-landed.ts", " || senderNotChecked(failure));", ");", [V.landed]],
  ["...and nobody is told that no answer came", S + "components/dashboard/answer-unknown.ts", "  if (senderNotChecked(error)) return false;\n", "", [V.unknown]],
  ["a public preview opens meanwhile", S + "stores/editor-store.ts", "(refusal.status !== 403 && !senderNotChecked(refusal))", "refusal.status !== 403", [V.preview]],
  ["one full stop", S + "pages/diary/components/BookingDrawer.tsx", "caught.message.replace(/\\.$/u, \"\")", "caught.message", [V.drawer]],
  ["the card says why", S + "components/auth/ClerkAuthBridge.tsx", ": unasked ?", ": unasked && pending ?", [V.card]],
  ["no message of the provider's in a log", M + "sign-in-provider.ts", "describeFailure(failure) : `status ${String(status)}`", "describeFailure(failure) : `status ${String(status)} ${String(Reflect.get(error as object, \"message\"))}`", [T.refusal]],
  ["keys that could not be read are said to be so", M + "auth.ts", "if (error instanceof SignInProviderUnreachable) return", "if (error === SignInProviderUnreachable) return", [T.refusal]],
  ["a person who could not be asked for is said to be so", M + "auth.ts", "emailResolution.code === SIGN_IN_UNAVAILABLE.code ? 503 : 403", "emailResolution.code === \"EMAIL_REQUIRED\" ? 503 : 403", [T.refusal]],
  ["requests use the keys held", M + "auth.ts", "payload = await verifySessionToken(token,", "payload = await (await import(\"@clerk/backend\")).verifyToken(token,", [T.db]],
  ["the live line uses the keys held", "src/ws/layout-socket.ts", "payload = await verifySessionToken(token,", "payload = await (await import(\"@clerk/backend\")).verifyToken(token,", [T.db]],
  ["a notice wins over an answer on its way", M + "clerk-email.ts", "if (askedAt <= (noticedAt.get(clerkId) ?? 0) || ", "if (", [T.team]],
  ["nobody waits for an answer from before a notice", M + "clerk-email.ts", "  inFlight.delete(clerkId);\n  lastStirAt", "  lastStirAt", [T.team]],
  ["an older answer never replaces a newer one", M + "clerk-email.ts", " || askedAt < (before?.askedAt ?? 0)) return;", ") return;", [T.team]],
  ["a refusal counts for a minute", M + "clerk-email.ts", "const NEGATIVE_CACHE_TTL_MS = 60 * 1000;", "const NEGATIVE_CACHE_TTL_MS = 5 * 60 * 1000;", [T.team]],
  ["a notice is kept while an answer from before it can come", M + "clerk-email.ts", "if (now - at >= PROVIDER_ANSWER_HELD_MS) noticedAt.delete(clerkId);", "if (now >= at) noticedAt.delete(clerkId);", [T.team]],
  ["an earlier question leaves the later one in its place", M + "clerk-email.ts", "if (inFlight.get(clerkId) === lookup) inFlight.delete(clerkId);", "inFlight.delete(clerkId);", [T.team]],
  ["back after a silence is not yet at work", M + "clerk-email.ts", "      void askForOne(clerkId, fromClaims, fetchClerkUser)", "      cached.usedAt = now;\n      void askForOne(clerkId, fromClaims, fetchClerkUser)", [T.team]],
  ["the question about the team says how many", M + "clerk-email.ts", ", limit: clerkIds.length })", " })", [T.team]],
  ["a verdict's time counts from the question", M + "clerk-email.ts", "expiresAt: askedAt + ttl", "expiresAt: Date.now() + ttl", [T.team]],
  ["a verdict counts for five minutes", M + "clerk-email.ts", "resolution.ok ? PROVIDER_ANSWER_HELD_MS : NEGATIVE_CACHE_TTL_MS", "resolution.ok ? 3 * PROVIDER_ANSWER_HELD_MS : NEGATIVE_CACHE_TTL_MS", [T.team]],
  ["somebody back after a silence is asked for", M + "clerk-email.ts", ": cached.usedAt) < PROVIDER_ANSWER_HELD_MS", ": now) < PROVIDER_ANSWER_HELD_MS", [T.team]],
  ["...at that moment", M + "clerk-email.ts", "      void askForOne(clerkId, fromClaims, fetchClerkUser).catch(() => undefined);", "     ", [T.team]],
  ["...and waits unless the verdict is new", M + "clerk-email.ts", "const NEW_ENOUGH_ON_RETURN_MS = 60 * 1000;", "const NEW_ENOUGH_ON_RETURN_MS = 200 * 1000;", [T.team]],
  ["what has run out is let go of", M + "clerk-email.ts", "  letGoOfTheOld(Date.now());\n", "", [T.team, T.ready]],
  ["whoever the provider does not name is let go of", M + "clerk-email.ts", "else if ((cache.get(clerkId)?.askedAt ?? askedAt) < askedAt) cache.delete(clerkId);", "", [T.team]],
  ["a thousand people at most", M + "clerk-email.ts", "cache.size >= CACHE_MAX_ENTRIES", "cache.size >= 2 * CACHE_MAX_ENTRIES", [T.team]],
  ["a notice counts as a stir", M + "clerk-email.ts", "  lastStirAt = Date.now();\n  noticedAt.set(clerkId, lastStirAt);", "  noticedAt.set(clerkId, Date.now());", [T.ready]],
  ["customers are not asked for ahead", M + "sign-in-ready.ts", "or(notInArray(users.role, [...CLIENT_SIDE_ROLES]), ne(users.platformRole, \"none\")),", "", [T.db]],
  ["the platform's people are", M + "sign-in-ready.ts", ", ne(users.platformRole, \"none\")", "", [T.db]],
  ["five hundred people at most", M + "sign-in-ready.ts", ".limit(TEAM_LIMIT)", ".limit(9 * TEAM_LIMIT)", [T.db]],
  ["the team is read again after a request", M + "sign-in-ready.ts", "if (quietFor < TEAM_READ_FOR_MS)", "if (team.length === 0)", [T.ready, T.db]],
  ["...and on no timer", M + "sign-in-ready.ts", "if (quietFor < TEAM_READ_FOR_MS)", "if (quietFor >= 0)", [T.ready]],
  ["nobody is asked for a day after the last request", M + "sign-in-ready.ts", "if (quietFor >= TEAM_KEPT_FOR_MS) team = [];", "", [T.ready]],
  ["a silent database ends the wait for it", M + "sign-in-ready.ts", "await withinLimit(DATABASE_LIMIT_MS, () => readTeam(options.db))", "await readTeam(options.db)", [T.ready]],
  ["the timer stops", M + "sign-in-ready.ts", "    clearInterval(timer);\n", "", [T.ready]],
  ["nothing is said after the stop", M + "sign-in-ready.ts", "    if (stopped) return;\n", "", [T.ready]],
  ["it runs once", M + "sign-in-ready.ts", "  stopRunning?.();\n", "", [T.ready]],
  ["it does not hold the process open", M + "sign-in-ready.ts", "  timer.unref();\n", "", [T.ready]],
  ["said once", M + "sign-in-ready.ts", "if (failed && !failing)", "if (failed)", [T.ready]],
  ["no key is asked for beside one of the settings", M + "sign-in-ready.ts", "options.jwtKey === undefined ? readSigningKeys(options.secretKey) : undefined", "readSigningKeys(options.secretKey)", [T.ready]],
  ["only a server that asks for it", "src/index.ts", "options.signInReady === true && env.", "env.", [T.ready]],
  ["it ends with the server", "src/index.ts", "(_instance, done) => { stop(); done(); }", "(_instance, done) => { done(); if (process.uptime() < 0) stop(); }", [T.ready]],
];
// The titles of the red cases of these files, or what came instead of a report.
function red(tests) {
  const web = tests[0].startsWith("../web/");
  const run = spawnSync("pnpm", ["exec", "vitest", "run", ...tests.map((one) => one.replace("../web/", "")), "--reporter=json"], { encoding: "utf8", maxBuffer: 1 << 28, cwd: web ? "../web" : "." });
  try {
    const report = JSON.parse(run.stdout.slice(run.stdout.indexOf("{\"numTotal")));
    const cases = report.testResults.flatMap((t) => t.assertionResults);
    const titles = cases.filter((a) => a.status === "failed").map((a) => a.title);
    const passed = cases.filter((a) => a.status === "passed").length;
    if (titles.length === 0 && run.status !== 0) return { titles, passed: 0, said: `the file itself failed: ${report.testResults.map((t) => t.message).join(" ").slice(0, 300)}` };
    return { titles, passed, said: titles.map((one) => one.slice(0, 90)).join(" | ") };
  } catch { return { titles: [], passed: 0, said: `no report: ${(run.stdout + run.stderr).slice(-400)}` }; }
}
// With every rule in its place every case must be green: a case that is red anyway notices nothing.
for (const [whose, files] of [["the API's", Object.values(T)], ["the web's", Object.values(V)]]) {
  const whole = red(files);
  if (whole.titles.length > 0 || whole.passed === 0) { console.log(`RULES not tried: ${whole.titles.length} of ${whose} cases are red with every rule in its place (${whole.said})`); process.exit(1); }
  console.log(`RULES begin: all ${whole.passed} of ${whose} cases are green with every rule in its place`);
}
// RULES_OF: only the rules of these files, for a join that touches no other.
const tried = process.env.RULES_OF === undefined ? rules : rules.filter(([, file]) => process.env.RULES_OF.split(" ").includes(file));
let missed = 0;
const began = performance.now();
for (const [name, file, from, to, tests] of tried) {
  const before = readFileSync(file, "utf8");
  if (before.split(from).length !== 2) { console.log(`RULE NOT FOUND ${name}`); missed += 1; continue; }
  writeFileSync(file, before.replace(from, () => to));
  const { titles, said } = red(tests);
  writeFileSync(file, before);
  if (titles.length === 0) missed += 1;
  console.log(`RULE ${titles.length > 0 ? "noticed  " : "NOT NOTICED"} ${name}: ${titles.length} red (${said})`);
}
console.log(`RULES took ${Math.round((performance.now() - began) / 1000)} s`);
console.log(missed === 0 ? `RULES all ${tried.length} are held by a test` : `RULES ${missed} of ${tried.length} not held`);
process.exit(missed === 0 ? 0 : 1);
