-- A very large made-up venue for the 10x win hunt. Throwaway database on this machine only.
--   psql -v s=1.0 -f huge.sql        (s = size: 1.0 is a very large venue after ten years, 0.1 a busy ordinary one)
-- Runs after the project's own small made-up venue (seedJourneys) is in: it adds rows around that venue and a second one.
-- Everything here is invented: names from two short lists, addresses on example.test, Ofcom's made-up phone range.
\set ON_ERROR_STOP on
\timing on
SET synchronous_commit = off;
SET session_replication_role = replica;      -- no triggers, no foreign key checks while loading (they are right by construction)
SET work_mem = '256MB';
SET maintenance_work_mem = '1GB';
SELECT setseed(0.42);

DROP SCHEMA IF EXISTS tenx CASCADE;
CREATE SCHEMA tenx;
CREATE FUNCTION tenx.id(kind text, n bigint) RETURNS uuid LANGUAGE sql IMMUTABLE PARALLEL SAFE AS
-- The server only takes numbers of the standard form: version 4, variant 8 to b.
$$ SELECT overlay(overlay(md5(kind || ':' || n::text) placing '4' from 13) placing 'a' from 17)::uuid $$;
CREATE TABLE tenx.first(i int PRIMARY KEY, w text);
INSERT INTO tenx.first SELECT ordinality - 1, w FROM unnest(ARRAY[
 'Ailsa','Fiona','Morag','Isla','Catriona','Eilidh','Kirsty','Mhairi','Shona','Rhona','Callum','Hamish','Ewan','Angus','Fraser',
 'Gordon','Lachlan','Murdo','Ross','Stuart','Emma','Olivia','Amelia','Sophie','Grace','Jack','Harry','Thomas','George','James',
 'Priya','Aisha','Fatima','Zara','Meera','Arjun','Imran','Bilal','Ravi','Omar','Anna','Marta','Ewa','Zofia','Lena',
 'Piotr','Jakub','Marek','Tomasz','Adam','Chloe','Lucy','Hannah','Ruth','Helen','Peter','Paul','Mark','Simon','David']) WITH ORDINALITY AS t(w, ordinality);
CREATE TABLE tenx.last(i int PRIMARY KEY, w text);
INSERT INTO tenx.last SELECT ordinality - 1, w FROM unnest(ARRAY[
 'Smith','Brown','Wilson','Robertson','Campbell','Stewart','Thomson','Anderson','Scott','MacDonald','Reid','Murray','Clark','Taylor','Ross',
 'Young','Paterson','Watson','Morrison','Mitchell','Fraser','Walker','Miller','Duncan','Davidson','Hamilton','Johnston','Graham','Kerr','Simpson',
 'Martin','Ferguson','Hunter','Henderson','Bell','Grant','Mackenzie','Allan','MacLeod','Black','Russell','Marshall','Sutherland','Wallace','Gibson',
 'Kennedy','Gordon','Burns','Sinclair','Hughes','Craig','Jones','Williams','Khan','Ali','Singh','Patel','Ahmed','Hussain','Begum',
 'Kowalski','Nowak','Lewandowski','Kaminski','Wood','Hall','Green','Baker','Harris','King','Wright','Turner','Hill','Moore','Cooper',
 'Ward','Morris','Rogers','Cook','Bailey','Parker','Cox','Howard','Bennett','Gray','Barnes','Fisher','Powell','Long','Foster']) WITH ORDINALITY AS t(w, ordinality);
CREATE FUNCTION tenx.name(p_v int, p_n bigint) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT (SELECT f.w FROM tenx.first f WHERE f.i = (hashint8(p_n * 7 + p_v) & 2147483647) % 60) || ' ' || (SELECT l.w FROM tenx.last l WHERE l.i = (hashint8(p_n * 13 + p_v * 5) & 2147483647) % 90) $$;
-- Names worked out once, so that a big load does not look them up again and again.
CREATE TABLE tenx.person(pv int, pn bigint, name text, email text, phone text, PRIMARY KEY (pv, pn));
CREATE TABLE tenx.room(rv int, rn int, id uuid, PRIMARY KEY (rv, rn));
CREATE TABLE tenx.team(v int, n int, id uuid, role text, PRIMARY KEY (v, n));
CREATE TABLE tenx.counts(v int, k text, n bigint, PRIMARY KEY (v, k));

-- The second venue, so that a lookup that forgets the venue shows.
INSERT INTO venues (id, name, slug, address, timezone) VALUES (tenx.id('venue', 2), 'Second House', 'second-house', 'A made-up venue; not a real one', 'Europe/London');
INSERT INTO tenx.room SELECT 1, row_number() OVER (ORDER BY sort_order)::int, id FROM spaces WHERE venue_id = '7a000000-0000-4000-8000-000000000001';
INSERT INTO spaces (id, venue_id, name, slug, width_m, length_m, height_m, floor_plan_outline, sort_order)
SELECT tenx.id('room' || v, n), CASE v WHEN 1 THEN '7a000000-0000-4000-8000-000000000001'::uuid ELSE tenx.id('venue', 2) END,
       'Room ' || n, 'room-' || n, 14, 9, 5, (SELECT floor_plan_outline FROM spaces WHERE venue_id = '7a000000-0000-4000-8000-000000000001' ORDER BY sort_order LIMIT 1), n
FROM generate_series(1, 2) v, generate_series(1, 20) n WHERE NOT (v = 1 AND n <= 3);
INSERT INTO tenx.room SELECT v, n, tenx.id('room' || v, n) FROM generate_series(1, 2) v, generate_series(1, 20) n WHERE NOT (v = 1 AND n <= 3);

-- The team: 200 administrators to ask as (a person may ask 100 times a minute), and 60 others.
INSERT INTO users (id, clerk_id, email, name, role, venue_id)
SELECT tenx.id('team' || v, n), 'user_made_up_' || v || '_' || n, 'team' || v || '.' || n || '@example.test', 'Team Member ' || n,
       CASE WHEN n <= 200 THEN 'admin' WHEN n <= 215 THEN 'manager' WHEN n <= 230 THEN 'sales' WHEN n <= 245 THEN 'staff' ELSE 'hallkeeper' END,
       CASE v WHEN 1 THEN '7a000000-0000-4000-8000-000000000001'::uuid ELSE tenx.id('venue', 2) END
FROM generate_series(1, 2) v, generate_series(1, 260) n;
INSERT INTO tenx.team SELECT v, n, tenx.id('team' || v, n), CASE WHEN n <= 200 THEN 'admin' WHEN n <= 215 THEN 'manager' WHEN n <= 230 THEN 'sales' WHEN n <= 245 THEN 'staff' ELSE 'hallkeeper' END
FROM generate_series(1, 2) v, generate_series(1, 260) n;

CREATE PROCEDURE tenx.fill(p_v int, p_vid uuid, p_s numeric) LANGUAGE plpgsql AS $$
DECLARE
  n_enq  bigint := greatest(200, (50000 * p_s)::bigint);
  n_con  bigint := greatest(150, (40000 * p_s)::bigint);
  n_acc  bigint := greatest(50,  (12000 * p_s)::bigint);
  n_lead bigint := greatest(100, (30000 * p_s)::bigint);
  n_usr  bigint := greatest(50,  (5000 * p_s)::bigint);
  n_ink  bigint := greatest(200, (21900 * p_s)::bigint);
  n_hold bigint := greatest(120, (14600 * p_s)::bigint);
  n_opp  bigint := greatest(150, (30000 * p_s)::bigint);
  n_prop bigint := greatest(100, (20000 * p_s)::bigint);
  n_conf bigint := greatest(60,  (10000 * p_s)::bigint);
  n_chg  bigint := greatest(300, (60000 * p_s)::bigint);
  n_req  bigint := greatest(100, (20000 * p_s)::bigint);
  n_thr  bigint := greatest(100, (15000 * p_s)::bigint);
  n_msg  bigint := greatest(1000, (200000 * p_s)::bigint);
  n_act  bigint := greatest(600, (150000 * p_s)::bigint);
  n_task bigint := greatest(300, (60000 * p_s)::bigint);
  n_staff bigint := greatest(25, (200 * p_s)::bigint);
  n_shift bigint := greatest(400, (100000 * p_s)::bigint);
  n_book bigint := n_ink + n_hold;
  c_days constant int := 3650;      -- from eight years ago to two years ahead
  c_past constant int := 2920;
  k text := p_v::text;
  a1 uuid := (SELECT id FROM tenx.team t WHERE t.v = p_v AND t.n = 1);
BEGIN
  INSERT INTO tenx.counts VALUES (p_v,'enquiries',n_enq),(p_v,'contacts',n_con),(p_v,'accounts',n_acc),(p_v,'leads',n_lead),(p_v,'users',n_usr),(p_v,'ink',n_ink),(p_v,'hold',n_hold),
    (p_v,'opportunities',n_opp),(p_v,'proposals',n_prop),(p_v,'configurations',n_conf),(p_v,'changes',n_chg),(p_v,'requests',n_req),(p_v,'threads',n_thr),(p_v,'messages',n_msg),
    (p_v,'activities',n_act),(p_v,'tasks',n_task),(p_v,'staff',n_staff),(p_v,'shifts',n_shift);
  INSERT INTO tenx.person SELECT p_v, n, tenx.name(p_v, n), 'guest' || k || '.' || n || '@example.test', '07700 9' || lpad((n % 100000)::text, 5, '0')
  FROM generate_series(1, greatest(n_con, n_enq, n_usr)) n;
  ANALYZE tenx.person;
  -- Enquiry g comes from person c: every hundredth from person 1, a planner who books for others; the rest in turn.
  CREATE TEMP TABLE who ON COMMIT DROP AS
    SELECT g, CASE WHEN g % 100 = 0 THEN 1 ELSE ((g - 1) % n_con) + 1 END AS c,
           now() - (power(random(), 1.4) * interval '2900 days') - interval '1 hour' AS at
    FROM generate_series(1, greatest(n_enq, n_opp)) g;
  CREATE UNIQUE INDEX ON who(g);
  ANALYZE who;

  -- Clients who made an account of their own.
  INSERT INTO users (id, clerk_id, email, name, display_name, phone, role, venue_id, created_at)
  SELECT tenx.id('client' || k, n), 'client_made_up_' || k || '_' || n, 'client' || k || '.' || n || '@example.test', p.name, p.name, p.phone, 'client', NULL, now() - random() * interval '2900 days'
  FROM generate_series(1, n_usr) n JOIN tenx.person p ON p.pv = p_v AND p.pn = n;
  RAISE NOTICE '% users', clock_timestamp();

  INSERT INTO client_accounts (id, venue_id, name, account_type, primary_contact_id, created_by, created_at, updated_at, kind)
  SELECT tenx.id('account' || k, n), p_vid, split_part(p.name, ' ', 2) || (ARRAY[' & Sons',' Events',' Family',' Trust',' Ltd'])[1 + n % 5], 'event_client', tenx.id('contact' || k, n), a1,
         now() - random() * interval '2900 days', now(), CASE WHEN n % 3 = 0 THEN 'organisation' ELSE 'household' END
  FROM generate_series(1, n_acc) n JOIN tenx.person p ON p.pv = p_v AND p.pn = n;

  INSERT INTO contacts (id, venue_id, client_account_id, name, email, phone, source_enquiry_id, created_at, updated_at, given_name, family_name, last_contact_at, owner_user_id)
  SELECT tenx.id('contact' || k, n), p_vid, CASE WHEN n <= n_acc THEN tenx.id('account' || k, n) WHEN n % 3 = 0 THEN tenx.id('account' || k, 1 + n % n_acc) END,
         p.name, p.email, p.phone, CASE WHEN n <= n_enq AND n % 100 <> 0 THEN tenx.id('enquiry' || k, n) END, t.at, t.at, split_part(p.name, ' ', 1), split_part(p.name, ' ', 2), t.at + interval '20 days',
         tenx.id('team' || k, 216 + n % 15)
  FROM generate_series(1, n_con) n JOIN tenx.person p ON p.pv = p_v AND p.pn = n
  CROSS JOIN LATERAL (SELECT now() - (power(random(), 1.4) * interval '2900 days') AS at, n AS keep) t;
  INSERT INTO contact_points (venue_id, contact_id, kind, value, display_value, is_primary)
  SELECT p_vid, tenx.id('contact' || k, n), 'email', p.email, p.email, true FROM generate_series(1, n_con) n JOIN tenx.person p ON p.pv = p_v AND p.pn = n
  UNION ALL SELECT p_vid, tenx.id('contact' || k, n), 'phone', replace(p.phone, ' ', ''), p.phone, true FROM generate_series(1, n_con) n JOIN tenx.person p ON p.pv = p_v AND p.pn = n;
  INSERT INTO account_memberships (venue_id, contact_id, client_account_id, is_primary)
  SELECT p_vid, tenx.id('contact' || k, n), CASE WHEN n <= n_acc THEN tenx.id('account' || k, n) ELSE tenx.id('account' || k, 1 + n % n_acc) END, true
  FROM generate_series(1, n_con) n WHERE n <= n_acc OR n % 3 = 0;
  RAISE NOTICE '% people', clock_timestamp();

  -- Events and their bookings. One confirmed booking at most for a room and day; holds beside them.
  INSERT INTO events (id, venue_id, created_by, name, event_type, status, starts_at, ends_at, guest_count, client_name, client_account_id, created_at, updated_at, made_for_kind, made_for_id)
  SELECT tenx.id('event' || k, b.n), p_vid, a1, split_part(p.name, ' ', 2) || ' ' || b.kind_word, b.kind_word,
         CASE WHEN b.ink AND b.day < 0 THEN 'closed' WHEN b.ink THEN 'confirmed' WHEN b.day < 0 THEN 'lost' ELSE 'draft' END,
         b.starts, b.ends, 40 + (b.n % 160)::int, p.name, CASE WHEN b.n <= n_acc THEN tenx.id('account' || k, b.n) END, b.starts - interval '120 days', b.starts - interval '100 days', NULL, NULL
  FROM (
    SELECT n, true AS ink, floor((n - 1) * c_days::numeric / n_ink)::int - c_past AS day, (ARRAY['wedding','dinner','conference','ceilidh','meeting','reception'])[1 + n % 6] AS kind_word,
           date_trunc('day', now()) + (floor((n - 1) * c_days::numeric / n_ink)::int - c_past) * interval '1 day' + interval '13 hours' AS starts,
           date_trunc('day', now()) + (floor((n - 1) * c_days::numeric / n_ink)::int - c_past) * interval '1 day' + interval '23 hours' AS ends
    FROM generate_series(1, n_ink) n
    UNION ALL
    SELECT n_ink + n, false, floor((n - 1) * c_days::numeric / n_hold)::int - c_past, (ARRAY['wedding','dinner','conference','ceilidh','meeting','reception'])[1 + n % 6],
           date_trunc('day', now()) + (floor((n - 1) * c_days::numeric / n_hold)::int - c_past) * interval '1 day' + interval '9 hours',
           date_trunc('day', now()) + (floor((n - 1) * c_days::numeric / n_hold)::int - c_past) * interval '1 day' + interval '17 hours'
    FROM generate_series(1, n_hold) n
  ) b JOIN tenx.person p ON p.pv = p_v AND p.pn = 1 + (b.n % n_con);
  CREATE TEMP TABLE seeded ON COMMIT DROP AS SELECT generate_series(starts_at - interval '1 day', ends_at + interval '1 day', interval '1 day') AS starts_at FROM bookings WHERE venue_id = p_vid;
  INSERT INTO bookings (id, venue_id, space_id, event_id, kind, status, title, event_type, starts_at, ends_at, rank, decision_at, owner_user_id, next_action, next_action_due_at, created_by, created_at, updated_at, enquiry_id, lost_reason, notes)
  SELECT tenx.id('booking' || k, x.n), p_vid, r.id, e.id, CASE WHEN x.ink THEN 'ink' ELSE 'hold' END,
         CASE WHEN x.ink OR e.starts_at > now() THEN 'active' ELSE (ARRAY['released','expired','lost'])[1 + x.n % 3] END,
         e.name, e.event_type, e.starts_at, e.ends_at, CASE WHEN x.ink THEN NULL ELSE 1 + (x.n % 3)::int END,
         CASE WHEN x.ink THEN NULL ELSE e.starts_at - interval '30 days' END, tenx.id('team' || k, 216 + x.n % 15),
         CASE WHEN x.ink THEN NULL ELSE 'Ring the client about numbers' END, CASE WHEN x.ink THEN NULL ELSE e.starts_at - interval '32 days' END,
         a1, e.created_at, e.updated_at, CASE WHEN x.n <= n_enq THEN tenx.id('enquiry' || k, x.n) END,
         CASE WHEN NOT x.ink AND e.starts_at <= now() AND x.n % 3 = 2 THEN 'price' END, CASE WHEN x.n % 4 = 0 THEN 'Doors at six. The piano stays where it is. The client brings their own flowers.' END
  FROM (SELECT n, n <= n_ink AS ink FROM generate_series(1, n_book) n) x
  JOIN events e ON e.id = tenx.id('event' || k, x.n)
  JOIN tenx.room r ON r.rv = p_v AND r.rn = CASE WHEN e.starts_at BETWEEN now() - interval '10 days' AND now() + interval '60 days' OR e.starts_at::date IN (SELECT starts_at::date FROM seeded) THEN 4 + (x.n * 3) % 17 ELSE 1 + (x.n * 7) % 20 END;
  INSERT INTO booking_status_history (booking_id, from_state, to_state, changed_by, note, created_at)
  SELECT tenx.id('booking' || k, n), 'hold', CASE WHEN n <= n_ink THEN 'ink' ELSE 'hold' END, a1, NULL, now() - interval '200 days' FROM generate_series(1, n_book) n, generate_series(1, 2) twice;
  INSERT INTO event_phases (event_id, space_id, template_key, name, sort_order, starts_at, duration_minutes)
  SELECT e.id, r.id, ph.key, initcap(ph.key), ph.o, e.starts_at + ph.o * interval '90 minutes', 90
  FROM generate_series(1, n_book) n JOIN events e ON e.id = tenx.id('event' || k, n) JOIN bookings r0 ON r0.id = tenx.id('booking' || k, n) CROSS JOIN LATERAL (SELECT r0.space_id AS id) r
  CROSS JOIN (VALUES ('arrival', 0), ('dinner', 1), ('speeches', 2), ('dancing', 3), ('breakdown', 4)) ph(key, o)
  WHERE e.starts_at > now() - interval '400 days';
  RAISE NOTICE '% events and bookings', clock_timestamp();

  INSERT INTO enquiries (id, venue_id, space_id, user_id, guest_email, guest_phone, guest_name, state, name, email, preferred_date, event_type, estimated_guests, message, created_at, updated_at, source, contact_id, event_id)
  SELECT tenx.id('enquiry' || k, w.g), p_vid, r.id, CASE WHEN w.g % 10 = 0 THEN tenx.id('client' || k, 1 + (w.g / 10) % n_usr) END, p.email, p.phone, p.name,
         CASE WHEN w.at > now() - interval '30 days' THEN (ARRAY['submitted','under_review','approved','submitted'])[1 + w.g % 4]
              WHEN w.at > now() - interval '300 days' THEN (ARRAY['under_review','approved','approved','rejected','withdrawn','archived'])[1 + w.g % 6]
              ELSE (ARRAY['archived','archived','archived','approved','rejected','withdrawn'])[1 + w.g % 6] END,
         p.name, p.email, (w.at + (30 + w.g % 500) * interval '1 day')::date, (ARRAY['wedding','dinner','conference','ceilidh','meeting','reception'])[1 + w.g % 6], 20 + (w.g % 230)::int,
         'We are looking for a room for about a hundred and twenty people, with dinner and dancing after. We have an older guest who uses a wheelchair, and a small band. Could you tell us which dates are free that summer, and what it would cost with your own caterers? Many thanks for any help. This is made-up text number ' || w.g || '.',
         w.at, w.at + interval '3 days', (ARRAY['website','phone','email','walkthrough'])[1 + w.g % 4], tenx.id('contact' || k, w.c), CASE WHEN w.g <= n_book THEN tenx.id('event' || k, w.g) END
  FROM who w JOIN tenx.person p ON p.pv = p_v AND p.pn = w.c JOIN tenx.room r ON r.rv = p_v AND r.rn = 1 + (w.g % 20)
  WHERE w.g <= n_enq;
  INSERT INTO enquiry_status_history (enquiry_id, from_status, to_status, changed_by, created_at)
  SELECT tenx.id('enquiry' || k, w.g), (ARRAY['draft','submitted','under_review'])[h], (ARRAY['submitted','under_review','approved'])[h], a1, w.at + h * interval '1 day'
  FROM who w, generate_series(1, 3) h WHERE w.g <= n_enq;
  -- One guest record for an address, made by its first enquiry and hardly ever changed since.
  INSERT INTO guest_leads (id, email, phone, name, first_enquiry_id, converted_to_user_id, created_at, updated_at)
  SELECT tenx.id('lead' || k, w.g), p.email, p.phone, p.name, tenx.id('enquiry' || k, w.g), CASE WHEN w.g % 12 = 0 THEN tenx.id('client' || k, 1 + w.g % n_usr) END, w.at, CASE WHEN w.g % 10 = 0 THEN w.at + interval '40 days' ELSE w.at END
  FROM who w JOIN tenx.person p ON p.pv = p_v AND p.pn = w.c WHERE w.g <= n_lead AND w.g <= n_enq AND w.g <= n_con AND w.g % 100 <> 0;
  RAISE NOTICE '% enquiries', clock_timestamp();

  INSERT INTO opportunities (id, venue_id, client_account_id, primary_contact_id, source_enquiry_id, owner_user_id, title, stage, event_type, preferred_date, guest_count, estimated_value_minor, next_action, next_action_due_at, created_at, updated_at, closed_at, event_id)
  SELECT tenx.id('deal' || k, w.g), p_vid, CASE WHEN w.c <= n_acc THEN tenx.id('account' || k, w.c) END, tenx.id('contact' || k, w.c), CASE WHEN w.g <= n_enq THEN tenx.id('enquiry' || k, w.g) END, tenx.id('team' || k, 216 + w.g % 15),
         initcap((ARRAY['wedding','dinner','conference','ceilidh','meeting','reception'])[1 + w.g % 6]) || ' — ' || p.name, st.stage,
         (ARRAY['wedding','dinner','conference','ceilidh','meeting','reception'])[1 + w.g % 6], (w.at + (30 + w.g % 500) * interval '1 day')::date, 20 + (w.g % 230)::int, (150000 + (w.g % 97) * 10000)::int,
         'Send the menu choices', w.at + interval '10 days', w.at, w.at + interval '12 days', CASE WHEN st.stage IN ('won', 'lost', 'archived') THEN w.at + interval '60 days' END,
         CASE WHEN w.g <= n_book THEN tenx.id('event' || k, w.g) END
  FROM who w JOIN tenx.person p ON p.pv = p_v AND p.pn = w.c
  CROSS JOIN LATERAL (SELECT CASE WHEN w.at > now() - interval '240 days' THEN (ARRAY['new','qualified','proposal_drafting','proposal_sent','negotiation','won','lost'])[1 + w.g % 7]
                                  ELSE (ARRAY['won','lost','archived','archived','lost'])[1 + w.g % 5] END AS stage) st
  WHERE w.g <= n_opp;
  INSERT INTO opportunity_status_history (opportunity_id, from_stage, to_stage, changed_by, created_at)
  SELECT tenx.id('deal' || k, n), (ARRAY['new','qualified','proposal_sent'])[h], (ARRAY['qualified','proposal_sent','won'])[h], a1, now() - interval '100 days' + h * interval '1 day' FROM generate_series(1, n_opp) n, generate_series(1, 3) h;
  INSERT INTO activities (opportunity_id, contact_id, type, body, created_by, created_at, venue_id, direction)
  SELECT tenx.id('deal' || k, o.d), CASE WHEN n % 2 = 0 THEN tenx.id('contact' || k, 1 + n % n_con) END, (ARRAY['note','call','email','meeting','system'])[1 + n % 5],
         'Rang about the band: they finish at midnight. They would like to see the hall again before they decide, on a weekday after four.', tenx.id('team' || k, 216 + n % 15), now() - random() * interval '2900 days', p_vid, CASE WHEN n % 5 = 1 THEN 'out' END
  FROM generate_series(1, n_act) n CROSS JOIN LATERAL (SELECT CASE WHEN n % 100 = 0 THEN 1 ELSE 1 + n % n_opp END AS d) o;
  INSERT INTO follow_up_tasks (opportunity_id, assigned_to, title, due_at, status, completed_at, created_at, updated_at)
  SELECT tenx.id('deal' || k, 1 + n % n_opp), tenx.id('team' || k, 216 + n % 15), 'Send the menu choices', d.due, CASE WHEN n % 10 = 0 THEN 'open' ELSE 'done' END, CASE WHEN n % 10 = 0 THEN NULL ELSE d.due END, d.due - interval '9 days', d.due
  FROM generate_series(1, n_task) n CROSS JOIN LATERAL (SELECT now() + interval '20 days' - random() * interval '2900 days' AS due, n AS keep) d;
  RAISE NOTICE '% deals', clock_timestamp();

  INSERT INTO configurations (id, space_id, venue_id, user_id, name, state, review_status, submitted_at, layout_style, guest_count, visibility, revision, created_at, updated_at, is_public_preview)
  SELECT tenx.id('plan' || k, n), r.id, p_vid, CASE WHEN n % 3 = 0 THEN tenx.id('client' || k, 1 + n % n_usr) WHEN n % 3 = 1 THEN tenx.id('team' || k, 216 + n % 15) END, split_part(p.name, ' ', 2) || ' ' || (ARRAY['wedding','dinner','conference','ceilidh'])[1 + n % 4] || ' plan',
         CASE WHEN n % 5 = 0 THEN 'published' ELSE 'draft' END, (ARRAY['draft','approved','archived','approved','draft','submitted'])[1 + n % 6], CASE WHEN n % 6 = 5 THEN d.at END, 'dinner-rounds', 40 + (n % 160)::int,
         CASE WHEN n % 4 = 0 THEN 'staff' ELSE 'private' END, 5, d.at, d.at + interval '9 days', n % 3 = 2
  FROM generate_series(1, n_conf) n JOIN tenx.person p ON p.pv = p_v AND p.pn = 1 + n % n_con JOIN tenx.room r ON r.rv = p_v AND r.rn = 1 + (n % 20)
  CROSS JOIN LATERAL (SELECT now() - (power(random(), 1.4) * interval '1800 days') AS at, n AS keep) d;
  INSERT INTO placed_objects (configuration_id, asset_definition_id, position_x, position_y, position_z, rotation_y, sort_order, metadata, coordinate_write_token)
  SELECT tenx.id('plan' || k, n), a.id, ((o * 37) % 180) / 10.0 - 9, 0, ((o * 53) % 90) / 10.0 - 4.5, 0, o, '{}'::jsonb, tenx.id('token', n)
  FROM generate_series(1, greatest(10, (1000 * p_s)::bigint)) n CROSS JOIN generate_series(1, 250) o
  JOIN (SELECT id, row_number() OVER (ORDER BY id) - 1 AS i, count(*) OVER () AS c FROM asset_definitions) a ON a.i = o % a.c;
  INSERT INTO event_configuration_links (event_id, configuration_id, link_type, created_at)
  SELECT tenx.id('event' || k, n_ink - n + 1), tenx.id('plan' || k, n), 'source_configuration', now() - interval '50 days' FROM generate_series(1, least(n_conf, n_ink)) n;
  UPDATE enquiries e SET configuration_id = tenx.id('plan' || k, g.n) FROM (SELECT n FROM generate_series(1, n_conf) n) g WHERE e.id = tenx.id('enquiry' || k, g.n);
  RAISE NOTICE '% plans', clock_timestamp();

  INSERT INTO proposals (id, venue_id, opportunity_id, enquiry_id, title, status, current_version, sent_at, sent_version, accepted_name, created_by, created_at, updated_at, event_id)
  SELECT tenx.id('proposal' || k, n), p_vid, tenx.id('deal' || k, n), tenx.id('enquiry' || k, n), o.title, st.status, 2, CASE WHEN st.status <> 'draft' THEN o.created_at + interval '5 days' END, CASE WHEN st.status <> 'draft' THEN 2 END,
         CASE WHEN st.status = 'accepted' THEN split_part(o.title, ' — ', 2) END, a1, o.created_at + interval '2 days', o.created_at + interval '6 days', o.event_id
  FROM generate_series(1, n_prop) n JOIN opportunities o ON o.id = tenx.id('deal' || k, n)
  CROSS JOIN LATERAL (SELECT CASE WHEN o.created_at > now() - interval '240 days' THEN (ARRAY['draft','sent','changes_requested','accepted','declined','sent'])[1 + n % 6] ELSE (ARRAY['archived','accepted','declined','expired','archived'])[1 + n % 5] END AS status) st;
  INSERT INTO proposal_versions (proposal_id, version, payload, source_hash, created_by, created_at)
  SELECT tenx.id('proposal' || k, n), ver, jsonb_build_object('schemaVersion', (SELECT payload->'schemaVersion' FROM proposal_versions LIMIT 1), 'title', p.title, 'clientMessage', NULL, 'configurationId', NULL, 'layoutRevision', NULL, 'capacityNote', NULL,
           'quote', jsonb_build_object('quoteId', NULL, 'currency', 'GBP', 'subtotalMinor', 480000, 'totalMinor', 480000, 'lineItems', li.items),
           'facts', jsonb_build_object('eventDate', '2027-08-30', 'guestCount', 120, 'occasion', 'wedding', 'roomName', 'Assembly Hall', 'roomSlug', 'assembly-hall')),
         md5('hash' || k || n || ver) || md5('more' || k || n || ver), a1, p.created_at + ver * interval '1 hour'
  FROM generate_series(1, n_prop) n JOIN proposals p ON p.id = tenx.id('proposal' || k, n) CROSS JOIN generate_series(1, 2) ver
  CROSS JOIN (SELECT jsonb_agg(jsonb_build_object('description', 'Three courses with coffee and tablet, course line ' || i, 'quantity', 120, 'unitAmountMinor', 400, 'lineTotalMinor', 48000)) AS items FROM generate_series(1, 10) i) li;
  INSERT INTO proposal_status_history (proposal_id, from_status, to_status, changed_by, created_at)
  SELECT tenx.id('proposal' || k, n), 'draft', 'sent', a1, now() - interval '80 days' FROM generate_series(1, n_prop) n, generate_series(1, 2) twice;
  INSERT INTO proposal_share_tokens (id, proposal_id, token_hash, token_prefix, created_by, created_at, expires_at, view_count)
  SELECT tenx.id('share' || k, n), tenx.id('proposal' || k, n), md5('share' || k || n) || md5('token' || k || n), 'ps_' || lpad(n::text, 8, '0'), a1, now() - interval '90 days', now() + interval '200 days', 0 FROM generate_series(1, n_prop) n;
  INSERT INTO proposal_comments (proposal_id, kind, author_name, body, author_type, created_at)
  SELECT tenx.id('proposal' || k, CASE WHEN n % 50 = 0 THEN 1 ELSE 1 + n % n_prop END), 'comment', 'Someone', 'Could we have the round tables by the windows, and a vegan main for six?', CASE WHEN n % 2 = 0 THEN 'client' ELSE 'staff' END, now() - random() * interval '900 days'
  FROM generate_series(1, n_prop * 2) n;
  INSERT INTO quotes (id, venue_id, opportunity_id, proposal_id, enquiry_id, space_id, name, status, subtotal_minor, total_minor, valid_until, created_by, created_at, updated_at)
  SELECT tenx.id('quote' || k, n), p_vid, tenx.id('deal' || k, n), tenx.id('proposal' || k, n), tenx.id('enquiry' || k, n), r.id, 'Quote ' || n, (ARRAY['draft','issued','accepted','declined','expired'])[1 + n % 5], 480000, 480000, now()::date + 30, a1, now() - random() * interval '2900 days', now()
  FROM generate_series(1, n_prop) n JOIN tenx.room r ON r.rv = p_v AND r.rn = 1 + (n % 20);
  INSERT INTO quote_line_items (quote_id, description, quantity, unit_amount_minor, line_total_minor, sort_order)
  SELECT tenx.id('quote' || k, n), 'Three courses with coffee, line ' || i, 120, 800, 96000, i FROM generate_series(1, n_prop) n, generate_series(1, 5) i;
  RAISE NOTICE '% proposals', clock_timestamp();

  INSERT INTO event_plan_changes (id, event_id, venue_id, actor_user_id, actor_role, actor_label, source_kind, source_id, title, summary, affected_surfaces, audience_roles, risk_level, requires_hallkeeper_acknowledgement, created_at)
  SELECT tenx.id('change' || k, n), tenx.id('event' || k, 1 + (n * 11) % n_book), p_vid, tenx.id('team' || k, 216 + n % 15), 'sales', 'Someone', 'event', tenx.id('event' || k, 1 + (n * 11) % n_book)::text, 'The numbers changed', 'From a hundred and ten to a hundred and twenty guests.',
         '["guest_count"]'::jsonb, '["admin","manager","hallkeeper","staff"]'::jsonb, 'attention', n % 5 = 0, now() - random() * interval '1500 days'
  FROM generate_series(1, n_chg) n;
  INSERT INTO event_plan_notifications (id, change_id, event_id, venue_id, audience_role, recipient_user_id, title, body, severity, action_path, created_at)
  SELECT tenx.id('notice' || k, n), c.id, c.event_id, p_vid, (ARRAY['admin','hallkeeper','manager','staff'])[1 + n % 4], NULL, c.title, c.summary, 'attention', '/dashboard', c.created_at
  FROM generate_series(1, n_chg * 2) n JOIN event_plan_changes c ON c.id = tenx.id('change' || k, 1 + n % n_chg);
  INSERT INTO event_plan_notification_reads (notification_id, user_id, read_at)
  SELECT tenx.id('notice' || k, n * 4), tenx.id('team' || k, u), now() FROM generate_series(1, n_chg / 4) n, generate_series(1, 10) u;
  RAISE NOTICE '% notices', clock_timestamp();

  INSERT INTO staff_members (id, venue_id, display_name, email, phone, employment_type, skills)
  SELECT tenx.id('member' || k, n), p_vid, p.name, 'member' || k || '.' || n || '@example.test', p.phone, (ARRAY['employed','casual','agency'])[1 + n % 3], ARRAY[(ARRAY['setup','bar','duty_manager','first_aid','av'])[1 + n % 5]]::text[]
  FROM generate_series(1, n_staff) n JOIN tenx.person p ON p.pv = p_v AND p.pn = n;
  INSERT INTO rota_shifts (venue_id, staff_member_id, role, starts_at, ends_at, break_minutes, event_id, space_id, status, published_at)
  SELECT p_vid, tenx.id('member' || k, 1 + n % n_staff), (ARRAY['setup','bar','duty_manager','first_aid','av'])[1 + (n % n_staff + 1) % 5], d.day + interval '14 hours', d.day + interval '22 hours', 30, NULL, NULL,
         CASE WHEN d.day > now() + interval '14 days' THEN 'draft' ELSE 'published' END, CASE WHEN d.day > now() + interval '14 days' THEN NULL ELSE d.day - interval '20 days' END
  FROM generate_series(1, n_shift) n CROSS JOIN LATERAL (SELECT date_trunc('day', now()) + (floor((n - 1) * c_days::numeric / n_shift)::int - c_past) * interval '1 day' AS day) d;

  INSERT INTO requests (id, venue_id, booking_id, event_id, room_id, kind, quantity, urgency, detail, requested_by_user_id, requested_by_name, requested_by_role, audience_roles, state, outcome, idempotency_key, resolved_at, created_at, updated_at)
  SELECT tenx.id('request' || k, n), p_vid, b.id, b.event_id, b.space_id, (ARRAY['chairs','tables','refreshments','av','cleaning'])[1 + n % 5], CASE WHEN n % 5 < 4 THEN 1 + (n % 40)::int END, (ARRAY['routine','soon','now'])[1 + n % 3], 'Ten more chairs along the back wall, please.',
         a1, 'Someone', 'admin', '["hallkeeper","staff"]'::jsonb, st.state, CASE WHEN st.state = 'resolved' THEN 'done' END, 'made-up-' || k || '-' || n, CASE WHEN st.state = 'resolved' THEN b.starts_at END, b.starts_at - interval '1 hour', b.starts_at
  FROM generate_series(1, n_req) n JOIN bookings b ON b.id = tenx.id('booking' || k, 1 + (n * 3) % n_ink)
  CROSS JOIN LATERAL (SELECT CASE WHEN n % 33 = 0 THEN (ARRAY['sent','acknowledged','accepted'])[1 + n % 3] ELSE 'resolved' END AS state) st;
  INSERT INTO request_status_history (request_id, from_state, to_state, actor_name, actor_role, at)
  SELECT tenx.id('request' || k, n), NULL, 'sent', 'Someone', 'admin', now() - interval '10 days' FROM generate_series(1, n_req) n, generate_series(1, 3) h;
  INSERT INTO threads (id, venue_id, audience, subject, booking_id, title, created_by_user_id, message_count, last_message_at, created_at)
  SELECT tenx.id('thread' || k, n), p_vid, CASE WHEN n % 3 = 0 THEN 'client-facing' ELSE 'staff-private' END, 'booking', tenx.id('booking' || k, n), NULL, a1, 13, now() - interval '3 days', now() - interval '90 days' FROM generate_series(1, least(n_thr, n_book)) n;
  INSERT INTO messages (id, thread_id, venue_id, kind, author_user_id, author_name, author_role, body, created_at)
  SELECT tenx.id('message' || k, n), tenx.id('thread' || k, CASE WHEN n % 100 = 0 THEN 1 ELSE 1 + n % least(n_thr, n_book) END), p_vid, 'text', tenx.id('team' || k, 216 + n % 15), 'Someone', 'sales', 'The florist comes at two and needs the side door open until three. Can somebody meet them?', now() - interval '90 days' + n * interval '1 second'
  FROM generate_series(1, n_msg) n;
  INSERT INTO message_receipts (message_id, recipient_user_id, read_at)
  SELECT tenx.id('message' || k, n), tenx.id('team' || k, u), CASE WHEN n % 20 = 0 THEN NULL ELSE now() END FROM generate_series(1, n_msg) n, (VALUES (1), (2)) t(u);
  RAISE NOTICE '% rota, requests and messages', clock_timestamp();

  INSERT INTO pricing_rules (venue_id, space_id, name, type, amount, currency, is_active)
  SELECT p_vid, r.id, 'Rate ' || i || ' for room ' || r.rn, 'flat_rate', '900', 'GBP', true FROM tenx.room r, generate_series(1, 10) i WHERE r.rv = p_v;
END $$;

CALL tenx.fill(1, '7a000000-0000-4000-8000-000000000001', :s);
CALL tenx.fill(2, tenx.id('venue', 2), (:s * 0.2)::numeric);
SET session_replication_role = origin;
ANALYZE;
SELECT k, sum(n) AS rows FROM tenx.counts GROUP BY k ORDER BY 2 DESC;
SELECT pg_size_pretty(pg_database_size(current_database())) AS size;
