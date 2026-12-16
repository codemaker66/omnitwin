// Audit lab: the committed counting suite with more cases appended, written into the job's own checkout for one
// step. Nothing of the committed file is copied into this folder.
import fs from "node:fs";
const folder = "packages/web/src/lib/layout-live/__tests__";
const suite = fs.readFileSync(`${folder}/live-client-requests.test.ts`, "utf8");
const cases = fs.readFileSync(".audit-lab/probes/shared-minute-cases.txt", "utf8");
fs.writeFileSync(`${folder}/zz-lab-shared-minute.test.ts`, `${suite}${cases}`);
console.log(`written: ${String(suite.length)} characters of the suite, ${String(cases.length)} of cases`);
