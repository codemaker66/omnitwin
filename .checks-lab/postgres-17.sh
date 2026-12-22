#!/usr/bin/env bash
# Bridge checks lab: a disposable PostgreSQL 17 beside the runner's 16, on loopback, with one empty database.
#   bash .checks-lab/postgres-17.sh start | stop
set -u
if [ "${GITHUB_ACTIONS:-}" != "true" ]; then echo "only on a hosted runner"; exit 1; fi
IMAGE="mirror.gcr.io/library/postgres:17@sha256:1b1eb5b6a5814539681da4115da7c68dba070af277f94e0a771b05d3b2ff4b3a"
if [ "${1:-}" = stop ]; then docker rm --force lab-postgres-17; exit $?; fi
docker run --detach --name lab-postgres-17 --publish 127.0.0.1:55477:5432 --env POSTGRES_USER=postgres --env POSTGRES_PASSWORD=postgres --env POSTGRES_DB=venviewer_platform_test "$IMAGE" || exit 1
export PGPASSWORD=postgres
for _ in $(seq 1 60); do
  # Asked over TCP: the image's first start listens on its own socket only, and starts again.
  if psql --host=127.0.0.1 --port=55477 --username=postgres --dbname=venviewer_platform_test --no-psqlrc --tuples-only --command="SELECT version()" 2>/dev/null; then exit 0; fi
  sleep 1
done
docker logs lab-postgres-17 | tail -n 20
exit 1
