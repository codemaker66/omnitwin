#!/usr/bin/env node
// Turns each audit instrument's raw output into a short Markdown table for the
// GitHub run summary, plus a small JSON digest beside the raw files. It never
// changes a measurement and never fails a job: a missing or unreadable input is
// reported as such in the table.
//
//   node summarize.mjs dead-weight --dir <dir>
//   node summarize.mjs coverage    --label <leg> --input <coverage-final.json>... \
//                                  --vitest <vitest-report.json>... --out <digest.json> [--exit-file <file>]...
//   node summarize.mjs stryker     --label <leg> --dir <reports dir> --exit-file <file> [--log <stryker.log>]
//   node summarize.mjs bundle      --dist <packages/web/dist> --dir <bundle out dir>
//   node summarize.mjs migrations  --dir <dir> --journal <drizzle/meta/_journal.json>
//
// Node 22, no dependencies.

import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { availableParallelism, cpus, totalmem } from "node:os";
import { dirname, extname, join, relative, sep } from "node:path";
import { gzipSync } from "node:zlib";

const [command, ...rest] = process.argv.slice(2);
const args = parseArgs(rest);
const workspace = process.env.GITHUB_WORKSPACE ?? process.cwd();
const lines = [];

function parseArgs(list) {
  const parsed = {};
  for (let index = 0; index < list.length; index += 1) {
    const token = list[index];
    if (!token.startsWith("--")) throw new Error(`Unexpected argument: ${token}`);
    const key = token.slice(2);
    const value = list[index + 1];
    if (value === undefined || value.startsWith("--")) {
      parsed[key] = [...(parsed[key] ?? []), "true"];
    } else {
      parsed[key] = [...(parsed[key] ?? []), value];
      index += 1;
    }
  }
  return parsed;
}

const one = (key, fallback = undefined) => args[key]?.[0] ?? fallback;
const many = (key) => args[key] ?? [];
const emit = (text = "") => { lines.push(text); };

function flush() {
  emit();
  const cpu = cpus()[0]?.model ?? "unknown CPU";
  emit(`<sub>Runner: ${availableParallelism()} logical CPUs (${cpu}), ${(totalmem() / 2 ** 30).toFixed(1)} GiB memory.</sub>`);
  const text = `${lines.join("\n")}\n`;
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  process.stdout.write(text);
}

function readText(path) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

/** Parses a JSON file, or the last line of it that is JSON (tools that print
 *  a banner before their report). */
function readJson(path) {
  const text = readText(path);
  if (text === null) return { ok: false, reason: "missing" };
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    const candidates = text.split(/\r?\n/).filter((line) => line.trim().startsWith("{")).reverse();
    for (const line of candidates) {
      try {
        return { ok: true, value: JSON.parse(line) };
      } catch {
        // try the next candidate
      }
    }
    return { ok: false, reason: text.trim() === "" ? "empty" : "not JSON" };
  }
}

function readExit(path) {
  if (path === undefined) return null;
  const text = readText(path);
  if (text === null) return null;
  const value = Number.parseInt(text.trim(), 10);
  return Number.isInteger(value) ? value : null;
}

const exitLabel = (code) => (code === null ? "not recorded" : String(code));
const int = (value) => (typeof value === "number" && Number.isFinite(value) ? value.toLocaleString("en-GB") : "n/a");
const pct = (covered, total) => (total > 0 ? `${((covered / total) * 100).toFixed(1)}%` : "n/a");
const kib = (bytes) => (typeof bytes === "number" ? (bytes / 1024).toFixed(1) : "n/a");
const repoPath = (path) => {
  const relativePath = relative(workspace, path);
  return relativePath.startsWith("..") ? path : relativePath.split(sep).join("/");
};

function table(headers, rows) {
  emit(`| ${headers.join(" | ")} |`);
  emit(`| ${headers.map((_header, index) => (index === 0 ? "---" : "---:")).join(" | ")} |`);
  for (const row of rows) emit(`| ${row.map((cell) => String(cell).replace(/\|/g, "\\|")).join(" | ")} |`);
  emit();
}

function writeDigest(path, value) {
  if (path === undefined) return;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

// ---------------------------------------------------------------------------
// dead-weight: knip, dependency-cruiser, jscpd
// ---------------------------------------------------------------------------

function knipCounts(report) {
  const byType = {};
  const byArea = {};
  for (const entry of report.issues ?? []) {
    const parts = String(entry.file ?? "").split("/");
    const area = parts.length > 2 ? `${parts[0]}/${parts[1]}` : parts.length === 2 ? parts[0] : "(root)";
    for (const [key, value] of Object.entries(entry)) {
      if (key === "file" || key === "owners" || !Array.isArray(value)) continue;
      byType[key] = (byType[key] ?? 0) + value.length;
      byArea[area] = (byArea[area] ?? 0) + value.length;
    }
  }
  return { byType, byArea };
}

function cycleKey(violation) {
  const names = (violation.cycle ?? []).map((step) => (typeof step === "string" ? step : step?.name)).filter(Boolean);
  return names.length === 0 ? `${violation.from}->${violation.to}` : [...new Set(names)].sort().join("|");
}

function deadWeight(dir) {
  const digest = {};
  emit("## Dead weight");
  emit();

  emit("### knip (unused files, exports, types, dependencies; unlisted dependencies)");
  emit();
  const knip = {};
  for (const mode of ["default", "production"]) {
    const file = mode === "default" ? "knip.json" : "knip-production.json";
    const parsed = readJson(join(dir, file));
    knip[mode] = {
      exit: readExit(join(dir, file.replace(/\.json$/, ".exit"))),
      ok: parsed.ok,
      reason: parsed.ok ? null : parsed.reason,
      ...(parsed.ok ? knipCounts(parsed.value) : { byType: {}, byArea: {} }),
    };
  }
  digest.knip = knip;
  emit(`Exit codes: default ${exitLabel(knip.default.exit)}, production ${exitLabel(knip.production.exit)} (0 none found, 1 issues found, 2 knip could not run).`);
  for (const mode of ["default", "production"]) {
    if (!knip[mode].ok) emit(`The ${mode} report could not be read (${knip[mode].reason}).`);
  }
  emit();
  const types = [...new Set([...Object.keys(knip.default.byType), ...Object.keys(knip.production.byType)])].sort();
  table(["Issue type", "Default mode", "Production mode"], types.map((type) => [type, int(knip.default.byType[type] ?? 0), int(knip.production.byType[type] ?? 0)]));
  const areas = Object.entries(knip.default.byArea).sort((a, b) => b[1] - a[1]).slice(0, 15);
  if (areas.length > 0) {
    emit("Issues by area (default mode, top 15):");
    emit();
    table(["Area", "Issues"], areas.map(([area, count]) => [area, int(count)]));
  }

  emit("### dependency-cruiser (circular dependencies, tests excluded)");
  emit();
  const cruise = {};
  const rows = [];
  for (const pkg of ["types", "api", "web"]) {
    const parsed = readJson(join(dir, `depcruise-${pkg}.json`));
    const exit = readExit(join(dir, `depcruise-${pkg}.exit`));
    if (!parsed.ok) {
      cruise[pkg] = { exit, ok: false, reason: parsed.reason };
      rows.push([`packages/${pkg}/src`, "n/a", "n/a", "n/a", "n/a", "n/a", `report ${parsed.reason}`]);
      continue;
    }
    const summary = parsed.value.summary ?? {};
    const violations = summary.violations ?? [];
    const runtime = violations.filter((violation) => violation.rule?.name === "no-circular-at-runtime");
    const any = violations.filter((violation) => violation.rule?.name === "no-circular");
    const result = {
      exit,
      ok: true,
      modules: summary.totalCruised ?? null,
      dependencies: summary.totalDependenciesCruised ?? null,
      runtimeCycleEdges: runtime.length,
      runtimeCycles: new Set(runtime.map(cycleKey)).size,
      anyCycleEdges: any.length,
      anyCycles: new Set(any.map(cycleKey)).size,
    };
    cruise[pkg] = result;
    rows.push([`packages/${pkg}/src`, int(result.modules), int(result.runtimeCycles), int(result.runtimeCycleEdges), int(result.anyCycles), int(result.anyCycleEdges), exitLabel(exit)]);
  }
  digest.dependencyCruiser = cruise;
  table(["Sources", "Modules", "Runtime cycles", "Runtime cycle edges", "All cycles", "All cycle edges", "Exit"], rows);
  emit("Runtime cycles are made only of static value imports; all cycles also count type-only and dynamic imports. The exit code is the number of runtime-cycle edges (capped by the shell at 255).");
  emit();

  emit("### jscpd (duplicated code; tests, fixtures and generated files excluded)");
  emit();
  const jscpdReport = readJson(join(dir, "jscpd", "jscpd-report.json"));
  const jscpdExit = readExit(join(dir, "jscpd.exit"));
  if (!jscpdReport.ok) {
    emit(`The jscpd report could not be read (${jscpdReport.reason}); exit ${exitLabel(jscpdExit)}.`);
    emit();
    digest.jscpd = { exit: jscpdExit, ok: false };
  } else {
    const statistics = jscpdReport.value.statistics ?? {};
    const formatRows = Object.entries(statistics.formats ?? {}).map(([format, data]) => {
      const total = data?.total ?? {};
      return [format, int(total.sources), int(total.lines), int(total.clones), int(total.duplicatedLines), typeof total.percentage === "number" ? `${total.percentage.toFixed(2)}%` : "n/a"];
    });
    const total = statistics.total ?? {};
    formatRows.push(["**total**", int(total.sources), int(total.lines), int(total.clones), int(total.duplicatedLines), typeof total.percentage === "number" ? `${total.percentage.toFixed(2)}%` : "n/a"]);
    table(["Format", "Files", "Lines", "Clones", "Duplicated lines", "Duplicated"], formatRows);
    const largest = [...(jscpdReport.value.duplicates ?? [])].sort((a, b) => (b.lines ?? 0) - (a.lines ?? 0)).slice(0, 10);
    if (largest.length > 0) {
      emit("Largest clones:");
      emit();
      table(["Lines", "First", "Second"], largest.map((clone) => [
        int(clone.lines),
        `${clone.firstFile?.name ?? "?"}:${clone.firstFile?.start ?? "?"}`,
        `${clone.secondFile?.name ?? "?"}:${clone.secondFile?.start ?? "?"}`,
      ]));
    }
    digest.jscpd = { exit: jscpdExit, ok: true, total };
  }
  writeDigest(join(dir, "summary.json"), digest);
}

// ---------------------------------------------------------------------------
// coverage: merge Istanbul maps, compute totals, list what did not run
// ---------------------------------------------------------------------------

function sumCounts(target, source) {
  for (const [id, count] of Object.entries(source)) {
    if (Array.isArray(count)) {
      const existing = Array.isArray(target[id]) ? target[id] : count.map(() => 0);
      target[id] = count.map((value, index) => (existing[index] ?? 0) + value);
    } else {
      target[id] = (target[id] ?? 0) + count;
    }
  }
}

function mergeCoverage(paths) {
  const merged = {};
  const warnings = [];
  for (const path of paths) {
    const parsed = readJson(path);
    if (!parsed.ok) {
      warnings.push(`${repoPath(path)}: ${parsed.reason}`);
      continue;
    }
    for (const [file, data] of Object.entries(parsed.value)) {
      const existing = merged[file];
      if (existing === undefined) {
        merged[file] = structuredClone(data);
        continue;
      }
      if (Object.keys(existing.statementMap).length !== Object.keys(data.statementMap).length) {
        warnings.push(`${repoPath(file)}: statement maps differ between runs; counts were added key by key`);
      }
      Object.assign(existing.statementMap, data.statementMap);
      Object.assign(existing.fnMap, data.fnMap);
      Object.assign(existing.branchMap, data.branchMap);
      sumCounts(existing.s, data.s);
      sumCounts(existing.f, data.f);
      sumCounts(existing.b, data.b);
    }
  }
  return { merged, warnings };
}

function fileTotals(data) {
  const statements = Object.values(data.s);
  const functions = Object.values(data.f);
  const branches = Object.values(data.b).flat();
  const lineHits = new Map();
  for (const [id, location] of Object.entries(data.statementMap)) {
    const line = location?.start?.line;
    if (line === undefined) continue;
    const count = data.s[id] ?? 0;
    lineHits.set(line, Math.max(lineHits.get(line) ?? 0, count));
  }
  const covered = (values) => values.filter((value) => value > 0).length;
  return {
    statements: { total: statements.length, covered: covered(statements) },
    branches: { total: branches.length, covered: covered(branches) },
    functions: { total: functions.length, covered: covered(functions) },
    lines: { total: lineHits.size, covered: covered([...lineHits.values()]) },
  };
}

function addTotals(target, source) {
  for (const metric of ["statements", "branches", "functions", "lines"]) {
    target[metric].total += source[metric].total;
    target[metric].covered += source[metric].covered;
  }
}

const emptyTotals = () => ({
  statements: { total: 0, covered: 0 },
  branches: { total: 0, covered: 0 },
  functions: { total: 0, covered: 0 },
  lines: { total: 0, covered: 0 },
});

function vitestDigest(path) {
  const parsed = readJson(path);
  if (!parsed.ok) return { path: repoPath(path), ok: false, reason: parsed.reason };
  const report = parsed.value;
  const notRun = [];
  const failed = [];
  for (const result of report.testResults ?? []) {
    const statuses = (result.assertionResults ?? []).map((assertion) => assertion.status);
    const allSkipped = statuses.length === 0
      ? result.status !== "passed" && result.status !== "failed"
      : statuses.every((status) => status === "pending" || status === "skipped" || status === "todo" || status === "disabled");
    if (result.status === "failed" || statuses.includes("failed")) failed.push(repoPath(result.name));
    else if (allSkipped) notRun.push(repoPath(result.name));
  }
  return {
    path: repoPath(path),
    ok: true,
    files: (report.testResults ?? []).length,
    tests: report.numTotalTests ?? null,
    passed: report.numPassedTests ?? null,
    failed: report.numFailedTests ?? null,
    skipped: (report.numPendingTests ?? 0) + (report.numTodoTests ?? 0),
    filesNotRun: notRun.sort(),
    filesFailed: failed.sort(),
  };
}

function coverage(label, inputs, vitestReports, out, exitFiles) {
  emit(`## Coverage: ${label}`);
  emit();
  const exits = exitFiles.map((file) => `${file.split("/").pop()}: ${exitLabel(readExit(file))}`);
  if (exits.length > 0) emit(`Exit codes: ${exits.join(", ")} (coverage is reported even when a test fails).`);
  emit();
  const { merged, warnings } = mergeCoverage(inputs);
  const totals = emptyTotals();
  const byDirectory = new Map();
  for (const [file, data] of Object.entries(merged)) {
    const totalsForFile = fileTotals(data);
    addTotals(totals, totalsForFile);
    const path = repoPath(file);
    const match = /^(packages\/[^/]+\/src)\/([^/]+)\//.exec(path);
    const directory = match ? `${match[1]}/${match[2]}` : path.split("/").slice(0, 3).join("/");
    if (!byDirectory.has(directory)) byDirectory.set(directory, { files: 0, ...emptyTotals() });
    const entry = byDirectory.get(directory);
    entry.files += 1;
    addTotals(entry, totalsForFile);
  }
  table(["Metric", "Covered", "Total", "Coverage"], ["statements", "branches", "functions", "lines"].map((metric) => [
    metric, int(totals[metric].covered), int(totals[metric].total), pct(totals[metric].covered, totals[metric].total),
  ]));
  emit(`Files measured: ${int(Object.keys(merged).length)} (every source file matched by the include pattern, tested or not), from ${inputs.length} coverage run(s).`);
  emit();
  const directories = [...byDirectory.entries()].sort((a, b) => b[1].statements.total - a[1].statements.total).slice(0, 25);
  if (directories.length > 0) {
    emit("Largest directories by statements:");
    emit();
    table(["Directory", "Files", "Statements", "Lines", "Branches", "Functions"], directories.map(([directory, entry]) => [
      directory,
      int(entry.files),
      pct(entry.statements.covered, entry.statements.total),
      pct(entry.lines.covered, entry.lines.total),
      pct(entry.branches.covered, entry.branches.total),
      pct(entry.functions.covered, entry.functions.total),
    ]));
  }
  for (const warning of warnings) emit(`- Merge note: ${warning}`);
  const runs = vitestReports.map(vitestDigest);
  for (const run of runs) {
    if (!run.ok) {
      emit(`Test report ${run.path} could not be read (${run.reason}).`);
      continue;
    }
    emit(`Test report ${run.path}: ${int(run.files)} files, ${int(run.tests)} tests, ${int(run.passed)} passed, ${int(run.failed)} failed, ${int(run.skipped)} skipped or todo.`);
    if (run.filesFailed.length > 0) {
      emit();
      emit(`<details><summary>${run.filesFailed.length} test files with a failure</summary>`);
      emit();
      for (const file of run.filesFailed) emit(`- ${file}`);
      emit("</details>");
    }
    emit();
    emit(`<details><summary>${run.filesNotRun.length} test files that did not run (every test skipped): left out of this coverage</summary>`);
    emit();
    for (const file of run.filesNotRun) emit(`- ${file}`);
    emit("</details>");
    emit();
  }
  writeDigest(out, { label, totals, files: Object.keys(merged).length, inputs: inputs.map(repoPath), warnings, runs });
}

// ---------------------------------------------------------------------------
// stryker: mutation-testing-report-schema
// ---------------------------------------------------------------------------

const STATUSES = ["Killed", "Timeout", "Survived", "NoCoverage", "Ignored", "CompileError", "RuntimeError", "Pending"];

function mutationScores(counts) {
  const detected = counts.Killed + counts.Timeout;
  const undetected = counts.Survived + counts.NoCoverage;
  return {
    score: detected + undetected > 0 ? (detected / (detected + undetected)) * 100 : null,
    covered: detected + counts.Survived > 0 ? (detected / (detected + counts.Survived)) * 100 : null,
  };
}

const zeroCounts = () => Object.fromEntries(STATUSES.map((status) => [status, 0]));
const scoreLabel = (value) => (value === null ? "n/a" : `${value.toFixed(1)}%`);

function stryker(label, dir, exitFile, logFile) {
  const exit = readExit(exitFile);
  emit(`## Mutation testing: ${label}`);
  emit();
  const finalPath = join(dir, "mutation.json");
  const partialPath = join(dir, "incremental.json");
  const timedOut = exit === 124 || exit === 137;
  let reportPath = null;
  let partial = false;
  if (existsSync(finalPath) && !timedOut) reportPath = finalPath;
  else if (existsSync(partialPath)) {
    reportPath = partialPath;
    partial = timedOut || !existsSync(finalPath);
  } else if (existsSync(finalPath)) reportPath = finalPath;

  emit(`StrykerJS exit code: ${exitLabel(exit)}${timedOut ? " (stopped by the step's time limit)" : ""}.`);
  if (reportPath === null) {
    emit();
    emit("No mutation report was written, so StrykerJS stopped before the mutation phase (usually a failed or timed-out initial test run). Read stryker.log in the artifact.");
    if (logFile !== undefined) {
      const log = readText(logFile);
      if (log !== null) {
        emit();
        emit("Last lines of stryker.log:");
        emit();
        emit("```");
        for (const line of log.trimEnd().split(/\r?\n/).slice(-25)) emit(line);
        emit("```");
      }
    }
    writeDigest(join(dir, "summary.json"), { label, exit, report: null });
    return;
  }
  if (partial) {
    emit();
    emit("**Partial result**: StrykerJS was stopped before it finished; these counts cover only the mutants it had tested (incremental.json).");
  }
  emit();
  const parsed = readJson(reportPath);
  if (!parsed.ok) {
    emit(`The report ${repoPath(reportPath)} could not be read (${parsed.reason}).`);
    return;
  }
  const totals = zeroCounts();
  const rows = [];
  const survivorsByMutator = {};
  const files = {};
  for (const [file, data] of Object.entries(parsed.value.files ?? {})) {
    const counts = zeroCounts();
    for (const mutant of data.mutants ?? []) {
      const status = STATUSES.includes(mutant.status) ? mutant.status : "Pending";
      counts[status] += 1;
      totals[status] += 1;
      if (status === "Survived" || status === "NoCoverage") {
        const key = `${mutant.mutatorName} (${status === "Survived" ? "survived" : "no coverage"})`;
        survivorsByMutator[key] = (survivorsByMutator[key] ?? 0) + 1;
      }
    }
    const scores = mutationScores(counts);
    files[file] = { counts, ...scores };
    rows.push([file, int(counts.Killed), int(counts.Timeout), int(counts.Survived), int(counts.NoCoverage), int(counts.Ignored), int(counts.CompileError + counts.RuntimeError), scoreLabel(scores.score), scoreLabel(scores.covered)]);
  }
  const scores = mutationScores(totals);
  rows.push(["**total**", int(totals.Killed), int(totals.Timeout), int(totals.Survived), int(totals.NoCoverage), int(totals.Ignored), int(totals.CompileError + totals.RuntimeError), scoreLabel(scores.score), scoreLabel(scores.covered)]);
  table(["File", "Killed", "Timeout", "Survived", "No coverage", "Ignored", "Errors", "Score", "Score on covered code"], rows);
  emit("Score = (killed + timeout) / (killed + timeout + survived + no coverage). Score on covered code leaves out mutants no test reaches. Ignored mutants (static ones, where the leg ignores them) are counted in neither.");
  emit();
  const mutators = Object.entries(survivorsByMutator).sort((a, b) => b[1] - a[1]).slice(0, 12);
  if (mutators.length > 0) {
    emit("Undetected mutants by mutator:");
    emit();
    table(["Mutator", "Mutants"], mutators.map(([mutator, count]) => [mutator, int(count)]));
  }
  writeDigest(join(dir, "summary.json"), { label, exit, partial, report: repoPath(reportPath), totals, ...scores, files });
}

// ---------------------------------------------------------------------------
// bundle: every emitted JS and CSS file, plus the chunk composition dump
// ---------------------------------------------------------------------------

function walk(directory) {
  const found = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) found.push(...walk(path));
    else found.push(path);
  }
  return found;
}

function bundle(dist, dir) {
  emit("## Web bundle");
  emit();
  emit(`Build exit code: ${exitLabel(readExit(join(dir, "build.exit")))}.`);
  emit();
  if (!existsSync(dist)) {
    emit(`No build output at ${repoPath(dist)}.`);
    return;
  }
  const files = walk(dist)
    .filter((path) => [".js", ".mjs", ".css"].includes(extname(path)))
    .map((path) => {
      const bytes = readFileSync(path);
      return {
        file: relative(dist, path).split(sep).join("/"),
        kind: extname(path) === ".css" ? "css" : "js",
        bytes: statSync(path).size,
        gzipBytes: gzipSync(bytes, { level: 9 }).length,
      };
    })
    .sort((a, b) => b.bytes - a.bytes);
  const totals = { js: { files: 0, bytes: 0, gzipBytes: 0 }, css: { files: 0, bytes: 0, gzipBytes: 0 } };
  for (const file of files) {
    totals[file.kind].files += 1;
    totals[file.kind].bytes += file.bytes;
    totals[file.kind].gzipBytes += file.gzipBytes;
  }
  table(["Kind", "Files", "Raw KiB", "Gzip KiB"], ["js", "css"].map((kind) => [kind, int(totals[kind].files), kib(totals[kind].bytes), kib(totals[kind].gzipBytes)]));

  const composition = readJson(join(dir, "chunk-composition.json"));
  if (composition.ok) {
    for (const build of composition.value.builds ?? []) {
      const chunks = build.chunks ?? [];
      const moduleCount = chunks.reduce((sum, chunk) => sum + (chunk.moduleCount ?? 0), 0);
      const entry = chunks.find((chunk) => chunk.isEntry)?.facadeModuleId;
      emit(`- Composition of the ${build.label} build${entry ? ` (${entry})` : ""}: ${int(chunks.length)} chunks, ${int(moduleCount)} modules.`);
    }
    emit();
    const main = (composition.value.builds ?? []).find((build) => build.label === "main");
    if (main !== undefined) {
      emit("Ten largest chunks and their three largest modules (module sizes are rendered bytes before minification):");
      emit();
      table(["Chunk", "Raw KiB", "Gzip KiB", "Modules", "Largest modules"], (main.chunks ?? []).slice(0, 10).map((chunk) => [
        chunk.fileName,
        kib(chunk.bytes),
        kib(chunk.gzipBytes),
        int(chunk.moduleCount),
        (chunk.modules ?? []).slice(0, 3).map((module) => `${module.id} (${kib(module.renderedBytes)})`).join("; "),
      ]));
    }
  } else {
    emit(`The chunk composition dump could not be read (${composition.reason}).`);
    emit();
  }

  emit(`<details><summary>All ${files.length} emitted JS and CSS files (gzip level 9)</summary>`);
  emit();
  table(["File", "Raw KiB", "Gzip KiB"], files.map((file) => [file.file, kib(file.bytes), kib(file.gzipBytes)]));
  emit("</details>");
  writeDigest(join(dir, "emitted-files.json"), { dist: repoPath(dist), gzipLevel: 9, totals, files });
}

// ---------------------------------------------------------------------------
// migrations: from-empty run on PostgreSQL 17, idempotent replay, drift
// ---------------------------------------------------------------------------

function migrations(dir, journalPath) {
  emit("## Migrations from an empty database");
  emit();
  const journal = readJson(journalPath);
  const journalEntries = journal.ok ? (journal.value.entries ?? []).length : null;
  const first = readJson(join(dir, "migrate-first.json"));
  const second = readJson(join(dir, "migrate-second.json"));
  const ledgerFirst = readText(join(dir, "ledger-after-first.txt"))?.trim() || "not recorded";
  const ledgerSecond = readText(join(dir, "ledger-after-second.txt"))?.trim() || "not recorded";
  const server = readText(join(dir, "server-version.txt"))?.trim().split("\n")[0] || "not recorded";
  const drift = readJson(join(dir, "drift.json"));
  const driftExit = readExit(join(dir, "drift.exit"));
  const seconds = (run) => (run.ok && typeof run.value.ms === "number" ? (run.value.ms / 1000).toFixed(1) : "n/a");
  const exit = (run) => (run.ok ? exitLabel(run.value.exit) : "not recorded");
  table(["Measure", "Value"], [
    ["Server", server],
    ["Migrations in the journal", int(journalEntries)],
    ["Ledger rows after the first run (migrations applied)", ledgerFirst],
    ["First run: seconds / exit", `${seconds(first)} / ${exit(first)}`],
    ["Second run (should apply nothing): seconds / exit", `${seconds(second)} / ${exit(second)}`],
    ["Ledger rows after the second run", ledgerSecond],
    ["Drift between the migrated database and the Drizzle schema", drift.ok ? (drift.value.drift ? "**yes**" : "no") : `not measured (exit ${exitLabel(driftExit)})`],
  ]);
  if (drift.ok) {
    const sizes = drift.value.sizes ?? {};
    emit(`Compared ${int(sizes.schemaTables)} schema tables with ${int(sizes.databaseTables)} database tables (${int(sizes.schemaColumns)} and ${int(sizes.databaseColumns)} columns).`);
    emit();
    const counts = Object.entries(drift.value.counts ?? {}).filter(([, count]) => count > 0);
    if (counts.length > 0) table(["Drift category", "Count"], counts.map(([category, count]) => [category, int(count)]));
    const held = drift.value.informational?.uniqueConstraintsHeldAsUniqueIndex ?? [];
    if (held.length > 0) emit(`Informational: ${held.length} schema unique constraints exist in the database as unique indexes of the same name.`);
  }
  writeDigest(join(dir, "summary.json"), {
    server,
    journalEntries,
    ledgerAfterFirst: ledgerFirst,
    ledgerAfterSecond: ledgerSecond,
    first: first.ok ? first.value : null,
    second: second.ok ? second.value : null,
    drift: drift.ok ? { drift: drift.value.drift, counts: drift.value.counts } : null,
  });
}

// ---------------------------------------------------------------------------

try {
  if (command === "dead-weight") deadWeight(one("dir"));
  else if (command === "coverage") coverage(one("label"), many("input"), many("vitest"), one("out"), many("exit-file"));
  else if (command === "stryker") stryker(one("label"), one("dir"), one("exit-file"), one("log"));
  else if (command === "bundle") bundle(one("dist"), one("dir"));
  else if (command === "migrations") migrations(one("dir"), one("journal"));
  else throw new Error(`Unknown command: ${String(command)}`);
} catch (error) {
  emit(`Summary failed: ${error instanceof Error ? error.message : String(error)}`);
}
flush();
