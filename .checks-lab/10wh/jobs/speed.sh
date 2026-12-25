#!/usr/bin/env bash
# The first request after a pause, before and after this change, turn about on one machine, at the distances of ordinary days. Then twenty people at a server's start, and a team of five hundred.
source "$(dirname "$0")/../lab.sh"
nproc; free -m | sed -n 2p
sed 's/buildServer(validateEnv(process.env))/buildServer(validateEnv(process.env), { signInReady: true })/' "$LAB/bench/stack.mjs" > "$LAB/bench/stack-ready.mjs" && grep -c "signInReady" "$LAB/bench/stack-ready.mjs" || exit 1
timed second_tree before before.patch || { tail -30 "$LAB"/logs/install-before.log "$LAB"/logs/types-before.log; exit 1; }
timed db_up || exit 1
timed small || exit 1
createdb -T tenx_small tenx_signin && psql -q -X -d tenx_signin -v ON_ERROR_STOP=1 -f "$LAB/people.sql" || exit 1
createdb -T tenx_signin tenx_large && psql -q -X -d tenx_large -v ON_ERROR_STOP=1 -f "$LAB/large.sql" || exit 1
echo "The one question to the database, among 500 people of a team and 20,000 customers:"
psql -X -d tenx_large -c "EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) SELECT clerk_id FROM users WHERE clerk_id IS NOT NULL AND (role NOT IN ('client','planner') OR platform_role <> 'none') ORDER BY id LIMIT 500"
timed node "$LAB/measure.mjs" --before="$TREES/before" --after="$GITHUB_WORKSPACE" --db=tenx_signin --large=tenx_large --rounds="${ROUNDS:-4}" --goes="${GOES:-3}" --until=9 || { tail -20 "$LAB"/logs/stack-36*.log; exit 1; }
true
