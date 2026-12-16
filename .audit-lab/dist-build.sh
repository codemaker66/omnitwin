#!/usr/bin/env bash
# Build the web app for production and keep the result outside the checkout.
#   bash .audit-lab/dist-build.sh <name> <tree> [keep]
# <tree>: "head" builds the checkout as it stands (with any planted fault);
#         "before-panel" builds it with the five web sources the panel change touched taken as the default branch has them;
#         "default-branch" builds it with the whole web package taken as the default branch has it.
# The build is the CI build job's own command and fixture key. With "keep", dist is also left in place for the next step.
set -u
NAME="$1"; TREE="$2"; KEEP="${3:-}"
BASE=27c17a0b291e02cb71f9b199e312bbb680500f93
STORE="${RUNNER_TEMP:-/tmp}/lab-dist"
mkdir -p "$STORE" "$LAB_OUT/dist"
take() { git fetch --quiet --depth=1 origin "$BASE" && git checkout --quiet FETCH_HEAD -- "$@" || { echo "could not take $* from the default branch"; exit 5; }; }
case "$TREE" in
  head) ;;
  before-panel) take packages/web/src/App.tsx packages/web/src/App.css packages/web/src/components/editor/PlannerSpatialHud.tsx packages/web/src/lib/layout-intelligence.ts packages/web/src/lib/seating-counts.ts ;;
  default-branch) take packages/web ;;
  *) echo "unknown tree $TREE"; exit 2 ;;
esac
echo "tree $TREE: web sources differing from the checkout's commit:"; git status --short -- packages/web | head -n 40
rm -rf packages/web/dist "$STORE/$NAME"
( cd packages/web && VITE_CLERK_PUBLISHABLE_KEY=pk_live_localbuildcheck npx vite build ) > "$LAB_OUT/dist/$NAME.build.log" 2>&1 || { tail -n 40 "$LAB_OUT/dist/$NAME.build.log"; echo "the build failed"; exit 6; }
tail -n 5 "$LAB_OUT/dist/$NAME.build.log"
if [ "$KEEP" = "keep" ]; then cp -a packages/web/dist "$STORE/$NAME"; else mv packages/web/dist "$STORE/$NAME"; fi
node .audit-lab/dist-manifest.mjs "$STORE/$NAME" > "$LAB_OUT/dist/$NAME.sha256" || exit 7
echo "built $NAME: $(wc -l < "$LAB_OUT/dist/$NAME.sha256") files, manifest $LAB_OUT/dist/$NAME.sha256"
