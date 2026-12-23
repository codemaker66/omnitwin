set -euo pipefail

if [ -z "${CRON_TOKEN}" ]; then
  echo "::error title=COMPETITOR_WATCH_CRON_TOKEN is not set::The repository secret is missing, so the pass cannot authenticate. Nothing was read. Set the same value on the Railway API service and as this repository's Actions secret."
  exit 1
fi
if [ "${#CRON_TOKEN}" -lt 32 ]; then
  echo "::error title=COMPETITOR_WATCH_CRON_TOKEN is too short::The secret has fewer than 32 characters; the API refuses such a token. Nothing was read."
  exit 1
fi

echo "Calling ${API_URL}/admin/competitor-watch/page-checks"

# The token travels in a header read from the environment and is
# never echoed. The body and the status are captured separately so
# a failure can name the API's reason without printing its payload.
# Asked once: a page a failed pass had begun is held for 15 minutes,
# so a second try straight after would find nothing due and end green.
if ! http_status=$(
  curl -sS -o response.json -w '%{http_code}' \
    --max-time 300 \
    -X POST "${API_URL}/admin/competitor-watch/page-checks" \
    -H "Authorization: Bearer ${CRON_TOKEN}" \
    -H "Content-Type: application/json" \
    -d '{}'
); then
  echo "::error title=No answer from the API::${API_URL} did not answer, so nobody can say whether the pass ran. Run it again in 15 minutes: a page it had begun is held until then, and one read this week is not read twice."
  exit 1
fi

if [ "${http_status}" != "200" ]; then
  reason=$(jq -r '[.code, .error] | map(select(type == "string")) | join(": ")' response.json 2>/dev/null || true)
  case "${http_status}" in
    401) hint="The API did not accept the token. COMPETITOR_WATCH_CRON_TOKEN must be set on the Railway API service and match this repository's secret exactly." ;;
    403) hint="The API read the request as a signed-in user without platform-admin rights." ;;
    *) hint="The API refused or failed the pass. A page it had begun is held for 15 minutes; run it again after that." ;;
  esac
  echo "::error title=Page-check pass failed (HTTP ${http_status})::${hint} ${reason:-No reason given.}"
  exit 1
fi

if ! jq -e '.data | (.pages | type == "number") and (.outcomes | type == "object")' response.json > /dev/null; then
  echo "::error::The API answered 200 without a pass summary. Treating the run as failed."
  exit 1
fi

# Counts only: the summary is public.
jq -r '
  .data as $d
  | "### Competitor page check",
    "",
    "| | |",
    "|---|---|",
    "| Pages due and allowed | \($d.pages) |",
    ( $d.outcomes | to_entries | sort_by(.key)[] | "| \(.key | gsub("_"; " ")) | \(.value) |" ),
    "",
    "This repository is public, so this summary names no venue, competitor or page. Results are on each venue Pricing desk."
' response.json > summary.md

cat summary.md
cat summary.md >> "${GITHUB_STEP_SUMMARY}"
