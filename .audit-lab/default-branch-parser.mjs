// For the next step only: the board's test reads a queued report with the previous board's own issue schema, as
// the default branch has it, in place of the test's word-for-word copy of it. The chain first writes that branch's
// event-day types beside the types' sources (packages/types/src/zz-lab-default-branch-event-day-ops.ts).
//   node .audit-lab/default-branch-parser.mjs
import fs from "node:fs";

const test = "packages/web/src/__tests__/EventDayOpsPage.test.tsx";
const taken = "packages/types/src/zz-lab-default-branch-event-day-ops.ts";
const lf = (text) => text.split("\r\n").join("\n");

const schemaText = lf(fs.readFileSync(taken, "utf8"));
const at = schemaText.indexOf("export const CreateEventDayIssueInputSchema = z.object({");
if (at < 0) { console.log("the default branch's event-day types have no CreateEventDayIssueInputSchema"); process.exit(3); }
const block = schemaText.slice(at, schemaText.indexOf("}).strict();", at) + "}).strict();".length);
console.log("the default branch's issue schema, as taken");
console.log(block);

const text = lf(fs.readFileSync(test, "utf8"));
const open = "    const PageBeforeIssueIdsInput = z.object({\n";
const close = "    }).strict();\n";
const start = text.indexOf(open);
if (start < 0 || text.indexOf(open, start + 1) >= 0) { console.log("the test's copy of the previous schema is not found exactly once"); process.exit(3); }
const end = text.indexOf(close, start);
if (end < 0) { console.log("the end of the test's copy is not found"); process.exit(3); }
const next = 'import { CreateEventDayIssueInputSchema as DefaultBranchIssueInput } from "../../../types/src/zz-lab-default-branch-event-day-ops.js";\n'
  + text.slice(0, start)
  + "    const PageBeforeIssueIdsInput = DefaultBranchIssueInput;\n"
  + text.slice(end + close.length);
fs.writeFileSync(test, next);
console.log("the board's test now reads queued reports with the default branch's own schema");
