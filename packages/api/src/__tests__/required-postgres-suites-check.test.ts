import { access, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  REQUIRED_POSTGRES_TEST_FILES,
  checkRequiredPostgresSuites,
  checkRequiredPostgresSuitesInShard,
  parseShard,
  requiredSuiteShortfalls,
  requiredSuitesInShard,
  runFromArguments,
  startedWithThisFile,
} from "../scripts/check-required-postgres-suites.js";
import { EVENT_ACCESS_POSTGRES_TEST_FILES } from "../scripts/run-event-access-postgres-tests.js";
import { PLATFORM_POSTGRES_TEST_FILES, POSTGRES_TEST_FILES_RUN_BY_HAND } from "../scripts/run-platform-postgres-tests.js";

const apiRoot = resolve(import.meta.dirname, "../..");
const required: readonly string[] = REQUIRED_POSTGRES_TEST_FILES;

type Status = "passed" | "failed" | "skipped" | "pending" | "todo";

/** One file's entry as Vitest's JSON reporter writes it: an absolute, forward-slash path. */
function fileResult(file: string, statuses: readonly Status[], message = "") {
  return {
    name: resolve(apiRoot, file).replaceAll("\\", "/"),
    status: statuses.includes("failed") || statuses.length === 0 ? "failed" : "passed",
    message,
    assertionResults: statuses.map((status, index) => ({
      status, title: `case ${String(index + 1)}`, fullName: `a suite case ${String(index + 1)}`,
    })),
  };
}

function report(results: readonly ReturnType<typeof fileResult>[]) {
  return { success: true, numTotalTests: results.length, testResults: results };
}

const kept = "src/__tests__/kept-postgres.test.ts";
const renamed = "src/__tests__/renamed-postgres.test.ts";
const broken = "src/__tests__/broken-postgres.test.ts";

describe("the PostgreSQL suites CI's API step must run", () => {
  it("names each suite once, as a test file that exists", async () => {
    expect(new Set(required).size).toBe(required.length);
    for (const file of required) {
      expect(file).toMatch(/^src\/__tests__\/[a-z0-9-]+\.test\.ts$/u);
      await expect(access(resolve(apiRoot, file))).resolves.toBeUndefined();
    }
  });

  it("leaves the platform and event-access suites to the gates that run them", () => {
    const gated = new Set<string>([...PLATFORM_POSTGRES_TEST_FILES, ...EVENT_ACCESS_POSTGRES_TEST_FILES]);
    expect(required.filter((file) => gated.has(file))).toEqual([]);
  });

  it("misses no suite that skips itself without its database", async () => {
    const folder = resolve(apiRoot, "src/__tests__");
    const suites = (await readdir(folder)).filter((name) => name.endsWith(".test.ts"));
    const skipping = (await Promise.all(suites.map(async (name) => {
      const source = await readFile(join(folder, name), "utf8");
      // By the variable itself, or through the spine's fixtures, which read it for a suite.
      return /VENVIEWER_[A-Z0-9_]+_TEST_DATABASE_URL|\bplatformTarget\(\)/u.test(source) && source.includes("skipIf(") ? [`src/__tests__/${name}`] : [];
    }))).flat();
    expect(skipping.length).toBeGreaterThan(required.length);
    // The integration suite has a gate of its own (run-integration-postgres-tests.ts).
    const run = new Set<string>([...required, ...PLATFORM_POSTGRES_TEST_FILES, ...EVENT_ACCESS_POSTGRES_TEST_FILES, "src/__tests__/integration.test.ts"]);
    const byHand = POSTGRES_TEST_FILES_RUN_BY_HAND.map((suite) => suite.file);
    expect(skipping.filter((file) => !run.has(file)).sort()).toEqual([...byHand].sort());
  });

  it("leaves a suite to be run by hand only while no later migration redefines what it tests", async () => {
    const folder = resolve(apiRoot, "drizzle");
    const migrations = await Promise.all((await readdir(folder)).filter((name) => name.endsWith(".sql"))
      .map(async (name) => ({ name, sql: await readFile(join(folder, name), "utf8") })));
    for (const { file, tests } of POSTGRES_TEST_FILES_RUN_BY_HAND) {
      const defines = new RegExp(`\\bCREATE\\s+(?:OR\\s+REPLACE\\s+)?FUNCTION\\s+(?:"?public"?\\.)?"?${tests.sqlFunction}"?\\s*\\(`, "iu");
      const defining = migrations.filter(({ sql }) => defines.test(sql)).map(({ name }) => name.replace(/^\d+/u, ""));
      expect(defining, `${file} must run in the gate again`).toEqual([`${tests.definedIn}.sql`]);
    }
  });

  it("keeps the /health/ready refusal and the push suites on the list", () => {
    expect(required).toEqual(expect.arrayContaining([
      "src/__tests__/health-readiness-postgres.test.ts",
      "src/__tests__/push-postgres.test.ts",
      "src/__tests__/conversation-reply-push-postgres.test.ts",
    ]));
  });
});

describe("requiredSuiteShortfalls", () => {
  it("passes a report in which every required suite ran, a failing test included", () => {
    expect(requiredSuiteShortfalls(report(required.map((file) => fileResult(file, ["passed", "passed"]))))).toEqual([]);
    // A failed test ran; the Vitest step's own exit code answers for it.
    expect(requiredSuiteShortfalls(report([fileResult(kept, ["passed", "failed"])]), apiRoot, [kept])).toEqual([]);
  });

  it("names a suite that skipped whole or in part, or left a test pending", () => {
    const whole = "src/__tests__/whole-postgres.test.ts";
    const part = "src/__tests__/part-postgres.test.ts";
    const pending = "src/__tests__/pending-postgres.test.ts";
    const shortfalls = requiredSuiteShortfalls(report([
      fileResult(whole, ["skipped", "skipped"]), fileResult(part, ["passed", "skipped"]),
      fileResult(pending, ["pending"]), fileResult(kept, ["passed"]),
    ]), apiRoot, [kept, whole, part, pending]);
    expect(shortfalls.map((shortfall) => shortfall.file)).toEqual([whole, part, pending]);
    expect(shortfalls[0]?.reason).toBe('did not run 2 of 2 tests (skipped), the first being "a suite case 1"');
    expect(shortfalls[1]?.reason).toBe('did not run 1 of 2 tests (skipped), the first being "a suite case 2"');
    expect(shortfalls[2]?.reason).toContain("(pending)");
  });

  it("lets a suite keep todos beside the tests it runs, and still names one whose tests skipped among todos", () => {
    // As one-event-pain-points-postgres reported in CI: 3 passed, 9 it.todo.
    const ledger = "src/__tests__/ledger-postgres.test.ts";
    const unprovisioned = "src/__tests__/unprovisioned-postgres.test.ts";
    const onlyTodos = "src/__tests__/only-todos-postgres.test.ts";
    expect(requiredSuiteShortfalls(report([fileResult(ledger, ["passed", "todo", "todo", "passed", "todo", "passed"])]),
      apiRoot, [ledger])).toEqual([]);
    // Without its database, describe.skipIf skips the real tests; the todos do not hide that.
    expect(requiredSuiteShortfalls(report([fileResult(unprovisioned, ["skipped", "todo", "skipped"])]), apiRoot,
      [unprovisioned])).toEqual([{ file: unprovisioned,
      reason: 'did not run 2 of 3 tests (skipped), the first being "a suite case 1"' }]);
    expect(requiredSuiteShortfalls(report([fileResult(onlyTodos, ["todo", "todo"])]), apiRoot, [onlyTodos]))
      .toEqual([{ file: onlyTodos, reason: "ran no tests: every test in it is a todo" }]);
  });

  it("names a suite missing from the report, and one whose file loaded no tests", () => {
    const guard = "Error: Readiness tests require the explicit disposable database venviewer_readiness_test on 127.0.0.1";
    expect(requiredSuiteShortfalls(report([fileResult(kept, ["passed"]), fileResult(broken, [], guard)]),
      apiRoot, [kept, renamed, broken])).toEqual([
      { file: renamed, reason: "is not in the report: renamed, deleted or left out of the run" },
      { file: broken, reason: `ran no tests: ${guard}` },
    ]);
  });

  it("refuses anything that is not a Vitest JSON report", () => {
    for (const notAReport of [null, "report", {}, { testResults: "none" }, { testResults: [{ name: "", assertionResults: [] }] },
      { testResults: [{ name: "x.test.ts", assertionResults: [{ title: "no status" }] }] }]) {
      expect(requiredSuiteShortfalls(notAReport, apiRoot, [kept])).toEqual([{ file: "(report)", reason: "is not a Vitest JSON report" }]);
    }
  });
});

describe("checkRequiredPostgresSuites", () => {
  let directory: string | undefined;
  afterEach(async () => {
    vi.restoreAllMocks();
    if (directory !== undefined) await rm(directory, { recursive: true, force: true });
    directory = undefined;
  });

  it("answers 0 for a full report, and 1 for a skip or a report that is missing", async () => {
    const stdout = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    directory = await mkdtemp(join(tmpdir(), "required-postgres-suites-"));
    const full = join(directory, "full.json");
    const skipped = join(directory, "skipped.json");
    await writeFile(full, JSON.stringify(report(required.map((file) => fileResult(file, ["passed"])))));
    await writeFile(skipped, JSON.stringify(report(required.map((file) => fileResult(file,
      file.endsWith("health-readiness-postgres.test.ts") ? ["skipped", "skipped"] : ["passed"])))));

    expect(await checkRequiredPostgresSuites(full)).toBe(0);
    expect(stdout).toHaveBeenCalledWith(`All ${String(required.length)} required PostgreSQL suites ran every test.\n`);

    expect(await checkRequiredPostgresSuites(skipped)).toBe(1);
    expect(stderr).toHaveBeenCalledWith(
      '  src/__tests__/health-readiness-postgres.test.ts did not run 2 of 2 tests (skipped), the first being "a suite case 1"\n');

    expect(await checkRequiredPostgresSuites(join(directory, "absent.json"))).toBe(1);
    expect(stderr.mock.calls.some(([text]) => String(text).startsWith(`No readable Vitest JSON report at ${join(directory ?? "", "absent.json")}`))).toBe(true);
  });
});

describe("requiredSuitesInShard", () => {
  const elsewhere = "src/__tests__/elsewhere-postgres.test.ts";

  it("counts the required suites in its own report, and leaves the rest to their own shards", () => {
    // `elsewhere` is required but another shard runs it: it is neither counted here nor a shortfall.
    expect(requiredSuitesInShard(report([fileResult(kept, ["passed", "failed"]), fileResult("src/__tests__/unit.test.ts", ["skipped"])]),
      apiRoot, [kept, elsewhere])).toEqual({ ranInFull: [kept], shortfalls: [] });
    expect(requiredSuitesInShard(report([]), apiRoot, [kept, elsewhere])).toEqual({ ranInFull: [], shortfalls: [] });
  });

  it("names a suite in its report that skipped, kept only todos or loaded no tests", () => {
    const skipped = "src/__tests__/skipped-postgres.test.ts";
    const onlyTodos = "src/__tests__/only-todos-postgres.test.ts";
    const found = requiredSuitesInShard(report([
      fileResult(kept, ["passed"]), fileResult(skipped, ["passed", "skipped"]),
      fileResult(onlyTodos, ["todo"]), fileResult(broken, [], "Error: no database"),
    ]), apiRoot, [kept, skipped, onlyTodos, broken, elsewhere]);
    expect(found.ranInFull).toEqual([kept]);
    expect(found.shortfalls).toEqual([
      { file: skipped, reason: 'did not run 1 of 2 tests (skipped), the first being "a suite case 2"' },
      { file: onlyTodos, reason: "ran no tests: every test in it is a todo" },
      { file: broken, reason: "ran no tests: Error: no database" },
    ]);
  });

  it("agrees with the whole-run check on every suite that is in the report", () => {
    const results = required.map((file, index) => fileResult(file, index % 7 === 0 ? ["passed", "skipped"] : ["passed"]));
    const whole = requiredSuiteShortfalls(report(results));
    const shard = requiredSuitesInShard(report(results));
    expect(shard.shortfalls).toEqual(whole);
    expect([...shard.ranInFull, ...shard.shortfalls.map((shortfall) => shortfall.file)].sort()).toEqual([...required].sort());
  });

  it("refuses anything that is not a Vitest JSON report", () => {
    for (const notAReport of [null, "report", {}, { testResults: "none" }]) {
      expect(requiredSuitesInShard(notAReport, apiRoot, [kept]))
        .toEqual({ ranInFull: [], shortfalls: [{ file: "(report)", reason: "is not a Vitest JSON report" }] });
    }
  });
});

describe("parseShard", () => {
  it("reads an index and a count as Vitest's --shard writes them", () => {
    expect(parseShard("1/4")).toEqual({ index: 1, count: 4 });
    expect(parseShard("4/4")).toEqual({ index: 4, count: 4 });
    expect(parseShard("12/16")).toEqual({ index: 12, count: 16 });
  });

  it("refuses an index outside its count and anything that is not two whole numbers", () => {
    for (const text of ["", "0/4", "5/4", "1/0", "1", "1/", "/4", "1/4/2", "01/4", "1/04", " 1/4", "1/4 ", "a/4", "1.5/4", "-1/4", "1-4"]) {
      expect(parseShard(text), text).toBeNull();
    }
  });
});

describe("checkRequiredPostgresSuitesInShard", () => {
  let directory: string | undefined;
  afterEach(async () => {
    vi.restoreAllMocks();
    if (directory !== undefined) await rm(directory, { recursive: true, force: true });
    directory = undefined;
  });

  const run = { GITHUB_RUN_ID: "48903715857", GITHUB_RUN_ATTEMPT: "2", GITHUB_SHA: "a".repeat(40) };

  it("writes a receipt for the union check and answers 0 when its own required suites ran", async () => {
    const stdout = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    directory = await mkdtemp(join(tmpdir(), "required-postgres-shard-"));
    const reportPath = join(directory, "report.json");
    const receiptPath = join(directory, "required-suites.json");
    const mine = required.filter((_, index) => index % 4 === 1);
    await writeFile(reportPath, JSON.stringify(report([...mine.map((file) => fileResult(file, ["passed"])),
      fileResult("src/__tests__/unit.test.ts", ["passed"])])));

    expect(await checkRequiredPostgresSuitesInShard(reportPath, { index: 2, count: 4 }, receiptPath, run)).toBe(0);
    expect(JSON.parse(await readFile(receiptPath, "utf8"))).toEqual({
      schemaVersion: 1, shard: { index: 2, count: 4 }, runId: "48903715857", runAttempt: "2", commitSha: "a".repeat(40),
      required: [...required], ranInFull: mine, shortfalls: [],
    });
    expect(stdout).toHaveBeenCalledWith(`Shard 2 of 4: ${String(mine.length)} of the ${String(required.length)} required PostgreSQL `
      + "suites are in this shard's report, and each ran every test.\n");
  });

  it("answers 1 and still writes the receipt when a required suite in its report skipped", async () => {
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    directory = await mkdtemp(join(tmpdir(), "required-postgres-shard-"));
    const reportPath = join(directory, "report.json");
    const receiptPath = join(directory, "required-suites.json");
    const readiness = "src/__tests__/health-readiness-postgres.test.ts";
    await writeFile(reportPath, JSON.stringify(report([fileResult(readiness, ["skipped", "skipped"])])));

    expect(await checkRequiredPostgresSuitesInShard(reportPath, { index: 1, count: 4 }, receiptPath, {})).toBe(1);
    const receipt: unknown = JSON.parse(await readFile(receiptPath, "utf8"));
    expect(receipt).toMatchObject({ runId: null, runAttempt: null, commitSha: null, ranInFull: [],
      shortfalls: [{ file: readiness, reason: 'did not run 2 of 2 tests (skipped), the first being "a suite case 1"' }] });
    expect(stderr).toHaveBeenCalledWith("1 required PostgreSQL suite(s) did not run in full:\n");
  });

  it("answers 1 and writes no receipt when there is no report to read", async () => {
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    directory = await mkdtemp(join(tmpdir(), "required-postgres-shard-"));
    const receiptPath = join(directory, "required-suites.json");
    expect(await checkRequiredPostgresSuitesInShard(join(directory, "absent.json"), { index: 1, count: 4 }, receiptPath, run)).toBe(1);
    await expect(access(receiptPath)).rejects.toThrow();
  });
});

describe("runFromArguments", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("answers 2 for a command line that is neither form, and reads no file for it", async () => {
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    for (const argv of [[], ["--shard", "1/4", "report.json"], ["--shard", "5/4", "--receipt", "r.json", "report.json"],
      ["--shard", "1/4", "--receipt", "r.json"], ["--receipt", "r.json", "--shard", "1/4", "report.json"],
      ["--shard", "1/4", "--receipt", "r.json", "report.json", "extra"], ["--shard", "1/4", "--receipt", "r.json", "--report"],
      ["--report"], ["a.json", "b.json"]]) {
      expect(await runFromArguments(argv), argv.join(" ")).toBe(2);
    }
    expect(stderr.mock.calls.every(([text]) => String(text).startsWith("Usage: "))).toBe(true);
  });
});

describe("startedWithThisFile", () => {
  let directory: string | undefined;
  afterEach(async () => {
    if (directory !== undefined) await rm(directory, { recursive: true, force: true });
    directory = undefined;
  });

  it("knows its own file by the path it was started with, and by the real path behind a linked folder", async () => {
    directory = await mkdtemp(join(tmpdir(), "required-postgres-entry-"));
    const real = join(directory, "real");
    await mkdir(real);
    const script = join(real, "check.ts");
    await writeFile(script, "");
    // A junction needs no privilege on Windows; elsewhere the type is ignored and this is a symlink.
    const linked = join(directory, "linked");
    await symlink(real, linked, "junction");
    const moduleUrl = pathToFileURL(script).href;

    expect(startedWithThisFile(script, moduleUrl)).toBe(true);
    // Node gives the module its real path and leaves the argument as it was typed.
    expect(startedWithThisFile(join(linked, "check.ts"), moduleUrl)).toBe(true);
  });

  it("is not fooled by another file, a missing file or no file at all", async () => {
    directory = await mkdtemp(join(tmpdir(), "required-postgres-entry-"));
    const script = join(directory, "check.ts");
    const other = join(directory, "other.ts");
    await writeFile(script, "");
    await writeFile(other, "");
    const moduleUrl = pathToFileURL(script).href;

    expect(startedWithThisFile(other, moduleUrl)).toBe(false);
    expect(startedWithThisFile(join(directory, "absent.ts"), moduleUrl)).toBe(false);
    expect(startedWithThisFile(undefined, moduleUrl)).toBe(false);
  });
});
