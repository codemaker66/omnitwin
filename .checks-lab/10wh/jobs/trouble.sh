#!/usr/bin/env bash
# The sign-in provider slow, silent and refusing for ten minutes of the real clock, before and after this change side by side; and then well again.
source "$(dirname "$0")/../lab.sh"
sed 's/buildServer(validateEnv(process.env))/buildServer(validateEnv(process.env), { signInReady: true })/' "$LAB/bench/stack.mjs" > "$LAB/bench/stack-ready.mjs" && grep -c "signInReady" "$LAB/bench/stack-ready.mjs" || exit 1
timed second_tree before before.patch || { tail -30 "$LAB"/logs/install-before.log "$LAB"/logs/types-before.log; exit 1; }
timed db_up || exit 1
timed small || exit 1
createdb -T tenx_small tenx_signin && psql -q -X -d tenx_signin -v ON_ERROR_STOP=1 -f "$LAB/people.sql" || exit 1
timed node "$LAB/trouble.mjs" --before="$TREES/before" --after="$GITHUB_WORKSPACE" --db=tenx_signin || { tail -20 "$LAB"/logs/stack-36*.log; exit 1; }
true
