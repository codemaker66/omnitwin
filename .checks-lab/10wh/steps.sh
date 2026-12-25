# Both sites on one machine: this change, and the same tree with the page's old code. The database is this machine's own; its made-up venue takes the
# address name that the drawings belong to, so that the page shows them.
source "$(dirname "${BASH_SOURCE[0]}")/lab.sh"
nproc; free -m | sed -n 2p; lscpu | grep "Model name"
timed db_up || exit 1
timed small || exit 1
timed fill tenx_busy 0.1 || exit 1
psql -q -X -d tenx_busy -v ON_ERROR_STOP=1 <<'SQL' || exit 1
UPDATE venues SET slug = 'trades-hall-glasgow' WHERE id = '7a000000-0000-4000-8000-000000000001';
UPDATE spaces SET slug = 'grand-hall', name = 'Grand Hall' WHERE venue_id = '7a000000-0000-4000-8000-000000000001' AND slug = 'assembly-hall';
SQL
PLAN=$(psql -X -t -A -d tenx_busy -c "select c.id from configurations c join spaces s on s.id = c.space_id where s.slug = 'grand-hall' and c.venue_id = '7a000000-0000-4000-8000-000000000001' and c.review_status in ('approved', 'draft') and exists (select 1 from placed_objects p where p.configuration_id = c.id) order by c.id limit 1")
say "plan $PLAN"
timed chromium_in || exit 1
timed site_build after || exit 1
# Does the API give what the two pages need?
asks() { local p; for p in "venues/7a000000-0000-4000-8000-000000000001" "configurations/$PLAN" "hallkeeper/$PLAN/v2"; do curl -s -o "$LAB/logs/ask.json" -w "  /$p: %{http_code}, %{size_download} bytes, %{time_total} s\n" -H 'Authorization: Bearer {"id":"7a000000-0000-4000-8000-000000000011","email":"admin@example.test","name":"Made Up","role":"admin","platformRole":"none","venueId":"7a000000-0000-4000-8000-000000000001"}' "http://127.0.0.1:3631/$p"; done; }
