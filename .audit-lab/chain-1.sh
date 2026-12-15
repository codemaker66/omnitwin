#!/usr/bin/env bash
# The branch merged with the default branch: the repository's tooling tests alone, with no lab file that names a
# record file beside them. Must exit 0.
set -u
. .audit-lab/lib.sh
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs
lab_step gpu-tooling-tests - . bash -c 'node --test .github/gpu/*.test.mjs'
