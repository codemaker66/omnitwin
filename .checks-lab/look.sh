#!/usr/bin/env bash
# bash .checks-lab/look.sh site <after|before>      builds the site as it stands here and keeps it aside
# bash .checks-lab/look.sh pictures "<which cases>" takes the pictures of both sites in turn, twice, and compares them
set -uo pipefail
for name in $(env | grep -oE '^VENVIEWER_[A-Z0-9_]+' || true); do unset "$name"; done
export E2E_CAPTURE_CACHE_DIR=/tmp/venviewer-e2e-captures-v1 CI=true GITHUB_ACTIONS=true
built=packages/web/node_modules/.cache/built-for-cases
cp .checks-lab/look-1143.spec.txt packages/web/e2e/look-1143.spec.ts
case $1 in
site)
  [ -e /tmp/look-began ] || date +%s > /tmp/look-began
  git log -1 --format='on %H'; echo "changed here: $(git status --short -- packages | wc -l) files"; git status --short -- packages | cut -c1-120 | head -8
  if [ ! -e packages/types/dist/index.js ]; then pnpm --filter @omnitwin/types build || exit 1; fi
  if [ ! -d "$E2E_CAPTURE_CACHE_DIR" ]; then pnpm --filter @omnitwin/web e2e:stage-captures || { sleep 20; pnpm --filter @omnitwin/web e2e:stage-captures; } || exit 1; fi
  rm -rf "$built"
  pnpm --filter @omnitwin/web exec vite build --config e2e/vite.built.config.ts --mode development || exit 1
  rm -rf "/tmp/site-$2"; mv "$built" "/tmp/site-$2" || exit 1
  echo "kept: $(find "/tmp/site-$2" -type f | wc -l) files, $(du -sm "/tmp/site-$2" | cut -f1) MB"
  if [ "$2" = after ]; then pnpm --filter @omnitwin/web exec playwright install chromium || exit 1; fi
  # What the build itself made, without the files that it only copies from public/: small enough to be looked at again on a real card.
  if [ -n "${KEEP_SITE:-}" ]; then
    root=$PWD
    ( cd "/tmp/site-$2" && find . -type f | sed 's|^\./||' | while read -r f; do [ -e "$root/packages/web/public/$f" ] || printf '%s\n' "$f"; done > "/tmp/own-$2.txt"
      tar czf "$LAB_OUT/site-$2.tgz" -T "/tmp/own-$2.txt"; echo "set aside: $(wc -l < "/tmp/own-$2.txt") files of the build itself, $(du -sk "$LAB_OUT/site-$2.tgz" | cut -f1) KB packed" )
  fi
  ;;
pictures)
  worst=0; began=$(cat /tmp/look-began)
  for turn in 1 2; do
    for state in after before; do
      gone=$(( $(date +%s) - began ))
      limit=660
      if [ "$turn" = 2 ]; then left=$(( 2280 - gone )); if [ "$state" = after ]; then limit=$(( left / 2 )); else limit=$left; fi; [ "$limit" -gt 660 ] && limit=660; fi
      if [ "$limit" -lt 90 ]; then echo "== $state, turn $turn: no time left ($gone s gone)"; continue; fi
      export LOOK_OUT=/tmp/look/$state-$turn; rm -rf "$LOOK_OUT"; mkdir -p "$LOOK_OUT" "$(dirname "$built")"; rm -rf "$built"; cp -r "/tmp/site-$state" "$built"
      echo "== $state, turn $turn, $(date -u +%T), at most $limit s"
      E2E_WEB_SERVER=built timeout $(( limit + 30 )) xvfb-run --auto-servernum pnpm --filter @omnitwin/web e2e look-1143.spec.ts --grep "$2" --retries=0 --global-timeout=$(( limit * 1000 )) --update-snapshots=none --reporter=list || worst=1
      echo "== ended $(date -u +%T): $(ls "$LOOK_OUT" | grep -c png) pictures"
      if [ -d packages/web/test-results ]; then mkdir -p "$LAB_OUT/failed-$state-$turn"; find packages/web/test-results -size -3M \( -name '*.md' -o -name '*.png' -o -name '*.txt' \) | head -12 | while read -r f; do cp "$f" "$LAB_OUT/failed-$state-$turn/$(echo "$f" | tr '/' '_' | tail -c 120)"; done; fi
      rm -rf packages/web/test-results packages/web/playwright-report
    done
    mkdir -p "$LAB_OUT/look"; node .checks-lab/look-compare.mjs /tmp/look "$LAB_OUT/look" > "$LAB_OUT/compare-turn-$turn.txt" 2>&1; echo "compared: exit $?"; head -1 "$LAB_OUT/compare-turn-$turn.txt"
  done
  exit $worst
  ;;
esac
