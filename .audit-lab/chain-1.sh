#!/usr/bin/env bash
# Two real browsers in one layout, on the live stack, with today's live client and then with the new one, on the same
# runner. For each: the repository's two-browser spec exactly as committed (this runner draws without a graphics
# card, so it may give up in its opening part, whichever client it has); the same spec with only its waits longer, so
# that every case plays; and a count of how often a page reads its whole layout.
# Clean: every case that passes with today's client passes with the new one, and the new client's counts hold.
set -u
. .audit-lab/lib.sh
. .audit-lab/stack-steps.sh
. .audit-lab/client.sh
trap 'bash .audit-lab/stack.sh down' EXIT

as_committed_and_longer() {
  export LAB_SPEC_LIMIT=240
  lab_step "$LAB_CLIENT-as-committed" - . bash .audit-lab/run-browsers.sh "$LAB_CLIENT-as-committed" e2e/layout-live-coediting.spec.ts
  cases_to_table "$LAB_CLIENT-as-committed"; times_to_table "$LAB_CLIENT-as-committed"
  coediting_and_reads
}

with_client today as_committed_and_longer
with_client new as_committed_and_longer
