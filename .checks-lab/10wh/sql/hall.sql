-- A venue priced as the project's own seed prices its hall: four times of day for each room, six rooms priced, and accepted quotes made from those rates.
\set ON_ERROR_STOP on
\set v '\'7a000000-0000-4000-8000-000000000001\''
UPDATE pricing_rules SET is_active = false WHERE venue_id = :v;
-- A smaller made-up venue gets copies of its rooms until six are there.
INSERT INTO spaces SELECT (jsonb_populate_record(NULL::spaces, to_jsonb(s) || jsonb_build_object('id', gen_random_uuid(), 'slug', s.slug || '-again', 'name', s.name || ' again', 'sort_order', s.sort_order + 100))).*
FROM spaces s WHERE s.venue_id = :v AND s.deleted_at IS NULL AND (SELECT count(*) FROM spaces WHERE venue_id = :v AND deleted_at IS NULL) < 6;
CREATE TEMP TABLE six AS SELECT id, name, row_number() OVER (ORDER BY sort_order, id) AS n FROM spaces WHERE venue_id = :v AND deleted_at IS NULL ORDER BY sort_order, id LIMIT 6;
CREATE TEMP TABLE slot (k int, says text, a time, b time, amount int);
INSERT INTO slot VALUES (1, 'morning', '09:00', '13:00', 600), (2, 'afternoon', '13:00', '17:00', 600), (3, 'day', '09:00', '17:00', 900), (4, 'evening', '17:00', '23:59', 1200);
INSERT INTO pricing_rules (venue_id, space_id, name, type, amount, currency, is_active, applies_from, applies_until)
SELECT :v, six.id, six.name || ', ' || slot.says, 'flat_rate', slot.amount, 'GBP', true, slot.a, slot.b FROM six, slot;
CREATE TEMP TABLE rate AS SELECT id, amount, row_number() OVER (ORDER BY id) AS n, count(*) OVER () AS all FROM pricing_rules WHERE venue_id = :v AND is_active;
-- One line of each accepted quote is made from one of those rates, for a day in the last two years.
CREATE TEMP TABLE sold AS SELECT q.id AS quote, q.enquiry_id AS enquiry, row_number() OVER (ORDER BY q.id) AS n FROM quotes q WHERE q.venue_id = :v AND q.status = 'accepted' AND q.deleted_at IS NULL;
UPDATE enquiries e SET preferred_date = current_date - ((s.n * 37) % 730)::int FROM sold s WHERE e.id = s.enquiry;
UPDATE quote_line_items l SET pricing_rule_id = r.id, quantity = 1, unit_amount_minor = (r.amount * 100 + (s.n % 9) * 2000)::int, line_total_minor = (r.amount * 100 + (s.n % 9) * 2000)::int
FROM sold s, rate r WHERE l.quote_id = s.quote AND l.id = (SELECT id FROM quote_line_items x WHERE x.quote_id = s.quote ORDER BY sort_order, id LIMIT 1) AND r.n = 1 + (s.n * 7) % r.all;
SELECT (SELECT count(*) FROM pricing_rules WHERE venue_id = :v AND is_active) AS rates, (SELECT count(*) FROM quote_line_items WHERE pricing_rule_id IS NOT NULL) AS quote_lines, (SELECT count(*) FROM bookings WHERE venue_id = :v) AS bookings;
