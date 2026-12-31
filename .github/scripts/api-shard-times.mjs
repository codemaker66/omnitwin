import { readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Renews packages/api/src/__tests__/helpers/shard-times.json, the measured times by which CI deals the API's test files
// out to its machines (shards-by-time.ts, beside it). Give it the reports of one green CI run:
//
//   gh run download <run> --pattern 'api-vitest-report-*' --dir <folder>
//   node .github/scripts/api-shard-times.mjs <folder>
//
// Only the files that take more than three seconds are written down: the others all cost about the start of a file.
const WORTH_WRITING = 3;

/** Seconds by file, slowest first, out of Vitest's JSON reports. A file that several reports hold counts at its mean. */
export function slowFiles(reports) {
  const times = new Map();
  for (const report of reports) {
    if (!Array.isArray(report?.testResults)) throw new Error('not a Vitest JSON report');
    for (const { name, startTime, endTime } of report.testResults) {
      const file = /(?:^|\/)packages\/api\/(src\/.+)$/u.exec(String(name).replaceAll('\\', '/'))?.[1];
      if (file === undefined || !Number.isFinite(startTime) || !Number.isFinite(endTime) || endTime < startTime) throw new Error(`no time for ${name}`);
      times.set(file, [...times.get(file) ?? [], (endTime - startTime) / 1000]);
    }
  }
  if (times.size === 0) throw new Error('the reports hold no test file');
  return Object.fromEntries([...times].map(([file, seconds]) => [file, Math.round(seconds.reduce((sum, one) => sum + one, 0) / seconds.length)])
    .filter(([, seconds]) => seconds >= WORTH_WRITING).sort(([one, a], [other, b]) => b - a || (one < other ? -1 : 1)));
}

function reportsIn(folder) {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /^report.*\.json$/u.test(entry.name)).map((entry) => JSON.parse(readFileSync(join(entry.parentPath, entry.name), 'utf8')));
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const folder = process.argv[2];
  if (folder === undefined) { console.error('Usage: node .github/scripts/api-shard-times.mjs <folder with the reports of one run>'); process.exit(2); }
  const times = slowFiles(reportsIn(resolve(folder)));
  const file = fileURLToPath(new URL('../../packages/api/src/__tests__/helpers/shard-times.json', import.meta.url));
  writeFileSync(file, `${JSON.stringify(times, null, 2)}\n`);
  console.log(`${relative(process.cwd(), file)}: ${Object.keys(times).length} files that take more than ${WORTH_WRITING} seconds.`);
}
