#!/usr/bin/env bash
# Audit lab: which live client the page is served. Source it after lib.sh and stack-steps.sh, from the repository root.
#   client_is today     the client file as the default branch has it (a commit on the runner only, so that a step's
#                       clean-up keeps it), everything else as the candidate has it
#   client_is new       the candidate as pushed
#   with_client <name> <function>
#                       starts the stack with that client, checks what the web server really serves, runs the function
#                       with LAB_CLIENT set, stops the stack and keeps its logs under the client's name
CLIENT_FILE=packages/web/src/lib/layout-live/live-client.ts
DEFAULT_BRANCH=f3915c8a99b8b3b6079ebf9da2b42037cacd0b16
CANDIDATE_COMMIT=$(git rev-parse HEAD)

client_is() {
  git reset --quiet --hard "$CANDIDATE_COMMIT" || return 1
  [ "$1" = new ] && return 0
  git fetch --quiet --depth=1 origin "$DEFAULT_BRANCH" && git checkout --quiet FETCH_HEAD -- "$CLIENT_FILE" || return 1
  git diff --cached --quiet && { echo "the default branch's client is the candidate's: nothing to compare"; return 1; }
  git -c user.name=lab -c user.email=lab -c core.hooksPath=/dev/null commit --quiet -m "the live client as the default branch has it"
}

# What the web server hands the page: the new client alone keeps a copy in hand while a save is out.
served_client() {
  local text
  text=$(curl -s --max-time 30 "http://127.0.0.1:5175/src/lib/layout-live/live-client.ts")
  if [ "${#text}" -lt 5000 ]; then echo "unreadable"; return; fi
  if printf '%s' "$text" | grep -q "inHand"; then echo "new"; else
    if printf '%s' "$text" | grep -q "refetchAgain"; then echo "today"; else echo "neither"; fi
  fi
}

with_client() {
  local client="$1" work="$2" served
  lab_note "=== the client: $client"
  if ! client_is "$client"; then lab_note "the client could not be set to $client: this half did not run"; return 0; fi
  lab_step "$client-stack-up" - . bash .audit-lab/stack.sh up
  grep -a -E '^(stack|    warm) \|' "$LAB_OUT/logs/$LAB_CHAIN-$client-stack-up.log" || true
  if [ ! -f "$LAB_OUT/stack/ready.env" ]; then
    lab_note "$(grep -a -m 1 '^the stack did not start' "$LAB_OUT/logs/$LAB_CHAIN-$client-stack-up.log" || echo 'the stack did not start and printed no reason'): this half did not run"
  else
    served=$(served_client)
    lab_note "the web server serves the client: $served"
    if [ "$served" = "$client" ]; then
      export LAB_CLIENT="$client"
      "$work"
    else
      lab_note "that is not the client asked for: this half did not run"
    fi
  fi
  bash .audit-lab/stack.sh down
  rm -f "$LAB_OUT/stack/ready.env"
  mv "$LAB_OUT/stack" "$LAB_OUT/stack-$client"
}

cases_to_table() {
  while IFS= read -r line; do lab_note "$line"; done < <(node .audit-lab/cases.mjs "$LAB_OUT/browsers/$1/results.json" "$1")
}

times_to_table() {
  local log="$LAB_OUT/logs/$LAB_CHAIN-$1.log" times
  times=$(sed 's/\x1b\[[0-9;]*m//g' "$log" | awk '/\[layout-live\] latencies/ { on = 1; next } on && /: -?[0-9.]+ ms$/ { print; next } on { exit }' | paste -sd ';' | sed 's/;/; /g')
  lab_note "$1, measured: ${times:-no times (its two-person part did not reach its end)}"
}

longer_waits_run() {
  node .audit-lab/longer-waits.mjs packages/web/e2e/layout-live-coediting.spec.ts packages/web/e2e/zz-lab-coediting-longer-waits.spec.ts || return 1
  bash .audit-lab/run-browsers.sh "$1" e2e/zz-lab-coediting-longer-waits.spec.ts
}

# The committed spec with longer waits and a real cut-off, then the count of the page's own reads of its layout.
coediting_and_reads() {
  export LAB_SPEC_LIMIT=720
  lab_step "$LAB_CLIENT-longer-waits" - . longer_waits_run "$LAB_CLIENT-longer-waits"
  cases_to_table "$LAB_CLIENT-longer-waits"; times_to_table "$LAB_CLIENT-longer-waits"
  export LAB_SPEC_LIMIT=360
  lab_probe zz-lab-live-stack.ts packages/web/e2e/zz-lab-live-stack.ts
  lab_probe zz-lab-layout-reads.spec.ts packages/web/e2e/zz-lab-layout-reads.spec.ts
  lab_step "$LAB_CLIENT-reads" - . bash .audit-lab/run-browsers.sh "$LAB_CLIENT-reads" e2e/zz-lab-layout-reads.spec.ts
  cases_to_table "$LAB_CLIENT-reads"
  notes_to_table "reads-$LAB_CLIENT.txt" "the count of reads wrote nothing"
}
