#!/usr/bin/env bash
# The two nightly passes' own scripts, each run against a stand-in `curl`: what
# they say, and whether the run ends green, for every way the API can answer.
set -uo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
work=$(mktemp -d); mkdir "$work/bin"
cat > "$work/bin/curl" <<'STUB'
#!/usr/bin/env bash
echo asked >> "$STUB_CALLS"
printf '%s\n' "$*" >> "$STUB_CALLS.args"
[ "${STUB_EXIT:-0}" != 0 ] && { echo "curl: (28) timed out" >&2; exit "$STUB_EXIT"; }
printf '%s' "$STUB_BODY" > response.json
printf '%s' "$STUB_STATUS"
STUB
chmod +x "$work/bin/curl"
token=$(printf 'k%.0s' {1..40}); failed=0; ran=0
# check <name> <script> <expected exit> <times asked> <text it must say> [VAR=value]...
check() {
  local name=$1 script=$2 want=$3 asked=$4 says=$5; shift 5
  local dir="$work/$ran"; mkdir "$dir"; : > "$dir/calls"; : > "$dir/step.md"; ran=$((ran + 1))
  ( cd "$dir" && env PATH="$work/bin:$PATH" STUB_CALLS="$dir/calls" GITHUB_STEP_SUMMARY="$dir/step.md" API_URL=https://api.example.test \
      CRON_TOKEN="$token" DRY_RUN=true "$@" bash "$here/$script" ) > "$dir/out" 2>&1
  local got=$? times; times=$(wc -l < "$dir/calls")
  if [ "$got" = "$want" ] && [ "$times" = "$asked" ] && grep -qF -- "$says" "$dir/out" && ! grep -qF "$token" "$dir/out" "$dir/step.md"; then
    echo "ok   $name"
  else
    failed=$((failed + 1)); echo "FAIL $name: exit $got (wanted $want), asked $times (wanted $asked), wanted to read: $says"; sed 's/^/     /' "$dir/out"
  fi
}
D=wf-diary-hold-reminders.sh; C=wf-competitor-page-check.sh
pass() { printf '{"data":{"dryRun":%s,"scanned":7,"due":3,"sent":%s,"settledBefore":%s,"failed":%s,"noOwner":1,"changed":0,"emailDelivery":"%s","reminders":[{"daysBefore":7,"outcome":"sent"},{"daysBefore":1,"outcome":"sent"},{"daysBefore":1,"outcome":"no_owner"}]}}' "$1" "$2" "$3" "$4" "$5"; }
check "a dry run"                      $D 0 1 "dry run: nothing was sent"              STUB_STATUS=200 STUB_BODY="$(pass true 0 0 0 configured)"
check "its count by stage"             $D 0 1 "| Due 1 day before the decision | 1 |"   STUB_STATUS=200 STUB_BODY="$(pass true 0 0 0 configured)"
check "a real pass"                    $D 0 1 "| Sent by this pass | 2 |"               STUB_STATUS=200 STUB_BODY="$(pass false 2 0 0 configured)" DRY_RUN=false
check "what an earlier pass settled"   $D 0 1 "| Settled by an earlier pass: sent, or begun and not finished (see email_sends) | 2 |"  STUB_STATUS=200 STUB_BODY="$(pass false 0 2 0 configured)" DRY_RUN=false
check "a reminder that failed"         $D 1 1 "Reminders failed"                       STUB_STATUS=200 STUB_BODY="$(pass false 1 0 1 configured)" DRY_RUN=false
check "no email delivery"              $D 0 1 "Email delivery is off"                  STUB_STATUS=200 STUB_BODY="$(pass true 0 0 0 not_configured)"
check "a refused real pass"            $D 1 1 "EMAIL_NOT_CONFIGURED: No mail"           STUB_STATUS=503 STUB_BODY='{"code":"EMAIL_NOT_CONFIGURED","error":"No mail"}' DRY_RUN=false
check "a database too busy to answer"  $D 1 1 "The API refused or failed the pass. DB_POOL_FULL: Busy" STUB_STATUS=503 STUB_BODY='{"code":"DB_POOL_FULL","error":"Busy"}' DRY_RUN=false
check "a refused token"                $D 1 1 "did not accept the token"               STUB_STATUS=401 STUB_BODY='{"code":"UNAUTHORIZED"}'
check "a refusal that is not JSON"     $D 1 1 "No reason given."                       STUB_STATUS=502 STUB_BODY='<html>bad gateway</html>'
check "no answer"                      $D 1 1 "nobody can say whether the pass ran"    STUB_EXIT=28
check "200 without a summary"          $D 1 1 "without a pass summary"                 STUB_STATUS=200 STUB_BODY='{"data":{}}'
check "a mode it does not know"        $D 1 0 "Unexpected dry-run value 'yes'"         DRY_RUN=yes
check "no token"                       $D 1 0 "DIARY_CRON_TOKEN is not set"            CRON_TOKEN=
check "a short token"                  $D 1 0 "DIARY_CRON_TOKEN is too short"          CRON_TOKEN=short
check "a page check"                   $C 0 1 "| not modified | 2 |"                   STUB_STATUS=200 STUB_BODY='{"data":{"pages":3,"outcomes":{"not_modified":2,"read":1}}}'
check "nothing due"                    $C 0 1 "| Pages due and allowed | 0 |"           STUB_STATUS=200 STUB_BODY='{"data":{"pages":0,"outcomes":{}}}'
check "a page check that failed"       $C 1 1 "held for 15 minutes"                    STUB_STATUS=500 STUB_BODY='{"error":"Internal"}'
check "a page check with no answer"    $C 1 1 "nobody can say whether the pass ran"    STUB_EXIT=28
check "a page check without a summary" $C 1 1 "without a pass summary"                 STUB_STATUS=200 STUB_BODY='{"data":{"pages":"3"}}'
check "a page check without a token"   $C 1 0 "COMPETITOR_WATCH_CRON_TOKEN is not set" CRON_TOKEN=
echo "$ran cases, $failed failed"
[ "$failed" = 0 ]
