#!/usr/bin/env bash
# cases.sh : the tour's own browser tests on the site as it is now, as CI's browser shards play them, without a second try.
set -uo pipefail
for name in $(env | grep -oE '^VENVIEWER_[A-Z0-9_]+' || true); do unset "$name"; done
export E2E_CAPTURE_CACHE_DIR=/tmp/venviewer-e2e-captures-v1 CI=true GITHUB_ACTIONS=true
pnpm --filter @omnitwin/web e2e:stage-captures > /tmp/stage.log 2>&1 || { sleep 20; pnpm --filter @omnitwin/web e2e:stage-captures > /tmp/stage.log 2>&1; } || { tail -5 /tmp/stage.log; exit 1; }
pnpm --filter @omnitwin/web exec playwright install chromium > /tmp/browser.log 2>&1 || { tail -5 /tmp/browser.log; exit 1; }
rm -rf packages/web/playwright-report packages/web/test-results
E2E_WEB_SERVER=built E2E_WARM_UP=1 timeout -k 10 840 xvfb-run --auto-servernum pnpm --filter @omnitwin/web e2e twin-tour-responsive.spec.ts twin-tour.spec.ts twin-visual.spec.ts twin-walk.spec.ts --retries=0 --global-timeout=780000 --update-snapshots=none > "$LAB_OUT/cases.txt" 2>&1; code=$?
node --input-type=module -e "
import { readFileSync } from 'node:fs';
const report = JSON.parse(readFileSync('packages/web/playwright-report/results.json', 'utf8')), all = [];
const walk = (suite, path) => { for (const one of suite.suites ?? []) walk(one, [...path, one.title]); for (const one of suite.specs ?? []) for (const test of one.tests) all.push({ name: [...path, one.title].join(' > '), status: test.results.at(-1)?.status ?? 'not played', says: (test.results.at(-1)?.error?.message ?? '').split('\n')[0].slice(0, 200) }); };
walk(report, []);
const count = {}; for (const one of all) count[one.status] = (count[one.status] ?? 0) + 1;
console.log('the tour\'s browser tests: ' + all.length + ': ' + JSON.stringify(count));
for (const one of all) if (one.status !== 'passed') console.log('  ' + one.status + ': ' + one.name + ' :: ' + one.says);
" || { tail -30 "$LAB_OUT/cases.txt"; exit 1; }
if [ "$code" -ne 0 ]; then cp -r packages/web/test-results "$LAB_OUT/cases-failed" 2>/dev/null; tail -30 "$LAB_OUT/cases.txt"; fi
rm -rf packages/web/playwright-report packages/web/test-results; exit "$code"
