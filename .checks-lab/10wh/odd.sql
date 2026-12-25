-- Awkward made-up people, the same in both copies: accents, marks that LIKE reads, no name, phones in every shape, two people of one name,
-- people merged, deleted and erased, addresses two people share, another venue's namesakes, leads whose words another venue wrote.
SET session_replication_role = replica;
CREATE TEMP TABLE odd(n int, name text, email text, phone text);
INSERT INTO odd SELECT row_number() OVER ()::int, * FROM (VALUES
 ('Zoë Müller','zoe.muller@example.test','+44 (0)7700 900001'),('ZOË MÜLLER','ZOE.MULLER2@EXAMPLE.TEST','+447700900002'),('Siân O''Connor','sian.oconnor@example.test','07700-900-003'),
 ('Sian OConnor','sian@example.test','0044 7700 900004'),('Łukasz Żółć','lukasz@example.test','+33 1 23 45 67 89'),('José Núñez','jose+venue@example.test','+1 (555) 010-0123'),
 ('İpek Yılmaz','ipek@example.test','07700900007 ext 12'),('Straße Events','strasse@example.test','07700900008'),('STRASSE EVENTS','strasse2@example.test',NULL),
 ('100% Events','100%@example.test','0770 0900 010'),('under_score Ltd','under_score@example.test','07700900011'),('back\slash & Co','back.slash@example.test','07700900012'),
 ('Mc','mc@example.test','07700900013'),('Mcdonald','mcdonald@example.test','07700900014'),('MacDonald','macdonald@example.test','07700900015'),('Fiona MacDonald','fiona.mac@example.test','07700900412'),
 ('Fiona MacDonald','fiona.mac2@example.test','07700 900 412'),('Fiona Mac Donald','fiona.mac3@example.test','+447700900412'),('MacDonald-Fraser, Fiona','fmf@example.test','7700900412'),
 ('  Leading Space','leading@example.test','07700900020'),('Double  Space','double@example.test','07700900021'),('tab	name','tab@example.test','07700900022'),
 ('Al','al@example.test','07700900023'),('X','x@example.test','07700900024'),('李小龍','li@example.test','07700900025'),('Александр Пушкин','pushkin@example.test','07700900026'),
 ('😀 Party','emoji@example.test','07700900027'),('"Quoted" Name','quoted@example.test','07700900028'),('O''Brien; DROP TABLE','obrien@example.test','07700900029'),
 ('St. John-Smythe','st.john@example.test','07700900030'),('St John Smythe','stjohn@example.test','07700900031'),('Smith','smith@example.test','07700900032'),('Smith Smith Smith','sss@example.test','07700900033'),
 ('smithsonian institute','smithsonian@example.test','07700900034'),('Blacksmith & Daughters','blacksmith@example.test','07700900035'),('The Royal Incorporation of Something Rather Long and Its Friends of the City of Glasgow and District','royal@example.test','0141 496 0000'),
 ('Ann','ann@example.test','01414960001'),('Anne','anne@example.test','+44 141 496 0002'),('Anna-Maria','anna.maria@example.test','00441414960003'),('Hendersen','hendersen@example.test','07700900040'),
 ('henderson HENDERSON','hh@example.test','07700900041'),('Ailsa Henderson','ailsa.h@example.test','07700900042'),('Ailsa Henderson','ailsa.h2@example.test','07700900043'),('...','dots@example.test','07700900044'),
 ('---','dashes@example.test','07700900045'),('12345678','digits@example.test','12345678'),('E10 7700','e10@example.test','77009'),('née Campbell','nee@example.test','+0 7700 900048'),
 ('Naïve Café','cafe@example.test','(0141) 496-0049'),('Name','name@example.test','')) v(name, email, phone);
CREATE TEMP VIEW places AS SELECT 1 AS v, '7a000000-0000-4000-8000-000000000001'::uuid AS vid UNION ALL SELECT 2, tenx.id('venue', 2);
CREATE TEMP VIEW rooms AS SELECT rv, (array_agg(id ORDER BY rn))[1] AS id FROM tenx.room GROUP BY rv;
INSERT INTO client_accounts (id, venue_id, name, created_at, updated_at, deleted_at, merged_into_id)
 SELECT tenx.id('oddaccount'||v, n), vid, name, '2026-01-01'::timestamptz + n * interval '1 day', '2026-02-01'::timestamptz + (n % 7) * interval '1 day', CASE WHEN n % 11 = 0 THEN now() END, CASE WHEN n % 13 = 0 THEN tenx.id('oddaccount'||v, 1) END FROM odd, places;
INSERT INTO contacts (id, venue_id, client_account_id, name, email, phone, source_enquiry_id, created_at, updated_at, deleted_at, merged_into_id, erased_at)
 SELECT tenx.id('oddcontact'||v, n), vid, CASE WHEN n % 2 = 0 THEN tenx.id('oddaccount'||(CASE WHEN n % 10 = 0 THEN 3 - v ELSE v END), n) END, name, CASE WHEN n % 9 <> 0 THEN email END, phone, CASE WHEN n % 3 = 0 THEN tenx.id('oddenquiry'||v, n) END,
  '2026-01-01'::timestamptz + n * interval '1 day', '2026-02-01', CASE WHEN n % 12 = 0 OR n % 17 = 0 THEN now() END, CASE WHEN n % 17 = 0 THEN tenx.id('oddcontact'||v, 1) END, CASE WHEN n % 19 = 0 THEN now() END FROM odd, places;
INSERT INTO contact_points (id, venue_id, contact_id, kind, value, display_value, is_primary)
 SELECT tenx.id('oddmail'||v, n), vid, tenx.id('oddcontact'||v, n), 'email', lower(email), email, true FROM odd, places
 UNION ALL SELECT tenx.id('oddmail2'||v, n), vid, tenx.id('oddcontact'||v, n), 'email', 'shared.inbox' || (n / 2) || '@example.test', 'shared.inbox' || (n / 2) || '@example.test', false FROM odd, places WHERE n % 4 < 2
 UNION ALL SELECT tenx.id('oddphone'||v, n), vid, tenx.id('oddcontact'||v, n), 'phone', regexp_replace(regexp_replace(regexp_replace(phone, '[^0-9]', '', 'g'), '^(0044|44)0?', '0'), '^7', '07'), phone, true FROM odd, places WHERE phone ~ '[0-9]';
INSERT INTO account_memberships (venue_id, contact_id, client_account_id, is_primary) SELECT vid, tenx.id('oddcontact'||v, n), tenx.id('oddaccount'||v, n), true FROM odd, places WHERE n % 2 = 0;
INSERT INTO users (id, clerk_id, email, name, display_name, organization_name, phone, role, created_at)
 SELECT tenx.id('odduser', n), 'odd_made_up_' || n, 'account.' || n || '.' || lower(replace(split_part(email,'@',1),'%','pc')) || '@example.test', CASE WHEN n % 5 = 0 THEN 'Something Else' ELSE name END, CASE WHEN n % 4 = 0 THEN name WHEN n % 7 = 0 THEN '' END, CASE WHEN n % 6 = 0 THEN name || ' Ltd' END, phone, 'client', '2026-01-01' FROM odd;
INSERT INTO enquiries (id, venue_id, space_id, user_id, guest_email, guest_phone, guest_name, state, name, email, created_at, updated_at, contact_id, preferred_date)
 SELECT tenx.id('oddenquiry'||v, n), vid, r.id, CASE WHEN n % 3 <> 1 AND (v = 1 OR n % 6 = 0) THEN tenx.id('odduser', n) END, CASE WHEN n % 8 = 0 THEN 'shared.inbox' || (n / 2) || '@example.test' ELSE email END, phone, name, 'submitted', name, email,
  '2026-03-01'::timestamptz + n * interval '1 hour', '2026-03-02', CASE WHEN n % 5 <> 0 THEN tenx.id('oddcontact'||v, n) END, '2027-05-01'::date + n FROM odd, places JOIN rooms r ON r.rv = v WHERE v = 1 OR n % 4 = 0;
INSERT INTO enquiries (id, venue_id, space_id, user_id, guest_email, guest_phone, guest_name, state, name, email, created_at, updated_at, contact_id)
 SELECT tenx.id('oddenquirytwo', n), vid, r.id, CASE WHEN n % 7 = 0 THEN tenx.id('odduser', 1 + n % 10) END, email, '07700 900999', name || ' again', 'approved', name, email, '2026-04-01'::timestamptz + n * interval '1 hour', '2026-04-02', CASE WHEN n % 5 = 1 THEN tenx.id('oddcontact1', 1 + n % 20) END FROM odd, places JOIN rooms r ON r.rv = v WHERE v = 1 AND n % 2 = 0;
INSERT INTO guest_leads (id, email, phone, name, first_enquiry_id, converted_to_user_id, created_at, updated_at)
 SELECT tenx.id('oddlead', n), email, CASE WHEN n % 6 <> 1 THEN phone END, CASE WHEN n % 13 <> 0 THEN name END, CASE WHEN n % 14 = 0 THEN tenx.id('nosuchenquiry', n) ELSE tenx.id('oddenquiry'||(CASE WHEN n % 20 = 0 THEN 2 ELSE 1 END), n) END,
  CASE WHEN n % 4 = 1 THEN tenx.id('odduser', n) END, '2026-03-01', CASE WHEN n % 3 = 0 THEN '2026-03-09'::timestamptz ELSE '2026-03-01' END FROM odd;
INSERT INTO configurations (id, space_id, venue_id, user_id, name, layout_style, created_at, updated_at, deleted_at, is_public_preview)
 SELECT tenx.id('oddplan'||v, n), r.id, vid, CASE WHEN n % 2 = 1 THEN tenx.id('odduser', n) END, name || ' plan', 'dinner-rounds', '2026-03-05'::timestamptz + (n % 5) * interval '1 day', '2026-03-06', CASE WHEN n % 9 = 0 THEN now() END, n % 3 = 0 FROM odd, places JOIN rooms r ON r.rv = v;
INSERT INTO opportunities (id, venue_id, primary_contact_id, source_enquiry_id, title, stage, created_at, updated_at, deleted_at)
 SELECT tenx.id('odddeal'||v, n), vid, CASE WHEN n % 10 = 3 THEN tenx.id('oddcontact'||(3 - v), n) WHEN n % 10 <> 4 THEN tenx.id('oddcontact'||v, n) END, tenx.id('oddenquiry'||v, n), CASE WHEN n % 2 = 0 THEN 'Dinner — ' || name ELSE 'A made-up evening' END, 'new', '2026-03-07', '2026-03-08'::timestamptz + (n % 6) * interval '1 day', CASE WHEN n % 15 = 0 THEN now() END FROM odd, places;
INSERT INTO proposals (id, venue_id, opportunity_id, title, status, current_version, created_at, updated_at, deleted_at)
 SELECT tenx.id('oddproposal'||v, n), vid, tenx.id('odddeal'||v, n), 'Proposal for ' || name, 'draft', 1, '2026-03-07', '2026-03-08'::timestamptz + (n % 6) * interval '1 day', CASE WHEN n % 16 = 0 THEN now() END FROM odd, places;
ANALYZE;
SELECT 'odd rows in';
