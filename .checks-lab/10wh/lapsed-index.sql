-- For an experiment only: what four indexes would add.
CREATE INDEX IF NOT EXISTS tenx_e_lone ON enquiries (venue_id) WHERE contact_id IS NULL;
CREATE INDEX IF NOT EXISTS tenx_o_contact ON opportunities (primary_contact_id);
CREATE INDEX IF NOT EXISTS tenx_c_email ON contacts (lower(email));
CREATE INDEX IF NOT EXISTS tenx_cp_value ON contact_points (lower(value)) WHERE kind = 'email';
ANALYZE enquiries; ANALYZE opportunities; ANALYZE contacts; ANALYZE contact_points;
