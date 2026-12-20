#!/usr/bin/env bash
# A second disposable PostgreSQL on this runner for the suites written for port 55476 and the database
# venviewer_route_atomicity_test, as the CI job that runs them provides it. Each of them builds its own schema.
set -u
docker run --detach --rm --name route-postgres -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=venviewer_route_atomicity_test -p 55476:5432 postgres:16 || exit 1
for _ in $(seq 1 90); do
  # Over TCP: the server the image runs while it sets itself up listens on no port, so an answer here is the real one.
  if PGPASSWORD=postgres psql --host=127.0.0.1 --port=55476 --username=postgres --dbname=venviewer_route_atomicity_test \
    --no-psqlrc --quiet --tuples-only --command="SELECT 1" >/dev/null 2>&1; then
    echo "the route database answers"
    exit 0
  fi
  sleep 1
done
echo "the route database did not answer"
exit 1
