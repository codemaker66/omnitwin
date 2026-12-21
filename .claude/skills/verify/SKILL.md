---
name: verify
description: How to check a change in this repository by really running it the way someone would use it, from a fresh clone, without a screen and with test data only. Use before committing a change to packages/web, packages/api, packages/types or a tool, and before saying a change works.
---

# Verify a change by running it

Tests that pass do not show that the change works. Go through the part that changed as a user would, try one
thing that should fail, and show the output or a screenshot. Everything here runs on Ubuntu from a fresh clone
(a cloud session or CI) and in Git Bash on Windows. It needs no real credentials, no API keys and no production
data; never point a test at `DATABASE_URL` from a `.env` file.

## 1. Have the packages installed

On a PC that several sessions share, work in a worktree that already has its packages: a full install can take
half an hour. If `node_modules` is a link to another worktree's, never install through it. In a cloud session or a
clone of your own:

```bash
corepack enable                          # gives pnpm 9.15.4, the version package.json pins
pnpm install --frozen-lockfile
```

Then, anywhere:

```bash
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
port=$(node -e 'const s = require("net").createServer().listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close(); })')
E2E_WARM_UP=1 E2E_PORT=$port pnpm exec playwright test e2e/<the spec for this area>.spec.ts --update-snapshots=none
```

Take a free port for every run, as above, and never a fixed one: outside CI Playwright uses whatever server already
answers on the port, so on a shared port a spec can pass against another worktree's code.

`E2E_WARM_UP=1` loads the planner once before the first test, as CI does, so a freshly started dev server does
not spend the first test's time limit. On a slow disk the first start can outlast even that: start the server
yourself on a free port, with `pnpm dev --host 127.0.0.1 --port <port> --strictPort` (it stops if the port has been
taken meanwhile), open a page once, run the specs with that number as `E2E_PORT`, and stop that server, and no
other, when you are done. On Linux without a display, put `xvfb-run --auto-servernum` in front for specs that draw
the 3D planner. In PowerShell set each variable first, as in `$env:E2E_WARM_UP=1`.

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

Suites named `*-postgres.test.ts` skip unless their database is given, and they accept only a disposable address
on this machine; the one CI gives them is 127.0.0.1, port 55476 or 55477, user and password `postgres`. That way
no test can reach a real database (`packages/api/.env` names the production one). When the change touches a
query, a migration, an access check, a transaction or concurrent updates, run its suite against PostgreSQL,
because a mock does not prove isolation. Use PostgreSQL 16 as CI does (15 or later is needed: migration 0101 uses `NULLS NOT DISTINCT`).
One container serves both ports. Its name comes from this worktree's path, so it is this worktree's own, and every
command below can work it out again:

```bash
pg=venviewer-pg-$(git rev-parse --show-toplevel | cksum | cut -d' ' -f1)
docker run -d --name "$pg" -e POSTGRES_PASSWORD=postgres \
  -p 127.0.0.1:55476:5432 -p 127.0.0.1:55477:5432 postgres:16 &&
  timeout 90 bash -c 'until docker exec "$1" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; do sleep 1; done' _ "$pg" &&
  echo "ready: $pg"
```

Go on only if it says `ready`. The suites fix the two ports, so one session at a time can test this way. If Docker
says that a port is already allocated, another session's database is on it: run `docker rm -f "$pg"` to clear your
own container, which did not start, then wait and try again. If it says that the name is in use, the container is
left from an earlier run in this worktree: remove it the same way. Never test against, stop or remove a container that
you did not start.

```bash
pg=venviewer-pg-$(git rev-parse --show-toplevel | cksum | cut -d' ' -f1)

# The three gates migrate their database, then run their list of suites (port 55477):
docker exec "$pg" createdb -U postgres venviewer_platform_test
VENVIEWER_PLATFORM_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_platform_test \
  pnpm test:platform-db
#   event access: database venviewer_event_access_test, VENVIEWER_EVENT_ACCESS_TEST_DATABASE_URL, pnpm test:event-access-db
#   integration:  database venviewer_integration_test, VENVIEWER_INTEGRATION_TEST_DATABASE_URL, pnpm test:integration-db

# Any other suite (port 55476): the "Test (API)" job of .github/workflows/ci.yml names its variable and database.
docker exec "$pg" createdb -U postgres venviewer_route_atomicity_test
VENVIEWER_ROUTE_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55476/venviewer_route_atomicity_test \
  pnpm exec vitest run src/__tests__/<suite>-postgres.test.ts

docker rm -f "$pg"     # when you are done: this worktree's container and no other
```

Without Docker, in a cloud session or on an Ubuntu machine of your own with PostgreSQL 15 or later installed
(`pg_lsclusters` shows the version), run one cluster per port as root, then use `createdb -p <port>` in place of
`docker exec`:

```bash
pg_createcluster <version> gates -p 55477 --start
pg_createcluster <version> suites -p 55476 --start
for port in 55476 55477; do su postgres -c "psql -p $port -c \"ALTER USER postgres PASSWORD 'postgres'\""; done
su postgres -c "createdb -p 55477 venviewer_platform_test"
```

Check in the output that the suite ran and was not skipped. Never run `db:migrate`, `db:seed`,
`drizzle-kit migrate` or `drizzle-kit push` yourself: they read `packages/api/.env`, which names production, and the
deny rules refuse them.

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
