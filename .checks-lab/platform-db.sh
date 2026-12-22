#!/usr/bin/env bash
# House checks lab: a second disposable PostgreSQL on this runner, served as the repository's own checks serve it,
# for the tests that ask for the migrated database on port 55477. Loopback only; it goes with the runner.
set -u
[ "${GITHUB_ACTIONS:-}" = "true" ] || { echo "this runs only on a hosted runner"; exit 4; }
[ -n "${LAB_PG:-}" ] || { echo "the lab's database address is not set"; exit 1; }
IMAGE="mirror.gcr.io/library/postgres:16@sha256:a58e0deb74f7f4e9241cabc21dc18b9ba9d1e6d311fe099edbfd52fc8692c811"
TARGET="${LAB_PG/%55476/55477}/venviewer_platform_test"
docker run --detach --name lab-platform-postgres --env POSTGRES_USER=postgres --env POSTGRES_PASSWORD=postgres \
  --env POSTGRES_DB=venviewer_platform_test --publish 127.0.0.1:55477:5432 "$IMAGE" || exit 1
for _ in $(seq 1 60); do
  if psql "$TARGET" --no-psqlrc --command="select 1" > /dev/null 2>&1; then echo "the platform test database answers"; exit 0; fi
  sleep 2
done
docker logs lab-platform-postgres 2>&1 | tail -n 40
echo "the platform test database did not answer"
exit 1
