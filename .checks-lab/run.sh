#!/usr/bin/env bash
# Which of the server's tests wait for one thing and then read another at once? Three roads are made slower (late.ts) and a child server's
# words come 150 ms late; everything else is CI's own command: four lanes, each with a PostgreSQL of its own.
set -uo pipefail
PART=$1; N=${PART#late-}; ROOT=$PWD; OUT=$ROOT/lab-out; LAB=$ROOT/.checks-lab; STARTED=$(date +%s)
since() { echo "$(( $(date +%s) - STARTED )) s"; }
cp "$LAB/late.ts" packages/api/src/late-word.ts; cp "$LAB/late-fastify.ts" packages/api/src/late-fastify.ts; cp "$LAB/proof.test.ts" packages/api/src/__tests__/late-proof.test.ts
python3 - <<'PY'
import pathlib
def put(path, old, new):
    p = pathlib.Path(path); s = p.read_text(); assert s.count(old) == 1, (path, s.count(old)); p.write_text(s.replace(old, new))
put("packages/api/vitest.config.ts", "  testTimeout: 10000,\n", '  testTimeout: 60000, hookTimeout: 120000,\n  setupFiles: ["./src/late-word.ts"],\n')
put("packages/api/vitest.config.ts", "export default defineConfig({\n", 'export default defineConfig({\n  resolve: { alias: [{ find: /^fastify$/, replacement: new URL("./src/late-fastify.ts", import.meta.url).pathname }] },\n')
put("packages/api/src/__tests__/fixtures/job-worker-child.ts", "    process.send(message, (error: Error | null) => {\n      if (error === null) resolve();\n      else reject(error);\n    });\n",
    "    setTimeout(() => { process.send?.(message, (error: Error | null) => {\n      if (error === null) resolve();\n      else reject(error);\n    }); }, 150);\n")
PY
# The step's own settings, taken from the workflow itself.
python3 - "$N" > "$OUT/command.sh" <<'PY'
import re, sys, pathlib
text = pathlib.Path(".github/workflows/ci.yml").read_text()
at = text.index("      - name: Test (Vitest, API with its PostgreSQL suites, job"); step = text[at:text.index("\n      - name: ", at + 10)]
env = re.findall(r"^          ([A-Z0-9_]+): (\S+)$", step, re.M); run = step[step.index("        run: >-") + 15:]
print("set -u"); [print(f"export {k}='{v}'") for k, v in env]
print(re.sub(r"\s+", " ", run).strip().replace("${{ matrix.shard }}", sys.argv[1]).replace("--reporter=github-actions ", "").replace("--minutes 15", "--minutes 18"))
PY
grep '^export' "$OUT/command.sh" > "$OUT/settings.sh"; echo "LAB settings read from the workflow: $(wc -l < "$OUT/settings.sh")"
one() { bash -c "source '$OUT/settings.sh'; $1 node .github/scripts/lanes.mjs --lanes 1 --job 1/1 --image \"\$POSTGRES_IMAGE\" --databases-from VENVIEWER_ --port 55476 --minutes 6 --logs '$OUT/lanes-$2' -- pnpm --filter @omnitwin/api run test $3 --shard={shard} --reporter=default"; }
one "" proof src/__tests__/late-proof.test.ts > "$OUT/proof.log" 2>&1; echo "LAB proof: exit $?; $(cat "$OUT"/proof.log "$OUT"/lanes-proof/* 2>/dev/null | grep -aoE 'LAB-PROOF.*' | head -1)"
cat "$OUT"/proof.log "$OUT"/lanes-proof/* 2>/dev/null | sed 's/\x1b\[[0-9;]*m//g' | grep -q "Tests  1 passed" || { echo "LAB the late word does not take hold: nothing else is tried"; cat "$OUT"/proof.log "$OUT"/lanes-proof/* | tail -60 | cut -c1-300; exit 1; }
rm -f packages/api/src/__tests__/late-proof.test.ts
timeout 1140 bash "$OUT/command.sh" > "$OUT/$PART.log" 2>&1; code=$?
sed -i 's/\x1b\[[0-9;]*m//g' "$OUT/$PART.log"; cp packages/api/.test-results/api-vitest/report*.json "$OUT/" 2>/dev/null
echo "LAB $PART: exit $code after $(since)"; grep -aE ' (Test Files|Tests) ' "$OUT/$PART.log" | tr -s ' ' | sed 's/^/LAB   /' | head -12
grep -aE ' FAIL ' "$OUT/$PART.log" | sort -u | cut -c1-280 | sed 's/^/LAB   /' | head -80
if [ "$N" = 1 ]; then
  one "LATE_TURN=1" turned "src/__tests__/ws src/__tests__/websocket-lifecycle.test.ts" > "$OUT/turned.log" 2>&1; echo "LAB the live lines the other way round: exit $?"
  cat "$OUT"/turned.log "$OUT"/lanes-turned/* 2>/dev/null | sed 's/\x1b\[[0-9;]*m//g' | grep -aE ' (Test Files|Tests) | FAIL ' | sort -u | cut -c1-280 | sed 's/^/LAB   /'
fi
echo "LAB done after $(since)"; exit 0
