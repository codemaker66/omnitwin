set -euo pipefail

if [ -z "${CRON_TOKEN}" ]; then
  echo "::error title=DIARY_CRON_TOKEN is not set::The repository secret DIARY_CRON_TOKEN is missing, so the pass cannot authenticate. Nothing was sent. Set the same value on the Railway API service and as this repository's Actions secret."
  exit 1
fi
if [ "${#CRON_TOKEN}" -lt 32 ]; then
  echo "::error title=DIARY_CRON_TOKEN is too short::The secret has fewer than 32 characters; the API refuses such a token. Nothing was sent."
  exit 1
fi
case "${DRY_RUN}" in
  true|false) ;;
  *) echo "::error::Unexpected dry-run value '${DRY_RUN}'. Nothing was sent."; exit 1 ;;
esac

mode="dry run (nothing will be sent)"
[ "${DRY_RUN}" = "false" ] && mode="real pass (reminders will be emailed)"
echo "Calling ${API_URL}/admin/diary/hold-reminders as a ${mode}"

# The token travels in a header read from the environment and is
# never echoed. The body and the status are captured separately so a
# failure can name the API's reason without printing its payload.
if ! http_status=$(
  curl -sS -o response.json -w '%{http_code}' \
    --max-time 120 \
    --retry 2 --retry-delay 5 --retry-connrefused \
    -X POST "${API_URL}/admin/diary/hold-reminders" \
    -H "Authorization: Bearer ${CRON_TOKEN}" \
    -H "Content-Type: application/json" \
    -d "{\"dryRun\": ${DRY_RUN}}"
); then
  echo "::error title=No answer from the API::${API_URL} did not answer, so nobody can say whether the pass ran. Run it again: a reminder that already went is not sent twice."
  exit 1
fi

if [ "${http_status}" != "200" ]; then
  # Only the API's error code and message: never the raw body.
  reason=$(jq -r '[.code, .error] | map(select(type == "string")) | join(": ")' response.json 2>/dev/null || true)
  case "${http_status}:${reason}" in
    401:*) hint="The API did not accept the token. DIARY_CRON_TOKEN must be set on the Railway API service and match this repository's secret exactly." ;;
    403:*) hint="The API read the request as a signed-in user without platform-admin rights." ;;
    503:EMAIL_NOT_CONFIGURED*) hint="The API cannot deliver email (RESEND_API_KEY is unset), so it refused a real pass. Nothing was sent or marked as sent." ;;
    *) hint="The API refused or failed the pass." ;;
  esac
  echo "::error title=Hold-reminder pass failed (HTTP ${http_status})::${hint} ${reason:-No reason given.}"
  exit 1
fi

if ! jq -e '.data | (.reminders | type == "array") and (.scanned | type == "number")' response.json > /dev/null; then
  echo "::error::The API answered 200 without a pass summary. Treating the run as failed."
  exit 1
fi

# The receipt is public (see the note on privacy above): counts by
# stage and by outcome, never a field from a single reminder.
jq -r --arg api "${API_URL}" '
  def stage: if . == 1 then "1 day before the decision" else "\(.) days before the decision" end;
  .data as $d
  | ( if $d.dryRun then "### Diary hold reminders — dry run: nothing was sent"
      else "### Diary hold reminders — real pass" end ),
    "",
    "| | |",
    "|---|---|",
    "| Provisional holds scanned | \($d.scanned) |",
    "| Reminders due | \($d.due) |",
    ( $d.reminders | map(select(.outcome != "no_owner" and .outcome != "changed")) | group_by(.daysBefore) | sort_by(-(.[0].daysBefore))[]
      | "| Due \(.[0].daysBefore | stage) | \(length) |" ),
    "| Sent by this pass | \($d.sent) |",
    ( if ($d.settledBefore // 0) > 0 then "| Settled by an earlier pass: sent, or begun and not finished (see email_sends) | \($d.settledBefore) |" else empty end ),
    "| Failed | \($d.failed) |",
    "| Due, but nobody owns the hold | \($d.noOwner // 0) |",
    ( if ($d.changed // 0) > 0 then "| Due, but the hold changed before its reminder went | \($d.changed) |" else empty end ),
    "| Email delivery on the API | \(if $d.emailDelivery == "configured" then "configured" elif $d.emailDelivery == "not_configured" then "not configured: RESEND_API_KEY is unset, so a real pass would be refused" else "unknown" end) |",
    "| API | \($api) |",
    "",
    "This repository is public, so this summary names no hold, client or person. The holds are in the Diary under Decisions due, which lists every hold whose decision falls in the next seven days, with its owner."
' response.json > summary.md

cat summary.md
cat summary.md >> "${GITHUB_STEP_SUMMARY}"

if [ "$(jq -r '.data.emailDelivery' response.json)" = "not_configured" ]; then
  echo "::warning title=Email delivery is off::RESEND_API_KEY is not set on the API. A real pass will be refused until it is."
fi

# A pass that failed to deliver is not a green run.
failed=$(jq -r '.data.failed' response.json)
if [ "${failed}" != "0" ]; then
  echo "::error title=Reminders failed::${failed} reminder(s) failed to send. See the summary above and email_sends."
  exit 1
fi
