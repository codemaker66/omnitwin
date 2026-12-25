-- Made-up people with every kind of tie the 24-month search tells apart, tied by chance: tenx.cases(tag, venue, other tag, people, how dense, how much is recent, cutoff).
-- Shared addresses and numbers, near deals, households, merged, erased and deleted people, records of another venue, times on the cutoff itself. Only on my own copies.
\set ON_ERROR_STOP 1
SET client_min_messages = warning;
CREATE SCHEMA IF NOT EXISTS tenx;
CREATE TABLE IF NOT EXISTS tenx.case_people (id uuid PRIMARY KEY, tag text);
-- One of the n records of a kind, or none; now and then one of another venue, which the API never writes.
CREATE OR REPLACE FUNCTION tenx.ref(tag text, other text, kind text, n int, p float8) RETURNS uuid LANGUAGE sql VOLATILE AS
$$ SELECT CASE WHEN random() < p THEN md5((CASE WHEN random() < 0.04 THEN other ELSE tag END) || kind || (1 + floor(random() * n))::int)::uuid END $$;
CREATE OR REPLACE FUNCTION tenx.mail(tag text, n int, p float8) RETURNS text LANGUAGE sql VOLATILE AS
$$ SELECT CASE WHEN random() < p THEN (SELECT CASE WHEN r < 0.2 THEN upper(a) WHEN r < 0.3 THEN initcap(a) ELSE a END FROM (SELECT 'case.' || tag || '.' || floor(random() * n)::int || '@example.test' AS a, random() AS r) x) WHEN random() < 0.1 THEN '' END $$;
CREATE OR REPLACE FUNCTION tenx.phone(tag text, n int, p float8) RETURNS text LANGUAGE sql VOLATILE AS
$$ SELECT CASE WHEN random() < p THEN (SELECT (ARRAY['+44 7' || a, '07' || a, '(07' || left(a, 3) || ') ' || substr(a, 4), right(a, 6), '00447' || a])[1 + floor(random() * 5)::int]
   FROM (SELECT lpad((abs(hashtext(tag)) % 1000)::text, 3, '0') || lpad((100000 + floor(random() * n)::int)::text, 6, '0') AS a) x) END $$;
-- Mostly long ago; now and then recent, on the cutoff, or a thousandth of a second to either side of it.
CREATE OR REPLACE FUNCTION tenx.time(recent float8, cut timestamptz) RETURNS timestamptz LANGUAGE sql VOLATILE AS
$$ SELECT CASE WHEN r < recent THEN cut + random() * interval '23 months' WHEN r < recent + 0.02 THEN cut WHEN r < recent + 0.03 THEN cut - interval '1 millisecond' WHEN r < recent + 0.04 THEN cut + interval '1 millisecond' ELSE cut - random() * interval '4 years' END FROM (SELECT random() AS r) x $$;
CREATE OR REPLACE PROCEDURE tenx.cases(t text, v uuid, o text, n int, d float8, r float8, cut timestamptz) LANGUAGE plpgsql AS $$
DECLARE ne int := n + n / 2; na int := greatest(n / 3, 1); nl int := greatest(n / 2, 1); mails int := greatest((n * (1.6 - d))::int, 2); phones int := greatest((n * (1.2 - d))::int, 2); room uuid; h text := repeat('a', 64);
BEGIN
  INSERT INTO venues (id, name, slug, address) SELECT v, 'Made-up venue ' || t, 'case-' || t, '1 Example Street' WHERE NOT EXISTS (SELECT 1 FROM venues WHERE id = v);
  room := md5(t || 'room')::uuid;
  INSERT INTO spaces (id, venue_id, name, slug, width_m, length_m, height_m, floor_plan_outline) VALUES (room, v, 'Made-up room ' || t, 'case-' || t, 8, 12, 4, '[{"x":0,"y":0},{"x":8,"y":0},{"x":8,"y":12},{"x":0,"y":12}]');
  INSERT INTO contacts (id, venue_id, name, email, phone, created_at, updated_at, last_contact_at, deleted_at, erased_at, merged_into_id)
  SELECT md5(t || 'c' || i)::uuid, v, 'Made Up ' || t || ' ' || i, nullif(tenx.mail(t, mails, 0.7), ''), tenx.phone(t, phones, 0.5), tenx.time(r, cut), cut - interval '4 years',
    CASE WHEN random() < 0.7 THEN tenx.time(r, cut) END, CASE WHEN random() < 0.05 THEN cut END, CASE WHEN random() < 0.04 THEN cut END,
    CASE WHEN random() < 0.06 THEN md5(t || 'c' || (1 + i % n))::uuid END FROM generate_series(1, n) i;
  UPDATE contacts SET merged_into_id = NULL WHERE merged_into_id = id;
  INSERT INTO tenx.case_people SELECT md5(t || 'c' || i)::uuid, t FROM generate_series(1, n) i;
  INSERT INTO contact_points (venue_id, contact_id, kind, value, display_value)
  SELECT v, c, k, x, x FROM (SELECT md5(t || 'c' || (1 + floor(random() * n))::int)::uuid AS c, k, CASE k WHEN 'email' THEN tenx.mail(t, mails, 1) ELSE tenx.phone(t, phones, 1) END AS x
    FROM generate_series(1, (n * (0.4 + d))::int) i, unnest(ARRAY['email', 'phone']) k) y ON CONFLICT DO NOTHING;
  INSERT INTO client_accounts (id, venue_id, name, kind, primary_contact_id) SELECT md5(t || 'a' || i)::uuid, v, 'Made Up Account ' || i, CASE WHEN random() < 0.5 THEN 'household' ELSE 'organisation' END, tenx.ref(t, o, 'c', n, 0.6) FROM generate_series(1, na) i;
  INSERT INTO account_memberships (venue_id, contact_id, client_account_id) SELECT v, tenx.ref(t, o, 'c', n, 1), tenx.ref(t, o, 'a', na, 1) FROM generate_series(1, (n * 0.6)::int) ON CONFLICT DO NOTHING;
  INSERT INTO configurations (id, space_id, venue_id, name, layout_style) SELECT md5(t || 'l' || i)::uuid, room, v, 'Made-up plan ' || i, 'custom' FROM generate_series(1, nl) i;
  INSERT INTO events (id, venue_id, name, client_account_id, opportunity_id, made_for_kind, made_for_id, created_at, updated_at)
  SELECT md5(t || 'v' || i)::uuid, CASE WHEN random() < 0.03 THEN md5(o || 'venue')::uuid ELSE v END, 'Made-up event ' || i, tenx.ref(t, o, 'a', na, 0.35 * d), tenx.ref(t, o, 'o', n, 0.5 * d), k,
    CASE k WHEN 'enquiry' THEN tenx.ref(t, o, 'e', ne, 1) WHEN 'opportunity' THEN tenx.ref(t, o, 'o', n, 1) WHEN 'proposal' THEN tenx.ref(t, o, 'p', n, 1) END, cut - interval '3 years', cut - interval '3 years'
  FROM (SELECT i, CASE WHEN random() < 0.5 * d THEN (ARRAY['enquiry', 'opportunity', 'proposal'])[1 + floor(random() * 3)::int] END AS k FROM generate_series(1, n) i) x;
  INSERT INTO enquiries (id, venue_id, space_id, configuration_id, state, name, email, guest_email, guest_phone, contact_id, event_id, created_at, updated_at)
  SELECT md5(t || 'e' || i)::uuid, v, room, tenx.ref(t, o, 'l', nl, 0.5 * d), 'submitted', 'Made Up ' || i, m, CASE WHEN m IS NULL AND random() < 0.7 THEN (ARRAY[NULL, '', '  '])[1 + floor(random() * 3)::int] ELSE tenx.mail(t, mails, 0.4) END,
    CASE WHEN m IS NULL OR btrim(m) = '' THEN tenx.phone(t, phones, 1) ELSE tenx.phone(t, phones, 0.4) END, tenx.ref(t, o, 'c', n, 0.45), tenx.ref(t, o, 'v', n, 0.5 * d), at, greatest(at, tenx.time(r / 2, cut))
  FROM (SELECT i, tenx.mail(t, mails, 0.65) AS m, tenx.time(r, cut) AS at FROM generate_series(1, ne) i) x;
  INSERT INTO opportunities (id, venue_id, primary_contact_id, source_enquiry_id, client_account_id, title, stage, event_id, created_at, updated_at)
  SELECT md5(t || 'o' || i)::uuid, v, tenx.ref(t, o, 'c', n, 0.6), tenx.ref(t, o, 'e', ne, 0.8 * d), tenx.ref(t, o, 'a', na, 0.2), 'Made-up deal ' || i, CASE WHEN ev IS NOT NULL OR random() < 0.5 THEN 'lost' ELSE 'new' END, ev, tenx.time(r, cut), tenx.time(r / 2, cut)
  FROM (SELECT i, tenx.ref(t, o, 'v', n, 0.4 * d) AS ev FROM generate_series(1, n) i) x;
  INSERT INTO proposals (id, venue_id, enquiry_id, opportunity_id, configuration_id, event_id, title, status, sent_at, created_at, updated_at)
  SELECT md5(t || 'p' || i)::uuid, v, tenx.ref(t, o, 'e', ne, 0.6 * d), tenx.ref(t, o, 'o', n, 0.6), tenx.ref(t, o, 'l', nl, 0.7 * d), tenx.ref(t, o, 'v', n, 0.4 * d), 'Made-up proposal ' || i, CASE WHEN s IS NULL THEN 'draft' ELSE 'sent' END, s, tenx.time(r, cut), tenx.time(r / 2, cut)
  FROM (SELECT i, CASE WHEN random() < 0.4 THEN tenx.time(r, cut) END AS s FROM generate_series(1, n) i) x;
  INSERT INTO event_configuration_links (event_id, configuration_id, link_type) SELECT tenx.ref(t, o, 'v', n, 1), tenx.ref(t, o, 'l', nl, 1), 'source_configuration' FROM generate_series(1, (n * d)::int) ON CONFLICT DO NOTHING;
  INSERT INTO event_link_joins (venue_id, subject_kind, subject_id, event_id, path, event_made, undone_at)
  SELECT v, k, CASE k WHEN 'enquiry' THEN tenx.ref(t, o, 'e', ne, 1) WHEN 'opportunity' THEN tenx.ref(t, o, 'o', n, 1) ELSE tenx.ref(t, o, 'p', n, 1) END, tenx.ref(t, o, 'v', n, 1), 'new_event', random() < 0.75, CASE WHEN random() < 0.25 THEN cut END
  FROM (SELECT (ARRAY['enquiry', 'opportunity', 'proposal'])[1 + floor(random() * 3)::int] AS k FROM generate_series(1, (n * 0.6 * d)::int)) x ON CONFLICT DO NOTHING;
  INSERT INTO bookings (id, venue_id, space_id, event_id, kind, status, title, starts_at, ends_at, enquiry_id, created_at, updated_at, deleted_at)
  SELECT md5(t || 'b' || i)::uuid, v, room, CASE k WHEN 'viewing' THEN NULL WHEN 'prospect' THEN tenx.ref(t, o, 'v', n, 0.5) ELSE tenx.ref(t, o, 'v', n, 1) END, k, CASE WHEN random() < 0.6 THEN 'active' ELSE 'released' END, 'Made-up booking ' || i,
    timestamptz '2001-01-01' + i * interval '2 hours', timestamptz '2001-01-01' + i * interval '2 hours' + interval '1 hour', tenx.ref(t, o, 'e', ne, 0.6), tenx.time(r, cut), tenx.time(r / 2, cut), CASE WHEN random() < 0.1 THEN cut END
  FROM (SELECT i, (ARRAY['prospect', 'hold', 'ink', 'viewing'])[1 + floor(random() * 4)::int] AS k FROM generate_series(1, greatest((n * 0.9 * d)::int, 1)) i) x;
  INSERT INTO activities (venue_id, type, body, created_at, opportunity_id, contact_id, client_account_id, enquiry_id, event_id, booking_id)
  SELECT v, (ARRAY['note', 'call', 'email', 'meeting', 'proposal', 'system'])[1 + floor(random() * 6)::int], 'made up', tenx.time(r * 1.5, cut), CASE WHEN w = 0 THEN tenx.ref(t, o, 'o', n, 1) END, CASE WHEN w = 1 THEN tenx.ref(t, o, 'c', n, 1) END,
    CASE WHEN w = 2 THEN tenx.ref(t, o, 'a', na, 1) END, CASE WHEN w = 3 THEN tenx.ref(t, o, 'e', ne, 1) END, CASE WHEN w = 4 THEN tenx.ref(t, o, 'v', n, 1) END, CASE WHEN w = 5 THEN md5(t || 'b' || (1 + floor(random() * greatest((n * 0.9 * d)::int, 1)))::int)::uuid END
  FROM (SELECT i % 6 AS w FROM generate_series(1, n) i) x;
  INSERT INTO proposal_contract_versions (venue_id, proposal_id, version, proposal_version, proposal_version_hash, document, document_hash) SELECT v, tenx.ref(t, o, 'p', n, 1), i, 1, h, '{}', h FROM generate_series(1, greatest((n * 0.12)::int, 1)) i ON CONFLICT DO NOTHING;
  INSERT INTO proposal_deposit_requests (venue_id, proposal_id, event_id, proposal_version, proposal_version_hash, basis, quote_total_minor, amount_minor, currency) SELECT v, tenx.ref(t, o, 'p', n, 1), tenx.ref(t, o, 'v', n, 0.6), 1, h, 'amount', 100, 50, 'GBP' FROM generate_series(1, greatest((n * 0.12)::int, 1)) ON CONFLICT DO NOTHING;
  INSERT INTO proposal_comments (proposal_id, body, author_type, created_at) SELECT tenx.ref(t, o, 'p', n, 1), 'made up', 'staff', tenx.time(r, cut) FROM generate_series(1, greatest((n * 0.2)::int, 1));
END $$;
-- Four people built on purpose, each in a venue of their own, for four conditions that ties made by chance hardly ever reach: tenx.chosen(tag, cutoff). P is asked about; Q, somebody else, is in touch.
CREATE OR REPLACE PROCEDURE tenx.chosen(t text, cut timestamptz) LANGUAGE plpgsql AS $$
DECLARE k int; g text; v uuid; room uuid; p uuid; q uuid; e uuid; d uuid; ev uuid; a uuid; l uuid; old timestamptz := cut - interval '1 year';
BEGIN
  FOR k IN 1..4 LOOP
    g := t || 'chosen' || k; v := md5(g || 'venue')::uuid; room := md5(g || 'room')::uuid; p := md5(g || 'P')::uuid; q := md5(g || 'Q')::uuid; e := md5(g || 'E')::uuid; d := md5(g || 'D')::uuid; ev := md5(g || 'V')::uuid; a := md5(g || 'A')::uuid; l := md5(g || 'L')::uuid;
    INSERT INTO venues (id, name, slug, address) VALUES (v, 'Made-up venue ' || g, 'case-' || g, '1 Example Street');
    INSERT INTO spaces (id, venue_id, name, slug, width_m, length_m, height_m, floor_plan_outline) VALUES (room, v, 'Made-up room ' || g, 'case-' || g, 8, 12, 4, '[{"x":0,"y":0},{"x":8,"y":0},{"x":8,"y":12},{"x":0,"y":12}]');
    INSERT INTO contacts (id, venue_id, name, created_at, updated_at, last_contact_at) VALUES (p, v, 'Made Up P ' || g, old, old, old), (q, v, 'Made Up Q ' || g, old, old, cut + interval '1 month');
    INSERT INTO tenx.case_people VALUES (p, g), (q, g);
    IF k = 2 THEN INSERT INTO client_accounts (id, venue_id, name, kind, primary_contact_id) VALUES (a, v, 'Made Up Account ' || g, 'organisation', p); END IF;
    IF k = 3 THEN INSERT INTO configurations (id, space_id, venue_id, name, layout_style) VALUES (l, room, v, 'Made-up plan ' || g, 'custom'); END IF;
    -- 1: their enquiry's booking stands in the event of a deal that Q leads. 2: the same event, but of P's own account.
    -- 3: their enquiry's event is laid out from the plan of a deal that Q leads. 4: their enquiry's own deal points at a booked event.
    INSERT INTO events (id, venue_id, name, client_account_id, opportunity_id, created_at, updated_at) VALUES (ev, v, 'Made-up event ' || g, CASE WHEN k = 2 THEN a END, CASE WHEN k <= 2 THEN d END, old, old);
    INSERT INTO enquiries (id, venue_id, space_id, state, name, email, contact_id, event_id, created_at, updated_at) VALUES (e, v, room, 'submitted', 'Made Up ' || g, 'nobody.' || g || '@example.test', p, CASE WHEN k = 3 THEN ev END, old, old);
    INSERT INTO opportunities (id, venue_id, primary_contact_id, source_enquiry_id, title, stage, event_id, created_at, updated_at) VALUES (d, v, CASE WHEN k = 4 THEN p ELSE q END, e, 'Made-up deal ' || g, 'lost', CASE WHEN k = 4 THEN ev END, old, old);
    IF k = 3 THEN
      INSERT INTO proposals (id, venue_id, opportunity_id, configuration_id, title, status, created_at, updated_at) VALUES (md5(g || 'O')::uuid, v, d, l, 'Made-up proposal ' || g, 'draft', old, old);
      INSERT INTO event_configuration_links (event_id, configuration_id, link_type) VALUES (ev, l, 'source_configuration');
    END IF;
    INSERT INTO bookings (id, venue_id, space_id, event_id, kind, status, title, starts_at, ends_at, enquiry_id, created_at, updated_at) VALUES (md5(g || 'B')::uuid, v, room, ev, 'ink', 'active', 'Made-up booking ' || g, timestamptz '2003-01-01', timestamptz '2003-01-01 01:00', CASE WHEN k <= 2 THEN e END, old, old);
  END LOOP;
END $$;
