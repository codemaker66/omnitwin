#!/usr/bin/env bash
# Which visitors' drafts the tests before have left in the platform database, and when each was last saved.
set -u
q() { PGPASSWORD=postgres psql --host=127.0.0.1 --port=55477 --username=postgres --dbname=venviewer_platform_test --no-psqlrc --set=ON_ERROR_STOP=1 --command="$1"; }
q "SELECT count(*) AS drafts, count(*) FILTER (WHERE updated_at < now() - interval '1001 hours') AS older_than_1001_hours FROM configurations WHERE is_public_preview"
q "SELECT c.name, c.review_status, c.plan_format, c.created_at, c.updated_at, c.deleted_at IS NOT NULL AS deleted, c.user_id IS NULL AS nobodys, v.name AS venue, s.name AS room FROM configurations c LEFT JOIN venues v ON v.id = c.venue_id LEFT JOIN spaces s ON s.id = c.space_id WHERE c.is_public_preview AND c.updated_at < now() - interval '1001 hours' ORDER BY c.updated_at"
