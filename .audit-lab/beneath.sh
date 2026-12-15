# The store and the bridge as the change beneath this one has them (a save stored while its answer was lost):
# from that change's newest lab commit on the public repository, and only when that commit's unanswered-save
# module and saved-layout comparison are this checkout's own, so that they are the very ones this change was made
# on. Otherwise the next step is void. Source after lib.sh; for the NEXT lab_step only, as lab_old.
lab_beneath() {
  local ref same=1 f
  ref=$(git -C "$LAB_ROOT" ls-remote --heads origin | grep -E 'instrument-lab-save-answer-lost$' | head -n 1 | cut -f2)
  if [ -n "$ref" ] && git -C "$LAB_ROOT" fetch --quiet --depth=1 origin "$ref"; then
    for f in packages/web/src/lib/unheard-save.ts packages/web/src/lib/saved-layout-content.ts; do
      [ "$(git -C "$LAB_ROOT" rev-parse "FETCH_HEAD:$f" 2>/dev/null)" = "$(git -C "$LAB_ROOT" rev-parse "HEAD:$f")" ] || same=0
    done
    if [ "$same" = 1 ] && git -C "$LAB_ROOT" checkout --quiet FETCH_HEAD -- \
      packages/web/src/stores/editor-store.ts packages/web/src/components/editor/EditorBridge.tsx; then
      echo "the store and the bridge taken as at $(git -C "$LAB_ROOT" rev-parse --short FETCH_HEAD)"
      return 0
    fi
  fi
  LAB_NOT_TAKEN="the store beneath could not be taken: its lab commit is not public, or holds another version of it"
  echo "$LAB_NOT_TAKEN"
  return 1
}
