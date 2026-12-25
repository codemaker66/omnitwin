---
name: verify-route
description: How to check a change to the API by calling it the way the app does, against a throwaway PostgreSQL when a query, a migration, an access rule, a transaction or two people at once are involved. Use for any change under packages/api before saying it works.
---

# Verify a route

For a job that starts on a page and ends in the database, use [`verify`](../../../../../.claude/skills/verify/SKILL.md)
instead: its `whole-app.sh` starts everything. This is for what the API itself accepts, refuses and stores.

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
docker run -d --name "$pg" --init -e POSTGRES_PASSWORD=postgres \
  -p 127.0.0.1:55476:5432 -p 127.0.0.1:55477:5432 postgres:16 &&
  PG=$pg timeout 90 bash -c 'until docker exec "$PG" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; do sleep 1; done' &&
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
