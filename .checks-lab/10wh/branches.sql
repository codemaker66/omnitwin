-- How many of the compared people went through each fork of the search. Reads tenx.sets (the answer with every side set) beside the tables themselves. -v cutoff=
\set ON_ERROR_STOP 1
SET jit = off; SET auto_explain.log_min_duration = -1;
CREATE INDEX IF NOT EXISTS case_sets ON tenx.sets (id); ANALYZE tenx.sets;
DROP TABLE IF EXISTS tenx.forks;
CREATE TABLE tenx.forks AS
SELECT s.id, EXISTS (SELECT 1 FROM tenx.case_people p WHERE p.id = s.id) AS added, f.n, f.fork, f.hit
FROM tenx.sets s JOIN contacts c ON c.id = s.id
CROSS JOIN LATERAL (SELECT ARRAY(SELECT x FROM (SELECT lower(c.email) AS x UNION SELECT lower(p.value) FROM contact_points p WHERE p.contact_id = c.id AND p.kind = 'email' UNION SELECT lower(e.email) FROM enquiries e WHERE e.contact_id = c.id UNION SELECT lower(e.guest_email) FROM enquiries e WHERE e.contact_id = c.id) y WHERE x IS NOT NULL) AS held OFFSET 0) h
CROSS JOIN LATERAL (SELECT
  (SELECT max(greatest(e.created_at, e.updated_at)) FROM enquiries e WHERE e.id = ANY(s.enquiries)) AS w_enquiry,
  (SELECT max(greatest(o.created_at, o.updated_at)) FROM opportunities o WHERE o.id = ANY(s.deals || s.near_deals)) AS w_deal,
  (SELECT max(a.created_at) FROM activities a WHERE a.opportunity_id = ANY(s.deals || s.near_deals)) AS w_deal_note,
  (SELECT max(a.created_at) FROM activities a WHERE a.contact_id = s.id AND a.type IN ('call', 'email', 'meeting')) AS w_own_note,
  (SELECT max(a.created_at) FROM activities a WHERE a.enquiry_id = ANY(s.enquiries) AND a.type IN ('call', 'email', 'meeting')) AS w_enquiry_note,
  (SELECT max(a.created_at) FROM activities a WHERE a.event_id = ANY(s.own_events || s.near_events) AND a.type IN ('call', 'email', 'meeting')) AS w_event_note,
  (SELECT max(a.created_at) FROM bookings b JOIN activities a ON a.booking_id = b.id WHERE (b.enquiry_id = ANY(s.enquiries) OR b.event_id = ANY(s.own_events || s.near_events)) AND a.type IN ('call', 'email', 'meeting')) AS w_booking_note,
  (SELECT max(a.created_at) FROM activities a WHERE a.client_account_id = ANY(s.accounts) AND a.type IN ('call', 'email', 'meeting')) AS w_account_note,
  (SELECT max(greatest(p.created_at, p.updated_at, p.sent_at)) FROM proposals p WHERE p.id = ANY(s.all_proposals)) AS w_proposal,
  (SELECT max(m.created_at) FROM proposal_comments m WHERE m.proposal_id = ANY(s.all_proposals)) AS w_comment,
  (SELECT max(greatest(b.created_at, b.updated_at)) FROM bookings b WHERE b.enquiry_id = ANY(s.enquiries) OR b.event_id = ANY(s.own_events || s.near_events)) AS w_booking OFFSET 0) w
CROSS JOIN LATERAL (VALUES
  (1, 'an address that is theirs alone', s.addresses IS NOT NULL),
  (2, 'an address another live person holds too: left out', NOT (h.held <@ coalesce(s.addresses, '{}'))),
  (3, 'an enquiry linked to them', EXISTS (SELECT 1 FROM enquiries e WHERE e.contact_id = s.id)),
  (4, 'an enquiry linked to nobody, by its address', EXISTS (SELECT 1 FROM enquiries e WHERE e.id = ANY(s.enquiries) AND e.contact_id IS NULL AND lower(e.email) = ANY(s.addresses))),
  (5, 'an enquiry linked to nobody, by the guest''s address only', EXISTS (SELECT 1 FROM enquiries e WHERE e.id = ANY(s.enquiries) AND e.contact_id IS NULL AND lower(e.guest_email) = ANY(s.addresses) AND NOT coalesce(lower(e.email) = ANY(s.addresses), false))),
  (6, 'an enquiry with no address, by its phone number', EXISTS (SELECT 1 FROM enquiries e WHERE e.id = ANY(s.enquiries) AND e.contact_id IS NULL AND btrim(coalesce(e.email, '')) = '' AND btrim(coalesce(e.guest_email, '')) = '')),
  (7, 'such an enquiry whose number another live person holds too: left out', EXISTS (SELECT 1 FROM enquiries e WHERE e.venue_id = c.venue_id AND e.contact_id IS NULL AND btrim(coalesce(e.email, '')) = '' AND btrim(coalesce(e.guest_email, '')) = '' AND NOT (e.id = ANY(coalesce(s.enquiries, '{}')))
     AND (right(regexp_replace(c.phone, '\D', '', 'g'), 9) = right(regexp_replace(e.guest_phone, '\D', '', 'g'), 9) OR EXISTS (SELECT 1 FROM contact_points p WHERE p.contact_id = c.id AND p.kind = 'phone' AND right(regexp_replace(p.value, '\D', '', 'g'), 9) = right(regexp_replace(e.guest_phone, '\D', '', 'g'), 9))))),
  (8, 'a deal they lead', EXISTS (SELECT 1 FROM opportunities o WHERE o.id = ANY(s.deals) AND o.primary_contact_id = s.id)),
  (9, 'a deal from their enquiry that nobody live leads', EXISTS (SELECT 1 FROM opportunities o WHERE o.id = ANY(s.deals) AND o.primary_contact_id IS DISTINCT FROM s.id)),
  (10, 'a near deal: from their enquiry, led by another live person', s.near_deals IS NOT NULL),
  (11, 'an account they are the main contact of', EXISTS (SELECT 1 FROM client_accounts a WHERE a.id = ANY(s.accounts) AND a.primary_contact_id = s.id)),
  (12, 'a household they belong to', EXISTS (SELECT 1 FROM account_memberships m JOIN client_accounts a ON a.id = m.client_account_id WHERE m.contact_id = s.id AND a.kind = 'household')),
  (13, 'an organisation they only belong to: left out', EXISTS (SELECT 1 FROM account_memberships m WHERE m.contact_id = s.id AND NOT (m.client_account_id = ANY(coalesce(s.accounts, '{}'))))),
  (14, 'a proposal of their enquiry', EXISTS (SELECT 1 FROM proposals p WHERE p.id = ANY(s.proposals) AND p.enquiry_id = ANY(s.enquiries))),
  (15, 'a proposal of their deal only', EXISTS (SELECT 1 FROM proposals p WHERE p.id = ANY(s.proposals) AND NOT coalesce(p.enquiry_id = ANY(s.enquiries), false))),
  (16, 'a proposal of a near deal', NOT (coalesce(s.all_proposals, '{}') <@ coalesce(s.proposals, '{}'))),
  (17, 'a layout by a proposal', EXISTS (SELECT 1 FROM proposals p WHERE p.id = ANY(s.proposals) AND p.configuration_id = ANY(s.layouts))),
  (18, 'a layout by an enquiry', EXISTS (SELECT 1 FROM enquiries e WHERE e.id = ANY(s.enquiries) AND e.configuration_id = ANY(s.layouts))),
  (19, 'a near deal''s layout', s.near_layouts IS NOT NULL),
  (20, 'a layout of theirs that is a near deal''s too: left out', EXISTS (SELECT 1 FROM enquiries e WHERE e.id = ANY(s.enquiries) AND e.configuration_id = ANY(s.near_layouts)) OR EXISTS (SELECT 1 FROM proposals p WHERE p.id = ANY(s.proposals) AND p.configuration_id = ANY(s.near_layouts))),
  (21, 'an event their enquiry points at', EXISTS (SELECT 1 FROM enquiries e WHERE e.id = ANY(s.enquiries) AND e.event_id IS NOT NULL)),
  (22, 'an event their deal points at', EXISTS (SELECT 1 FROM opportunities o WHERE o.id = ANY(s.deals || s.near_deals) AND o.event_id IS NOT NULL)),
  (23, 'an event their proposal points at', EXISTS (SELECT 1 FROM proposals p WHERE p.id = ANY(s.all_proposals) AND p.event_id IS NOT NULL)),
  (24, 'an event a writer made for one of them', EXISTS (SELECT 1 FROM events v WHERE v.id = ANY(s.links) AND v.made_for_id = ANY(s.enquiries || s.deals || s.near_deals || s.all_proposals))),
  (25, 'an event the join of old records made for one of them', EXISTS (SELECT 1 FROM event_link_joins j WHERE j.event_id = ANY(s.links) AND j.event_made AND j.undone_at IS NULL AND j.subject_id = ANY(s.enquiries || s.deals || s.near_deals || s.all_proposals))),
  (26, 'a near deal''s event', EXISTS (SELECT 1 FROM events v WHERE v.id = ANY(s.deal_events) AND v.opportunity_id = ANY(s.near_deals))),
  (27, 'an event of a near deal''s layout', EXISTS (SELECT 1 FROM event_configuration_links l WHERE l.event_id = ANY(s.deal_events) AND l.configuration_id = ANY(s.near_layouts))),
  (28, 'a near deal''s event that a layout of theirs takes back', EXISTS (SELECT 1 FROM events v JOIN event_configuration_links l ON l.event_id = v.id WHERE v.opportunity_id = ANY(s.near_deals) AND l.configuration_id = ANY(s.layouts) AND NOT (v.id = ANY(coalesce(s.deal_events, '{}'))))),
  (29, 'a near deal''s event that is their own account''s', EXISTS (SELECT 1 FROM events v WHERE v.opportunity_id = ANY(s.near_deals) AND v.client_account_id = ANY(s.accounts))),
  (30, 'an event another live person''s record points at too', NOT (coalesce(s.near_events, '{}') <@ coalesce(s.deal_events, '{}'))),
  (31, 'an event of their deal', EXISTS (SELECT 1 FROM events v WHERE v.id = ANY(s.own_events) AND v.opportunity_id = ANY(s.deals))),
  (32, 'an event of their account', EXISTS (SELECT 1 FROM events v WHERE v.id = ANY(s.own_events) AND v.client_account_id = ANY(s.accounts))),
  (33, 'an event of their layout', EXISTS (SELECT 1 FROM event_configuration_links l WHERE l.event_id = ANY(s.own_events) AND l.configuration_id = ANY(s.layouts))),
  (34, 'an event of their enquiry''s booking', EXISTS (SELECT 1 FROM bookings b WHERE b.event_id = ANY(s.own_events) AND b.enquiry_id = ANY(s.enquiries))),
  (35, 'a booking from their enquiry on a near deal''s event: left out', EXISTS (SELECT 1 FROM bookings b WHERE b.event_id = ANY(s.deal_events) AND b.enquiry_id = ANY(s.enquiries))),
  (36, 'an event only a link leads to', EXISTS (SELECT 1 FROM unnest(s.own_events) x WHERE x = ANY(s.links) AND NOT EXISTS (SELECT 1 FROM events v WHERE v.id = x AND (coalesce(v.opportunity_id = ANY(s.deals), false) OR coalesce(v.client_account_id = ANY(s.accounts), false))))),
  (40, 'last contact: their own record', s.last_contact = coalesce(c.last_contact_at, c.created_at)),
  (41, 'last contact: an enquiry', s.last_contact = w.w_enquiry), (42, 'last contact: a deal', s.last_contact = w.w_deal), (43, 'last contact: a note on a deal', s.last_contact = w.w_deal_note),
  (44, 'last contact: a call kept on them', s.last_contact = w.w_own_note), (45, 'last contact: a call on an enquiry', s.last_contact = w.w_enquiry_note), (46, 'last contact: a call on an event', s.last_contact = w.w_event_note),
  (47, 'last contact: a call on a booking', s.last_contact = w.w_booking_note), (48, 'last contact: a call on an account', s.last_contact = w.w_account_note), (49, 'last contact: a proposal', s.last_contact = w.w_proposal),
  (50, 'last contact: a comment on a proposal', s.last_contact = w.w_comment), (51, 'last contact: a booking', s.last_contact = w.w_booking),
  (52, 'last contact exactly on the cutoff: still in touch', s.last_contact = :'cutoff'::timestamptz AND NOT s.lapsed), (53, 'last contact a thousandth of a second before it: lapsed', s.last_contact = :'cutoff'::timestamptz - interval '1 millisecond' AND s.lapsed),
  (60, 'lapsed', s.lapsed), (61, 'still in touch through something of theirs', NOT s.lapsed),
  (62, 'kept', s.kept), (63, 'kept: a live booking on an event of theirs', EXISTS (SELECT 1 FROM bookings b WHERE b.event_id = ANY(s.own_events) AND b.deleted_at IS NULL AND (b.kind = 'ink' OR (b.kind = 'hold' AND b.status = 'active')))),
  (64, 'kept: a contract', EXISTS (SELECT 1 FROM proposal_contract_versions v WHERE v.proposal_id = ANY(s.proposals))), (65, 'kept: a deposit on a proposal', EXISTS (SELECT 1 FROM proposal_deposit_requests d WHERE d.proposal_id = ANY(s.proposals))),
  (66, 'kept: a deposit on an event', EXISTS (SELECT 1 FROM proposal_deposit_requests d WHERE d.event_id = ANY(s.own_events))),
  (67, 'an enquiry to spare', s.spare), (68, 'enquiries, none of them to spare', s.enquiries IS NOT NULL AND NOT s.spare), (69, 'kept, with an enquiry to spare', s.kept AND s.spare), (70, 'kept, with nothing to spare: only listed', s.kept AND NOT s.spare), (71, 'lapsed and not kept: would be erased', s.lapsed AND NOT s.kept),
  (80, 'a record of another venue tied to them', EXISTS (SELECT 1 FROM enquiries e WHERE e.id = ANY(s.enquiries) AND e.venue_id <> c.venue_id) OR EXISTS (SELECT 1 FROM proposals p WHERE p.enquiry_id = ANY(s.enquiries) AND p.venue_id <> c.venue_id) OR EXISTS (SELECT 1 FROM account_memberships m JOIN client_accounts a ON a.id = m.client_account_id WHERE m.contact_id = c.id AND a.venue_id <> c.venue_id)),
  (81, 'a deleted person', c.deleted_at IS NOT NULL), (82, 'somebody another record is merged into', EXISTS (SELECT 1 FROM contacts x WHERE x.merged_into_id = c.id)),
  (84, 'nobody has noted a contact: the day the record was made counts', c.last_contact_at IS NULL),
  (83, 'somebody with nothing at all', s.enquiries IS NULL AND s.deals IS NULL AND s.near_deals IS NULL AND s.accounts IS NULL AND s.all_proposals IS NULL AND s.layouts IS NULL AND s.links IS NULL AND s.own_events IS NULL AND s.near_events IS NULL)
) AS f(n, fork, hit);
SELECT n || '|' || fork || '|' || count(*) FILTER (WHERE hit AND NOT added) || '|' || count(*) FILTER (WHERE hit AND added) FROM tenx.forks GROUP BY n, fork ORDER BY n;
SELECT 'compared|people of the filling / added|' || count(*) FILTER (WHERE NOT added) || '|' || count(*) FILTER (WHERE added) FROM (SELECT DISTINCT id, added FROM tenx.forks) x;
SELECT 'venues|different venues among them|' || count(DISTINCT c.venue_id) || '|' FROM tenx.sets s JOIN contacts c ON c.id = s.id;
-- Those the search must never name, by why; the last figure is how many of them it named all the same.
SELECT 'LEFT OUT|' || why || '|' || count(*) FILTER (WHERE hit) || '|' || count(*) FILTER (WHERE hit AND named) FROM (
  SELECT x.why, x.hit, EXISTS (SELECT 1 FROM tenx.sets s WHERE s.id = c.id) AS named FROM contacts c CROSS JOIN LATERAL (VALUES
    ('merged into another record', c.merged_into_id IS NOT NULL), ('erased already', c.erased_at IS NOT NULL), ('their own last contact exactly on the cutoff', c.last_contact_at = :'cutoff'::timestamptz),
    ('no contact noted, the record made exactly on the cutoff', c.last_contact_at IS NULL AND c.created_at = :'cutoff'::timestamptz), ('in touch since, by their own record', coalesce(c.last_contact_at, c.created_at) > :'cutoff'::timestamptz)) AS x(why, hit)) y GROUP BY why ORDER BY why;
SELECT 'MISSING|anybody past the cutoff by their own record, not merged, not erased, whom the search did not name|' || count(*) || '|' FROM contacts c WHERE c.erased_at IS NULL AND c.merged_into_id IS NULL AND coalesce(c.last_contact_at, c.created_at) < :'cutoff'::timestamptz AND NOT EXISTS (SELECT 1 FROM tenx.sets s WHERE s.id = c.id);
