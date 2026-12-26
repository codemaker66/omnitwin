#!/usr/bin/env bash
# Which of the server's tests does a slow machine turn red by itself? The product's own waits run ten times as fast (quick.ts), and
# everything else is CI's own command: four lanes, each with a PostgreSQL of its own.
set -uo pipefail
PART=$1; N=${PART#api-}; ROOT=$PWD; OUT=$ROOT/lab-out; LAB=$ROOT/.checks-lab; STARTED=$(date +%s)
since() { echo "$(( $(date +%s) - STARTED )) s"; }
cp "$LAB/quick.ts" packages/api/src/quick-clock.ts
python3 - <<'PY'
import pathlib
p = pathlib.Path("packages/api/vitest.config.ts"); s = p.read_text(); old = "  testTimeout: 10000,\n"
assert s.count(old) == 1; p.write_text(s.replace(old, old + '  setupFiles: ["./src/quick-clock.ts"],\n'))
PY
mkdir -p packages/api/src/lab packages/api/src/__tests__
echo 'export const probe = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });' > packages/api/src/lab/quick-probe.ts
cat > packages/api/src/__tests__/quick-proof.test.ts <<'EOT'
import { expect, it } from "vitest";
import { probe } from "../lab/quick-probe.js";
it("runs the product's waits ten times as fast, and the tests' own as they are", async () => {
  const started = performance.now(); await probe(2_000); const product = performance.now() - started;
  const again = performance.now(); await new Promise((resolve) => { setTimeout(resolve, 400); }); const own = performance.now() - again;
  console.log(`LAB-PROOF product 2000 -> ${product.toFixed(0)} ms, test 400 -> ${own.toFixed(0)} ms`);
  expect(product).toBeLessThan(1_000); expect(own).toBeGreaterThan(390);
});
EOT
(cd packages/api && pnpm exec vitest run src/__tests__/quick-proof.test.ts) > "$OUT/proof.log" 2>&1; echo "LAB proof: exit $?; $(grep -aoE 'LAB-PROOF.*' "$OUT/proof.log" | head -1)"
grep -q "Tests  1 passed" <(sed 's/\x1b\[[0-9;]*m//g' "$OUT/proof.log") || { echo "LAB the quick clock does not take hold: nothing else is tried"; tail -30 "$OUT/proof.log" | cut -c1-300; exit 1; }
rm -f packages/api/src/__tests__/quick-proof.test.ts
# The step's own settings, taken from the workflow itself.
python3 - "$N" > "$OUT/command.sh" <<'PY'
import re, sys, pathlib
text = pathlib.Path(".github/workflows/ci.yml").read_text()
at = text.index("      - name: Test (Vitest, API with its PostgreSQL suites, job"); step = text[at:text.index("\n      - name: ", at + 10)]
env = re.findall(r"^          ([A-Z0-9_]+): (\S+)$", step, re.M); run = step[step.index("        run: >-") + 15:]
print("set -u"); [print(f"export {k}='{v}'") for k, v in env]
print(re.sub(r"\s+", " ", run).strip().replace("${{ matrix.shard }}", sys.argv[1]).replace("--reporter=github-actions ", ""))
PY
grep -c '^export' "$OUT/command.sh" | sed 's/^/LAB settings read from the workflow: /'; tail -1 "$OUT/command.sh" | cut -c1-400 | sed 's/^/LAB command: /'
timeout 1200 bash "$OUT/command.sh" > "$OUT/$PART.log" 2>&1; code=$?
sed -i 's/\x1b\[[0-9;]*m//g' "$OUT/$PART.log"; cp packages/api/.test-results/api-vitest/report*.json "$OUT/" 2>/dev/null
echo "LAB $PART: exit $code after $(since)"; grep -aE ' (Test Files|Tests) ' "$OUT/$PART.log" | tr -s ' ' | sed 's/^/LAB   /' | head -12
grep -aE ' FAIL ' "$OUT/$PART.log" | sort -u | cut -c1-280 | sed 's/^/LAB   /' | head -80
echo "LAB done after $(since)"; exit 0
