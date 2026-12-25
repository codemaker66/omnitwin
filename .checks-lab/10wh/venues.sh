# What both jobs of this part share. Text is sorted and compared as the live provider does by default (C.UTF-8), so accents behave as they would there.
eval "$(declare -f db_up | sed 's/--locale=C /--locale=C.UTF-8 /')"
sq() { psql -X -q -t -A -v ON_ERROR_STOP=1 "$@"; }
MIGRATION=$(ls "$GITHUB_WORKSPACE"/packages/api/drizzle/*_client_search_indexes.sql)
NAMES=$(grep -oE 'IF NOT EXISTS "[a-z_]+"' "$MIGRATION" | grep -oE '[a-z_]+"$' | tr -d '"')
there() { sq -d "$1" -c "select count(*) from pg_indexes where indexname in ($(sed "s/.*/'&'/" <<< "$NAMES" | paste -sd,))"; }
# without_indexes <db>: as the live database is today.
without_indexes() { sq -d "$1" -c "$(sed 's/.*/DROP INDEX "&";/' <<< "$NAMES")" && [ "$(there "$1")" = 0 ] && echo "$1: none of the $(wc -l <<< "$NAMES") indexes"; }
# with_indexes <db>: a copy, <db>_ix, on which the migration itself has run.
with_indexes() { createdb -T "$1" "${1}_ix" && timed sq -1 -d "${1}_ix" -f "$MIGRATION" && sq -d "${1}_ix" -c "VACUUM ANALYZE" && [ "$(there "${1}_ix")" = "$(wc -l <<< "$NAMES")" ] && echo "${1}_ix: all of them"; }
# two <db> <stack options>: before on 3620, on the database as it is today; after on 3621, on its copy with the migration.
two() { local db=$1; shift; TENX_TREE="$TREES/before" stack "$db" 3620 "$@" > /dev/null && stack "${db}_ix" 3621 "$@" > /dev/null; }
down() { stack_down 3620; stack_down 3621; }
clock() { timed node "$LAB/clocks.mjs" --variants="before:3620:$1,after:3621:${1}_ix" --what="$3" --rounds="$4" --label="$2" || failed=1; }
crowd() { timed node "$LAB/crowd.mjs" --variants="before:3620:$1,after:3621:${1}_ix" --rounds="$3" --label="$2" --window="$4" || failed=1; }
# compiler <db> on|off: PostgreSQL's own compiler of dear statements, which the live provider very probably does not have, for both copies' next connections.
compiler() { [ "$(sq -d "$1" -c "set jit = on" -c "select pg_jit_available()")" = t ] || { echo "this PostgreSQL has no compiler: nothing to compare"; return 1; }; local d; for d in "$1" "${1}_ix"; do sq -d "$d" -c "ALTER DATABASE $d SET jit = $2"; done; echo "$1: the compiler is $2"; }
# For information: a word that is slower here is reported and fails nothing.
clock_told() { timed node "$LAB/clocks.mjs" --variants="before:3620:$1,after:3621:${1}_ix" --what="$3" --rounds="$4" --label="$2" || echo "TOLD $2: at least one word is slower beyond the spread, or a question failed"; }
