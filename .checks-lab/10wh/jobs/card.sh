#!/usr/bin/env bash
# What a person sees while the sign-in service does not answer, before and after this change: on arriving, and in the middle of writing a note. Phone and desktop.
source "$(dirname "$0")/../lab.sh"
sed 's/buildServer(validateEnv(process.env))/buildServer(validateEnv(process.env), { signInReady: true })/' "$LAB/bench/stack.mjs" > "$LAB/bench/stack-ready.mjs" && grep -c "signInReady" "$LAB/bench/stack-ready.mjs" || exit 1
timed second_tree before before.patch || { tail -30 "$LAB"/logs/install-before.log "$LAB"/logs/types-before.log; exit 1; }
timed db_up || exit 1
timed small || exit 1
createdb -T tenx_small tenx_signin && psql -q -X -d tenx_signin -v ON_ERROR_STOP=1 -f "$LAB/people.sql" || exit 1
timed chromium_in || exit 1
(cd "$TREES/before/packages/web" && timed node "$LAB/build-stand-in.mjs" --out="$LAB/build/before") > "$LAB/logs/build-before.log" 2>&1 &
one=$!
(cd "$GITHUB_WORKSPACE/packages/web" && timed node "$LAB/build-stand-in.mjs" --out="$LAB/build/after") > "$LAB/logs/build-after.log" 2>&1 || { tail -30 "$LAB/logs/build-after.log"; exit 1; }
wait $one || { tail -30 "$LAB/logs/build-before.log"; exit 1; }
TENX_TREE="$TREES/before" site before 5621 3641 20 || exit 1
site after 5631 3642 20 || exit 1
timed node "$LAB/look.mjs" --before="$TREES/before" --after="$GITHUB_WORKSPACE" --db=tenx_signin --deal="$(psql -X -t -A -d tenx_signin -c "select id from opportunities where venue_id = '7a000000-0000-4000-8000-000000000001' and stage not in ('lost', 'archived') order by id limit 1")" || { tail -20 "$LAB"/logs/stack-36*.log; exit 1; }
true
