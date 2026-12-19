#!/usr/bin/env bash
# The sales desks keep a colleague's work, chain 4: the web package whole (typecheck, its own lint command, the tests
# that walk the source tree), then the repository's own browser cases that open the Pipeline, Clients, Reviews and
# Pricing desks, as its CI shards run them. Every step exits 0.
set -u
. .audit-lab/lib.sh
lab_note "the change: every step exits 0"
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step web-lint-whole - . pnpm --filter @omnitwin/web lint
WALK='readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles'
WEB_WALKERS=$(git grep -l -E "$WALK" -- 'packages/web/src' | grep -E '\.test\.tsx?$' | sed 's|^packages/web/||' | tr '\n' ' ')
lab_note "web tests that walk the source: $(echo $WEB_WALKERS | wc -w) files"
if [ -n "$WEB_WALKERS" ]; then lab_step web-source-walkers - packages/web npx vitest run $WEB_WALKERS; else lab_note "no web test walks the source"; fi
lab_step browser-setup - . bash .audit-lab/browser-setup.sh
lab_step browser-desks - . bash .audit-lab/browser-run.sh desks e2e/pipeline-desk.spec.ts e2e/clients-desk.spec.ts e2e/reviews-desk.spec.ts e2e/staff-review.spec.ts
while IFS= read -r line; do lab_note "$line"; done < <(head -n 14 "$LAB_OUT/browser/desks/outcomes.txt" | cut -c1-330)
lab_step browser-audits - . bash .audit-lab/browser-run.sh audits e2e/button-action-audit.spec.ts e2e/accessibility-route-audit.spec.ts
while IFS= read -r line; do lab_note "$line"; done < <(head -n 14 "$LAB_OUT/browser/audits/outcomes.txt" | cut -c1-330)
