#!/usr/bin/env bash
# The same whole answers before and after, awkward names included, for every role and for a second venue: once as the database likes, once with its indexes forced and in an odd time zone. The files, the walks along people's links, and what the indexes cost a save.
source "$(dirname "$0")/../lab.sh"; source "$LAB/venues.sh"
timed db_up || exit 1; timed small || exit 1
timed second_tree tied tied.patch || exit 1; timed second_tree before before.patch || exit 1
without_indexes tenx_small || exit 1; failed=0; S=packages/api/src/services
timed fill tenx_busy 0.1 || exit 1; createdb -T tenx_busy tenx_clean; sq -1 -d tenx_busy -f "$LAB/odd.sql" || exit 1; sq -d tenx_busy -c "VACUUM ANALYZE"
timed with_indexes tenx_busy || exit 1; timed with_indexes tenx_clean || exit 1; createdb -T tenx_busy_ix tenx_walks
# 3620: the code before, with equals in the order of their ids; 3621: after; 3622: the code before, as it is.
all_up() { TENX_TREE="$TREES/tied" stack tenx_busy 3620 > /dev/null && stack tenx_busy_ix 3621 > /dev/null && TENX_TREE="$TREES/before" stack tenx_busy 3622 > /dev/null; }
all_down() { for p in 3620 3621 3622; do stack_down $p; done; }
round() { # round <label> <seed>
  for who in admin floor sales platform other; do timed node "$LAB/equal.mjs" --a=3620 --b=3621 --db=tenx_busy --who=$who --label=$1 --limit=150 --random=300 --seed=$2 || failed=1; done
  timed node "$LAB/equal-files.mjs" --a=3622 --b=3621 --db=tenx_busy --label=$1 --limit=120 || failed=1
}
all_up || exit 1; round as-it-likes 20261225
for who in admin platform; do timed node "$LAB/equal.mjs" --a=3622 --b=3621 --db=tenx_busy --who=$who --what=people --label=as-it-likes --limit=60 || failed=1; done
echo "For information: against the code before as it is, where equals come in no fixed order. What differs here is their order alone, if the runs above agree."
timed node "$LAB/equal.mjs" --a=3622 --b=3621 --db=tenx_busy --who=admin --label=todays-order --limit=60 || true
all_down
sq -d tenx_busy_ix -c "ALTER DATABASE tenx_busy_ix SET enable_seqscan = off" -c "ALTER DATABASE tenx_busy_ix SET random_page_cost = 1"
for d in tenx_busy tenx_busy_ix; do sq -d $d -c "ALTER DATABASE $d SET TimeZone = 'Asia/Kathmandu'"; done
all_up || exit 1; round indexes-forced 1755; all_down
timed node "$LAB/writes.mjs" --databases=tenx_clean,tenx_clean_ix --n=400 || failed=1
# The walk itself, before and after, over made-up tangles: every record a start, then again with a file's limit brought down to six enquiries, and all of it with the indexes forced.
for tree in "$TREES/before" "$GITHUB_WORKSPACE"; do sed 's/^const MAX_ENQUIRIES = 1000;/const MAX_ENQUIRIES = 6;/' "$tree/$S/client-file.ts" > "$tree/$S/client-file-six.ts"; grep -q '^const MAX_ENQUIRIES = 6;' "$tree/$S/client-file-six.ts" || failed=1; done
walks() { (cd "$GITHUB_WORKSPACE/packages/api" && timed timeout 240 node --import tsx "$LAB/tangles.mjs" --db=tenx_walks --before="$TREES/before" --n=290 "$@") || failed=1; }
walks --make=w; walks --index=forced; walks --file=client-file-six.ts; walks --file=client-file-six.ts --index=forced
[ $failed -eq 0 ] && echo "ANSWERS all the same" || echo "ANSWERS FAILED"; exit $failed
