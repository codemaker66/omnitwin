#!/usr/bin/env bash
# The web typecheck, the web lint whole, and the whole web suite: the editor store changed, and much of the web reads it.
set -u
. .audit-lab/lib.sh
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step web-lint-whole - . pnpm --filter @omnitwin/web lint
lab_step web-whole - packages/web timeout 3000 npx vitest run
