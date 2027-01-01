#!/usr/bin/env bash
# bash .checks-lab/look.sh site <after|before>     builds the site as it stands here and keeps it aside
# bash .checks-lab/look.sh pictures "<cases>"      takes the pictures of each case on both sites, each case by itself, and a second time if the time allows
# bash .checks-lab/look.sh types                   checks the types of the picture script
# A case is a letter and a number, with the most seconds that it may take behind a colon: "A1 E1:900".
set -uo pipefail
for name in $(env | grep -oE '^VENVIEWER_[A-Z0-9_]+' || true); do unset "$name"; done
export E2E_CAPTURE_CACHE_DIR=/tmp/venviewer-e2e-captures-v1 CI=true GITHUB_ACTIONS=true
built=packages/web/node_modules/.cache/built-for-cases
cp .checks-lab/look-1138.spec.txt packages/web/e2e/look-1138.spec.ts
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
  ;;
types)
  NODE_OPTIONS=--max-old-space-size=8192 timeout 900 pnpm --filter @omnitwin/web exec tsc -p e2e --noEmit
  ;;
pictures)
  worst=0; began=$(cat /tmp/look-began); right=""
  for turn in 1 2; do
    if [ "$turn" = 1 ]; then cases=$2; else cases=$right; fi
    for one in $cases; do
      c=${one%%:*}; most=420; case $one in *:*) most=${one#*:};; esac
      ok=yes
      for state in after before; do
        if [ "$turn" = 1 ] && [ "$ok" = no ]; then echo "== $c, $state, turn $turn: left out, because the case fails on the other site"; continue; fi
        left=$(( 2280 - $(date +%s) + began )); limit=$most; [ "$left" -lt "$limit" ] && limit=$left
        if [ "$limit" -lt 75 ]; then echo "== $c, $state, turn $turn: no time left"; ok=no; continue; fi
        export LOOK_OUT=/tmp/look/$state-$turn; mkdir -p "$LOOK_OUT" "$(dirname "$built")"; rm -rf "$built"; mv "/tmp/site-$state" "$built" || exit 1
        had=$(ls "$LOOK_OUT" | grep -c png); start=$(date +%s)
        echo "== $c, $state, turn $turn, $(date -u +%T), at most $limit s"
        E2E_WEB_SERVER=built timeout $(( limit + 30 )) xvfb-run --auto-servernum pnpm --filter @omnitwin/web e2e look-1138.spec.ts --grep " $c " --retries=0 --global-timeout=$(( limit * 1000 )) --update-snapshots=none --reporter=list || { worst=1; ok=no; }
        mv "$built" "/tmp/site-$state" || exit 1
        echo "== $c, $state, turn $turn: $ok, $(( $(date +%s) - start )) s, $(( $(ls "$LOOK_OUT" | grep -c png) - had )) pictures"
        if [ -d packages/web/test-results ]; then mkdir -p "$LAB_OUT/failed-$state-$turn"; find packages/web/test-results -size -3M \( -name '*.md' -o -name '*.png' -o -name '*.txt' \) | head -6 | while read -r f; do cp "$f" "$LAB_OUT/failed-$state-$turn/$c-$(echo "$f" | tr '/ ' '__' | tail -c 90)"; done; fi
        rm -rf packages/web/test-results packages/web/playwright-report
      done
      [ "$turn" = 1 ] && [ "$ok" = yes ] && right="$right $one"
    done
    mkdir -p "$LAB_OUT/look"; node .checks-lab/look-compare.mjs /tmp/look "$LAB_OUT/look" > "$LAB_OUT/compare-turn-$turn.txt" 2>&1; echo "compared: exit $?"; head -1 "$LAB_OUT/compare-turn-$turn.txt"
  done
  ( cd /tmp/look && find . -name '*.json' | sort | tar czf "$LAB_OUT/lists.tgz" -T - ); ls -la "$LAB_OUT/lists.tgz" | cut -c20-80
  exit $worst
  ;;
esac
