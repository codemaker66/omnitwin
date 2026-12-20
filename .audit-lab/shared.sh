#!/usr/bin/env bash
# Shared by this lane's chains; source it after lib.sh.
# The suite of writes while every connection is in use, on the job's migrated platform database (the workflow sets
# VENVIEWER_PLATFORM_TEST_DATABASE_URL), and the reading of every request for pool work after its commit.
NOTICES=src/__tests__/notices-after-a-move-postgres.test.ts
AFTER_COMMIT=src/__tests__/pool-work-after-a-commit.test.ts
# The unit cases of the three routes this change touches (a mock database: they never reach one).
ROUTE_UNITS="src/__tests__/onboarding-routes.test.ts src/__tests__/evidence-runtime.test.ts src/__tests__/supplier-coordination-routes.test.ts"
# This change's five cases, by their titles.
PACK_SENT='a supplier pack sent while'
PACK_REFUSED='a supplier pack refused at any'
PROJECT="change to a workspace project made while"
ENTITLEMENT="entitlement made while"
GATE="review gate's decision made while"
NEW_CASES="$PACK_SENT|$PACK_REFUSED|$PROJECT|$ENTITLEMENT|$GATE"
# Master as #665 merged it: the code before this change. The three files this change makes.
MASTER=7b07ca0354fac67b3a1b54f87016b9eac00b9d67
MASTER_FILES="packages/api/src/routes/supplier-coordination.ts packages/api/src/routes/onboarding.ts packages/api/src/services/evidence-runtime.ts"
