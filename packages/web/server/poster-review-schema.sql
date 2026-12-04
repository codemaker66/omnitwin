-- The poster selection review (venviewer.com/poster-selections-wedding/, -corporate/, -wedding-2/ and -corporate-2/).
-- It lives in the dedicated Trades Hall review database beside card_review, never in the venue database.
CREATE SCHEMA IF NOT EXISTS poster_review;
CREATE TABLE IF NOT EXISTS poster_review.responses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  deck text NOT NULL CHECK (deck IN ('wedding', 'corporate', 'wedding-2', 'corporate-2')),
  session_hash text NOT NULL CHECK (session_hash ~ '^[a-f0-9]{64}$'),
  reviewer_name text NOT NULL CHECK (length(reviewer_name) BETWEEN 1 AND 100),
  favourites text[] NOT NULL DEFAULT '{}' CHECK (cardinality(favourites) <= 20),
  top_pick text,
  comments jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(comments) = 'object'),
  general_comment text NOT NULL DEFAULT '' CHECK (length(general_comment) <= 2000),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (deck, session_hash),
  -- Each collection's own twenty IDs: w01-w20 weddings, c01-c20 corporate events, m01-m20 the second wedding
  -- collection, h01-h20 the second corporate collection (migrations/20261202-add-second-collections.sql).
  CHECK (array_to_string(favourites, ',') ~ CASE deck
    WHEN 'wedding' THEN '^(w(0[1-9]|1[0-9]|20)(,w(0[1-9]|1[0-9]|20))*)?$'
    WHEN 'corporate' THEN '^(c(0[1-9]|1[0-9]|20)(,c(0[1-9]|1[0-9]|20))*)?$'
    WHEN 'wedding-2' THEN '^(m(0[1-9]|1[0-9]|20)(,m(0[1-9]|1[0-9]|20))*)?$'
    WHEN 'corporate-2' THEN '^(h(0[1-9]|1[0-9]|20)(,h(0[1-9]|1[0-9]|20))*)?$'
    ELSE '^$' END),
  CHECK (top_pick IS NULL OR top_pick = ANY (favourites))
);
CREATE TABLE IF NOT EXISTS poster_review.rate_limits (
  key text NOT NULL CHECK (key ~ '^[a-f0-9]{64}$'),
  window_start timestamptz NOT NULL,
  count integer NOT NULL CHECK (count > 0),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (key, window_start)
);
CREATE INDEX IF NOT EXISTS poster_review_rate_expiry ON poster_review.rate_limits (expires_at);
CREATE INDEX IF NOT EXISTS poster_review_deck_updated ON poster_review.responses (deck, updated_at DESC);
