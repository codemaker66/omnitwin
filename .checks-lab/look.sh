#!/usr/bin/env bash
cp .checks-lab/look.spec.ts packages/web/e2e/look.spec.ts; PART=4 SPECS="look" bash .checks-lab/e2e.sh "$1"; s=$?; rm packages/web/e2e/look.spec.ts; exit $s
