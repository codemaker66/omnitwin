#!/usr/bin/env bash
# The repository's two-browser spec with longer waits and a real cut-off, and a count of how often a page reads its
# whole layout and which part of it asked: with today's live client, then with the new one, on the same runner.
# Clean: every case that passes with today's client passes with the new one, and the new client's counts hold.
set -u
. .audit-lab/lib.sh
. .audit-lab/stack-steps.sh
. .audit-lab/client.sh
trap 'bash .audit-lab/stack.sh down' EXIT

with_client today coediting_and_reads
with_client new coediting_and_reads
