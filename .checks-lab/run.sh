#!/usr/bin/env bash
# Which of the pages' tests look at the screen as soon as the device's store has changed, or at the store as soon as the screen has?
# The stand-in device is made slower by hand, twice: its word to the page comes late, and then its writes themselves do.
set -uo pipefail
ROOT=$PWD; OUT=$ROOT/lab-out; STARTED=$(date +%s); since() { echo "$(( $(date +%s) - STARTED )) s"; }
cd packages/web; STORE=src/test/device-store.ts; cp $STORE /tmp/store.ts
FILES=$(git grep -l "test/device-store\|\./device-store" -- 'src/**/*.test.ts' 'src/**/*.test.tsx' | tr '\n' ' '); echo "LAB files: $(echo $FILES | wc -w)"
slow() { # <word|write> <ms>
  cp /tmp/store.ts $STORE; python3 - "$STORE" "$1" "$2" <<'PY'
import pathlib, sys
p, how, ms = pathlib.Path(sys.argv[1]), sys.argv[2], sys.argv[3]; s = p.read_text()
old = '''  if (!answering && (device.silence === "nothing" || (device.silence === "writes" && kind === "read"))) return run();
'''
assert s.count(old) == 1
late = f"() => new Promise<void>((go) => {{ realTimeout(go, {ms}); }})"
body = "run().then(async (value) => { await late(); return value; }, async (reason: unknown) => { await late(); throw reason; })" if how == "word" else "late().then(run)"
s = s.replace(old, f'''  const late = {late};
  if (!answering && (device.silence === "nothing" || (device.silence === "writes" && kind === "read"))) return kind === "read" ? run() : {body};
''').replace("type CacheModule =", "const realTimeout = globalThis.setTimeout;\ntype CacheModule =", 1)
p.write_text(s)
PY
}
tell() { sed -i 's/\x1b\[[0-9;]*m//g' "$OUT/$1.log"; echo "LAB $1: exit $2; $(grep -aE '^ *Tests ' "$OUT/$1.log" | tail -1 | tr -s ' ') after $(since)"; grep -aE '^ FAIL ' "$OUT/$1.log" | sort -u | cut -c1-330 | sed 's/^/LAB   /'; }
pnpm exec vitest run $FILES --maxWorkers=4 > "$OUT/as-it-is.log" 2>&1; tell as-it-is $?
for how in "word 40" "word 150" "write 40"; do set -- $how; slow "$1" "$2"; pnpm exec vitest run $FILES --maxWorkers=4 --reporter=default --reporter=json --outputFile.json="$OUT/$1-$2.json" > "$OUT/$1-$2.log" 2>&1; tell "$1-$2" $?; done
cp /tmp/store.ts $STORE; echo "LAB done after $(since)"
