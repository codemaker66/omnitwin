#!/usr/bin/env bash
# The API's and the shared types' own lint commands, whole, as the repository's CI runs them. Each must exit 0.
set -u
. .audit-lab/lib.sh
lab_step api-lint-as-ci - . pnpm --filter @omnitwin/api lint
lab_step types-lint-as-ci - . pnpm --filter @omnitwin/types lint
