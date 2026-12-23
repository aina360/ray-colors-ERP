-- migrate:up

-- Everything else that Zoho CRM holds (docs/crm-design.md). Zoho is one account for three businesses, so the
-- customers, leads, contacts, deals, products and vendors of Darteno and Ray Nano come over too, each marked with its
-- business. Only Management sees those, and they stay as they were in Zoho: Store, Sales and Purchase work with
-- Ray Colors' own. extra holds, by its Zoho name, each field that has no place of its own here.

CREATE DOMAIN business AS text CHECK (VALUE IN ('Ray Colors', 'Darteno', 'Ray Nano'));

ALTER TABLE parties   ADD COLUMN business business NOT NULL DEFAULT 'Ray Colors', ADD COLUMN extra jsonb;
ALTER TABLE suppliers ADD COLUMN business business NOT NULL DEFAULT 'Ray Colors', ADD COLUMN extra jsonb;
-- owner_name is for an owner who is not a person here. status_name and stage_name are Darteno's and Ray Nano's own words.
ALTER TABLE crm_leads    ADD COLUMN business business NOT NULL DEFAULT 'Ray Colors', ADD COLUMN extra jsonb, ADD COLUMN owner_name text, ADD COLUMN status_name text, ALTER COLUMN owner_id DROP NOT NULL, ADD CHECK (num_nonnulls(owner_id, owner_name) > 0);
ALTER TABLE crm_contacts ADD COLUMN business business NOT NULL DEFAULT 'Ray Colors', ADD COLUMN extra jsonb, ADD COLUMN owner_name text, ALTER COLUMN owner_id DROP NOT NULL, ADD CHECK (num_nonnulls(owner_id, owner_name) > 0);
ALTER TABLE crm_deals    ADD COLUMN business business NOT NULL DEFAULT 'Ray Colors', ADD COLUMN extra jsonb, ADD COLUMN owner_name text, ADD COLUMN stage_name text, ALTER COLUMN owner_id DROP NOT NULL, ADD CHECK (num_nonnulls(owner_id, owner_name) > 0);
-- An activity can be about a quote. A few in Zoho were about nothing at all.
ALTER TABLE crm_activities ADD COLUMN business business NOT NULL DEFAULT 'Ray Colors', ADD COLUMN quote_id bigint REFERENCES crm_quotes, DROP CONSTRAINT crm_activities_check,
  ADD CONSTRAINT crm_activities_about CHECK (num_nonnulls(lead_id, party_id, contact_id, deal_id, quote_id) > 0 OR zoho_id IS NOT NULL);
CREATE INDEX ON crm_activities (quote_id) WHERE quote_id IS NOT NULL;

-- One name is one customer or supplier of Ray Colors. Another business may deal with the same company, or have it twice.
ALTER TABLE parties DROP CONSTRAINT parties_name_key;
CREATE UNIQUE INDEX parties_name_key ON parties (name) WHERE business = 'Ray Colors';
ALTER TABLE suppliers DROP CONSTRAINT suppliers_name_key;
CREATE UNIQUE INDEX suppliers_name_key ON suppliers (name) WHERE business = 'Ray Colors';

-- Machines and fertilisers are not kept in Store, so they are not items.
CREATE TABLE crm_products (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  business   business NOT NULL CHECK (business <> 'Ray Colors'),
  name       text NOT NULL CHECK (btrim(name) <> ''),
  hsn        text,
  category   text,
  price      numeric(14,2) CHECK (price >= 0),
  tax_pct    numeric(5,2),
  is_active  boolean NOT NULL DEFAULT true,
  owner_name text NOT NULL,
  extra      jsonb,
  zoho_id    text UNIQUE
);
CALL _protect_table('crm_products');
REVOKE SELECT ON crm_products FROM rc_app, rc_report;

-- ------------------------------------------------------------- kept apart

-- parties and suppliers are read directly by Store, Sales and Purchase. They find only Ray Colors' own there.
ALTER TABLE parties ENABLE ROW LEVEL SECURITY;
ALTER TABLE suppliers ENABLE ROW LEVEL SECURITY;
CREATE POLICY ours ON parties TO rc_app, rc_report USING (business = 'Ray Colors');
CREATE POLICY ours ON suppliers TO rc_app, rc_report USING (business = 'Ray Colors');

-- An activity belongs to the business of the record it is about.
CREATE FUNCTION _activity_business() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.business := coalesce((SELECT business FROM crm_leads WHERE id = NEW.lead_id), (SELECT business FROM crm_deals WHERE id = NEW.deal_id), (SELECT business FROM crm_quotes WHERE id = NEW.quote_id),
                           (SELECT business FROM parties WHERE id = NEW.party_id), (SELECT business FROM crm_contacts WHERE id = NEW.contact_id), NEW.business);
  RETURN NEW;
END $$;
CREATE TRIGGER business BEFORE INSERT ON crm_activities FOR EACH ROW EXECUTE FUNCTION _activity_business();

CREATE FUNCTION _keep_as_in_zoho() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF session_user <> 'rc_owner' AND NEW.business <> 'Ray Colors' THEN
    RAISE EXCEPTION 'This is %''s. It is kept as it was in Zoho', NEW.business USING ERRCODE = 'RC008';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER keep_others BEFORE INSERT OR UPDATE ON parties FOR EACH ROW EXECUTE FUNCTION _keep_as_in_zoho();
CREATE TRIGGER keep_others BEFORE INSERT OR UPDATE ON suppliers FOR EACH ROW EXECUTE FUNCTION _keep_as_in_zoho();
CREATE TRIGGER keep_others BEFORE INSERT OR UPDATE ON crm_leads FOR EACH ROW EXECUTE FUNCTION _keep_as_in_zoho();
CREATE TRIGGER keep_others BEFORE INSERT OR UPDATE ON crm_contacts FOR EACH ROW EXECUTE FUNCTION _keep_as_in_zoho();
CREATE TRIGGER keep_others BEFORE INSERT OR UPDATE ON crm_deals FOR EACH ROW EXECUTE FUNCTION _keep_as_in_zoho();
CREATE TRIGGER keep_others BEFORE INSERT OR UPDATE ON crm_activities FOR EACH ROW EXECUTE FUNCTION _keep_as_in_zoho();

-- Nothing of Ray Colors is written on another business's customer.
CREATE FUNCTION _same_business() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF session_user <> 'rc_owner' AND NOT EXISTS (SELECT 1 FROM parties WHERE id = NEW.party_id AND business = 'Ray Colors') THEN
    RAISE EXCEPTION 'There is no such customer' USING ERRCODE = 'RC008';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE OF party_id ON sales_orders FOR EACH ROW WHEN (NEW.party_id IS NOT NULL) EXECUTE FUNCTION _same_business();
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE OF party_id ON crm_leads FOR EACH ROW WHEN (NEW.party_id IS NOT NULL) EXECUTE FUNCTION _same_business();
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE OF party_id ON crm_contacts FOR EACH ROW WHEN (NEW.party_id IS NOT NULL) EXECUTE FUNCTION _same_business();
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE OF party_id ON crm_deals FOR EACH ROW WHEN (NEW.party_id IS NOT NULL) EXECUTE FUNCTION _same_business();
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE OF party_id ON crm_quotes FOR EACH ROW WHEN (NEW.party_id IS NOT NULL) EXECUTE FUNCTION _same_business();

-- As before, but the name is looked for among Ray Colors' own parties only.
CREATE OR REPLACE FUNCTION make_crm_customer(p_lead_id bigint, p_party_id bigint, p_state text, p_deal_title text) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a actor := _actor(); l crm_leads; v_party bigint := p_party_id; v_contact bigint; v_deal text := nullif(btrim(p_deal_title), '');
BEGIN
  PERFORM _require_crm(a, 'Making a customer');
  SELECT * INTO l FROM crm_leads WHERE id = p_lead_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'There is no such lead' USING ERRCODE = 'RC008'; END IF;
  IF l.business <> 'Ray Colors' THEN RAISE EXCEPTION 'This is %''s. It is kept as it was in Zoho', l.business USING ERRCODE = 'RC008'; END IF;
  IF l.party_id IS NOT NULL THEN RAISE EXCEPTION '% is a customer already', l.company USING ERRCODE = 'RC008'; END IF;
  IF v_party IS NULL THEN
    IF EXISTS (SELECT 1 FROM parties WHERE lower(name) = lower(btrim(l.company)) AND business = 'Ray Colors') THEN
      RAISE EXCEPTION '% is already a party. Choose it instead of a new one', l.company USING ERRCODE = 'RC008';
    END IF;
    INSERT INTO parties (name, gstin, state, city, contact_name, phone, address, pincode, country, pan, website, industry)
    VALUES (btrim(l.company), l.gstin, _require_text(p_state, 'State'), l.city, l.person, coalesce(l.mobile, l.phone), l.address, l.pincode, l.country, l.pan, l.website, l.industry)
    RETURNING id INTO v_party;
  END IF;
  IF l.person IS NOT NULL THEN
    INSERT INTO crm_contacts (party_id, name, designation, email, email_2, phone, mobile, other_phones, owner_id)
    VALUES (v_party, l.person, l.designation, l.email, l.email_2, l.phone, l.mobile, l.other_phones, l.owner_id) RETURNING id INTO v_contact;
  END IF;
  IF v_deal IS NOT NULL THEN
    INSERT INTO crm_deals (title, party_id, contact_id, is_new, source, details, owner_id) VALUES (v_deal, v_party, v_contact, true, l.source, l.requirement, l.owner_id);
  END IF;
  UPDATE crm_leads SET party_id = v_party, status = 'won', updated_at = now() WHERE id = p_lead_id;
  INSERT INTO crm_activities (kind, lead_id, party_id, subject, by_id, by_name)
  VALUES ('change', p_lead_id, v_party, 'Became a customer', a.user_id, (SELECT name FROM app_users WHERE id = a.user_id));
  RETURN v_party;
END $$;

-- ------------------------------------------------------------------- lists

-- A change of status is history, not a call or a note, so it no longer counts as speaking to them.
CREATE OR REPLACE VIEW crm_lead_list AS
SELECT l.id, l.company, l.person, l.designation, l.email, l.email_2, l.phone, l.mobile, l.other_phones, l.website, l.source, l.event, l.category, l.application, l.industry, l.vip,
       l.priority, l.handled_by, l.address, l.city, l.state, l.country, l.pincode, l.gstin, l.pan, l.requirement, l.status, l.party_id, p.name AS party, l.owner_id, coalesce(u.name, l.owner_name) AS owner,
       l.created_at, x.last_at, x.touches, x.next_on::text AS next_on, l.business, l.extra, l.status_name
  FROM crm_leads l LEFT JOIN app_users u ON u.id = l.owner_id LEFT JOIN parties p ON p.id = l.party_id
  LEFT JOIN LATERAL (SELECT max(v.happened_at) FILTER (WHERE v.kind NOT IN ('task', 'change')) AS last_at, count(*) FILTER (WHERE v.kind NOT IN ('task', 'change'))::int AS touches,
                            min(v.due_on) FILTER (WHERE v.kind = 'task' AND v.done_at IS NULL) AS next_on
                       FROM crm_activities v WHERE v.lead_id = l.id) x ON true;

CREATE OR REPLACE VIEW crm_contact_list AS
SELECT c.id, c.party_id, coalesce(p.name, c.company) AS company, c.name, c.designation, c.email, c.email_2, c.phone, c.mobile, c.other_phones, c.market, c.segment,
       c.address, c.city, c.state, c.country, c.pincode, c.notes, c.is_active, coalesce(u.name, c.owner_name) AS owner, c.business, c.extra, c.created_at
  FROM crm_contacts c LEFT JOIN app_users u ON u.id = c.owner_id LEFT JOIN parties p ON p.id = c.party_id;

CREATE OR REPLACE VIEW crm_deal_list AS
SELECT d.id, d.title, d.party_id, coalesce(p.name, d.company) AS company, d.contact_id, c.name AS contact, coalesce(c.mobile, c.phone) AS contact_phone, d.stage, d.amount, d.is_new,
       d.probability, d.closes_on::text AS closes_on, d.source, d.lost_reason, d.details, d.owner_id, coalesce(u.name, d.owner_name) AS owner, d.created_at, d.updated_at, x.last_at, x.next_on::text AS next_on,
       d.business, d.extra, d.stage_name
  FROM crm_deals d LEFT JOIN app_users u ON u.id = d.owner_id LEFT JOIN parties p ON p.id = d.party_id LEFT JOIN crm_contacts c ON c.id = d.contact_id
  LEFT JOIN LATERAL (SELECT max(v.happened_at) FILTER (WHERE v.kind NOT IN ('task', 'change')) AS last_at, min(v.due_on) FILTER (WHERE v.kind = 'task' AND v.done_at IS NULL) AS next_on
                       FROM crm_activities v WHERE v.deal_id = d.id) x ON true;

CREATE OR REPLACE VIEW crm_activity_list AS
SELECT v.id, v.kind, v.lead_id, v.contact_id, v.deal_id, v.about_id, coalesce(v.party_id, d.party_id, c.party_id, l.party_id, q.party_id) AS party_id,
       coalesce(l.company, p.name, dp.name, d.company, cp.name, c.company, qp.name, q.company) AS company, coalesce(c.name, l.person) AS person, d.title AS deal,
       v.subject, v.body, v.direction, v.outcome, v.seconds, v.happened_at, v.due_on::text AS due_on, v.priority, v.done_at, v.by_id, v.by_name,
       (v.kind = 'task' AND v.done_at IS NULL) AS is_open, ((now() AT TIME ZONE 'Asia/Kolkata')::date - v.due_on) AS days_over, v.business, v.quote_id, coalesce(q.quote_no, q.subject) AS quote
  FROM crm_activities v LEFT JOIN crm_leads l ON l.id = v.lead_id LEFT JOIN parties p ON p.id = v.party_id
  LEFT JOIN crm_deals d ON d.id = v.deal_id LEFT JOIN parties dp ON dp.id = d.party_id
  LEFT JOIN crm_contacts c ON c.id = v.contact_id LEFT JOIN parties cp ON cp.id = c.party_id
  LEFT JOIN crm_quotes q ON q.id = v.quote_id LEFT JOIN parties qp ON qp.id = q.party_id;

CREATE OR REPLACE VIEW crm_customer_list AS
SELECT p.id, p.name, p.gstin, p.pan, p.address, p.city, p.state, p.country, p.pincode, p.website, p.phone, p.other_phones, p.ship_to, p.industry, p.vip, p.notes, p.is_active,
       (SELECT count(*)::int FROM crm_contacts c WHERE c.party_id = p.id) AS contacts,
       (SELECT count(*)::int FROM crm_deals d WHERE d.party_id = p.id AND d.stage NOT IN ('won', 'lost')) AS open_deals,
       (SELECT count(*)::int FROM crm_deals d WHERE d.party_id = p.id) AS deals, x.touches, x.last_at, x.next_on::text AS next_on, p.business, p.extra
  FROM parties p LEFT JOIN (SELECT v.party_id, count(*) FILTER (WHERE v.kind NOT IN ('task', 'change'))::int AS touches, max(v.happened_at) FILTER (WHERE v.kind NOT IN ('task', 'change')) AS last_at,
                                   min(v.due_on) FILTER (WHERE v.is_open) AS next_on
                              FROM crm_activity_list v GROUP BY v.party_id) x ON x.party_id = p.id;

CREATE OR REPLACE FUNCTION crm_leads_for_me() RETURNS SETOF crm_lead_list
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a actor := _actor();
BEGIN
  PERFORM _require_crm(a, 'The CRM');
  RETURN QUERY SELECT * FROM crm_lead_list v WHERE _sees_business(a, v.business) ORDER BY v.created_at DESC, v.id DESC;
END $$;

CREATE OR REPLACE FUNCTION crm_contacts_for_me() RETURNS SETOF crm_contact_list
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a actor := _actor();
BEGIN
  PERFORM _require_crm(a, 'The CRM');
  RETURN QUERY SELECT * FROM crm_contact_list v WHERE _sees_business(a, v.business) ORDER BY v.is_active DESC, v.name, v.id;
END $$;

CREATE OR REPLACE FUNCTION crm_deals_for_me() RETURNS SETOF crm_deal_list
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a actor := _actor();
BEGIN
  PERFORM _require_crm(a, 'The CRM');
  RETURN QUERY SELECT * FROM crm_deal_list v WHERE _sees_business(a, v.business) ORDER BY v.created_at DESC, v.id DESC;
END $$;

CREATE OR REPLACE FUNCTION crm_customers_for_me() RETURNS SETOF crm_customer_list
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a actor := _actor();
BEGIN
  PERFORM _require_crm(a, 'The CRM');
  RETURN QUERY SELECT * FROM crm_customer_list v WHERE _sees_business(a, v.business) ORDER BY v.is_active DESC, v.last_at DESC NULLS LAST, v.name;
END $$;

CREATE OR REPLACE FUNCTION crm_activities_for_me(p_kind text) RETURNS SETOF crm_activity_list
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a actor := _actor();
BEGIN
  PERFORM _require_crm(a, 'The CRM');
  RETURN QUERY SELECT * FROM crm_activity_list v WHERE v.kind = p_kind AND _sees_business(a, v.business)
    ORDER BY v.is_open DESC, CASE WHEN v.is_open THEN v.due_on END NULLS LAST, coalesce(v.done_at, v.happened_at) DESC, v.id DESC;
END $$;

-- A record's whole history; without p_on, the latest of everything.
CREATE OR REPLACE FUNCTION crm_timeline_for_me(p_on text, p_id bigint) RETURNS SETOF crm_activity_list
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a actor := _actor();
BEGIN
  PERFORM _require_crm(a, 'The CRM');
  RETURN QUERY SELECT * FROM crm_activity_list v
    WHERE _sees_business(a, v.business) AND CASE p_on WHEN 'lead' THEN v.lead_id = p_id WHEN 'party' THEN v.party_id = p_id WHEN 'contact' THEN v.contact_id = p_id WHEN 'deal' THEN v.deal_id = p_id
                                                      WHEN 'quote' THEN v.quote_id = p_id ELSE NOT v.is_open END
    ORDER BY v.is_open DESC, coalesce(v.done_at, v.happened_at) DESC, v.id DESC LIMIT CASE WHEN p_on IS NULL THEN 500 END;
END $$;

CREATE FUNCTION crm_products_for_me() RETURNS SETOF crm_products
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a actor := _actor();
BEGIN
  RETURN QUERY SELECT * FROM crm_products v WHERE _sees_business(a, v.business) ORDER BY v.is_active DESC, v.business, v.name, v.id;
END $$;

CREATE FUNCTION suppliers_for_me() RETURNS SETOF suppliers
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a actor := _actor();
BEGIN
  RETURN QUERY SELECT * FROM suppliers v WHERE _sees_business(a, v.business) ORDER BY v.is_active DESC, v.name, v.id;
END $$;

GRANT EXECUTE ON FUNCTION crm_products_for_me, suppliers_for_me TO rc_app;

-- migrate:down
-- Forward-only.
