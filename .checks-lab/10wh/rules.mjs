// Run from packages/api. Takes one rule out of the finished code, runs the tests that should notice, puts the file back.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const auth = "src/middleware/auth.ts", foundry = "../../tools/reconstruction-foundry", preview = `${foundry}/src/local-offline-normalization-preview.ts`;
const T = { door: ["src/__tests__/onboarding-postgres.test.ts"], preview: [`${foundry}/src/__tests__/local-offline-normalization-preview.test.ts`] };
const held = "terminates a helper that exceeds|uses permit expiry as a hard|applies the one end-to-end deadline|returns after a deadline when terminate";
const signIn = "who signs in, and as what|approved-domain fallback|pending domain invitation|serializes concurrent first acceptance";
const rules = [
  ["accounts and invitations are read at one moment", auth, `if (found.some((row) => row.invited)) return "undecided";`,
    "if ((await db.select({ invited: sql<boolean>`${exists(pendingInvitation)}` }).from(sql`(select 1) as asked`)).some((row) => row.invited)) return \"undecided\";", T.door],
  ["nobody is told so without the transaction", auth, `getApprovedDomainGrant(email) !== null ? "undecided" : null;`, `getApprovedDomainGrant(email) !== null ? "undecided" : "undecided";`, T.door],
  ["an invitation is left to the transaction", auth, `  if (found.some((row) => row.invited)) return "undecided";\n`, "", T.door],
  ["...one for the whole domain too", auth, `      : or(eq(userInvitations.email, email), eq(userInvitations.domain, domain)),`, `      : eq(userInvitations.email, email),`, T.door],
  ["...and not one that has run out", auth, `    isNull(userInvitations.acceptedAt),\n    or(isNull(userInvitations.expiresAt), gt(userInvitations.expiresAt, now)),\n    domain === null`, `    isNull(userInvitations.acceptedAt),\n    domain === null`, T.door],
  ["...or was withdrawn", auth, `    eq(userInvitations.status, "pending"),\n    isNull(userInvitations.acceptedAt),\n    or(`, `    isNull(userInvitations.acceptedAt),\n    or(`, T.door],
  ["an account under this address is left to the transaction", auth, `.leftJoin(users, or(eq(users.clerkId, clerkId), eq(users.email, email)));`, `.leftJoin(users, eq(users.clerkId, clerkId));`, T.door],
  ["an approved domain is left to the transaction", auth, `return onRecord || getApprovedDomainGrant(email) !== null ?`, `return onRecord ?`, T.door],
  ["the account is the one of this sign-in, not the first to come", auth, `found.find((row) => row.user?.clerkId === clerkId)?.user`, `found.find((row) => row.user !== null)?.user`, T.door],
  ["nothing about nobody is remembered", auth, `  if (answer !== "undecided") return answer;\n`,
    `  const away = ((globalThis as { away?: Set<string> }).away ??= new Set<string>());\n  if (answer === null) away.add(clerkId);\n  if (away.has(clerkId)) return null;\n  if (answer !== "undecided") return answer;\n`, T.door],
  ["a helper's time limit ends it", preview, `const timeoutDeadlineAt = now + this.#helperTimeoutMs;`, `const timeoutDeadlineAt = now + 100 * this.#helperTimeoutMs;`, T.preview],
  ["the end of the permit ends it, and is said", preview, `const permitDeadlineAt = Date.parse(prepared.verifiedPermit.expiresAt);`, `const permitDeadlineAt = Date.parse(prepared.verifiedPermit.expiresAt) + 60_000;`, T.preview],
  ["a helper that never says it has ended is not waited for", preview, `const LIFECYCLE_CONFIRMATION_GRACE_MS = 100;`, `const LIFECYCLE_CONFIRMATION_GRACE_MS = 100_000;`, T.preview],
];
// The titles of the red cases of these files, or what came instead of a report.
function red(tests) {
  const away = tests[0].startsWith(foundry);
  const run = spawnSync("pnpm", ["exec", "vitest", "run", ...tests.map((one) => one.replace(`${foundry}/`, "")), "-t", away ? held : signIn, "--reporter=json"], { encoding: "utf8", maxBuffer: 1 << 28, cwd: away ? foundry : "." });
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
for (const [whose, tests] of [["the sign-in's", T.door], ["the four timed", T.preview]]) {
  const whole = red(tests);
  if (whole.titles.length > 0 || whole.passed === 0) { console.log(`RULES not tried: ${whole.titles.length} of ${whose} cases are red with every rule in its place (${whole.said})`); process.exit(1); }
  console.log(`RULES begin: all ${whole.passed} of ${whose} cases are green with every rule in its place`);
}
let missed = 0;
const began = performance.now();
for (const [name, file, from, to, tests] of rules) {
  const before = readFileSync(file, "utf8");
  if (before.split(from).length !== 2) { console.log(`RULE NOT FOUND ${name}`); missed += 1; continue; }
  writeFileSync(file, before.replace(from, () => to));
  const { titles, said } = red(tests);
  writeFileSync(file, before);
  if (titles.length === 0) missed += 1;
  console.log(`RULE ${titles.length > 0 ? "noticed  " : "NOT NOTICED"} ${name}: ${titles.length} red (${said})`);
}
console.log(`RULES took ${Math.round((performance.now() - began) / 1000)} s`);
console.log(missed === 0 ? `RULES all ${rules.length} are held by a test` : `RULES ${missed} of ${rules.length} not held`);
process.exit(missed === 0 ? 0 : 1);
