#!/usr/bin/env bash
# Builds the web app for production at HEAD, or at a public commit, with the app's own sign-in for browser tests
# switched on, and installs the browser meanwhile.   bash build-frames.sh <commit or HEAD> <folder>
set -eu
bash .checks-lab/install-browser.sh > "$LAB_OUT/install-browser.log" 2>&1 & browser=$!
if [ "$1" = WAS ]; then
  cp .checks-lab/was-EventLinkedPlannerBootstrap.tsx packages/web/src/components/editor/EventLinkedPlannerBootstrap.tsx
  cp .checks-lab/was-ShareLensPanel.tsx packages/web/src/components/editor/cockpit/ShareLensPanel.tsx
elif [ "$1" != HEAD ]; then
  git fetch --quiet --depth=1 origin "$1"
  rm -rf packages/web/src packages/web/public packages/types/src
  git checkout --quiet FETCH_HEAD -- packages
  pnpm --filter @omnitwin/types build
fi
( cd packages/web && VITE_ENABLE_E2E_AUTH_BYPASS=true node node_modules/vite/bin/vite.js build --mode budget --outDir "$2" --emptyOutDir )
test -f "$2/index.html"
wait "$browser"
