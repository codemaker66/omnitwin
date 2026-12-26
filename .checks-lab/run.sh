#!/usr/bin/env bash
# Which of the page tests are green only because React does two pieces of work in one go? On a fast machine it draws, runs what comes after the drawing
# and draws again before the test looks; on a slow one its five milliseconds are over after the first, and the test looks in between. Here its turn is
# over after every piece, by hand, and the next turn comes 40 ms later. The first piece comes as promptly as ever. A test that waits for what it looks at
# notices nothing.
set -uo pipefail
PART=$1; ROOT=$PWD; OUT=$ROOT/lab-out; STARTED=$(date +%s); since() { echo "$(( $(date +%s) - STARTED )) s"; }; SHARD=${PART##*-}
cd packages/web
python3 - <<'PY'
import pathlib, subprocess
def where(ask): return pathlib.Path(subprocess.run(["node", "-e", "const p=require('path');" + ask], capture_output=True, text=True, check=True).stdout.strip())
def put(path, pairs):
    s = path.read_text()
    for old, new in pairs:
        assert s.count(old) == 1, (str(path), s.count(old), old); s = s.replace(old, new)
    path.unlink(); path.write_text(s)
scheduler = where("console.log(require('module').createRequire(require.resolve('react-dom/package.json')).resolve('scheduler/package.json').replace(/package.json$/,'cjs/scheduler.development.js'))")
put(scheduler, [
    ("var performWorkUntilDeadline = function () {", "var lateMs = Number(process.env.LATE_MS || 0), piecesDone = 0;\nvar performWorkUntilDeadline = function () {\n  piecesDone = 0;"),
    ("    var continuationCallback = callback(didUserCallbackTimeout);\n".removeprefix("    "), "var continuationCallback = callback(didUserCallbackTimeout);\n      piecesDone += 1;\n"),
    ("function shouldYieldToHost() {", "function shouldYieldToHost() {\n  if (lateMs > 0 && piecesDone > 0) return true;"),
    ("        // of the preceding one.\n        schedulePerformWorkUntilDeadline();", "        // of the preceding one.\n        if (lateMs > 0) localSetTimeout(performWorkUntilDeadline, lateMs); else schedulePerformWorkUntilDeadline();"),
])
wait = where("console.log(require('module').createRequire(require.resolve('@testing-library/react/package.json')).resolve('@testing-library/dom/package.json').replace(/package.json$/,'dist/wait-for.js'))")
put(wait, [("  interval = 50,", "  interval = Number(process.env.LATE_MS || 0) > 0 ? 15 : 50,")])
print("LAB changed", scheduler, wait)
PY
[ $? = 0 ] || { echo "LAB the change does not fit"; exit 1; }
tell() { sed -i 's/\x1b\[[0-9;]*m//g' "$OUT/$1.log"; echo "LAB $1: exit $2; $(grep -aE '^ *Tests ' "$OUT/$1.log" | tail -1 | tr -s ' '); $(grep -aE '^ *Test Files ' "$OUT/$1.log" | tail -1 | tr -s ' ') after $(since)"; grep -aE '^ FAIL ' "$OUT/$1.log" | sort -u | cut -c1-300 | sed 's/^/LAB   /' | head -80; }
LATE_MS=40 pnpm exec vitest run --shard="$SHARD/4" --maxWorkers=4 --reporter=default --reporter=json --outputFile.json="$OUT/late.json" > "$OUT/late.log" 2>&1; tell late $?
# Each file that went red once more as it is: red here too means it is something else. And once more late: red both times is no accident of this machine.
FILES=$(node -e 'const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); console.log(r.testResults.filter((t) => t.status === "failed").map((t) => t.name.replace(process.cwd() + "/", "")).join(" "));' "$OUT/late.json")
if [ -n "$FILES" ]; then
  LATE_MS=0 pnpm exec vitest run $FILES --maxWorkers=4 > "$OUT/as-it-is.log" 2>&1; tell as-it-is $?
  LATE_MS=40 pnpm exec vitest run $FILES --maxWorkers=4 --reporter=default --reporter=json --outputFile.json="$OUT/late-again.json" > "$OUT/late-again.log" 2>&1; tell late-again $?
fi
echo "LAB done after $(since)"
