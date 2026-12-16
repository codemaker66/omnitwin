#!/usr/bin/env bash
# The web package's own lint command, whole, as the repository's CI runs it. It must exit 0 (warnings do not fail it).
set -u
. .audit-lab/lib.sh
lab_step web-lint-as-ci - . pnpm --filter @omnitwin/web lint
