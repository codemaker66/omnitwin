# Audit instruments (T-798)

Measuring instruments for the December whole-repository audit, run as one
GitHub Actions workflow, `.github/workflows/audit-instruments.yml`. The branch
that carries them is never merged. The workflow runs only on a push to that
branch, or by hand, on GitHub's `ubuntu-24.04` runners, with
`permissions: contents: read`. It reads no secrets and touches no hosted
service. Every database is a disposable service container on the runner.

Nothing here changes a manifest, the lockfile or any existing source or config
file. Each tool is installed on the runner after `pnpm install
--frozen-lockfile`, pinned to an exact version. This folder has no
`package.json`, so pnpm does not treat it as a workspace package even though
`tools/*` is in `pnpm-workspace.yaml`.

## Running it

Push the branch. A newer push cancels the older run. At most four jobs run at
once:

- `mutation` has three legs and `max-parallel: 3`. It starts at once.
- Every other job forms one serial chain, and each job needs the one before
  it: `dead-weight`, `bundle`, `migrations-from-empty`, `coverage` (types and
  web, `max-parallel: 1`), then `coverage-api`. A job in the chain still runs
  when an earlier one failed (`if: !cancelled()`).

Each job writes a short table to the run summary and uploads its raw output as
an artifact named `audit-<job>[-<leg>]-<run id>-<attempt>`, kept for 14 days. A
tool's own non-zero exit is written to an `.exit` file beside its output and
shown in the summary. It never skips the upload.

A crash cannot look green. The summary's "Tool status" table gives each tool
one of three statuses, in so many words:

- **ran**: it produced a usable result, with findings or without.
- **crashed**: it started but left no usable result. That covers a non-zero
  exit with no report, and an empty or unparseable report.
- **did not run**: an earlier step failed, so it never started.

The job's last step (`summarize.mjs verdict`) fails the job unless every tool
ran. An exit that only means findings were found stays green: knip's 1,
dependency-cruiser's error count, failing tests in a coverage run, or a
StrykerJS run stopped at its time cap with a partial report. Migrations that do
not all apply from empty count as a crash, because the drift would then
describe a partly migrated database.

To prove a fix to the mutation legs alone, put `[mutation-only]` in the head
commit's message. Every other job then skips itself.

| Tool | Version | Installed as |
| --- | --- | --- |
| knip | 6.47.0 | `pnpm dlx` |
| dependency-cruiser | 18.8.0 (with typescript 5.7.3, the repo's version) | `pnpm --package=... dlx` |
| jscpd | 5.4.3 | `pnpm dlx` |
| @vitest/coverage-v8 | 4.1.12 (must equal vitest 4.1.12 in the lockfile) | `pnpm --filter <pkg> add -D` |
| @stryker-mutator/core, @stryker-mutator/vitest-runner | 10.1.1 | `pnpm --filter <pkg> add -D` |
| rollup-plugin-visualizer | 7.1.3 | `pnpm add -Dw` |

Every version here was released at least two weeks before it was pinned. Bump
them on purpose, not to whatever is latest.

## 1. dead-weight

**Measures** unused files, exports, types and dependencies, plus dependencies
that are used but not listed (knip, every workspace). It also measures circular
imports in `packages/{types,api,web}/src` (dependency-cruiser) and duplicated
code in `packages/*/src` and `tools/` (jscpd).

Before measuring, the job moves this folder and the audit workflow out of the
checkout, so the tree it measures is the product alone.

- `knip.json` and `knip-production.json` hold knip's JSON reporter output, one
  object `{ issues: [{ file, files, dependencies, devDependencies, unlisted,
  exports, types, ... }] }`, grouped by file. The default mode counts tests as
  users. Production mode (`--production`) keeps only shipped code, so an export
  that only a test imports shows up there. Exit codes: 0 means no issues, 1
  means issues were found, 2 means knip could not run. The config
  (`knip.json` here) turns on `includeEntryExports`, because every
  `@omnitwin/types` module is a public entry (its `./*` export) and is only
  used inside this private monorepo. It names the web and API entries.
  Everything else comes from each package.json, the workflows and knip's
  plugins. Treat the unused-files list as questions to answer, not as verdicts:
  ad hoc scripts run by hand appear there too.
- `depcruise-<pkg>.json` holds dependency-cruiser's JSON. Read
  `summary.violations` (each has `from`, `to`, `rule.name` and the `cycle`).
  `no-circular-at-runtime` (error) is a cycle made only of static value
  imports, a real load-order hazard. `no-circular` (warn) is any cycle,
  including ones through type-only or dynamic imports. A cycle is reported once
  per edge in it. The summary also counts distinct cycles. Tests are excluded.
  `depcruise-info.txt` records which parsers dependency-cruiser found (it
  should list TypeScript).
- `jscpd/jscpd-report.json` holds `statistics.total` (lines, clones,
  duplicated lines, percentage), `statistics.formats.<format>`, and
  `duplicates[]` with both locations of every clone. The settings are a minimum
  of 70 tokens and 5 lines in mild mode, over TypeScript, TSX, JavaScript, JSX
  and Python. Tests, fixtures, generated files, `*.d.ts` and
  `packages/web/public` are ignored.

## 2. coverage

**Measures** which source lines, statements, branches and functions the unit
tests execute. The tool is Vitest with `@vitest/coverage-v8`, set by
command-line flags on each package's own Vitest config, with the reporters
`json-summary` and `json`. Every source file under `src/` is included, tested
or not. Tests, `*.d.ts` and generated files are excluded.

- **types** and **web** run without a database, as in CI. Only Vitest is
  measured: the web test script's `node --test` files are not.
- **api** uses CI's two PostgreSQL 16 service containers and creates CI's
  databases. It runs the API's Vitest suite with CI's environment variables,
  and adds the files of the `test:platform-db` and `test:event-access-db` gates
  on databases migrated with `db:migrate`. It runs `test:integration-db`
  exactly as CI does (this migrates and seeds its database), then measures that
  suite again with its own config. The two coverage maps are merged.

In each artifact, `<leg>/coverage-final.json` holds Istanbul's per-file hit
counts and `<leg>/coverage-summary.json` holds the totals per file.
`<leg>-vitest.json` is the test report. `<leg>-summary.json` holds the merged
totals and lists the test files that did not run, because every test in them
skipped. Those files are left out of the coverage, and the run summary names
them. Coverage is written even when a test fails (`reportOnFailure`). The exit
codes say whether one did.

## 3. mutation

**Answers**: can our tests catch a bug in money, bookings, holds and tenancy?
StrykerJS changes the code one small way at a time, for example `>=` to `>`,
`&&` to `||`, a condition to `true`, or an emptied string or array. It then
reruns the tests that cover each change. A change no test notices is a
*survivor*.

| Leg | Package | Mutated files |
| --- | --- | --- |
| types | packages/types | booking, pricing, pricing-desk, proposal, deposits, contracts, hold-promotion, crowded-day, inventory-reservations, venue-inventory-availability, staff-rota-checks, placement-containment, enquiry |
| api-money | packages/api | services/money, services/price-calculator, services/payments/deposit-events, services/hold-promotion, services/calendar-conflicts, lib/placement-validation, state-machines/booking, state-machines/proposal |
| api-access | packages/api | utils/query (the venue-tenancy and role checks), middleware/auth, middleware/require-editable-config |

- The API legs run without a database. A path only a PostgreSQL suite reaches
  shows as *no coverage*. Files whose only tests need a database are left out:
  services/contracts, services/booking-mutations, services/deposits,
  services/payments/deposit-gateway and deposit-ledger, and services/rota.
- The API is split into two legs so that each fits in its 90 minutes, and so
  that a slow leg cannot lose the other's result.
- `api-access` ignores *static* mutants (values fixed when a module loads, such
  as role lists). Each of them would rerun nearly the whole API suite. They
  appear in the report as Ignored. The other legs test them.
- Settings: Vitest runner with `related: true` and the `forks` pool, perTest
  coverage (the runner's only mode), concurrency 4 (types) or 3 (API) on a
  4-vCPU runner, `inPlace` on the throwaway runner, and thresholds
  `{ high: 80, low: 60, break: null }`. The thresholds never fail the job.
- StrykerJS runs under an 80-minute cap. When the cap is reached it gets
  SIGTERM and saves what it has finished to `incremental.json`. The summary
  then says **partial**.
- **Babel.** StrykerJS 10's instrumenter declares Babel `~8.0.0`. It parses
  with `@babel/core` and prints with `@babel/generator`. The root
  `package.json` pins every `@babel/core` to 7.29.7 (`pnpm.overrides`), which
  forced the instrumenter to parse with Babel 7 while printing with Babel 8,
  and every leg crashed in instrumentation (`unknown node of type
  "TSExpressionWithTypeArguments"`). On the runner only,
  `scripts/stryker-babel.mjs prepare` narrows that override to
  `"@babel/core@<8"`. Every existing consumer asks for `^7` and still gets
  7.29.7. The script also pins the instrumenter's Babel packages to 8.0.10.
  `stryker-babel.mjs check` then refuses to start StrykerJS unless the
  instrumenter resolved Babel 8 throughout.

The artifact holds `mutation.json` (the mutation-testing-report schema: per
file, every mutant with `mutatorName`, `status`, `location`, `killedBy` and
`coveredBy`), `mutation.html` (open it in a browser to see each survivor in
place), `incremental.json`, `stryker.log` and `stryker.exit`. The score is
(killed + timeout) / (killed + timeout + survived + no coverage). The score on
covered code leaves out the mutants no test reaches.

## 4. bundle

**Measures** what the production web build is made of. It builds the web app
as CI's Build job does: the same command, the build-check Clerk key, and
`packages/web/vite.config.ts` unchanged. `bundle/vite.audit.config.mjs` imports
that config and adds observers only.

- `chunk-composition.json`: for the main build and each worker build, every
  chunk with its final bytes and gzip bytes, its imports, and its modules, each
  with rendered bytes, gzip of those bytes and original bytes. Module sizes are
  rendered code before minification. Chunk sizes are the emitted file.
- `emitted-files.json` and the run summary list every emitted `.js` and
  `.css` file with its raw size and gzip size (level 9), read from
  `packages/web/dist`.
- `visualizer-raw-data.json` and `visualizer-treemap.html` come from
  rollup-plugin-visualizer (main build). Open the treemap in a browser.

## 5. migrations-from-empty

**Measures** whether every migration applies to an empty PostgreSQL 17
database (production's major version), how long that takes, whether a second
run applies nothing, and whether the migrated database matches the Drizzle
schema the API runs against.

- Migrations are applied with `pnpm --filter @omnitwin/api db:migrate`
  (drizzle-kit migrate), the command the Deploy workflow runs.
- `migrate-first.json` and `migrate-second.json` hold `{ exit, ms }`. The
  `ledger-after-*.txt` files count the rows in `drizzle.__drizzle_migrations`.
  The summary sets them against the journal's entries.
- `schema.sql` is a schema-only dump of the migrated database, and
  `ledger.csv` lists the applied migrations.
- `drift.json` comes from `migrations/schema-drift.mjs`. The repository has no
  drift check: drizzle-kit's snapshots stop at 0002, and later migrations are
  hand-written. This script compares:
  - tables and columns (type, NOT NULL, and whether the database fills a
    default)
  - primary keys
  - foreign keys, by their columns and target, then their ON DELETE and ON
    UPDATE actions
  - unique constraints, by their set of columns
  - indexes and checks, by name
  - enums

  Unique constraints are paired by columns because Drizzle names an unnamed
  `.unique()` `<table>_<col>_unique`, while PostgreSQL names an inline UNIQUE
  `<table>_<col>_key`: it is the same constraint.

  Each difference falls into one of four groups (`summary`, `groups`):
  - **conflicts**: both sides declare the object, differently.
  - **declaredOnlyInSchema**: the code expects an object the database lacks.
  - **presentOnlyInDatabase**: the database enforces something `schema.ts`
    omits.
  - **namingOnly**: the same object under two names. This is not drift.

  `drift` is true when any of the first three groups is non-empty. Under
  `categories`, every item carries the table, the object and both sides'
  definitions (`pg_get_constraintdef`, `pg_get_indexdef`, the column default
  expression).
- Not run: the production deploy gate (`db:verify-tail --deploy-gate`). It
  connects only through Neon's serverless driver, so it cannot reach a
  runner's PostgreSQL.

## Files

| File | Used by |
| --- | --- |
| `knip.json`, `dependency-cruiser.cjs`, `jscpd.json` | dead-weight |
| `stryker/types.json`, `stryker/api-money.json`, `stryker/api-access.json` | mutation |
| `bundle/vite.audit.config.mjs` | bundle |
| `migrations/schema-drift.mjs` | migrations-from-empty |
| `scripts/stryker-babel.mjs` | mutation (runner-only Babel override and check) |
| `scripts/summarize.mjs` | every job's run-summary table, tool statuses and last-step verdict |
