// Audit lab: master's run of the carried table's cases must fail for the right reason. Reads the run's JSON report and
// exits 0 only when every case got as far as what it is about and failed on that:
//   a wall's case     the table was not held where its top was pressed, and it went through the wall;
//   the screen's case the projector screen did not go the pointer's way, calmly;
//   the banner's case the refused save's banner names no table.
// A case that passed, did not run, ran out of time, or failed on anything it needs before that (the piece in the
// page, the camera in its place, a clear view) is listed, and the exit is 1.
//   node .audit-lab/master-verdict.mjs <results.json>
import { readFileSync } from "node:fs";

const report = JSON.parse(readFileSync(process.argv[2], "utf8"));
const WALL_CASES = 8;
const HELD = "mid-drag, the table is held at the height its top was pressed";
const THROUGH = "in the hand at the wall, the table stands in the room";
const SCREEN = ["the screen moves with the pointer", "pointer down brings the screen nearer", "the screen is carried calmly"];
const BANNER = "the banner names the table";
// What a case asserts of the carry or the banner; a failure in any other words came before it, or beside it.
const ABOUT = [HELD, THROUGH, ...SCREEN, BANNER,
  "mid-drag, the table is held no higher than its top was pressed", "and its grabbed point stays under the pointer",
  "in the hand at the wall, the table stands against it", "let go, the table stands in the room", "let go, a save keeps it",
  "no save was refused", "the page rests with its work saved", "what is stored is where it was let go",
  "each sentence ends once", "Show selects the table"];

const cases = [];
const walk = (suite) => {
  for (const spec of suite.specs ?? []) for (const run of spec.tests) cases.push({ title: spec.title, result: run.results.at(-1) ?? null });
  for (const inner of suite.suites ?? []) walk(inner);
};
for (const suite of report.suites ?? []) walk(suite);

let wrong = 0;
let walls = 0;
let screens = 0;
let banners = 0;
for (const { title, result } of cases) {
  const said = (result?.errors ?? []).map((error) => (error.message ?? "").replace(/\x1b\[[0-9;]*m/g, "").split("\n")[0].replace(/^Error: /, ""));
  const has = (words) => said.some((line) => line.includes(words));
  let why = null;
  if (result === null || result.status !== "failed") why = `it ended as ${result?.status ?? "not run"}`;
  else {
    const other = said.filter((line) => !ABOUT.some((words) => line.includes(words)));
    if (other.length > 0) why = `it failed on something else: ${other.join(" / ")}`;
    else if (title.includes(" wall at a ")) { walls += 1; if (!has(HELD) || !has(THROUGH)) why = `it did not fail on both the hold and the wall: ${said.join(" / ")}`; }
    else if (title.startsWith("a screen grabbed")) { screens += 1; if (!SCREEN.some(has)) why = `it did not fail on the carry: ${said.join(" / ")}`; }
    else { banners += 1; if (!has(BANNER)) why = `it did not fail on the banner's words: ${said.join(" / ")}`; }
  }
  console.log(`${why === null ? "as it must" : "NOT as it must"} | ${title} | ${why ?? said.join(" / ")}`);
  if (why !== null) wrong += 1;
}
if (walls !== WALL_CASES || screens !== 1 || banners !== 1) {
  console.log(`cases that failed on what they are about: ${walls} walls of ${WALL_CASES}, ${screens} screen of 1, ${banners} banner of 1`);
  wrong += 1;
}
if (wrong > 0) { console.log("Error: master's run did not fail as it must (the lines above say where)"); process.exit(1); }
console.log(`all ${cases.length} cases failed on what they are about`);
