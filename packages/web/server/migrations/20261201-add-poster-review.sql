-- Add the poster selection review to the dedicated Trades Hall review database (1 December 2026).
-- Run as the database owner on the review databases only (production trades_hall_card_review and the
-- preview/test database), never on the venue database. It adds a new schema and leaves card_review untouched.
-- The existing restricted runtime role receives exactly the card review's privileges on the new tables:
-- no deletion of responses, no DDL.
\ir ../poster-review-schema.sql
GRANT USAGE ON SCHEMA poster_review TO card_review_runtime;
GRANT SELECT, INSERT, UPDATE ON poster_review.responses TO card_review_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON poster_review.rate_limits TO card_review_runtime;
