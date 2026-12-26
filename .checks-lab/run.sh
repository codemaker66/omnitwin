#!/usr/bin/env bash
# The server's tests that weigh a time limit, as CI runs them (four lanes, each with a PostgreSQL of its own), on a machine kept busy:
# eight loops beside them on its four cores. Nothing of the project is changed.
set -uo pipefail
ROOT=$PWD; OUT=$ROOT/lab-out; STARTED=$(date +%s); mkdir -p "$OUT"
since() { echo "$(( $(date +%s) - STARTED )) s"; }
FILES="db-client-connection-wait-neon-postgres db-client-connection-wait-postgres db-client-refused-begin-neon-postgres db-connection-wait connection-wait-route health-readiness-postgres jobs-worker-postgres jobs-sentry-scope-postgres web-vitals-postgres"
LIST=""; for f in $FILES; do [ -f packages/api/src/__tests__/$f.test.ts ] || { echo "LAB no such file: $f"; exit 1; }; LIST="$LIST src/__tests__/$f.test.ts"; done
python3 - "$LIST" > "$OUT/command.sh" <<'PY'
import re, sys, pathlib
text = pathlib.Path(".github/workflows/ci.yml").read_text()
at = text.index("      - name: Test (Vitest, API with its PostgreSQL suites, job"); step = text[at:text.index("\n      - name: ", at + 10)]
env = re.findall(r"^          ([A-Z0-9_]+): (\S+)$", step, re.M); run = step[step.index("        run: >-") + 15:]
line = re.sub(r"\s+", " ", run).strip().replace("${{ matrix.shard }}/3", "1/1").replace("--reporter=github-actions ", "")
assert "--shard={shard}" in line, line
print("set -u"); [print(f"export {k}='{v}'") for k, v in env]; print(line.replace("--shard={shard}", sys.argv[1].strip()))
PY
tail -1 "$OUT/command.sh" | cut -c1-900 | sed 's/^/LAB command: /'
for _ in 1 2 3 4 5 6 7 8; do (while :; do :; done) & done; LOOPS=$(jobs -p)
for round in 1 2 3; do
  [ $(( $(date +%s) - STARTED )) -lt 840 ] || break
  timeout 900 bash "$OUT/command.sh" > "$OUT/round-$round.log" 2>&1; code=$?
  sed -i 's/\x1b\[[0-9;]*m//g' "$OUT/round-$round.log"; mkdir -p "$OUT/r$round"; cp packages/api/.test-results/api-vitest/report*.json "$OUT/r$round/" 2>/dev/null; rm -f packages/api/.test-results/api-vitest/report*.json
  echo "LAB round $round: exit $code after $(since)"; grep -aE ' (Test Files|Tests) ' "$OUT/round-$round.log" | tr -s ' ' | sed 's/^/LAB   /' | head -12
  grep -aE ' FAIL ' "$OUT/round-$round.log" | sort -u | cut -c1-300 | sed 's/^/LAB   /' | head -40
done
kill $LOOPS 2>/dev/null; echo "LAB done after $(since)"; exit 0
