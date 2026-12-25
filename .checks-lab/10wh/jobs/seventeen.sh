#!/usr/bin/env bash
# The erasure's own suites on PostgreSQL 17, the version the live database runs, whole, the new case of the 24-month search among them.
source "$(dirname "$0")/../lab.sh"
timed suites_db || exit 1
# The server of version 16 on 55477 makes room for a container of version 17, ordered as those of ci.yml are (the image's own en_US.utf8), with every database that suites_db made there.
names=$(env | grep -oE '127\.0\.0\.1:55477/[a-z_0-9]+' | sed 's|.*/||' | sort -u); [ "$(wc -w <<< "$names")" -ge 2 ] || { say "expected two databases or more on 55477, found: $names"; exit 1; }
pg_ctl -D "${RUNNER_TEMP:-/tmp}/pg-55477" -w stop > /dev/null || exit 1
docker run -d --name seventeen -p 127.0.0.1:55477:5432 -e POSTGRES_PASSWORD=postgres mirror.gcr.io/library/postgres:17 > /dev/null 2> "$LAB/logs/docker.log" || { tail -3 "$LAB/logs/docker.log"; exit 1; }
seventeen() { env -u PGPORT PGPASSWORD=postgres "$1" -h 127.0.0.1 -p 55477 -U postgres "${@:2}"; }
up=0; for i in $(seq 1 60); do seventeen psql -X -q -t -A -d postgres -c 'select 1' > /dev/null 2>&1 && up=$((up + 1)) || up=0; [ $up -ge 3 ] && break; sleep 1; done
[ $up -ge 3 ] || { say "version 17 did not come up"; docker logs --tail 20 seventeen; exit 1; }
for d in $names; do seventeen createdb "$d" && echo "  $d on 17" || exit 1; done
say "PostgreSQL $(seventeen psql -X -t -A -d venviewer_platform_test -c "select current_setting('server_version') || ', text ordered as ' || datcollate from pg_database where datname = current_database()")"
timed suites src/__tests__/people-erasure-postgres.test.ts src/__tests__/people-erasure-spine-links-postgres.test.ts src/__tests__/people-retention-switch.test.ts; s=$?
[ $s = 0 ] && say "ON POSTGRESQL 17 all passed" || say "ON POSTGRESQL 17 NOT ALL PASSED"; exit $s
