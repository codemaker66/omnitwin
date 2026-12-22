#!/usr/bin/env bash
# The spec with longer waits and a real cut-off, and the count of reads, again, on another runner and in the other
# order: the new client first, then today's. So neither client has the warmer machine in both.
set -u
. .audit-lab/lib.sh
. .audit-lab/stack-steps.sh
. .audit-lab/client.sh
trap 'bash .audit-lab/stack.sh down' EXIT

with_client new coediting_and_reads
with_client today coediting_and_reads
