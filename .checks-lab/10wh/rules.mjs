// Run from packages/api. Takes one rule out of the finished code, runs the tests that should notice, puts the file back.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const T = { keys: "src/__tests__/middleware/clerk-keys.test.ts", team: "src/__tests__/middleware/clerk-email-team.test.ts", ready: "src/__tests__/middleware/sign-in-ready.test.ts",
  refusal: "src/__tests__/sign-in-unavailable.test.ts", db: "src/__tests__/sign-in-ready-postgres.test.ts" };
const M = "src/middleware/";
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
  ["a lost question for a person is put again", M + "clerk-email.ts", "await askProvider(() =>", "await withinLimit(() =>", [T.team]],
  ["a refusal is not asked again", M + "sign-in-provider.ts", "if ((statusOf(error) ?? 500) < 500) throw error;", "", [T.keys, T.team, T.ready]],
  ["no second question after the five seconds", M + "sign-in-provider.ts", "if (signal.aborted) throw error;", "", [T.keys]],
  ["a question ends after five seconds", M + "sign-in-provider.ts", "}, PROVIDER_LIMIT_MS);", "}, 100 * PROVIDER_LIMIT_MS);", [T.keys, T.team]],
  ["no message of the provider's in a log", M + "sign-in-provider.ts", "return `status ${String(status)}`", "return `status ${String(status)} ${String(Reflect.get(error as object, \"message\"))}`", [T.refusal]],
  ["keys that could not be read are said to be so", M + "auth.ts", "if (error instanceof SignInProviderUnreachable) return", "if (error === SignInProviderUnreachable) return", [T.refusal]],
  ["a person who could not be asked for is said to be so", M + "auth.ts", "emailResolution.code === SIGN_IN_UNAVAILABLE.code ? 503 : 403", "emailResolution.code === \"EMAIL_REQUIRED\" ? 503 : 403", [T.refusal]],
  ["requests use the keys held", M + "auth.ts", "payload = await verifySessionToken(token,", "payload = await (await import(\"@clerk/backend\")).verifyToken(token,", [T.db]],
  ["the live line uses the keys held", "src/ws/layout-socket.ts", "payload = await verifySessionToken(token,", "payload = await (await import(\"@clerk/backend\")).verifyToken(token,", [T.db]],
  ["a notice wins over an answer about the team", M + "clerk-email.ts", "if (askedAt <= (noticedAt.get(clerkId) ?? 0) || ", "if (", [T.team]],
  ["nobody waits for an answer from before a notice", M + "clerk-email.ts", "  inFlight.delete(clerkId);\n  lastStirAt", "  lastStirAt", [T.team]],
  ["a verdict's time counts from the question", M + "clerk-email.ts", "expiresAt: askedAt + ttl", "expiresAt: Date.now() + ttl", [T.team]],
  ["a verdict counts for five minutes", M + "clerk-email.ts", "resolution.ok ? PROVIDER_ANSWER_HELD_MS : NEGATIVE_CACHE_TTL_MS", "resolution.ok ? 3 * PROVIDER_ANSWER_HELD_MS : NEGATIVE_CACHE_TTL_MS", [T.team]],
  ["somebody back after a silence is asked for", M + "clerk-email.ts", "if (now - cached.usedAt < PROVIDER_ANSWER_HELD_MS)", "if (now - cached.usedAt < Number.POSITIVE_INFINITY)", [T.team]],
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
  ["a silent database ends the wait for it", M + "sign-in-ready.ts", "await withinLimit(() => readTeam(options.db))", "await readTeam(options.db)", [T.ready]],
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
  const run = spawnSync("pnpm", ["exec", "vitest", "run", ...tests, "--reporter=json"], { encoding: "utf8", maxBuffer: 1 << 28 });
  try {
    const report = JSON.parse(run.stdout.slice(run.stdout.indexOf("{\"numTotal")));
    const cases = report.testResults.flatMap((t) => t.assertionResults);
    const titles = cases.filter((a) => a.status === "failed").map((a) => a.fullName ?? a.title);
    const passed = cases.filter((a) => a.status === "passed").length;
    if (titles.length === 0 && run.status !== 0) return { titles, passed: 0, said: `the file itself failed: ${report.testResults.map((t) => t.message).join(" ").slice(0, 300)}` };
    return { titles, passed, said: titles.slice(0, 2).join(" | ").slice(0, 260) };
  } catch { return { titles: [], passed: 0, said: `no report: ${(run.stdout + run.stderr).slice(-400)}` }; }
}
// With every rule in its place every case must be green: a case that is red anyway notices nothing.
const whole = red(Object.values(T));
if (whole.titles.length > 0 || whole.passed === 0) { console.log(`RULES not tried: ${whole.titles.length} cases are red with every rule in its place (${whole.said})`); process.exit(1); }
console.log(`RULES begin: all ${whole.passed} cases are green with every rule in its place`);
let missed = 0;
for (const [name, file, from, to, tests] of rules) {
  const before = readFileSync(file, "utf8");
  if (before.split(from).length !== 2) { console.log(`RULE NOT FOUND ${name}`); missed += 1; continue; }
  writeFileSync(file, before.replace(from, () => to));
  const { titles, said } = red(tests);
  writeFileSync(file, before);
  if (titles.length === 0) missed += 1;
  console.log(`RULE ${titles.length > 0 ? "noticed  " : "NOT NOTICED"} ${name}: ${titles.length} red (${said})`);
}
console.log(missed === 0 ? `RULES all ${rules.length} are held by a test` : `RULES ${missed} of ${rules.length} not held`);
process.exit(missed === 0 ? 0 : 1);
