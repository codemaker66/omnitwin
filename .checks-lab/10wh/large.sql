-- A team of five hundred, and twenty thousand customers with an account.
INSERT INTO users (email, name, role, venue_id, clerk_id)
SELECT 'team1.' || n || '@example.test', 'Team ' || n, 'staff', '7a000000-0000-4000-8000-000000000001', 'user_made_up_1_' || n FROM generate_series(41, 500) n;
INSERT INTO users (email, name, role, clerk_id)
SELECT 'team2.' || n || '@example.test', 'Customer ' || n, 'client', 'user_made_up_2_' || n FROM generate_series(1, 20000) n;
VACUUM ANALYZE users;
