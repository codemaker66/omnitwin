# @omnitwin/api

Fastify API service for Venviewer. This package owns server-side routes,
database access, migrations, auth verification, email delivery, R2 object access,
and operational health probes.

## Owns

- Fastify application bootstrap in `src/index.ts`.
- Zod-validated environment loading in `src/env.ts`.
- Drizzle schema and SQL migrations under `src/db` and `drizzle`.
- Authenticated and public API routes under `src/routes`.
- Server-only integrations: Clerk backend keys, Resend, R2/S3 signing, Sentry,
  Stripe server keys when billing is active.
- Operational endpoints: `/health`, `/health/live`, `/health/db`,
  `/health/ready`, and `/health/version`.

## Does Not Own

- Browser UI, React route behavior, or Three.js rendering.
- Shared contract definitions that belong in `@omnitwin/types`.
- Training, RunPod, XGRIDS processing, or capture pipeline execution.
- Public marketing claims or evidence status beyond the data returned by the
  runtime asset APIs.

## Commands

Run from the repository root:

```bash
pnpm --filter @omnitwin/api lint
pnpm --filter @omnitwin/api typecheck
pnpm --filter @omnitwin/api test
pnpm --filter @omnitwin/api build
```

Local development:

```bash
cp -n packages/api/.env.example packages/api/.env
pnpm --filter @omnitwin/api dev
```

`cp -n` leaves a settings file that is already there alone. That one may name the live
database: don't start the API on it, but point `DOTENV_CONFIG_PATH` at a settings file of
your own.

Database work:

```bash
pnpm --filter @omnitwin/api db:generate
```

That writes a migration and touches no database. Never run `db:migrate` or `db:seed`
yourself: they take their target from `packages/api/.env`, which may name the live
database. Railway applies a release's migrations before it starts the new API
([deploy ordering](../../docs/engineering/deploy-ordering.md)); a throwaway database gets
them from the gates below ([how](../../.claude/skills/verify/SKILL.md)).

Loopback PostgreSQL URLs use TCP at the URL's port; remote URLs use the Neon
driver. The API owns its pool through `createDbConnection` and closes it during
Fastify shutdown. A local API no longer needs a Neon WebSocket proxy.

The required platform database gate is separate from ordinary unit tests:

```bash
pnpm --filter @omnitwin/api test:platform-db
```

Provision the disposable `venviewer_platform_test` database on loopback port
55477 and explicitly set `VENVIEWER_PLATFORM_TEST_DATABASE_URL` for this command.
It does not use an ambient `DATABASE_URL`. The runner checks the full migration
journal and replay, then requires all specified database test files to pass with
zero skips. CI runs it as two jobs, `--shard 1/2` and `--shard 2/2`, each on a server
of its own; without `--shard` it runs every file. Receipts are written under `packages/api/.test-results/platform-db/`
and uploaded by CI. See [platform evidence](../../docs/engineering/intelligent-platform.md)
for current scope and remaining goal gates.

The fuzzer looks for an input that crashes the API: it takes every route from the running
app, reads each route's own contract, and sends extreme values, broken bodies and odd
addresses as every role. It empties and fills its own disposable database, on 127.0.0.1,
and connects to nothing else. About two minutes; CI does not run it.

```bash
VENVIEWER_FUZZ_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55476/venviewer_fuzz_test \
  pnpm --filter @omnitwin/api fuzz --seed 7 --seconds 60
```

`--only "POST /venues"` keeps to the routes whose name contains it. Every find is printed with
the request that made it, and written with the seed under `packages/api/.test-results/fuzz-api/`.
Exit 0 is no new crash, 1 is finds, 2 is a run that did not reach its end. Faults already being mended
are named and do not count (`OPEN_FAULTS` in `src/scripts/fuzz-api.ts`).

## Contract Rules

- Import shared request/response vocabulary from `@omnitwin/types`.
- Validate external inputs at the route boundary.
- Validate environment variables at startup; never fall back to dummy secrets.
- Keep migrations additive and replay-safe where possible.
- Pair schema or route behavior changes with focused API tests.
- Do not accept fixture/demo object keys as real runtime assets.
- Do not mark a room asset as usable unless storage references, format, status,
  and evidence fields pass the shared validators.

## Environment

Use `packages/api/.env.example` for local development and
`packages/api/.env.production.example` for provider configuration. Do not commit
real secrets.
