-- Look-ups that read a whole table today.
CREATE INDEX enquiries_guest_email_idx ON enquiries (guest_email) WHERE guest_email IS NOT NULL;
CREATE INDEX configurations_user_idx ON configurations (user_id) WHERE user_id IS NOT NULL;
CREATE INDEX opportunities_primary_contact_idx ON opportunities (primary_contact_id) WHERE primary_contact_id IS NOT NULL;
CREATE INDEX guest_leads_converted_user_idx ON guest_leads (converted_to_user_id) WHERE converted_to_user_id IS NOT NULL;
