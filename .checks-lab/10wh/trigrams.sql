CREATE INDEX users_search_trgm_idx ON users USING gin (COALESCE(display_name, name) gin_trgm_ops, organization_name gin_trgm_ops, email gin_trgm_ops, regexp_replace(phone, '[^0-9]', '', 'g') gin_trgm_ops);
CREATE INDEX guest_leads_search_trgm_idx ON guest_leads USING gin (name gin_trgm_ops, email gin_trgm_ops, regexp_replace(phone, '[^0-9]', '', 'g') gin_trgm_ops);
CREATE INDEX configurations_name_trgm_idx ON configurations USING gin (name gin_trgm_ops);
CREATE INDEX contacts_search_trgm_idx ON contacts USING gin (name gin_trgm_ops, email gin_trgm_ops);
CREATE INDEX contact_points_value_trgm_idx ON contact_points USING gin (value gin_trgm_ops);
CREATE INDEX client_accounts_name_trgm_idx ON client_accounts USING gin (name gin_trgm_ops);
CREATE INDEX opportunities_title_trgm_idx ON opportunities USING gin (title gin_trgm_ops);
CREATE INDEX proposals_title_trgm_idx ON proposals USING gin (title gin_trgm_ops);
