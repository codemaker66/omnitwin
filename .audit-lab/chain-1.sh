#!/usr/bin/env bash
# Scenes: what a person should get when two people work on one event over a bad connection, on this ribbon and on the
# one before it; what is left of an option that is called off, on PostgreSQL; and seven rules of a real browser.
set -u
. .audit-lab/lib.sh
. .audit-lab/steps.sh

lab_note "each scene asks for what a person should get: a failing scene is a finding, not a broken step"
scenes scenes-on-this-ribbon
scenes scenes-on-the-ribbon-before before
lab_note "the route and the Diary on PostgreSQL: an option called off after its Doors were set"
route_case called-off-option-on-postgres
lab_note "a real browser: where keys go when a focused button goes or is disabled, what a read-only field takes, and how a drag ends"
lab_step install-a-browser - . timeout -k 15 420 pnpm --filter @omnitwin/web exec playwright install --with-deps chromium
lab_step page-keys - packages/web timeout -k 15 120 node ../../.audit-lab/probes/page-keys.mjs
