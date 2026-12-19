#!/usr/bin/env bash
# The desk: the Proposals desk, its deposit and contract sections and the desk's words on the change, the web tests
# that walk the source tree, the new cases on the desk as the head before the six changes had it, nine planted
# faults each failing the case named for it, the repository's own browser cases for the proposals desk and the
# client's contract, deposit and link, and stills of the new control for the owner.
set -u
. .audit-lab/lib.sh
D=src/components/dashboard
P=$D/proposals/__tests__
DESK=$D/__tests__/ProposalsDesk.test.tsx
FMT=$P/proposals-desk-format.test.ts
WALK='readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles'
WEB_WALKERS=$(git grep -l -E "$WALK" -- 'packages/web/src' | grep -E '\.test\.tsx?$' | sed 's|^packages/web/||' | tr '\n' ' ')
lab_note "the change: every step exits 0 (web tests that walk the source: $(echo $WEB_WALKERS | wc -w) files)"
lab_step desk-and-sections - packages/web npx vitest run --reporter=verbose "$DESK" $P/DepositPanel.test.tsx $P/ContractPanel.test.tsx "$FMT" $P/deposit-format.test.ts
if [ -n "$WEB_WALKERS" ]; then lab_step web-source-walkers - packages/web npx vitest run $WEB_WALKERS; else lab_note "no web test walks the source"; fi
lab_note "the desk as the head before the six changes had it: the step must fail on four cases (the history line with the name, the version prepared meanwhile, and both history wording cases); the rest pass"
lab_step desk-on-the-old-head - . bash .audit-lab/old-head.sh web packages/web npx vitest run --reporter=verbose "$DESK" "$FMT" -t "archived without the signature, as a second step|archive made with the contract unsigned|as the record only on a move"
lab_note "each fault must fail the case named for it"
lab_step fault-no-second-button no-second-button-beside-the-refusal packages/web npx vitest run --reporter=verbose "$DESK" -t "offers it beside a refusal for the signature alone"
lab_step fault-button-past-a-deposit the-second-button-past-a-deposit packages/web npx vitest run --reporter=verbose "$DESK" -t "offers no way past a deposit due with the signature"
lab_step fault-button-from-the-refusal the-button-kept-from-the-refusal-not-what-stands packages/web npx vitest run --reporter=verbose "$DESK" -t "offers it once the deposit is withdrawn"
lab_step fault-sent-as-plain-archive the-second-press-sent-as-a-plain-archive packages/web npx vitest run --reporter=verbose "$DESK" -t "offers it beside a refusal for the signature alone"
lab_step fault-button-gone-while-working the-second-button-gone-while-it-works packages/web npx vitest run --reporter=verbose "$DESK" -t "waits on that control alone while it works"
lab_step fault-prepared-meanwhile-not-said the-version-prepared-meanwhile-not-said packages/web npx vitest run --reporter=verbose "$DESK" -t "says a version prepared since before offering it again"
lab_step fault-history-as-quoted-note the-unsigned-archive-told-as-a-quoted-note packages/web npx vitest run --reporter=verbose "$FMT" -t "says an archive made with the contract unsigned as its own sentence"
lab_step fault-record-from-any-move the-record-taken-from-any-move packages/web npx vitest run --reporter=verbose "$FMT" -t "as the record only on a move a person made"
lab_step fault-name-left-off the-name-left-off-the-line packages/web npx vitest run --reporter=verbose "$FMT" -t "says an archive made with the contract unsigned as its own sentence"
lab_note "the repository's own browser cases for the proposals desk and the client's contract, deposit and link: every step exits 0"
lab_step browser-setup - . bash .audit-lab/browser-setup.sh
lab_step browser-proposals - . bash .audit-lab/browser-run.sh proposals e2e/proposals-desk.spec.ts e2e/proposal-contract.spec.ts e2e/proposal-deposit.spec.ts e2e/proposal-share-link.spec.ts
while IFS= read -r line; do lab_note "$line"; done < <(head -n 14 "$LAB_OUT/browser/proposals/outcomes.txt" | cut -c1-330)
lab_note "stills for the owner (the refusal with the second control, a version prepared meanwhile, the history line with the name; laptop and phone): exits 0 with six files under stills"
lab_step desk-look - . bash .audit-lab/desk-look.sh
while IFS= read -r line; do lab_note "$line"; done < <(head -n 6 "$LAB_OUT/browser/desk-look/outcomes.txt" | cut -c1-330)
