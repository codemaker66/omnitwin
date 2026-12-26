#!/usr/bin/env bash
# Which of the page tests look at the screen before it has been drawn again? React's own drawing, where no act() asks for it at once, is held back 25 ms by hand:
# a test that waits for what it looks at notices nothing; one that looks at once after something else has happened goes red.
set -uo pipefail
PART=$1; ROOT=$PWD; OUT=$ROOT/lab-out; STARTED=$(date +%s); since() { echo "$(( $(date +%s) - STARTED )) s"; }; SHARD=${PART##*-}
cd packages/web
cat > src/test/late-screen.ts <<'TS'
const later = globalThis.setTimeout;
const soon = globalThis.setImmediate;
globalThis.setImmediate = ((run: (...args: unknown[]) => void, ...args: unknown[]) =>
  run.name === "performWorkUntilDeadline" ? later(run, Number(process.env["LATE_MS"] ?? "0"), ...args) : soon(run, ...args)) as unknown as typeof setImmediate;
TS
python3 - <<'PY'
import pathlib, re
p = pathlib.Path("vitest.config.ts"); s = p.read_text(); n = re.sub(r'setupFiles:\s*\[', 'setupFiles: ["./src/test/late-screen.ts", ', s, count=1)
if n == s: n = re.sub(r'setupFiles:\s*("[^"]+")', r'setupFiles: ["./src/test/late-screen.ts", \1]', s, count=1)
assert n != s, "no setupFiles"; p.write_text(n)
PY
grep -n "setupFiles" vitest.config.ts | sed 's/^/LAB /'
tell() { sed -i 's/\x1b\[[0-9;]*m//g' "$OUT/$1.log"; echo "LAB $1: exit $2; $(grep -aE '^ *Tests ' "$OUT/$1.log" | tail -1 | tr -s ' '); $(grep -aE '^ *Test Files ' "$OUT/$1.log" | tail -1 | tr -s ' ') after $(since)"; grep -aE '^ FAIL ' "$OUT/$1.log" | sort -u | cut -c1-360 | sed 's/^/LAB   /'; }
LATE_MS=25 pnpm exec vitest run --shard="$SHARD/4" --maxWorkers=4 --reporter=default --reporter=json --outputFile.json="$OUT/late.json" > "$OUT/late.log" 2>&1; tell late $?
# Each file that went red once more as it is, in its own drawing time: red here too means it is something else.
FILES=$(node -e 'const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); console.log(r.testResults.filter((t) => t.status === "failed").map((t) => t.name.replace(process.cwd() + "/", "")).join(" "));' "$OUT/late.json")
if [ -n "$FILES" ]; then LATE_MS=0 pnpm exec vitest run $FILES --maxWorkers=4 > "$OUT/as-it-is.log" 2>&1; tell as-it-is $?; fi
echo "LAB done after $(since)"
