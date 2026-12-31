import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, test, type TestInfo } from "@playwright/test";
import {
  casesOf, completenessProblems, jobOfFile, judgeHands, measuredRow, parseTargets, reportRows, reportTable, runErrors, setAsideWord,
  JOB_COUNT, type CaseRun, type JobTarget, type Row,
} from "../support/scoreboard.js";
import { targetFor, targets, TARGETS_FILE } from "../support/targets.js";

// ---------------------------------------------------------------------------
// Checks of the measure itself: the targets file, the judging of a count, the
// completeness of a run and the report's rows. No browser and no stack: these
// run before any journey does, so a broken measure stops the job before it
// can score anything.
// ---------------------------------------------------------------------------

const JOURNEYS = join(import.meta.dirname, "..");
const RUN = { evidence: "a run", commit: "0123456789abcdef0123456789abcdef01234567" };

function job(over: Partial<JobTarget> = {}): JobTarget {
  return { n: 3, job: "Check a date across rooms", target: { clicks: 3, fields: 1, words: "Kept (1 to 3 + 1)" }, reading: "The upper end.", pin: null, ...over };
}

function fileOfTargets(change: (jobs: Record<string, unknown>[]) => Record<string, unknown>[]): unknown {
  const whole = JSON.parse(readFileSync(TARGETS_FILE, "utf8")) as { jobs: Record<string, unknown>[] };
  return { ...whole, jobs: change(whole.jobs.map((entry) => ({ ...entry }))) };
}

/** Playwright's JSON report for the given cases, each `[file, outcome, attempts, annotations]`. */
function report(cases: readonly (readonly [string, string, readonly string[], readonly string[]])[], errors: readonly unknown[] = []): unknown {
  return {
    errors,
    suites: cases.map(([file, outcome, attempts, annotations]) => ({
      title: file, file, specs: [], suites: [{
        title: "a describe block", file,
        specs: [{
          title: "the job, as a person does it", file,
          tests: [{ status: outcome, annotations: annotations.map((type) => ({ type })), results: attempts.map((status, retry) => ({ status, retry })) }],
        }],
      }],
    })),
  };
}

const passed = (file: string): readonly [string, string, readonly string[], readonly string[]] => [file, "expected", ["passed"], []];
const J2 = "job-02-reply-to-an-enquiry.journey.ts";
const J3 = "job-03-check-a-date.journey.ts";
const J4 = "job-04-place-a-hold.journey.ts";
const J5 = "job-05-move-a-hold.journey.ts";
const J15 = "job-15-give-a-supplier-what-they-need.journey.ts";
const J16 = "job-16-see-todays-events.journey.ts";
const J17 = "job-17-record-a-room-observation.journey.ts";
const J20 = "job-20-close-the-night.journey.ts";
/** The eight journeys whose paths the targets file pins. */
const FILES = [J2, J3, J4, J5, J15, J16, J17, J20];
const PINNED = [2, 3, 4, 5, 15, 16, 17, 20];
/** All eight journeys passed, but for the ones given. */
const passedBut = (...others: readonly (readonly [string, string, readonly string[], readonly string[]])[]): (readonly [string, string, readonly string[], readonly string[]])[] =>
  [...FILES.filter((file) => !others.some(([other]) => other === file)).map(passed), ...others];

test.describe("the targets file", () => {
  test("holds all twenty-one jobs, each with its stated words and how they were read", () => {
    const all = targets();
    expect(all.map((one) => one.n)).toEqual(Array.from({ length: JOB_COUNT }, (_unused, index) => index + 1));
    for (const one of all) {
      expect(one.job.trim(), `job ${String(one.n)}`).not.toBe("");
      expect(one.target.words.trim(), `job ${String(one.n)}`).not.toBe("");
      expect(one.reading.trim(), `job ${String(one.n)}`).not.toBe("");
    }
  });

  test("reads each pinned journey's target as the numbers it was fixed at", () => {
    expect(targetFor(2)).toMatchObject({ target: { clicks: 2, fields: 0 }, pin: { clicks: 2, fields: 0 } });
    expect(targetFor(3)).toMatchObject({ target: { clicks: 3, fields: 1 }, pin: { clicks: 1, fields: 1 } });
    expect(targetFor(4)).toMatchObject({ target: { clicks: 3, fields: 0 }, pin: { clicks: 3, fields: 0 } });
    expect(targetFor(5)).toMatchObject({ target: { clicks: 3, fields: 2 }, pin: { clicks: 3, fields: 0 } });
    expect(targetFor(15)).toMatchObject({ target: { clicks: 3, fields: 0 }, pin: { clicks: 3, fields: 0 } });
    expect(targetFor(16)).toMatchObject({ target: { clicks: 1, fields: 0 }, pin: { clicks: 1, fields: 0 } });
    expect(targetFor(17)).toMatchObject({ target: { clicks: 2, fields: 0 }, pin: { clicks: 2, fields: 0 } });
    expect(targetFor(20)).toMatchObject({ target: { clicks: null, fields: null }, pin: { clicks: 5, fields: 1 } });
  });

  test("a job with no stated count says so with null and in words, and is never read as nought", () => {
    expect(targetFor(12).target).toMatchObject({ clicks: null, fields: 1 });
    expect(targetFor(20).target).toMatchObject({ clicks: null, fields: null });
    expect(targetFor(20).reading).toMatch(/No numbers are stated/u);
    expect(targetFor(21)).toMatchObject({ target: { clicks: null, fields: null }, pin: null, reading: expect.stringMatching(/^No numbers are stated\./u) });
  });

  test("a targets file that is missing a job, repeats one or miscounts is refused, with what is wrong", () => {
    expect(() => parseTargets(fileOfTargets((jobs) => jobs.filter((entry) => entry["n"] !== 9)))).toThrow("Job 9 is missing");
    expect(() => parseTargets(fileOfTargets((jobs) => [...jobs, { ...jobs[0] }]))).toThrow("Job 1 is in the targets file twice");
    expect(() => parseTargets(fileOfTargets((jobs) => jobs.map((entry) => (entry["n"] === 4
      ? { ...entry, target: { clicks: -1, fields: 0, words: "3" } } : entry))))).toThrow("Job 4's clicks must be a whole number");
    expect(() => parseTargets(fileOfTargets((jobs) => jobs.map((entry) => (entry["n"] === 4
      ? { ...entry, target: { clicks: 3, fields: 0, words: " " } } : entry))))).toThrow("Job 4 has no stated target");
    expect(() => parseTargets(fileOfTargets((jobs) => jobs.map((entry) => (entry["n"] === 4
      ? { ...entry, reading: "" } : entry))))).toThrow("Job 4 does not say how its target was read");
    expect(() => parseTargets(fileOfTargets((jobs) => jobs.map((entry) => (entry["n"] === 3
      ? { ...entry, pin: { clicks: 4, fields: 1, path: "a longer way" } } : entry))))).toThrow("Job 3's pin is over its own target");
    expect(() => parseTargets({ jobs: "twenty" })).toThrow("must hold a list named jobs");
  });
});

test.describe("judging a count against its target", () => {
  test("a count at the target passes, and one click or one typed field over it fails", () => {
    expect(judgeHands({ clicks: 3, fields: 1, left: [] }, job())).toEqual({ status: "pass", reasons: [] });
    expect(judgeHands({ clicks: 4, fields: 1, left: [] }, job())).toEqual({ status: "fail", reasons: ["4 clicks, and the target is 3"] });
    expect(judgeHands({ clicks: 3, fields: 2, left: [] }, job())).toEqual({ status: "fail", reasons: ["2 typed fields, and the target is 1"] });
  });

  test("leaving the product fails whatever the count", () => {
    const verdict = judgeHands({ clicks: 0, fields: 0, left: ["opened mailto:guest@example.test"] }, job());
    expect(verdict.status).toBe("fail");
    expect(verdict.reasons).toEqual(["the job left the product: opened mailto:guest@example.test"]);
  });

  test("a count the target does not state is not judged", () => {
    const unstated = job({ target: { clicks: null, fields: 1, words: "1 edit" } });
    expect(judgeHands({ clicks: 40, fields: 1, left: [] }, unstated).status).toBe("pass");
    expect(judgeHands({ clicks: 40, fields: 2, left: [] }, unstated).status).toBe("fail");
  });

  test("a pinned path that grows by one click fails while still inside its target, and so does one that shrinks", () => {
    const pinned = job({ pin: { clicks: 1, fields: 1, path: "Find" } });
    expect(judgeHands({ clicks: 1, fields: 1, left: [] }, pinned).status).toBe("pass");
    expect(judgeHands({ clicks: 2, fields: 1, left: [] }, pinned)).toEqual({
      status: "fail", reasons: ["this path (Find) is pinned at 1 + 1 and measured 2 + 1"],
    });
    expect(judgeHands({ clicks: 1, fields: 0, left: [] }, pinned).status).toBe("fail");
  });
});

test.describe("a complete run", () => {
  test("is one case in each journey file, run once and passed", () => {
    const whole = report(FILES.map(passed));
    expect(completenessProblems({ files: FILES, cases: casesOf(whole), errors: runErrors(whole), pinned: PINNED })).toEqual([]);
  });

  const incomplete: readonly (readonly [string, unknown, RegExp])[] = [
    ["a skipped case", report(passedBut([J17, "skipped", ["skipped"], ["skip"]])), /its case is marked skip/u],
    ["a case marked fixme", report(passedBut([J17, "skipped", ["skipped"], ["fixme"]])), /its case is marked fixme/u],
    ["a case that passed on its second try", report(passedBut([J17, "flaky", ["failed", "passed"], []])), /tried 2 times; a journey runs once/u],
    ["a failed case", report(passedBut([J17, "unexpected", ["failed"], []])), /its case did not pass \(unexpected: failed\)/u],
    ["a case expected to fail", report(passedBut([J17, "expected", ["failed"], ["fail"]])), /its case is marked fail/u],
    ["a journey whose case never ran, as when another case is focused", report([J2, J3, J5, J16, J20].map(passed)), /job-17-record-a-room-observation\.journey\.ts: 0 cases in the run/u],
    ["two cases in one journey file", report([...FILES.map(passed), passed(J17)]), /2 cases in the run; a journey file holds exactly one/u],
    ["a case from a file that is no journey", report([...FILES.map(passed), passed("helper.journey.ts")]), /helper\.journey\.ts: a case in the run that belongs to no journey file/u],
    ["an error outside any case", report(FILES.map(passed), [{ message: "focused item found" }]), /1 error\(s\) outside any case/u],
  ];
  for (const [name, whole, problem] of incomplete) {
    test(`is not ${name}`, () => {
      const problems = completenessProblems({ files: FILES, cases: casesOf(whole), errors: runErrors(whole), pinned: PINNED });
      expect(problems.join("\n")).toMatch(problem);
    });
  }

  test("is not a run with no journey file, a misnamed one, or two journeys for one job", () => {
    expect(completenessProblems({ files: [], cases: [], errors: 0, pinned: [] })).toEqual(["no journey file was found"]);
    const misnamed = completenessProblems({ files: ["check-a-date.journey.ts"], cases: [], errors: 0, pinned: [] });
    expect(misnamed.join("\n")).toMatch(/a journey file is named job-NN-words\.journey\.ts/u);
    const twice = ["job-03-check-a-date.journey.ts", "job-03-check-a-date-again.journey.ts"];
    const whole = report(twice.map(passed));
    expect(completenessProblems({ files: twice, cases: casesOf(whole), errors: 0, pinned: [] }).join("\n")).toMatch(/job 3 already has a journey/u);
  });

  test("planted: is not a run in which a pinned job's journey file is gone", () => {
    const others = FILES.filter((file) => file !== J5);
    const whole = report(others.map(passed));
    expect(completenessProblems({ files: others, cases: casesOf(whole), errors: 0, pinned: PINNED }).join("\n"))
      .toMatch(/job 5 is pinned in the targets file, so its journey must run, and no journey file is named for it/u);
  });

  test("planted: is not a run with a journey in a folder inside the journeys folder", () => {
    const nested = [...FILES, "more/job-04-a-nested-journey.journey.ts"];
    const whole = report(FILES.map(passed));
    expect(completenessProblems({ files: nested, cases: casesOf(whole), errors: 0, pinned: PINNED }).join("\n"))
      .toMatch(/more\/job-04-a-nested-journey\.journey\.ts: a journey sits in the journeys folder itself/u);
  });

  test("planted: is not a run where a case from a nested file of the same name stands in for a journey", () => {
    const whole = report([...FILES.filter((file) => file !== J3).map(passed), passed(`more/${J3}`)]);
    const problems = completenessProblems({ files: FILES, cases: casesOf(whole), errors: 0, pinned: PINNED }).join("\n");
    expect(problems).toMatch(/^job-03-check-a-date\.journey\.ts: 0 cases in the run/mu);
    expect(problems).toMatch(/more\/job-03-check-a-date\.journey\.ts: a case in the run that belongs to no journey file/u);
  });

  test("something that is not Playwright's JSON report is refused, not read as an empty run", () => {
    expect(() => casesOf({ stats: {} })).toThrow("it has no suites");
  });
});

test.describe("words that set a case aside", () => {
  test("only, skip, fixme, fail and retries are found in a journey's source", () => {
    expect(setAsideWord("test.only(\"a job\", async () => {});")).toBe("only");
    expect(setAsideWord("test.skip(\"a job\", async () => {});")).toBe("skip");
    expect(setAsideWord("test.fixme();")).toBe("fixme");
    expect(setAsideWord("test.fail();")).toBe("fail");
    expect(setAsideWord("test.describe.configure({ retries: 2 });")).toBe("retries");
  });

  test("a journey that only says such a word in a comment, or not at all, sets nothing aside", () => {
    expect(setAsideWord("// never test.only here\n/* nor retries */\ntest(\"a job\", async () => {});")).toBeNull();
    expect(setAsideWord("test(\"a job that failed once\", async () => { await page.getByText(\"only\").click(); });")).toBeNull();
  });

  test("no journey file in this folder sets its case aside, and each is named for a job with a target", () => {
    const files = readdirSync(JOURNEYS).filter((name) => name.endsWith(".journey.ts"));
    for (const file of files) {
      const n = jobOfFile(file);
      expect(n, `${file} is named job-NN-words.journey.ts`).not.toBeNull();
      if (n !== null) expect(targetFor(n).n).toBe(n);
      expect(setAsideWord(readFileSync(join(JOURNEYS, file), "utf8")), file).toBeNull();
    }
  });
});

test.describe("the report", () => {
  const measured = (n: number, clicks: number, fields: number, left: readonly string[] = []): Row => {
    const target = targetFor(n);
    const hands = { clicks, fields, left };
    return measuredRow(target, hands, judgeHands(hands, target), RUN);
  };
  const cases = (whole: unknown): readonly CaseRun[] => casesOf(whole);
  /** Each journey's row at its pinned path, as a run that passed writes them. */
  const atTheirPins = (): Row[] => [measured(2, 2, 0), measured(3, 1, 1), measured(4, 3, 0), measured(5, 3, 0), measured(15, 3, 0), measured(16, 1, 0), measured(17, 2, 0), measured(20, 5, 1)];
  const butFor = (row: Row): Row[] => [...atTheirPins().filter((one) => one.n !== row.n), row];

  test("has one row for each of the twenty-one jobs: measured where a journey passed, not-built where none is written", () => {
    const rows = reportRows({ targets: targets(), files: FILES, cases: cases(report(FILES.map(passed))), measured: atTheirPins(), run: RUN });
    expect(rows).toHaveLength(JOB_COUNT);
    expect(rows.find((row) => row.n === 3)).toMatchObject({ status: "pass", clicks: 1, fields: 1, target: { clicks: 3, fields: 1 }, commit: RUN.commit, evidence: RUN.evidence });
    expect(rows.find((row) => row.n === 17)).toMatchObject({ status: "pass", clicks: 2, fields: 0 });
    expect(rows.filter((row) => row.status === "not-built").map((row) => row.n)).toEqual(
      Array.from({ length: JOB_COUNT }, (_unused, index) => index + 1).filter((n) => !PINNED.includes(n)));
    expect(rows.find((row) => row.n === 1)).toMatchObject({ clicks: null, fields: null });
  });

  test("planted: a pinned job whose journey file is gone is a fail, never not-built", () => {
    const others = FILES.filter((file) => file !== J5);
    const rows = reportRows({ targets: targets(), files: others, cases: cases(report(others.map(passed))), measured: atTheirPins().filter((row) => row.n !== 5), run: RUN });
    expect(rows.find((row) => row.n === 5)).toMatchObject({ status: "fail", clicks: null, reasons: ["its path is pinned in the targets file, and no journey file is written for it"] });
  });

  test("a journey over its target is a fail with what was measured", () => {
    const rows = reportRows({
      targets: targets(), files: FILES,
      cases: cases(report(passedBut([J3, "unexpected", ["failed"], []]))),
      measured: butFor(measured(3, 4, 1)), run: RUN,
    });
    expect(rows.find((row) => row.n === 3)).toMatchObject({ status: "fail", clicks: 4, fields: 1, reasons: expect.arrayContaining(["4 clicks, and the target is 3"]) as unknown });
  });

  test("a journey that stopped before its hands were judged is a fail, never not-built and never a pass", () => {
    const rows = reportRows({
      targets: targets(), files: FILES,
      cases: cases(report(passedBut([J3, "unexpected", ["timedOut"], []]))),
      measured: atTheirPins().filter((row) => row.n !== 3), run: RUN,
    });
    expect(rows.find((row) => row.n === 3)).toMatchObject({ status: "fail", clicks: null, reasons: ["its journey stopped before the job was finished"] });
  });

  test("a passing row is not kept when its case did not pass, and a case that passed without a row is a fail", () => {
    const failedCase = reportRows({
      targets: targets(), files: FILES,
      cases: cases(report(passedBut([J3, "unexpected", ["failed"], []]))),
      measured: atTheirPins(), run: RUN,
    });
    expect(failedCase.find((row) => row.n === 3)).toMatchObject({ status: "fail", clicks: 1, fields: 1 });
    const noRow = reportRows({ targets: targets(), files: FILES, cases: cases(report(FILES.map(passed))), measured: atTheirPins().filter((row) => row.n !== 3), run: RUN });
    expect(noRow.find((row) => row.n === 3)).toMatchObject({ status: "fail", reasons: ["its journey passed without measuring its hands"] });
  });

  test("a row cannot carry its own target: the report always prints the committed one", () => {
    const loosened: Row = { ...measured(3, 1, 1), target: { clicks: 99, fields: 99, words: "anything" } };
    const rows = reportRows({ targets: targets(), files: FILES, cases: cases(report(FILES.map(passed))), measured: butFor(loosened), run: RUN });
    expect(rows.find((row) => row.n === 3)?.target).toEqual(targetFor(3).target);
  });

  const thisRun = (measured: readonly unknown[]): readonly Row[] =>
    reportRows({ targets: targets(), files: FILES, cases: cases(report(FILES.map(passed))), measured, run: RUN });

  test("planted: a row another run wrote is not this run's measure", () => {
    const stale: Row = { ...measured(3, 1, 1), commit: "fedcba9876543210fedcba9876543210fedcba98", evidence: "an earlier run" };
    expect(thisRun(butFor(stale)).find((row) => row.n === 3)).toMatchObject({ status: "fail", reasons: ["its row was written by another run, not this one"] });
  });

  test("planted: a row that says pass is judged again against the committed pin, and fails off it", () => {
    const offItsPin: Row = { ...measured(3, 1, 1), clicks: 2 };
    expect(offItsPin.status).toBe("pass");
    expect(thisRun(butFor(offItsPin)).find((row) => row.n === 3)).toMatchObject({
      status: "fail", clicks: 2, reasons: [`this path (${targetFor(3).pin?.path ?? ""}) is pinned at 1 + 1 and measured 2 + 1`],
    });
  });

  test("planted: a row that says pass though the person left the product is a fail", () => {
    const left: Row = { ...measured(17, 2, 0), left: ["opened mailto:"] };
    expect(left.status).toBe("pass");
    expect(thisRun(butFor(left)).find((row) => row.n === 17)).toMatchObject({ status: "fail", reasons: ["the job left the product: opened mailto:"] });
  });

  test("planted: two rows for one job are refused, whichever comes first", () => {
    const rows = thisRun([...atTheirPins(), measured(3, 4, 1)]);
    expect(rows.find((row) => row.n === 3)).toMatchObject({ status: "fail", reasons: ["its journey wrote 2 rows; a run measures each job once"] });
  });

  test("planted: a row whose count is not a whole number of 0 or more is refused", () => {
    for (const odd of [{ clicks: -1 }, { clicks: 1.5 }, { fields: Number.NaN }, { left: [7] }]) {
      const row: unknown = { ...measured(3, 1, 1), ...odd };
      expect(thisRun([row, ...atTheirPins().filter((one) => one.n !== 3)]).find((one) => one.n === 3), JSON.stringify(odd))
        .toMatchObject({ status: "fail", reasons: ["its row does not hold a whole count of clicks and typed fields"] });
    }
  });

  test("prints each job's measured count against its target", () => {
    const rows = reportRows({ targets: targets(), files: FILES, cases: cases(report(FILES.map(passed))), measured: atTheirPins(), run: RUN });
    const lines = reportTable(rows).split("\n");
    expect(lines).toHaveLength(JOB_COUNT + 1);
    expect(lines[3]).toMatch(/^ 3 {2}Check a date across rooms\s+1 \+ 1\s+3 \+ 1\s+pass$/u);
    expect(lines[12]).toMatch(/^12 {2}Update final numbers everywhere\s+-\s+any \+ 1\s+not-built$/u);
  });
});

test.describe("the report tool, as the workflow runs it", () => {
  const TOOL = join(JOURNEYS, "..", "..", "scripts", "journeys-report.mjs");
  const CASE = "import { test } from \"@playwright/test\";\ntest(\"the job, as a person does it\", async () => {});\n";
  const measured = (n: number, clicks: number, fields: number): Row => {
    const target = targetFor(n);
    const hands = { clicks, fields, left: [] };
    return measuredRow(target, hands, judgeHands(hands, target), RUN);
  };
  const atTheirPins = (): Row[] => [measured(2, 2, 0), measured(3, 1, 1), measured(4, 3, 0), measured(5, 3, 0), measured(15, 3, 0), measured(16, 1, 0), measured(17, 2, 0), measured(20, 5, 1)];

  /** Runs the tool on a made-up run: its journey files, Playwright's report of it (or none) and the rows its journeys wrote. */
  function runTool(testInfo: TestInfo, run: { readonly sources?: Readonly<Record<string, string>>; readonly whole: unknown; readonly rows: readonly Row[] }): { readonly status: number | null; readonly said: string; readonly rows: readonly Row[] } {
    const journeys = testInfo.outputPath("journeys");
    const folder = testInfo.outputPath("journeys-report");
    mkdirSync(journeys, { recursive: true });
    mkdirSync(folder, { recursive: true });
    for (const [name, source] of Object.entries(run.sources ?? Object.fromEntries(FILES.map((file) => [file, CASE])))) {
      mkdirSync(dirname(join(journeys, name)), { recursive: true });
      writeFileSync(join(journeys, name), source);
    }
    if (run.whole !== null) writeFileSync(join(folder, "playwright.json"), JSON.stringify(run.whole));
    writeFileSync(join(folder, "journeys.json"), JSON.stringify(run.rows));
    const result = spawnSync(process.execPath, ["--experimental-strip-types", TOOL, "--journeys", journeys, "--report", folder], {
      encoding: "utf8",
      env: { ...process.env, JOURNEYS_COMMIT: RUN.commit, JOURNEYS_EVIDENCE: RUN.evidence, GITHUB_STEP_SUMMARY: "" },
    });
    return { status: result.status, said: `${result.stdout}${result.stderr}`, rows: JSON.parse(readFileSync(join(folder, "journeys.json"), "utf8")) as Row[] };
  }

  test("a complete run exits 0 and leaves twenty-one rows, each journey's count beside its target", () => {
    const done = runTool(test.info(), { whole: report(FILES.map(passed)), rows: atTheirPins() });
    expect(done.said).toContain("The run is complete: one case in each journey file, run once and passed.");
    expect(done.said).toMatch(/ 3 {2}Check a date across rooms\s+1 \+ 1\s+3 \+ 1\s+pass/u);
    expect(done.status).toBe(0);
    expect(done.rows).toHaveLength(JOB_COUNT);
    expect(done.rows.find((row) => row.n === 17)).toMatchObject({ status: "pass", clicks: 2, fields: 0, commit: RUN.commit, evidence: RUN.evidence });
    expect(done.rows.filter((row) => row.status === "not-built")).toHaveLength(JOB_COUNT - PINNED.length);
  });

  test("planted: a skipped journey fails the tool, and its job is a fail in the report", () => {
    const done = runTool(test.info(), {
      whole: report(passedBut([J17, "skipped", ["skipped"], ["skip"]])),
      rows: atTheirPins().filter((row) => row.n !== 17),
    });
    expect(done.status).toBe(1);
    expect(done.said).toContain("job-17-record-a-room-observation.journey.ts: its case is marked skip");
    expect(done.rows.find((row) => row.n === 17)).toMatchObject({ status: "fail" });
  });

  test("planted: a journey that passed only on a second try fails the tool", () => {
    const done = runTool(test.info(), {
      whole: report(passedBut([J17, "flaky", ["failed", "passed"], []])),
      rows: atTheirPins(),
    });
    expect(done.status).toBe(1);
    expect(done.said).toContain("its case was tried 2 times; a journey runs once");
  });

  test("planted: a focused case in a journey's source fails the tool though the report looks whole", () => {
    const done = runTool(test.info(), {
      sources: { ...Object.fromEntries(FILES.map((file) => [file, CASE])), [J3]: CASE.replace("test(", "test.only(") },
      whole: report(FILES.map(passed)),
      rows: atTheirPins(),
    });
    expect(done.status).toBe(1);
    expect(done.said).toContain("job-03-check-a-date.journey.ts: its source says \"only\"");
  });

  test("planted: a run that left no report of its cases fails the tool", () => {
    const done = runTool(test.info(), { whole: null, rows: atTheirPins() });
    expect(done.status).toBe(1);
    expect(done.said).toContain("the run left no report of its cases");
  });

  test("planted: a journey over its target fails the tool and prints what was measured", () => {
    const done = runTool(test.info(), {
      whole: report(passedBut([J3, "unexpected", ["failed"], []])),
      rows: [measured(3, 4, 1), ...atTheirPins().filter((row) => row.n !== 3)],
    });
    expect(done.status).toBe(1);
    expect(done.said).toMatch(/ 3 {2}Check a date across rooms\s+4 \+ 1\s+3 \+ 1\s+fail/u);
    expect(done.said).toContain("Job 3 (Check a date across rooms) fails: 4 clicks, and the target is 3");
  });

  test("planted: a pinned journey's file deleted fails the tool, and its job is a fail, not not-built", () => {
    const others = FILES.filter((file) => file !== J5);
    const done = runTool(test.info(), {
      sources: Object.fromEntries(others.map((file) => [file, CASE])),
      whole: report(others.map(passed)),
      rows: atTheirPins().filter((row) => row.n !== 5),
    });
    expect(done.status).toBe(1);
    expect(done.said).toContain("job 5 is pinned in the targets file, so its journey must run, and no journey file is named for it");
    expect(done.rows.find((row) => row.n === 5)).toMatchObject({ status: "fail" });
  });

  test("planted: an empty journey file in a folder inside the journeys folder fails the tool", () => {
    const done = runTool(test.info(), {
      sources: { ...Object.fromEntries(FILES.map((file) => [file, CASE])), "more/job-04-a-nested-journey.journey.ts": "" },
      whole: report(FILES.map(passed)),
      rows: atTheirPins(),
    });
    expect(done.status).toBe(1);
    expect(done.said).toContain("more/job-04-a-nested-journey.journey.ts: a journey sits in the journeys folder itself, not in a folder inside it");
  });
});
