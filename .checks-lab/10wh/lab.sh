#!/usr/bin/env bash
# The steps every measuring job shares, on a clean hosted machine. A job does: source "$(dirname "$0")/../lab.sh"
set -uo pipefail
LAB="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export TENX_HOME="$LAB" TENX_TREE="${TENX_TREE:-$GITHUB_WORKSPACE}" PGHOST=127.0.0.1 PGPORT=55631 PGUSER=postgres PGPASSWORD=postgres
export PATH="/usr/lib/postgresql/16/bin:$PATH"
PGDIR="${RUNNER_TEMP:-/tmp}/tenx-pg"
mkdir -p "$LAB/results" "$LAB/logs" "$LAB/build"
say() { echo "[lab $(date -u +%H:%M:%S)] $*"; }
timed() { local b; b=$(date +%s%N); "$@"; local s=$?; say "$* : $(( ($(date +%s%N) - b) / 1000000 )) ms, status $s"; return $s; }

# A throwaway PostgreSQL 16 on this machine alone, port 55631.
# Its query compiler (jit) is off: the live provider's public build files make PostgreSQL without it. TENX_JIT=on before db_up switches it on, to see what it would cost.
db_up() {
  initdb -D "$PGDIR" -U postgres -A trust -E UTF8 --locale=C > /dev/null || return 1
  cat >> "$PGDIR/postgresql.conf" <<CONF
listen_addresses = '127.0.0.1'
unix_socket_directories = ''
port = 55631
timezone = 'UTC'
log_timezone = 'UTC'
max_connections = 200
shared_buffers = '2GB'
effective_cache_size = '8GB'
maintenance_work_mem = '512MB'
fsync = off
synchronous_commit = off
full_page_writes = off
wal_level = minimal
max_wal_senders = 0
max_wal_size = '8GB'
checkpoint_timeout = '30min'
shared_preload_libraries = 'pg_stat_statements,auto_explain'
pg_stat_statements.max = 10000
jit = ${TENX_JIT:-off}
CONF
  pg_ctl -D "$PGDIR" -w -l "$LAB/logs/pg.log" start > /dev/null && psql -X -t -A -c "select version()"
}
# The project's own small made-up venue, on this checkout's own migrations.
small() {
  createdb tenx_small && (cd "$TENX_TREE/packages/api" && node --import tsx "$LAB/bench/stack.mjs" --db=tenx_small --setup) \
    && psql -q -X -d tenx_small -c "CREATE EXTENSION IF NOT EXISTS pg_stat_statements"
}
# fill <new database> <size: 0.1 = an ordinary busy venue, 1.0 = a very large one after ten years>
fill() {
  createdb -T tenx_small "$1" && psql -q -X -d "$1" -v ON_ERROR_STOP=1 -v s="$2" -f "$LAB/sql/huge.sql" && psql -q -X -d "$1" -c "VACUUM ANALYZE" \
    && psql -X -t -A -d "$1" -c "select '$1 ' || pg_size_pretty(pg_database_size(current_database()))"
}
# stack <database> <port> [more options of stack.mjs]; returns when it answers. Stop it with stack_down <port>.
declare -A STACKS=()
stack() {
  local db=$1 port=$2; shift 2
  (cd "$TENX_TREE/packages/api" && exec node ${STACK_NODE:-} --import tsx "$LAB/bench/stack.mjs" --db="$db" --port="$port" "$@") > "$LAB/logs/stack-$port.log" 2>&1 &
  STACKS[$port]=$!
  for _ in $(seq 1 120); do
    grep -q '"ready":true' "$LAB/logs/stack-$port.log" && { grep '"ready":true' "$LAB/logs/stack-$port.log"; return 0; }
    kill -0 "${STACKS[$port]}" 2>/dev/null || { say "the stack on $port stopped"; tail -30 "$LAB/logs/stack-$port.log"; return 1; }
    sleep 1
  done
  say "the stack on $port was not ready in two minutes"; tail -30 "$LAB/logs/stack-$port.log"; return 1
}
stack_down() { [ -n "${STACKS[$1]:-}" ] && kill -TERM "${STACKS[$1]}" 2>/dev/null; wait "${STACKS[$1]:-}" 2>/dev/null; unset "STACKS[$1]"; true; }
# second_tree <name> <patch file, beside jobs/>: a second copy of the checkout with the patch applied and packages of its own, for before and after on ONE machine.
# It prints nothing but its own steps; the copy is at $TREES/<name>. Use it like this:  TENX_TREE="$TREES/after" stack tenx_huge 3612 ...   or   TENX_TREE="$TREES/after" site_build after
TREES="${RUNNER_TEMP:-/tmp}/trees"
second_tree() {
  mkdir -p "$TREES" && git -C "$GITHUB_WORKSPACE" worktree add --detach "$TREES/$1" HEAD > /dev/null 2>&1 && git -C "$TREES/$1" apply --whitespace=nowarn "$LAB/$2" \
    && (cd "$TREES/$1" && pnpm install --frozen-lockfile --prefer-offline > "$LAB/logs/install-$1.log" 2>&1 && pnpm --filter @omnitwin/types build > "$LAB/logs/types-$1.log" 2>&1) \
    && git -C "$TREES/$1" diff --stat | tail -20
}
# change_alone: makes the checkout look as the pull request will, one commit on the commit of master in base.txt, without this lab's own files in it. For scripts/check.sh.
change_alone() {
  local base tree commit
  base=$(cat "$LAB/base.txt") && cd "$GITHUB_WORKSPACE" && git fetch -q --depth=1 origin "$base" && git update-ref refs/remotes/origin/master "$base" \
    && printf '.checks-lab/\n.github/workflows/10wh-checks-lab.yml\n' >> .git/info/exclude && git rm -rq --cached .checks-lab .github/workflows/10wh-checks-lab.yml && tree=$(git write-tree) \
    && commit=$(git -c user.name=lab -c user.email=lab@example.test commit-tree "$tree" -p "$base" -m "the change alone") && git update-ref HEAD "$commit" && git diff --stat "$base" HEAD | tail -40
}
# suites_db: the throwaway databases that the project's own PostgreSQL suites ask for, at the addresses that ci.yml gives them, which land in the environment.
suites_db() {
  local port d line name url loc
  # Text ordered as the containers of ci.yml order it, where this machine can.
  loc=$(locale -a | grep -iE -m1 '^en_US\.utf-?8$') || loc=C.UTF-8
  echo "  text ordered as $loc"
  for port in 55477 55476; do
    d="${RUNNER_TEMP:-/tmp}/pg-$port"
    initdb -D "$d" -U postgres -A trust -E UTF8 --locale="$loc" > /dev/null || return 1
    printf "listen_addresses = '127.0.0.1'\nunix_socket_directories = ''\nport = %s\nmax_connections = 300\nfsync = off\nsynchronous_commit = off\nfull_page_writes = off\ntimezone = 'UTC'\n" "$port" >> "$d/postgresql.conf"
    pg_ctl -D "$d" -w -l "$LAB/logs/pg-$port.log" start > /dev/null || return 1
  done
  while read -r line; do
    name=${line%%:*}; url=${line#*: }; port=${url#*127.0.0.1:}; port=${port%%/*}
    export "$name=$url"; createdb -p "$port" "${url##*/}" 2> /dev/null && echo "  ${url##*/} on $port"
  done < <(grep -oE 'VENVIEWER_[A-Z0-9_]+_TEST_DATABASE_URL: postgresql://[^ ]+' "$GITHUB_WORKSPACE/.github/workflows/ci.yml" | sort -u)
}
# suites <test files, from packages/api, like src/__tests__/client-file-postgres.test.ts>: runs the project's PostgreSQL suites as its own gates do. Call suites_db once before it.
# The databases that the gates share are migrated first (ci.yml's own commands do that; a bare vitest run finds them empty), and a suite that skips, or does not run at all, FAILS here.
suites() {
  local report="$LAB/results/suites-$(date +%s%N).json"
  (cd "$GITHUB_WORKSPACE/packages/api" && env -u PGHOST -u PGPORT -u PGUSER -u PGPASSWORD bash -c '
    report=$1; shift
    node --input-type=module -e "
      import pg from \"pg\"; import { drizzle } from \"drizzle-orm/node-postgres\"; import { migrate } from \"drizzle-orm/node-postgres/migrator\";
      for (const name of [\"PLATFORM\", \"EVENT_ACCESS\", \"INTEGRATION\"]) { const url = process.env[\"VENVIEWER_\" + name + \"_TEST_DATABASE_URL\"]; if (!url) continue;
        const pool = new pg.Pool({ connectionString: url, max: 1 }); await migrate(drizzle(pool), { migrationsFolder: \"drizzle\" }); await pool.end(); }" || exit 1
    pnpm exec vitest run "$@" --reporter=default --reporter=json --outputFile="$report"; code=$?
    node -e "
      const fs = require(\"fs\"), path = require(\"path\"); const [file, code, ...asked] = process.argv.slice(1); let bad = Number(code) !== 0;
      if (!fs.existsSync(file)) { console.log(\"SUITES no report: nothing ran\"); process.exit(1); }
      const r = JSON.parse(fs.readFileSync(file, \"utf8\")); const of = new Map(r.testResults.map((t) => [path.relative(process.cwd(), t.name).split(path.sep).join(\"/\"), t]));
      for (const a of asked) { const t = of.get(a); const n = (s) => (t ? t.assertionResults.filter((x) => x.status === s).length : 0); const all = t ? t.assertionResults.length : 0;
        const ok = all > 0 && n(\"passed\") === all; bad ||= !ok; console.log(\"SUITE \" + (ok ? \"passed \" : \"NOT PASSED \") + a + \": \" + n(\"passed\") + \" of \" + all + \" passed, \" + n(\"failed\") + \" failed, \" + (all - n(\"passed\") - n(\"failed\")) + \" skipped\"); }
      process.exit(bad ? 1 : 0);" "$report" "$code" "$@"' suites "$report" "$@")
}
# platform_gate [thirds, "1 2 3" by default]: the whole platform PostgreSQL gate of ci.yml, a third at a time as there, each on an empty database (about 4 minutes a third). Whole, it runs into its own limit of 8 minutes.
# For a change to packages/api/drizzle or db/schema.ts: older suites list the keys and indexes of whole tables, and check.sh leaves them all to CI. Call suites_db once before it.
platform_gate() {
  local third bad=0
  for third in ${1:-1 2 3}; do
    dropdb -p 55477 --if-exists venviewer_platform_test && createdb -p 55477 venviewer_platform_test || return 1
    if (cd "$GITHUB_WORKSPACE" && env -u PGHOST -u PGPORT -u PGUSER -u PGPASSWORD pnpm --filter @omnitwin/api run test:platform-db --shard "$third/3"); then echo "GATE third $third passed"; else echo "GATE third $third NOT PASSED"; bad=1; fi
  done
  return $bad
}
chromium_in() { (cd "$TENX_TREE" && timeout 240 pnpm --filter @omnitwin/web exec playwright install --with-deps chromium) > "$LAB/logs/chromium.log" 2>&1 || { tail -5 "$LAB/logs/chromium.log"; return 1; }; }
# site_build <name>: the site of the checkout in TENX_TREE, as the live one is built, with the browser tests' sign-in.
site_build() { (cd "$TENX_TREE/packages/web" && node "$LAB/bench/build-site.mjs" --out="$LAB/build/$1"); }
# site <built name> <port> <api port> <round trip ms>
declare -A SITES=()
site() {
  node "$LAB/bench/site.mjs" --dist="$LAB/build/$1" --public="$TENX_TREE/packages/web/public" --config="$TENX_TREE/packages/web/vercel.json" --port="$2" --api="$3" --rtt="${4:-0}" > "$LAB/logs/site-$2.log" 2>&1 &
  SITES[$2]=$!
  for _ in $(seq 1 40); do grep -q '"ready":true' "$LAB/logs/site-$2.log" && return 0; sleep 0.25; done
  tail -20 "$LAB/logs/site-$2.log"; return 1
}
site_down() { [ -n "${SITES[$1]:-}" ] && kill -TERM "${SITES[$1]}" 2>/dev/null; wait "${SITES[$1]:-}" 2>/dev/null; unset "SITES[$1]"; true; }
