// node read-report.mjs <vitest json> <arm's name> [--whole]: one line. "held" needs a case that failed; "not held" needs every case of both files to have passed; anything else is no answer.
import { existsSync, readFileSync } from "node:fs"; const [file, name] = process.argv.slice(2); const LEAST = 150;
if (!existsSync(file)) { console.log(`ARM ? ${name}: no report`); process.exit(2); }
const all = JSON.parse(readFileSync(file, "utf8")).testResults.flatMap((t) => (t.assertionResults.length === 0 ? [{ status: "broken", title: t.message ?? "a file did not load" }] : t.assertionResults));
const n = (s) => all.filter((x) => x.status === s); const passed = n("passed").length, failed = n("failed");
if (n("broken").length > 0 || (failed.length === 0 && passed < LEAST)) { console.log(`ARM ? ${name}: ${passed} passed, ${failed.length} failed, ${n("broken").length} broken`); process.exit(2); }
console.log(failed.length > 0 ? `ARM held ${name}: by "${failed[0].title.slice(0, 160)}"` : `ARM NOT HELD ${name}: all ${passed} cases pass without it`); process.exit(failed.length > 0 ? 0 : 1);
