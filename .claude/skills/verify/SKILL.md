---
name: verify
description: How to check a change in this repository by really running it the way someone would use it, from a fresh clone, without a screen and with test data only. Use before committing a change to packages/web, packages/api, packages/types or a tool, and before saying a change works.
---

# Verify a change by running it

Tests that pass do not show that the change works. Go through the part that changed as a user would, try one
thing that should fail, and show the output or a screenshot. Everything here runs on Ubuntu from a fresh clone
(a cloud session or CI) and in Git Bash on Windows. It needs no real credentials, no API keys and no production
data; never point a test at `DATABASE_URL` from a `.env` file.

## 1. Install once

```bash
corepack enable                          # gives pnpm 9.15.4, the version package.json pins
pnpm install --frozen-lockfile
pnpm --filter @omnitwin/types build      # the API, the web app and their tests import its build
git diff --name-only origin/master...HEAD   # what changed, to pick the steps below
```

Run `bash scripts/check.sh` first: lint, types and the tests related to the changed files. The steps below are
what it cannot do.

## 2. A change to the web app (`packages/web`)

The end-to-end specs in `packages/web/e2e` start the Vite dev server themselves, answer the API with mocked
routes (`page.route`) and sign in through the dev build's test bypass (`signInAs` in
`e2e/support/planner-save-server.ts`), so they need no API, database or sign-in key.

```bash
pnpm --filter @omnitwin/web exec playwright install --with-deps chromium   # once per machine; on Linux
                                         # it installs Chromium's system libraries and Xvfb, as root
cd packages/web
E2E_WARM_UP=1 E2E_PORT=5199 pnpm exec playwright test e2e/<the spec for this area>.spec.ts --update-snapshots=none
```

`E2E_WARM_UP=1` loads the planner once before the first test, as CI does, so a freshly started dev server does
not spend the first test's time limit. On a slow disk the first start can outlast even that: start the server
yourself with `pnpm dev --host 127.0.0.1 --port 5199 --strictPort`, open a page once, then run the specs with the
same `E2E_PORT`; outside CI Playwright reuses a server that is already running. On Linux without a display,
put `xvfb-run --auto-servernum` in front for specs that draw the 3D planner. In PowerShell set the variables with
`$env:E2E_PORT=5199` first.

If no spec covers the changed part, add one beside the others, built the same way, which:

- opens the changed page and does what a venue professional would do there;
- tries one thing that should fail: a refused save, an empty or invalid entry, or the mocked API answering 403 or
  500, and checks that the page says so plainly and nothing is lost;
- saves a screenshot with `await page.screenshot({ path: "test-results/verify-<name>.png", fullPage: true })`.

Report the spec's output and the screenshot's path. A spec that sets up a real save between two browsers can use
the in-memory layout server in `e2e/support/planner-save-server.ts`.

## 3. A change to the API (`packages/api`)

Routes are tested by building the Fastify app and calling it with `app.inject`, so a route is exercised without
a server. Run the suites for the changed files:

```bash
cd packages/api
pnpm exec vitest run src/__tests__/<suite>.test.ts
```

Suites named `*-postgres.test.ts` skip unless their database is given, and each accepts only the disposable
address CI gives it: 127.0.0.1, port 55476 or 55477, user and password `postgres`. That way no test can reach
a real database (`packages/api/.env` names the production one). When the change touches a query, a migration,
an access check, a transaction or concurrent updates, run its suite against PostgreSQL, because a mock does not
prove isolation. Use PostgreSQL 16 as CI does (15 or later is needed: migration 0101 uses `NULLS NOT DISTINCT`).
One container serves both ports:

```bash
docker run -d --name venviewer-test-pg -e POSTGRES_PASSWORD=postgres \
  -p 127.0.0.1:55476:5432 -p 127.0.0.1:55477:5432 postgres:16
until docker exec venviewer-test-pg pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; do sleep 1; done

# The three gates migrate their database, then run their list of suites (port 55477):
docker exec venviewer-test-pg createdb -U postgres venviewer_platform_test
VENVIEWER_PLATFORM_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_platform_test \
  pnpm test:platform-db
#   event access: database venviewer_event_access_test, VENVIEWER_EVENT_ACCESS_TEST_DATABASE_URL, pnpm test:event-access-db
#   integration:  database venviewer_integration_test, VENVIEWER_INTEGRATION_TEST_DATABASE_URL, pnpm test:integration-db

# Any other suite (port 55476): the "Test (API)" job of .github/workflows/ci.yml names its variable and database.
docker exec venviewer-test-pg createdb -U postgres venviewer_route_atomicity_test
VENVIEWER_ROUTE_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55476/venviewer_route_atomicity_test \
  pnpm exec vitest run src/__tests__/<suite>-postgres.test.ts

docker rm -f venviewer-test-pg     # when you are done
```

Without Docker, on Ubuntu with PostgreSQL 15 or later installed (`pg_lsclusters` shows the version), run one
cluster per port as root, then use `createdb -p <port>` in place of `docker exec`:

```bash
pg_createcluster <version> gates -p 55477 --start
pg_createcluster <version> suites -p 55476 --start
for port in 55476 55477; do su postgres -c "psql -p $port -c \"ALTER USER postgres PASSWORD 'postgres'\""; done
su postgres -c "createdb -p 55477 venviewer_platform_test"
```

Check in the output that the suite ran and was not skipped. Never run `db:migrate`, `db:seed` or `drizzle-kit`
yourself: they read `packages/api/.env`, which names production, and the deny rules refuse them.

For a route, the suite should cover the request that works, a request from another venue or a signed-out caller
that must be refused, and an invalid body. Report the counts of passed and skipped tests.

## 4. A change to shared types (`packages/types`)

Rebuild it, then typecheck and test both sides that use it:

```bash
pnpm --filter @omnitwin/types build
pnpm --filter @omnitwin/api --filter @omnitwin/web typecheck
```

Then follow steps 2 and 3 for the web and API code that reads the changed contract.

## 5. What to report

The commands you ran with their results, the screenshot paths, and what you could not check here: the real
sign-in, GPU performance, the production build and the live site. CI checks the build and the GPU gates, and the
live check follows the deploy ([the shipping contract](../../conventions/shipping-changes.md)). If a step above no
longer works, fix this file in the same change and say what was wrong.
