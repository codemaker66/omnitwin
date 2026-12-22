// ---------------------------------------------------------------------------
// The journeys' measure as plain rules: what a target is, how a count is
// judged against it, what a complete run is, and the row the report holds for
// each job. Nothing here touches a browser, a file or the network, so the
// journeys, the report tool (scripts/journeys-report.mjs) and the instrument
// checks all read the same rules. The report tool loads this file as it is
// written, so it holds only syntax that disappears when the types are taken
// away, and it imports nothing.
// ---------------------------------------------------------------------------

/** What a job may cost: a null number means the stated target gives no count for it. */
export interface Target {
  readonly clicks: number | null;
  readonly fields: number | null;
  /** The target as it was stated, before it was read into numbers. */
  readonly words: string;
}

/** The exact count of the path a journey walks, held even while the path is inside its target. */
export interface Pin {
  readonly clicks: number;
  readonly fields: number;
  readonly path: string;
}

export interface JobTarget {
  readonly n: number;
  readonly job: string;
  readonly target: Target;
  /** How the stated words became numbers, and what else the journey asserts. */
  readonly reading: string;
  readonly pin: Pin | null;
}

/** What a person's hands did: clicks, the distinct fields typed into, and each attempt to leave the product. */
export interface Hands {
  readonly clicks: number;
  readonly fields: number;
  readonly left: readonly string[];
}

export interface Verdict {
  readonly status: "pass" | "fail";
  /** Why it failed, one line each; empty on a pass. */
  readonly reasons: readonly string[];
}

/** One job in the report, in the shape the scoreboard reads. */
export interface Row {
  readonly n: number;
  readonly job: string;
  readonly target: Target;
  readonly status: "pass" | "fail" | "not-built";
  readonly clicks: number | null;
  readonly fields: number | null;
  readonly left: readonly string[];
  readonly reasons: readonly string[];
  /** The run that measured it. */
  readonly evidence: string;
  /** The commit that run was of. */
  readonly commit: string;
}

/** The everyday office jobs, numbered 1 to this. */
export const JOB_COUNT = 20;

/** A journey's file: `job-NN-some-words.journey.ts`, where NN is its job's number. */
export const JOURNEY_FILE = /^job-(\d{2})-[a-z0-9]+(?:-[a-z0-9]+)*\.journey\.ts$/u;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function countOrNull(value: unknown, what: string): number | null {
  if (value === null) return null;
  if (isCount(value)) return value;
  throw new Error(`${what} must be a whole number of 0 or more, or null where no count is stated`);
}

/**
 * The targets file, checked: every job from 1 to 20 once, each with its stated
 * words, its reading and a count or null for clicks and for fields. A pin sits
 * inside its target. Anything else throws and says what is wrong, so a journey
 * can never be scored against a target that was misread.
 */
export function parseTargets(input: unknown): readonly JobTarget[] {
  if (!isRecord(input) || !Array.isArray(input["jobs"])) throw new Error("The targets file must hold a list named jobs");
  const jobs: JobTarget[] = [];
  const seen = new Set<number>();
  for (const entry of input["jobs"] as readonly unknown[]) {
    if (!isRecord(entry)) throw new Error("Every job in the targets file must be an object");
    const n = entry["n"];
    if (!isCount(n) || n < 1 || n > JOB_COUNT) throw new Error(`A job's number must be from 1 to ${String(JOB_COUNT)}`);
    const name = `Job ${String(n)}`;
    if (seen.has(n)) throw new Error(`${name} is in the targets file twice`);
    seen.add(n);
    const job = entry["job"];
    const reading = entry["reading"];
    const target = entry["target"];
    if (!isText(job)) throw new Error(`${name} has no name`);
    if (!isText(reading)) throw new Error(`${name} does not say how its target was read`);
    if (!isRecord(target) || !isText(target["words"])) throw new Error(`${name} has no stated target`);
    const clicks = countOrNull(target["clicks"], `${name}'s clicks`);
    const fields = countOrNull(target["fields"], `${name}'s fields`);
    const rawPin = entry["pin"];
    let pin: Pin | null = null;
    if (rawPin !== undefined) {
      if (!isRecord(rawPin) || !isCount(rawPin["clicks"]) || !isCount(rawPin["fields"]) || !isText(rawPin["path"])) {
        throw new Error(`${name}'s pin must name its path and count its clicks and fields`);
      }
      pin = { clicks: rawPin["clicks"], fields: rawPin["fields"], path: rawPin["path"] };
      if ((clicks !== null && pin.clicks > clicks) || (fields !== null && pin.fields > fields)) {
        throw new Error(`${name}'s pin is over its own target`);
      }
    }
    jobs.push({ n, job, target: { clicks, fields, words: target["words"] }, reading, pin });
  }
  for (let n = 1; n <= JOB_COUNT; n += 1) {
    if (!seen.has(n)) throw new Error(`Job ${String(n)} is missing from the targets file`);
  }
  return jobs.sort((a, b) => a.n - b.n);
}

/** The one job with this number, or an error: a journey for a job with no target cannot be scored. */
export function jobTarget(jobs: readonly JobTarget[], n: number): JobTarget {
  const found = jobs.find((job) => job.n === n);
  if (found === undefined) throw new Error(`No target is written for job ${String(n)}`);
  return found;
}

/** "3 + 1", or "any" where no count is stated. */
export function countsSaid(clicks: number | null, fields: number | null): string {
  return `${clicks === null ? "any" : String(clicks)} + ${fields === null ? "any" : String(fields)}`;
}

/**
 * A count judged against its job's target. It fails when the person had to
 * leave the product, when a stated count is exceeded, or when the pinned path
 * no longer costs exactly what it is pinned at.
 */
export function judgeHands(hands: Hands, job: JobTarget): Verdict {
  const reasons: string[] = [];
  if (hands.left.length > 0) reasons.push(`the job left the product: ${hands.left.join("; ")}`);
  const { clicks, fields } = job.target;
  if (clicks !== null && hands.clicks > clicks) {
    reasons.push(`${String(hands.clicks)} clicks, and the target is ${String(clicks)}`);
  }
  if (fields !== null && hands.fields > fields) {
    reasons.push(`${String(hands.fields)} typed fields, and the target is ${String(fields)}`);
  }
  if (job.pin !== null && (hands.clicks !== job.pin.clicks || hands.fields !== job.pin.fields)) {
    reasons.push(`this path (${job.pin.path}) is pinned at ${countsSaid(job.pin.clicks, job.pin.fields)} and measured ${countsSaid(hands.clicks, hands.fields)}`);
  }
  return { status: reasons.length === 0 ? "pass" : "fail", reasons };
}

/** Where a run's rows come from: the run and its commit. */
export interface RunIdentity {
  readonly evidence: string;
  readonly commit: string;
}

/** The row a journey writes for its job once its hands are judged. */
export function measuredRow(job: JobTarget, hands: Hands, verdict: Verdict, run: RunIdentity): Row {
  return {
    n: job.n, job: job.job, target: job.target, status: verdict.status,
    clicks: hands.clicks, fields: hands.fields, left: [...hands.left], reasons: [...verdict.reasons],
    evidence: run.evidence, commit: run.commit,
  };
}

/** One case of a run, as Playwright's JSON report gives it. */
export interface CaseRun {
  /** The file's path from the journeys folder, with forward slashes, as Playwright's report gives it. */
  readonly file: string;
  readonly title: string;
  /** Playwright's word for the case: expected, unexpected, flaky or skipped. */
  readonly outcome: string;
  /** Every attempt, in order. */
  readonly attempts: readonly { readonly status: string; readonly retry: number }[];
  /** skip, fixme, fail and the like. */
  readonly annotations: readonly string[];
}

/** A path with forward slashes, so a case is matched to its own file and never to another of the same name. */
function forwardSlashes(path: string): string {
  return path.replace(/\\/gu, "/");
}

/** Every case in Playwright's JSON report, whatever describe blocks hold it. */
export function casesOf(report: unknown): readonly CaseRun[] {
  if (!isRecord(report) || !Array.isArray(report["suites"])) throw new Error("This is not Playwright's JSON report: it has no suites");
  const cases: CaseRun[] = [];
  const walk = (suite: unknown): void => {
    if (!isRecord(suite)) return;
    const specs: readonly unknown[] = Array.isArray(suite["specs"]) ? suite["specs"] as readonly unknown[] : [];
    for (const spec of specs) {
      if (!isRecord(spec)) continue;
      const file = typeof spec["file"] === "string" ? spec["file"] : typeof suite["file"] === "string" ? suite["file"] : "";
      const title = typeof spec["title"] === "string" ? spec["title"] : "";
      const tests: readonly unknown[] = Array.isArray(spec["tests"]) ? spec["tests"] as readonly unknown[] : [];
      for (const test of tests) {
        if (!isRecord(test)) continue;
        const results: readonly unknown[] = Array.isArray(test["results"]) ? test["results"] as readonly unknown[] : [];
        const annotations: readonly unknown[] = Array.isArray(test["annotations"]) ? test["annotations"] as readonly unknown[] : [];
        cases.push({
          file: forwardSlashes(file),
          title,
          outcome: typeof test["status"] === "string" ? test["status"] : "",
          attempts: results.filter(isRecord).map((result) => ({
            status: typeof result["status"] === "string" ? result["status"] : "",
            retry: typeof result["retry"] === "number" ? result["retry"] : -1,
          })),
          annotations: annotations.filter(isRecord).map((annotation) => (typeof annotation["type"] === "string" ? annotation["type"] : "")),
        });
      }
    }
    const nested: readonly unknown[] = Array.isArray(suite["suites"]) ? suite["suites"] as readonly unknown[] : [];
    for (const inner of nested) walk(inner);
  };
  for (const suite of report["suites"] as readonly unknown[]) walk(suite);
  return cases;
}

/** How many errors Playwright's JSON report holds outside any case (a file that would not load, a focused case refused). */
export function runErrors(report: unknown): number {
  return isRecord(report) && Array.isArray(report["errors"]) ? report["errors"].length : 0;
}

/** The job a journey file is for, read from its name, or null when the name is not a journey's. */
export function jobOfFile(file: string): number | null {
  const match = JOURNEY_FILE.exec(file);
  return match === null ? null : Number(match[1]);
}

const SET_ASIDE = /\.(only|skip|fixme|fail)\b|\bretries\b/u;

/**
 * The word in a journey's source that sets a case aside or lets it try again
 * (only, skip, fixme, fail, retries), or null. A journey has one case that
 * runs once and passes; a focused case cannot be seen in a report, so the
 * source itself is read.
 */
export function setAsideWord(source: string): string | null {
  // Words inside a comment set nothing aside.
  const code = source.replace(/\/\*[\s\S]*?\*\//gu, "").replace(/^\s*\/\/.*$/gmu, "");
  const match = SET_ASIDE.exec(code);
  if (match === null) return null;
  return match[1] ?? "retries";
}

/**
 * Whether a run is complete: every journey file sits in the journeys folder
 * itself and has exactly one case, which ran once and passed, with nothing
 * skipped, set aside or retried; every job pinned in the targets file has its
 * journey; and no case came from anywhere else. `files` are every journey file
 * found under the journeys folder, folders inside it included, as paths from
 * it. Returns each thing that is wrong; none means complete.
 */
export function completenessProblems(input: {
  readonly files: readonly string[];
  readonly cases: readonly CaseRun[];
  readonly errors: number;
  /** The jobs whose path the targets file pins: each must have its journey. */
  readonly pinned: readonly number[];
}): readonly string[] {
  const problems: string[] = [];
  if (input.files.length === 0) problems.push("no journey file was found");
  if (input.errors > 0) problems.push(`the run reported ${String(input.errors)} error(s) outside any case`);
  const jobs = new Map<number, string>();
  for (const file of input.files) {
    if (file.includes("/")) {
      problems.push(`${file}: a journey sits in the journeys folder itself, not in a folder inside it`);
      continue;
    }
    const n = jobOfFile(file);
    if (n === null || n < 1 || n > JOB_COUNT) {
      problems.push(`${file}: a journey file is named job-NN-words.journey.ts, with its job's number from 01 to ${String(JOB_COUNT)}`);
      continue;
    }
    const other = jobs.get(n);
    if (other !== undefined) problems.push(`${file}: job ${String(n)} already has a journey, ${other}`);
    jobs.set(n, file);
    const own = input.cases.filter((one) => one.file === file);
    if (own.length !== 1) {
      problems.push(`${file}: ${String(own.length)} cases in the run; a journey file holds exactly one, and it must run`);
      continue;
    }
    const [only] = own;
    if (only === undefined) continue;
    const setAside = only.annotations.filter((type) => type === "skip" || type === "fixme" || type === "fail");
    if (setAside.length > 0) problems.push(`${file}: its case is marked ${setAside.join(" and ")}`);
    if (only.attempts.length !== 1 || only.attempts.some((attempt) => attempt.retry !== 0)) {
      problems.push(`${file}: its case was tried ${String(only.attempts.length)} times; a journey runs once`);
    }
    if (only.outcome !== "expected" || only.attempts.some((attempt) => attempt.status !== "passed")) {
      problems.push(`${file}: its case did not pass (${only.outcome === "" ? "no outcome" : only.outcome}: ${only.attempts.map((attempt) => attempt.status).join(", ")})`);
    }
  }
  for (const n of input.pinned) {
    if (!jobs.has(n)) problems.push(`job ${String(n)} is pinned in the targets file, so its journey must run, and no journey file is named for it`);
  }
  for (const stray of new Set(input.cases.map((one) => one.file).filter((file) => !input.files.includes(file)))) {
    problems.push(`${stray}: a case in the run that belongs to no journey file`);
  }
  return problems;
}

/** A measured row's hands, when it holds whole counts and a list of departures; otherwise null. */
function handsOfRow(row: Readonly<Record<string, unknown>>): Hands | null {
  const clicks = row["clicks"];
  const fields = row["fields"];
  const left = row["left"];
  if (!isCount(clicks) || !isCount(fields) || !Array.isArray(left)) return null;
  const departures = left as readonly unknown[];
  if (!departures.every((one) => typeof one === "string")) return null;
  return { clicks, fields, left: departures as readonly string[] };
}

/**
 * The report: one row for each of the twenty jobs. A job with no journey file
 * is "not-built", unless the targets file pins its path: a pinned job without
 * its journey is "fail". A job whose journey ran once and passed, and wrote
 * exactly one row in this run with whole counts that are inside the committed
 * target when judged again here, is "pass". Any other job with a journey is
 * "fail", with whatever was measured before it stopped. A row's own status,
 * reasons and target are never taken on trust.
 */
export function reportRows(input: {
  readonly targets: readonly JobTarget[];
  readonly files: readonly string[];
  readonly cases: readonly CaseRun[];
  /** The rows the journeys wrote, as read from the run's file: checked here, row by row. */
  readonly measured: readonly unknown[];
  readonly run: RunIdentity;
}): readonly Row[] {
  return input.targets.map((job): Row => {
    const file = input.files.find((name) => jobOfFile(name) === job.n);
    const blank = { n: job.n, job: job.job, target: job.target, clicks: null, fields: null, left: [], evidence: input.run.evidence, commit: input.run.commit };
    if (file === undefined) {
      if (job.pin !== null) return { ...blank, status: "fail", reasons: ["its path is pinned in the targets file, and no journey file is written for it"] };
      return { ...blank, status: "not-built", reasons: ["no journey is written for this job yet"] };
    }
    const own = input.cases.filter((one) => one.file === file);
    const passed = own.length === 1 && own.every((one) => one.outcome === "expected"
      && one.attempts.length === 1 && one.attempts.every((attempt) => attempt.status === "passed" && attempt.retry === 0));
    const rows = input.measured.filter((one): one is Record<string, unknown> => isRecord(one) && one["n"] === job.n);
    const [row] = rows;
    if (row === undefined) {
      return { ...blank, status: "fail", reasons: [passed ? "its journey passed without measuring its hands" : "its journey stopped before the job was finished"] };
    }
    if (rows.length > 1) return { ...blank, status: "fail", reasons: [`its journey wrote ${String(rows.length)} rows; a run measures each job once`] };
    if (row["commit"] !== input.run.commit || row["evidence"] !== input.run.evidence) {
      return { ...blank, status: "fail", reasons: ["its row was written by another run, not this one"] };
    }
    const hands = handsOfRow(row);
    if (hands === null) return { ...blank, status: "fail", reasons: ["its row does not hold a whole count of clicks and typed fields"] };
    // Judged again here, against the committed target and pin: the verdict the row carries is not read.
    const verdict = judgeHands(hands, job);
    const kept = { ...blank, clicks: hands.clicks, fields: hands.fields, left: [...hands.left] };
    if (passed && verdict.status === "pass") return { ...kept, status: "pass", reasons: [] };
    return { ...kept, status: "fail", reasons: verdict.reasons.length > 0 ? verdict.reasons : ["its journey did not pass"] };
  });
}

/** The report as a table for a job log: each job's measured count against its target. */
export function reportTable(rows: readonly Row[]): string {
  const lines = rows.map((row) => {
    const measured = row.clicks === null || row.fields === null ? "-" : countsSaid(row.clicks, row.fields);
    return [String(row.n).padStart(2), row.job.padEnd(40).slice(0, 40), measured.padEnd(9), countsSaid(row.target.clicks, row.target.fields).padEnd(9), row.status].join("  ");
  });
  return [` #  ${"Job".padEnd(40)}  ${"Measured".padEnd(9)}  ${"Target".padEnd(9)}  Status`, ...lines].join("\n");
}

/** The same table as Markdown, for a run's summary page. */
export function reportMarkdown(rows: readonly Row[]): string {
  const lines = rows.map((row) => {
    const measured = row.clicks === null || row.fields === null ? "" : countsSaid(row.clicks, row.fields);
    return `| ${String(row.n)} | ${row.job} | ${measured} | ${countsSaid(row.target.clicks, row.target.fields)} | ${row.status} |`;
  });
  return ["| # | Job | Measured (clicks + fields) | Target | Status |", "|---|---|---|---|---|", ...lines].join("\n");
}
