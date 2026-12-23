-- The second poster collections (2 Dec 2026): venviewer.com/poster-selections-wedding-2/ (IDs m01-m20) and
-- /poster-selections-corporate-2/ (IDs h01-h20). Additive: the wedding and corporate collections keep exactly their
-- rules. The two constraints carry the names Postgres gave them, read from both review databases on 2 Dec 2026.
-- Apply as the database owner, test first, in one transaction; the runtime role needs no new grant.
ALTER TABLE poster_review.responses DROP CONSTRAINT responses_deck_check;
ALTER TABLE poster_review.responses ADD CONSTRAINT responses_deck_check
  CHECK (deck IN ('wedding', 'corporate', 'wedding-2', 'corporate-2'));
ALTER TABLE poster_review.responses DROP CONSTRAINT responses_check;
ALTER TABLE poster_review.responses ADD CONSTRAINT responses_check
  CHECK (array_to_string(favourites, ',') ~ CASE deck
    WHEN 'wedding' THEN '^(w(0[1-9]|1[0-9]|20)(,w(0[1-9]|1[0-9]|20))*)?$'
    WHEN 'corporate' THEN '^(c(0[1-9]|1[0-9]|20)(,c(0[1-9]|1[0-9]|20))*)?$'
    WHEN 'wedding-2' THEN '^(m(0[1-9]|1[0-9]|20)(,m(0[1-9]|1[0-9]|20))*)?$'
    WHEN 'corporate-2' THEN '^(h(0[1-9]|1[0-9]|20)(,h(0[1-9]|1[0-9]|20))*)?$'
    ELSE '^$' END);
