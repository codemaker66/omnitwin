#!/usr/bin/env bash
# The pages in Chromium at 1536 x 704 and 1920 x 953: the live stack, the made-up data, every page measured
# on the default branch's web sources and on the candidate's, and the two compared.
set -u
. .audit-lab/lib.sh
. .audit-lab/stack-steps.sh
mkdir -p "$LAB_OUT/notes"
# First, before the live stack starts: the repository's own browser cases for the dashboard views whose page
# heading said the page's name twice and whose unseen heading failed the contrast check. Every step exits 0.
lab_note "the repository's own browser cases for the analytics, settings, loadouts and admin views: every step exits 0"
lab_step browser-setup - . bash .audit-lab/browser-setup.sh
lab_step browser-dashboard-views - . bash .audit-lab/browser-run.sh dashboard-views e2e/accessibility-route-audit.spec.ts e2e/button-action-audit.spec.ts e2e/dashboard-state-visual-performance.spec.ts
while IFS= read -r line; do lab_note "$line"; done < <(head -n 14 "$LAB_OUT/browser/dashboard-views/outcomes.txt" | cut -c1-330)
stack_up_or_stop
lab_note "the pages at 1536 x 704 and 1920 x 953, before and after"
lab_step measure-1536-and-1920 - . bash .audit-lab/measure-run.sh 1536x704,1920x953
notes_to_table "measure-$LAB_CHAIN.txt" "the measurement printed no findings: read logs/$LAB_CHAIN-measure-1536-and-1920.log"
