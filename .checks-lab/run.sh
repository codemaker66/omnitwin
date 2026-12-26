#!/usr/bin/env bash
# Which of the web's unit tests does a slow machine turn red by itself? The product's own waits run ten times as fast (quick.ts).
set -uo pipefail
PART=$1; ROOT=$PWD; WEB=$ROOT/packages/web; OUT=$ROOT/lab-out; LAB=$ROOT/.checks-lab; STARTED=$(date +%s)
since() { echo "$(( $(date +%s) - STARTED )) s"; }
cd "$WEB"
cat "$LAB/quick.ts" >> src/test/vitest-setup.ts
# Does it take hold? The frame's own limits, with real timers, in a tenth of their time.
cat > src/test/quick-proof.test.tsx <<'EOT'
import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import { useLongWaitProbe } from "./quick-probe.js";
it("runs the product's waits ten times as fast, and the tests' own as they are", async () => {
  const started = performance.now();
  await useLongWaitProbe(2_000);
  const product = performance.now() - started;
  const again = performance.now();
  await new Promise((resolve) => { setTimeout(resolve, 400); });
  const own = performance.now() - again;
  render(<p>here</p>);
  console.log(`LAB-PROOF product 2000 -> ${product.toFixed(0)} ms, test 400 -> ${own.toFixed(0)} ms`);
  expect(product).toBeLessThan(1_000);
  expect(own).toBeGreaterThan(390);
});
EOT
mkdir -p src/lab && printf 'export const useLongWaitProbe = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });\n' > src/lab/quick-probe.ts
sed -i 's#"./quick-probe.js"#"../lab/quick-probe.js"#' src/test/quick-proof.test.tsx
pnpm exec vitest run src/test/quick-proof.test.tsx > "$OUT/proof.log" 2>&1; echo "LAB proof: exit $?; $(grep -aoE 'LAB-PROOF.*' "$OUT/proof.log" | head -1)"
grep -q "Tests  1 passed" <(sed 's/\x1b\[[0-9;]*m//g' "$OUT/proof.log") || { echo "LAB the quick clock does not take hold: nothing else is tried"; tail -30 "$OUT/proof.log" | cut -c1-300; exit 1; }
rm -f src/test/quick-proof.test.tsx
case $PART in half-1) S="1/2" ;; half-2) S="2/2" ;; esac
timeout 1260 pnpm exec vitest run --shard "$S" --reporter=default --reporter=json --outputFile.json="$OUT/$PART.json" > "$OUT/$PART.log" 2>&1; code=$?
sed -i 's/\x1b\[[0-9;]*m//g' "$OUT/$PART.log"
echo "LAB $PART: exit $code after $(since);$(grep -E '^ *(Test Files|Tests) ' "$OUT/$PART.log" | tr -s ' ' | tr '\n' ';')"
grep -E '^ *FAIL ' "$OUT/$PART.log" | sort -u | cut -c1-260 | sed 's/^/LAB   /'
echo "LAB for a request that no test answers: $(grep -c 'Error: Unit test attempted real API traffic' "$OUT/$PART.log")"
echo "LAB done after $(since)"; exit 0
