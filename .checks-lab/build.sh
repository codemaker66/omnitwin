#!/usr/bin/env bash
# bash .checks-lab/build.sh <after|before>   builds the site as it stands here, asking an API on this machine, and sets it aside
set -uo pipefail
for name in $(env | grep -oE '^VENVIEWER_[A-Z0-9_]+' || true); do unset "$name"; done
export CI=true GITHUB_ACTIONS=true VITE_API_URL=http://127.0.0.1:3183
built=packages/web/node_modules/.cache/built-for-cases
echo "changed here: $(git status --short -- packages | wc -l) files"
if [ ! -e packages/types/dist/index.js ]; then pnpm --filter @omnitwin/types build || exit 1; fi
rm -rf "$built"
pnpm --filter @omnitwin/web exec vite build --config e2e/vite.built.config.ts --mode development > "/tmp/build-$1.log" 2>&1 || { tail -40 "/tmp/build-$1.log"; exit 1; }
[ -e "$built/index.html" ] || { echo "no page was built"; exit 1; }
rm -rf "/tmp/site-$1"; cp -al "$built" "/tmp/site-$1" || exit 1
echo "set aside: $(find "/tmp/site-$1" -type f | wc -l) files, $(du -sm "/tmp/site-$1" | cut -f1) MB, $(cat "/tmp/site-$1"/assets/*.css | wc -c) bytes of style sheets; asks the API at: $(grep -lF 'http://127.0.0.1:3183' "/tmp/site-$1"/assets/*.js | wc -l) scripts name it"
