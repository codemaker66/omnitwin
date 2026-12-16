// Audit lab: build a temporary test file in the job's own checkout from the committed test file beside it and
// the cases under .audit-lab/probes. Nothing of the committed files is copied into this folder: the temporary
// file exists only on the runner, and the chain's clean-up removes it after the step.
//   node .audit-lab/make-probe.mjs <kind> <destination from the root> <cases file or -> [<second cases file>...]
// kinds:
//   ribbon-top     the ribbon suite's imports, stand-ins and fixtures, then the cases (their own describe blocks)
//   ribbon-inner   the same, then the phase-marker describe's helpers with the cases inside that describe
//   ribbon-real    as ribbon-inner, but the booking's own write goes through the real client (fetch is stood in)
//   hook-plus      the calendar hook's own suite, whole, with the cases appended
//   route-plus     the phase-move route's PostgreSQL suite, whole, with the cases inside its describe
import fs from "node:fs";

const NL = String.fromCharCode(10);
const [kind, destination, ...caseFiles] = process.argv.slice(2);
const read = (file) => fs.readFileSync(file, "utf8").split("\r\n").join(NL).split(NL);
const cases = caseFiles.filter((file) => file !== "-").flatMap((file) => read(`.audit-lab/probes/${file}`));
const fail = (why) => { console.log(`make-probe: ${why}`); process.exit(3); };

// What a probe wants kept goes under LAB_OUT/notes/<LAB_NOTES_FILE>.jsonl, one JSON line per note.
const notes = [
  "import { appendFileSync as labAppend, mkdirSync as labMkdir } from \"node:fs\";",
  "const LAB_NOTES_DIR = `${process.env.LAB_OUT ?? \".\"}/notes`;",
  "function note(id: string, data: unknown): void {",
  "  labMkdir(LAB_NOTES_DIR, { recursive: true });",
  "  labAppend(`${LAB_NOTES_DIR}/${process.env.LAB_NOTES_FILE ?? \"notes\"}.jsonl`, JSON.stringify({ id, data }) + String.fromCharCode(10));",
  "}",
];
const lastImport = (lines) => { let at = -1; lines.forEach((line, index) => { if (line.startsWith("import ")) at = index; }); return at; };
const trimmed = (lines) => { const copy = [...lines]; while (copy.length > 0 && copy[copy.length - 1] === "") copy.pop(); return copy; };

let out;
if (kind === "ribbon-top" || kind === "ribbon-inner" || kind === "ribbon-real") {
  const suite = read("packages/web/src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx");
  const first = suite.findIndex((line) => line.startsWith("describe(\"WhenRibbon\", () => {"));
  const second = suite.findIndex((line) => line.startsWith("describe(\"WhenRibbon phase markers"));
  const after = suite.findIndex((line, index) => index > second && line === "  afterEach(() => {");
  const afterEnd = suite.findIndex((line, index) => index > after && line === "  });");
  const diary = suite.findIndex((line) => line.startsWith("vi.mock(\"../../../../api/diary.js\""));
  const diaryEnd = suite.findIndex((line, index) => index > diary && line === "}));");
  if ([first, second, after, afterEnd, diary, diaryEnd].some((at) => at < 0)) fail("a marker was not found in the ribbon suite");
  let head = suite.slice(0, first);
  if (kind === "ribbon-real") {
    head = [
      ...suite.slice(0, diary),
      "vi.mock(\"../../../../api/diary.js\", async (importOriginal) => {",
      "  const real = await importOriginal<typeof import(\"../../../../api/diary.js\")>();",
      "  return { ...real, getCalendar: getCalendarMock, transitionBooking: transitionBookingMock };",
      "});",
      ...suite.slice(diaryEnd + 1, first),
    ];
  }
  const extra = [
    ...notes,
    "import { ChannelDispatchError, setDiaryCommandChannel } from \"../../../../pages/diary/lib/diary-command-channel.js\";",
    "void ChannelDispatchError; void setDiaryCommandChannel; void Profiler; void COMMAND_ACK_TIMEOUT_MS; void apiEventPhase; void defaultPhaseId; void note;",
  ];
  out = kind === "ribbon-top"
    ? [...head, ...extra, ...cases]
    : [...head, ...extra, ...suite.slice(second, afterEnd + 1), ...cases, "});"];
} else if (kind === "hook-plus") {
  const suite = trimmed(read("packages/web/src/pages/diary/hooks/__tests__/useCalendar.test.ts"));
  const at = lastImport(suite);
  if (at < 0) fail("the hook's suite has no import");
  out = [...suite.slice(0, at + 1), ...notes, ...suite.slice(at + 1), ...cases];
} else if (kind === "route-plus") {
  const suite = trimmed(read("packages/api/src/__tests__/event-phase-moves-postgres.test.ts"));
  const at = lastImport(suite);
  if (at < 0 || suite[suite.length - 1] !== "});") fail("the route's suite does not end with its describe");
  out = [...suite.slice(0, at + 1), ...notes, ...suite.slice(at + 1, suite.length - 1), ...cases, "});"];
} else {
  fail(`no such kind: ${String(kind)}`);
}
fs.writeFileSync(destination, out.join(NL) + NL);
console.log(`make-probe: ${destination} (${String(out.length)} lines, ${String(cases.length)} of them the lab's cases)`);
