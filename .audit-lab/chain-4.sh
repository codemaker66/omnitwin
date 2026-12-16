#!/usr/bin/env bash
# The desk: the Proposals desk, the deposit and contract sections and their words on the change, the web tests that
# walk the source tree, the new cases on the desk as the default branch has it (they must fail), and eleven planted
# faults, each failing the case named for it.
set -u
. .audit-lab/lib.sh
MASTER=27c17a0b291e02cb71f9b199e312bbb680500f93
D=src/components/dashboard
P=$D/proposals/__tests__
DESK=$D/__tests__/ProposalsDesk.test.tsx
WALK='readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles'
WEB_WALKERS=$(git grep -l -E "$WALK" -- 'packages/web/src' | grep -E '\.test\.tsx?$' | sed 's|^packages/web/||' | tr '\n' ' ')
lab_note "the change: every step exits 0 (web tests that walk the source: $(echo $WEB_WALKERS | wc -w) files)"
lab_step desk-and-sections - packages/web npx vitest run --reporter=verbose "$DESK" $P/DepositPanel.test.tsx $P/ContractPanel.test.tsx $P/proposals-desk-format.test.ts $P/deposit-format.test.ts
if [ -n "$WEB_WALKERS" ]; then lab_step web-source-walkers - packages/web npx vitest run $WEB_WALKERS; else lab_note "no web test walks the source"; fi
lab_note "the desk as the default branch has it: the step must fail on the new cases, all but the plain refusal and a paid deposit read only, which hold on both"
lab_old "$MASTER" packages/web/$D/ProposalsDesk.tsx packages/web/$D/proposals/ProposalPanel.tsx packages/web/$D/proposals/DepositPanel.tsx packages/web/$D/proposals/ContractPanel.tsx
lab_step desk-on-the-default-branch - packages/web npx vitest run --reporter=verbose "$DESK" $P/DepositPanel.test.tsx $P/ContractPanel.test.tsx -t "not archived while a deposit|archived from acceptance|tells the next step"
lab_note "each fault must fail the case named for it"
lab_step fault-refusal-without-reasons the-refusal-said-without-its-reasons packages/web npx vitest run --reporter=verbose "$DESK" -t "says beside Archive why"
lab_step fault-records-not-read-again the-records-not-read-again-after-a-refusal packages/web npx vitest run --reporter=verbose "$DESK" -t "says beside Archive why"
lab_step fault-way-on-stops-short the-way-on-stops-short-of-the-withdrawal packages/web npx vitest run --reporter=verbose "$DESK" -t "says beside Archive why"
lab_step fault-archived-records-hidden an-archived-proposal-hides-its-contract-and-deposit packages/web npx vitest run --reporter=verbose "$DESK" -t "read only when it was archived from acceptance"
lab_step fault-archived-deposit-withdrawable an-archived-deposit-still-offers-withdrawal packages/web npx vitest run --reporter=verbose $P/DepositPanel.test.tsx -t "offering no withdrawal"
lab_step fault-archived-contract-changeable an-archived-contract-still-offers-changes packages/web npx vitest run --reporter=verbose $P/ContractPanel.test.tsx -t "nothing to change or prepare"
lab_step fault-mismatch-said-as-waiting a-mismatch-said-as-waiting-on-stripe packages/web npx vitest run --reporter=verbose "$DESK" -t "deposit mismatch in its own sentence"
lab_step fault-reasons-stand the-reasons-stand-after-the-section-reads-otherwise packages/web npx vitest run --reporter=verbose "$DESK" -t "none stands above a withdrawal"
lab_step fault-older-read-as-new an-older-read-taken-for-a-new-one packages/web npx vitest run --reporter=verbose $P/proposals-desk-format.test.ts -t "and only then"
lab_step fault-way-on-only-unpaid the-way-on-offered-only-for-unpaid packages/web npx vitest run --reporter=verbose "$DESK" -t "in its own sentence, with the way to the deposit"
lab_step fault-withdrawal-heard-as-failure a-good-withdrawal-heard-as-a-failure packages/web npx vitest run --reporter=verbose "$DESK" -t "once every reason has gone"
