#!/usr/bin/env bash
# The steps every chain runs on one version of the planner, after lib.sh. The version's files are taken anew before each
# step (lab_old holds for the next step only). Read by chain-1, chain-2 and chain-3.
#   on_version <name> <public commit or "this-head"> <files> <must-fire seeds> <cure for the question> <full budget s> <links-up budget s>
PROBE=src/lib/layout-live/__tests__/zz-lab-their-version-count.test.ts
WEB=packages/web/src
# The planner as the default branch has it, and as the pull request's pushed head has it, against this head's.
MASTER_FILES="$WEB/stores/editor-store.ts $WEB/lib/saved-layout-content.ts $WEB/lib/anonymous-planner-draft.ts $WEB/api/configurations.ts $WEB/lib/layout-live/live-document.ts $WEB/lib/layout-live/live-client.ts"
PUSHED_FILES="$WEB/stores/editor-store.ts $WEB/lib/unheard-save.ts"
THEIRS_SEEDS=3063:grid,5126:grid,7757:own
YIELDED_SEEDS=1951:own,5486:own,2679:grid,3446:grid,3552:grid,6888:own,8779:own,9952:grid
UNHEARD_SEEDS=3748:grid,4920:grid,5062:grid,7940:grid
ALL_SEEDS="$THEIRS_SEEDS,$YIELDED_SEEDS,$UNHEARD_SEEDS"
must() { # <detector> <seed list>: the LAB_MUST_FIRE list for those seeds
  local detector="$1" out="" one
  for one in ${2//,/ }; do out="$out,$detector@$one"; done
  printf '%s' "${out#,}"
}
take() { # <commit or this-head> <files>
  if [ "$1" != "this-head" ]; then lab_old "$1" $2; fi
}
probe() { lab_probe their-version-count.test.ts "packages/web/$PROBE"; }
on_version() {
  local name="$1" commit="$2" files="$3" mustfire="$4" cure="$5" full="$6" linksup="$7"
  lab_note "$name: the named sessions told whole, each fault counted where it happens"
  probe; take "$commit" "$files"
  lab_step "$name-named-sessions-told" - packages/web env LAB_VARIANT="$name-named" LAB_SESSIONS=0 LAB_SEEDS="$ALL_SEEDS" LAB_MUST_FIRE="$mustfire" timeout 300 npx vitest run --reporter=verbose "$PROBE"
  lab_note "$name: the question left standing through the read: nothing given up may come back on its seeds"
  probe; take "$commit" "$files"
  lab_step "$name-question-left-standing" question-left-standing-through-the-read packages/web env LAB_VARIANT="$name-question-left-standing" LAB_SESSIONS=0 LAB_SEEDS="$THEIRS_SEEDS" LAB_MUST_NOT_FIRE=their-version timeout 300 npx vitest run --reporter=verbose "$PROBE"
  if [ "$cure" != "-" ]; then
    probe; take "$commit" "$files"
    lab_step "$name-question-and-own-pieces-held" "$cure" packages/web env LAB_VARIANT="$name-question-and-own-pieces-held" LAB_SESSIONS=0 LAB_SEEDS="$THEIRS_SEEDS" LAB_MUST_NOT_FIRE=their-version timeout 300 npx vitest run --reporter=verbose "$PROBE"
  fi
  lab_note "$name: a removed piece no longer given up to a colleague's live change: none may come back on its seeds"
  probe; take "$commit" "$files"
  lab_step "$name-removed-piece-not-yielded" removed-piece-no-longer-yielded packages/web env LAB_VARIANT="$name-removed-piece-not-yielded" LAB_SESSIONS=0 LAB_SEEDS="$YIELDED_SEEDS" LAB_MUST_NOT_FIRE=yielded-removal timeout 300 npx vitest run --reporter=verbose "$PROBE"
  lab_note "$name: ten thousand seeds on both grounds, counted"
  probe; take "$commit" "$files"
  lab_step "$name-sessions" - packages/web env LAB_VARIANT="$name-sessions" LAB_SESSIONS=10000 LAB_BUDGET_S="$full" timeout $((full + 240)) npx vitest run --reporter=verbose "$PROBE"
  lab_note "$name: the same seeds with nobody's link dropping while they act, counted"
  probe; take "$commit" "$files"
  lab_step "$name-sessions-links-up" - packages/web env LAB_VARIANT="$name-sessions-links-up" LAB_LINKS_STAY_UP=1 LAB_SESSIONS=10000 LAB_BUDGET_S="$linksup" timeout $((linksup + 240)) npx vitest run --reporter=verbose "$PROBE"
}
