#!/usr/bin/env bash
# The sales desks merged with the default branch, chain 1: the API on PostgreSQL. The deal, competitor and pipeline
# suites on a second disposable server at the route database's port, as CI's API job runs them; the client profile
# suite on the job's migrated database; the walk that finds pool work after a commit; the new full-pool case five
# times. Then each rule taken out alone, failing the case named for it, and the new cases on the default branch's
# API files, each failing for its own reason.
set -u
. .audit-lab/lib.sh
MASTER=7b07ca0354fac67b3a1b54f87016b9eac00b9d67
export VENVIEWER_ROUTE_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55476/venviewer_route_atomicity_test
T=src/__tests__
DEALS=$T/opportunities-postgres.test.ts
WATCH=$T/competitor-watch-postgres.test.ts
PROFILE=$T/client-search-postgres.test.ts
WALKED=$T/pool-work-after-a-commit.test.ts
OPP=packages/api/src/routes/opportunities.ts
CWD=packages/api/src/services/competitor-watch-data.ts
CWR=packages/api/src/routes/competitor-watch.ts
FULL="answers a change refused for a colleague's with the watch as it stands"
LISTED="every place that waits for the pool after a write has committed is one of those listed"

lab_step route-database - . bash .audit-lab/route-db.sh
lab_note "the change: every step exits 0"
lab_step deal-suite - packages/api npx vitest run --reporter=verbose "$DEALS"
lab_step competitor-suite - packages/api npx vitest run --reporter=verbose "$WATCH"
lab_step pipeline-suite - packages/api npx vitest run --reporter=verbose "$T/crm-postgres.test.ts" "$T/opportunity-merge-race-postgres.test.ts" "$T/deal-stage-from-proposal-postgres.test.ts"
lab_step profile-suite - packages/api npx vitest run --reporter=verbose "$PROFILE"
lab_step competitor-and-client-units - packages/api npx vitest run --reporter=verbose "$T/competitor-watch-routes.test.ts" "$T/competitor-watch-boundary.test.ts" "$T/client-search.test.ts"
lab_step pool-work-walk - packages/api npx vitest run --reporter=verbose "$WALKED" "$T/refused-connection-answered-503.test.ts" "$T/notices-beside-the-request.test.ts"
lab_step full-pool-refusal-five-times - packages/api bash -c 'for n in 1 2 3 4 5; do npx vitest run --reporter=verbose "$0" -t "$1" || exit 1; done' "$WATCH" "$FULL"
lab_step deal-suite-again - packages/api npx vitest run --reporter=verbose "$DEALS" "$WATCH"

lab_note "each rule of the API taken out alone: each step must fail, at the case named"
lab_step fault-deal-judgement-skipped deal-seen-judgement-skipped packages/api npx vitest run --reporter=verbose "$DEALS" -t "keeps a colleague's next step and its date"
lab_step fault-deal-row-not-locked deal-row-not-locked-for-judgement packages/api npx vitest run --reporter=verbose "$DEALS" -t "judges a save under the deal's lock"
lab_step fault-competitor-old-read competitor-change-writes-every-field-from-an-unlocked-read packages/api npx vitest run --reporter=verbose "$WATCH" -t "never puts back an address"
lab_step fault-competitor-row-not-locked competitor-row-not-locked-for-judgement packages/api npx vitest run --reporter=verbose "$WATCH" -t "judges what a change saw under the venue's lock"
lab_step fault-competitor-judgement-skipped competitor-seen-judgement-skipped packages/api npx vitest run --reporter=verbose "$WATCH" -t "refuses, naming it"
lab_step fault-allow-check-not-locked allow-check-not-locked packages/api npx vitest run --reporter=verbose "$WATCH" -t "judges the weekly check under the venue's lock"
lab_step fault-allow-seen-comparison-dropped allow-seen-comparison-dropped packages/api npx vitest run --reporter=verbose "$WATCH" -t "never allows the weekly check for a site a colleague put in"
lab_step fault-allow-named-site-not-locked allow-check-not-locked packages/api npx vitest run --reporter=verbose "$WATCH" -t "judges the site an allow names under the venue's lock"
lab_step fault-archived-won-not-counted archived-won-not-counted packages/api npx vitest run --reporter=verbose "$PROFILE" -t "knows a won deal as won once it is archived"
lab_step fault-any-move-out-of-won archived-deal-counted-for-any-move-out-of-won packages/api npx vitest run --reporter=verbose "$PROFILE" -t "knows a won deal as won once it is archived"
lab_step fault-refusal-watch-after-the-change refusal-watch-read-on-the-pool-after-the-change packages/api npx vitest run --reporter=verbose "$WATCH" -t "$FULL"
lab_step fault-refusal-watch-after-the-change-walked refusal-watch-read-on-the-pool-after-the-change packages/api npx vitest run --reporter=verbose "$WALKED" -t "$LISTED"
lab_note "the same rule taken out, with every connection free: this passes, as it should (only a full pool shows it)"
lab_step fault-refusal-watch-after-the-change-free refusal-watch-read-on-the-pool-after-the-change packages/api npx vitest run --reporter=verbose "$WATCH" -t "refuses, naming it"

lab_note "the default branch's API files (${MASTER:0:9}) with the new cases: each must fail, for its own reason"
lab_old "$MASTER" "$OPP"
lab_step before-deal-next-step - packages/api npx vitest run --reporter=verbose "$DEALS" -t "keeps a colleague's next step and its date"
lab_old "$MASTER" "$OPP"
lab_step before-deal-value - packages/api npx vitest run --reporter=verbose "$DEALS" -t "keeps a colleague's value"
lab_old "$MASTER" "$OPP"
lab_step before-deal-lock - packages/api npx vitest run --reporter=verbose "$DEALS" -t "judges a save under the deal's lock"
lab_old "$MASTER" "$OPP"
lab_step before-deal-two-at-once - packages/api npx vitest run --reporter=verbose "$DEALS" -t "lets exactly one of two saves"
lab_old "$MASTER" "$CWD" "$CWR"
lab_step before-competitor-address-put-back - packages/api npx vitest run --reporter=verbose "$WATCH" -t "never puts back an address"
lab_old "$MASTER" "$CWD" "$CWR"
lab_step before-competitor-refusal - packages/api npx vitest run --reporter=verbose "$WATCH" -t "refuses, naming it"
lab_old "$MASTER" "$CWD" "$CWR"
lab_step before-competitor-lock - packages/api npx vitest run --reporter=verbose "$WATCH" -t "judges what a change saw under the venue's lock"
lab_old "$MASTER" "$CWD" "$CWR"
lab_step before-allow-check-lock - packages/api npx vitest run --reporter=verbose "$WATCH" -t "judges the weekly check under the venue's lock"
lab_old "$MASTER" "$CWD" "$CWR"
lab_step before-allow-other-site - packages/api npx vitest run --reporter=verbose "$WATCH" -t "never allows the weekly check for a site a colleague put in"
lab_old "$MASTER" "$CWD" "$CWR"
lab_step before-allow-named-site-lock - packages/api npx vitest run --reporter=verbose "$WATCH" -t "judges the site an allow names under the venue's lock"
lab_old "$MASTER" "$CWD" "$CWR"
lab_step before-full-pool-refusal - packages/api npx vitest run --reporter=verbose "$WATCH" -t "$FULL"
lab_old "$MASTER" packages/api/src/services/client-search.ts packages/api/src/services/commercial-pipeline.ts
lab_step before-archived-won - packages/api npx vitest run --reporter=verbose "$PROFILE" -t "knows a won deal as won once it is archived"
lab_note "on the default branch these pass, as they should: a reason-only save made in turn, two fields saved in turn, and the weekly check allowed and cleared in turn"
lab_old "$MASTER" "$CWD" "$CWR"
lab_step before-competitor-in-turn - packages/api npx vitest run --reporter=verbose "$WATCH" -t "keeps a colleague's price page"
lab_old "$MASTER" "$OPP"
lab_step before-deal-two-fields - packages/api npx vitest run --reporter=verbose "$DEALS" -t "saves two people's changes to two different fields"
lab_old "$MASTER" "$CWD" "$CWR"
lab_step before-allow-check-in-turn - packages/api npx vitest run --reporter=verbose "$WATCH" -t "never leaves the weekly check on"
