// Run from packages/api. The two test files whole; then one thing taken out at a time: the case named must go red, with the words named.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const auth = "src/middleware/auth.ts", foundry = "../../tools/reconstruction-foundry";
const door = { cwd: ".", file: "src/__tests__/onboarding-postgres.test.ts" }, preview = { cwd: foundry, file: "src/__tests__/local-offline-normalization-preview.test.ts" };
const previewPath = `${foundry}/${preview.file}`;
const lastCase = "returns after a deadline when terminate never settles", stays = "a customer whose account was made for them stays one when an invitation as administrator has run out";
const ends = `    const completed = await starting;\n    expectFailureCode(\n      completed,\n      "LOCAL_OFFLINE_PREVIEW_HELPER_TERMINATION_UNCONFIRMED",`;
const things = [
  ["the transaction judges by itself whether an invitation has run out", auth, door, "", [stays], [
    [`    (invitation.expiresAt === null || invitation.expiresAt > now) &&\n`, ""],
    [`      eq(userInvitations.email, email),\n      isNull(userInvitations.acceptedAt),\n      or(isNull(userInvitations.expiresAt), gt(userInvitations.expiresAt, now)),\n`, `      eq(userInvitations.email, email),\n      isNull(userInvitations.acceptedAt),\n`],
    [`isNull(userInvitations.acceptedAt), or(isNull(userInvitations.expiresAt), gt(userInvitations.expiresAt, now))))\n`, `isNull(userInvitations.acceptedAt)))\n`]]],
  ["a helper that never comes is said, while the clock is held", previewPath, preview, "test condition timed out", [lastCase], [[`    await passDeadline(() => helper.current !== null);\n${ends}`, `    await passDeadline(() => false);\n${ends}`]]],
  ["a stop that never ends is said, while the clock is held", previewPath, preview, "Stop after deadline helper exit did not settle within 1000 ms", [lastCase], [[`    helper.current.emit("exit", 0);\n    await settleWithin(controller.stop(), "Stop after deadline helper exit");`, `    await settleWithin(controller.stop(), "Stop after deadline helper exit");`]]],
];
function run({ cwd, file }) {
  const began = performance.now(), child = spawnSync("pnpm", ["exec", "vitest", "run", file, "--reporter=json"], { encoding: "utf8", maxBuffer: 1 << 28, cwd });
  try {
    const cases = JSON.parse(child.stdout.slice(child.stdout.indexOf("{\"numTotal"))).testResults.flatMap((one) => one.assertionResults);
    const red = cases.filter((one) => one.status === "failed");
    return { green: cases.filter((one) => one.status === "passed").length, all: cases.length, titles: red.map((one) => one.title), words: red.flatMap((one) => one.failureMessages).join("\n"), ms: Math.round(red.reduce((sum, one) => sum + (one.duration ?? 0), 0)), s: ((performance.now() - began) / 1000).toFixed(1) };
  } catch { return { green: 0, all: 0, titles: [], words: `no report: ${(child.stdout + child.stderr).slice(-400)}`, ms: 0, s: 0 }; }
}
let wrong = 0;
for (const one of [door, preview]) { const r = run(one); if (r.all === 0 || r.green !== r.all) wrong += 1; console.log(`WHOLE ${one.file}: ${r.green} of ${r.all} green in ${r.s} s ${r.titles.join(" | ")} ${r.words.slice(0, 600)}`); }
for (const [name, path, where, words, expected, pairs] of things) {
  const before = readFileSync(path, "utf8"); let text = before;
  for (const [from, to] of pairs) { if (text.split(from).length !== 2) { console.log(`PLACE NOT FOUND ${name}`); wrong += 1; } text = text.replace(from, () => to); }
  writeFileSync(path, text); const r = run(where); writeFileSync(path, before);
  const right = r.titles.length === expected.length && r.titles.every((one, i) => one === expected[i]) && r.words.includes(words);
  if (!right) wrong += 1;
  console.log(`${right ? "TAKEN OUT, as it should be" : "TAKEN OUT, NOT AS IT SHOULD BE"}: ${name}: red after ${r.ms} ms: ${r.titles.join(" | ")} (${r.words.split("\n")[0].slice(0, 200)})`);
}
console.log(wrong === 0 ? "LAST all as it should be" : `LAST ${wrong} not as it should be`);
process.exit(wrong === 0 ? 0 : 1);
