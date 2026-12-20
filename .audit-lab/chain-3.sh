#!/usr/bin/env bash
# The shared types' suite and the whole API suite with its gate, on a trial merge with the default branch. Exits 0.
set -u
. .audit-lab/lib.sh
lab_step types-whole - . pnpm --filter @omnitwin/types test
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step api-whole - . bash .audit-lab/api-whole.sh
