#!/usr/bin/env bash
# Builds the web app for production at HEAD, or at a public commit, with the app's own sign-in for browser tests switched on
# and the sign-in provider replaced by a stand-in, and puts the checkout back.   bash build-frames.sh <commit or HEAD> <folder>
set -eu
if [ "$1" != HEAD ]; then
  git fetch --quiet --depth=1 origin "$1"
  rm -rf packages/web/src packages/web/public packages/types/src
  git checkout --quiet FETCH_HEAD -- packages
  pnpm --filter @omnitwin/types build
fi
cp .checks-lab/clerk-stand-in.txt packages/web/src/clerk-stand-in.tsx
cp .checks-lab/vite.frames.config.txt packages/web/vite.frames.config.ts
s=0
( cd packages/web && VITE_CLERK_PUBLISHABLE_KEY=stand-in VITE_ENABLE_E2E_AUTH_BYPASS=true node node_modules/vite/bin/vite.js build --config vite.frames.config.ts --mode budget --outDir "$2" --emptyOutDir ) || s=$?
rm -f packages/web/src/clerk-stand-in.tsx packages/web/vite.frames.config.ts
if [ "$1" != HEAD ]; then
  git reset --quiet HEAD -- packages
  rm -rf packages/web/src packages/web/public packages/types/src
  git checkout --quiet HEAD -- packages
  pnpm --filter @omnitwin/types build
fi
[ "$s" -eq 0 ] && test -f "$2/index.html"
test -z "$(git status --porcelain -- packages)"
