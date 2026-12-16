#!/usr/bin/env bash
# Both repairs planted together, on each version, over as many generated sessions as five minutes hold: neither fault
# may be counted once.
set -u
. .audit-lab/lib.sh
. .audit-lab/common-steps.sh
MASTER=e2ff4b4a68cc3e7fe152ffec45f3ed8a40b5d942
PUSHED=7e059547e6108d14f2bf7518018982d786ae2ca8
BUDGET=300
for version in this-head pushed default-branch; do
  case "$version" in
    this-head) commit=this-head; files=""; repair=both-repairs-with-own-pieces-held ;;
    pushed) commit="$PUSHED"; files="$PUSHED_FILES"; repair=both-repairs-with-own-pieces-held ;;
    default-branch) commit="$MASTER"; files="$MASTER_FILES"; repair=both-repairs-on-the-default-branch ;;
  esac
  lab_note "$version: both repairs planted, sessions counted"
  probe; take "$commit" "$files"
  lab_step "$version-sessions-both-repairs" "$repair" packages/web env LAB_VARIANT="$version-both-repairs" LAB_SESSIONS=10000 LAB_BUDGET_S="$BUDGET" LAB_MUST_NOT_FIRE=their-version,yielded-removal timeout $((BUDGET + 240)) npx vitest run --reporter=verbose "$PROBE"
done
