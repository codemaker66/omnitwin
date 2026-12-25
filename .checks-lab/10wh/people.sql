-- Forty made-up administrators with a sign-in account, and one of them (39) with an invitation to a second made-up venue still waiting.
INSERT INTO users (email, name, role, venue_id, clerk_id)
SELECT 'team1.' || n || '@example.test', 'Team ' || n, 'admin', '7a000000-0000-4000-8000-000000000001', 'user_made_up_1_' || n FROM generate_series(1, 40) n;
-- A made-up customer with a sign-in account: nobody asks for them ahead of time.
INSERT INTO users (email, name, role, clerk_id) VALUES ('team1.9041@example.test', 'Customer 9041', 'client', 'user_made_up_1_9041');
INSERT INTO venues (id, name, slug, address) VALUES ('7a000000-0000-4000-8000-0000000000b2', 'Second House', 'second-house', '2 Made-up Street');
INSERT INTO user_invitations (email, role, venue_id) VALUES ('team1.39@example.test', 'staff', '7a000000-0000-4000-8000-0000000000b2');
ANALYZE;
