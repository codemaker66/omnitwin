# The tour's visual spec on the tour of master and on the change, in turns on one machine, three goes each; every picture that differs comes home.
WEB="$TENX_TREE/packages/web"; BASE_COMMIT=$(cat "$LAB/base.txt"); git -C "$TENX_TREE" fetch -q --depth=1 origin "$BASE_COMMIT"
web_of() { rm -rf "$WEB/src"; git -C "$TENX_TREE" archive "$1" packages/web/src | tar -x -C "$TENX_TREE"; }
play() { # <name> <command before npx ...>: the whole spec once
  local name=$1; shift; rm -rf "$WEB/test-results"
  (cd "$WEB" && PLAYWRIGHT_JSON_OUTPUT_NAME="$LAB/results/$name.txt" timeout 240 "$@" npx playwright test twin-visual --workers=1 --retries=0 --update-snapshots=none --reporter=json > "$LAB/logs/$name.log" 2>&1); local s=$?
  node "$LAB/specs.mjs" "$LAB/results/$name.txt" | grep -E "passed|failed|different" | cut -c1-170 | sort | uniq -c
  local f; for f in "$WEB"/test-results/*/*-actual.png; do [ -e "$f" ] || continue; local n; n=$(basename "$f" -actual.png); node "$LAB/pixels.mjs" "$WEB/e2e/twin-visual.spec.ts-snapshots/$n-chromium-linux.png" "$f" "$name-$n"; mkdir -p "$LAB/results/$name"; cp "$f" "${f%-actual.png}-diff.png" "$LAB/results/$name/" 2>/dev/null; done
  return $s
}
