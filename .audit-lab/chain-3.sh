#!/usr/bin/env bash
# Two people working for three minutes from a fixed seed, over an ordinary link and over a slow one, with today's
# client and then with the new one. Judged by whether both screens and the database end with the same layout; the
# requests of each person's busiest minute, the saves refused and the questions asked are written down.
set -u
. .audit-lab/lib.sh
. .audit-lab/stack-steps.sh
. .audit-lab/client.sh
trap 'bash .audit-lab/stack.sh down' EXIT

two_people() {
  export LAB_SPEC_LIMIT=1080
  rm -f "$LAB_OUT/notes/two-people.txt" "$LAB_OUT/notes/two-people.jsonl"
  lab_probe zz-lab-live-stack.ts packages/web/e2e/zz-lab-live-stack.ts
  lab_probe zz-lab-two-people.spec.ts packages/web/e2e/zz-lab-two-people.spec.ts
  lab_step "$LAB_CLIENT-two-people" - . bash .audit-lab/run-browsers.sh "$LAB_CLIENT-two-people" e2e/zz-lab-two-people.spec.ts
  cases_to_table "$LAB_CLIENT-two-people"
  notes_to_table two-people.txt "the sessions wrote nothing"
  local kind
  for kind in txt jsonl; do
    if [ -f "$LAB_OUT/notes/two-people.$kind" ]; then mv "$LAB_OUT/notes/two-people.$kind" "$LAB_OUT/notes/two-people-$LAB_CLIENT.$kind"; fi
  done
}

with_client today two_people
with_client new two_people
