-- migrate:up

-- CRM: leads, deals, contacts, and every call, note, meeting and follow-up with them. It replaces Zoho CRM, so
-- each row can carry the Zoho id it came from. docs/crm-design.md says what went where.
-- Customers are the parties of Sales and products are items, so nothing is kept twice.
-- Suppliers come from Zoho too. They are a list of their own, for Purchase.
-- Customer contacts are private to Sales and Management: rc_app cannot read these tables, only call functions
-- that check who is asking.

CREATE FUNCTION _require_crm(a actor, p_action text) RETURNS void
LANGUAGE sql AS $$ SELECT _require_position(a, ARRAY['SALES_HEAD', 'SALES'], p_action) $$;

-- ------------------------------------------------- what the shared masters gain

ALTER TABLE parties
  ADD COLUMN address text, ADD COLUMN pincode text, ADD COLUMN country text, ADD COLUMN pan text, ADD COLUMN website text,
  ADD COLUMN other_phones text, ADD COLUMN ship_to text, ADD COLUMN industry text, ADD COLUMN vip text, ADD COLUMN notes text,
  ADD COLUMN zoho_id text UNIQUE;
ALTER TABLE items ADD COLUMN zoho_id text UNIQUE;

CREATE TABLE suppliers (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name         text NOT NULL UNIQUE CHECK (btrim(name) <> ''),
  gstin        text CHECK (gstin ~ '^[0-9]{2}[0-9A-Z]{13}$'),
  pan          text,
  contact_name text,
  phone        text,
  other_phones text,
  email        text,
  address      text,
  city         text,
  state        text,
  country      text,
  pincode      text,
  is_active    boolean NOT NULL DEFAULT true,
  zoho_id      text UNIQUE
);
CALL _protect_table('suppliers');

CREATE FUNCTION _guard_supplier() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF session_user = 'rc_owner' THEN RETURN NEW; END IF;
  PERFORM _require_position(_actor(), ARRAY['PURCHASE', 'RM_HEAD'], 'Changing suppliers');
  RETURN NEW;
END $$;
CREATE TRIGGER guard BEFORE INSERT OR UPDATE ON suppliers FOR EACH ROW EXECUTE FUNCTION _guard_supplier();
GRANT INSERT, UPDATE ON suppliers TO rc_app;

-- ------------------------------------------------------------------- tables

CREATE TABLE crm_leads (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  company      text NOT NULL CHECK (btrim(company) <> ''),
  person       text,
  designation  text,
  email        text,
  email_2      text,
  phone        text,
  mobile       text,
  other_phones text,
  website      text,
  source       text,
  event        text,             -- the exhibition it came from
  category     text CHECK (category IN ('hot', 'warm', 'cold')),
  application  text,
  industry     text,
  vip          text,
  priority     text,
  handled_by   text,             -- initials, as Sales writes them
  address      text,
  city         text,
  state        text,
  country      text,
  pincode      text,
  gstin        text CHECK (gstin ~ '^[0-9]{2}[0-9A-Z]{13}$'),
  pan          text,
  requirement  text,
  status       text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'won', 'not_relevant')),
  party_id     bigint REFERENCES parties,   -- the customer it became
  owner_id     bigint NOT NULL REFERENCES app_users,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  zoho_id      text UNIQUE
);
CALL _protect_table('crm_leads');

CREATE TABLE crm_contacts (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  party_id     bigint REFERENCES parties,
  company      text,             -- when the company is not one of our parties
  name         text NOT NULL CHECK (btrim(name) <> ''),
  designation  text,
  email        text,
  email_2      text,
  phone        text,
  mobile       text,
  other_phones text,
  market       text,             -- Domestic or Export
  segment      text,
  address      text,
  city         text,
  state        text,
  country      text,
  pincode      text,
  notes        text,
  is_active    boolean NOT NULL DEFAULT true,
  owner_id     bigint NOT NULL REFERENCES app_users,
  created_at   timestamptz NOT NULL DEFAULT now(),
  zoho_id      text UNIQUE
);
CALL _protect_table('crm_contacts');
CREATE INDEX ON crm_contacts (party_id);

CREATE TABLE crm_deals (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  title        text NOT NULL CHECK (btrim(title) <> ''),   -- what the customer needs
  party_id     bigint REFERENCES parties,
  company      text,
  contact_id   bigint REFERENCES crm_contacts,
  stage        text NOT NULL DEFAULT 'inquiry' CHECK (stage IN ('inquiry', 'rnd', 'trial', 'quotation', 'won', 'lost')),
  amount       numeric(14,2) CHECK (amount >= 0),
  is_new       boolean,          -- new business, or more from an existing customer
  probability  int CHECK (probability BETWEEN 0 AND 100),
  closes_on    date,
  source       text,
  lost_reason  text,
  details      text,
  owner_id     bigint NOT NULL REFERENCES app_users,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  zoho_id      text UNIQUE,
  CHECK (party_id IS NOT NULL OR company IS NOT NULL)
);
CALL _protect_table('crm_deals');
CREATE INDEX ON crm_deals (party_id);

-- What happened with a lead, a customer, a contact or a deal, and what is still to be done.
CREATE TABLE crm_activities (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind        text NOT NULL CHECK (kind IN ('call', 'note', 'meeting', 'task', 'change')),
  lead_id     bigint REFERENCES crm_leads,
  party_id    bigint REFERENCES parties,
  contact_id  bigint REFERENCES crm_contacts,
  deal_id     bigint REFERENCES crm_deals,
  about_id    bigint REFERENCES crm_activities,   -- a note on a call, a task or a meeting
  subject     text,
  body        text,
  direction   text CHECK (direction IN ('in', 'out', 'missed')),
  outcome     text,
  seconds     int CHECK (seconds >= 0),
  happened_at timestamptz NOT NULL DEFAULT now(),
  due_on      date,
  priority    text,
  done_at     timestamptz,
  by_id       bigint REFERENCES app_users,   -- for a task, whose it is
  by_name     text NOT NULL,
  zoho_id     text UNIQUE,
  CHECK (num_nonnulls(lead_id, party_id, contact_id, deal_id) > 0),
  CHECK (kind = 'task' OR (due_on IS NULL AND done_at IS NULL))
);
CALL _protect_table('crm_activities');
CREATE INDEX ON crm_activities (lead_id) WHERE lead_id IS NOT NULL;
CREATE INDEX ON crm_activities (party_id) WHERE party_id IS NOT NULL;
CREATE INDEX ON crm_activities (contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX ON crm_activities (deal_id) WHERE deal_id IS NOT NULL;
CREATE INDEX ON crm_activities (happened_at DESC);
CREATE INDEX ON crm_activities (due_on) WHERE kind = 'task' AND done_at IS NULL;

-- Every imported record exactly as Zoho gave it, so that a field without a place of its own is not lost.
CREATE TABLE zoho_originals (
  zoho_id     text PRIMARY KEY,
  module      text NOT NULL,
  record      jsonb NOT NULL,
  imported_at timestamptz NOT NULL DEFAULT now()
);
CALL _protect_table('zoho_originals', true);

REVOKE SELECT ON crm_leads, crm_contacts, crm_deals, crm_activities, zoho_originals FROM rc_app, rc_report;

-- ----------------------------------------------------------------- changes

CREATE FUNCTION _crm_owner(p_owner_id bigint) RETURNS bigint
LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM app_users u JOIN positions p ON p.id = u.position_id
                 WHERE u.id = p_owner_id AND u.is_active AND (p.is_management OR p.position_code IN ('SALES_HEAD', 'SALES'))) THEN
    RAISE EXCEPTION 'Choose someone from Sales or Management' USING ERRCODE = 'RC008';
  END IF;
  RETURN p_owner_id;
END $$;

-- p holds the fields by their column names.
CREATE FUNCTION save_crm_lead(p_id bigint, p jsonb) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a actor := _actor(); r crm_leads := jsonb_populate_record(NULL::crm_leads, p); v_id bigint;
BEGIN
  PERFORM _require_crm(a, 'Changing leads');
  r.company := _require_text(r.company, 'Company');
  r.owner_id := _crm_owner(coalesce(r.owner_id, a.user_id));
  IF p_id IS NULL THEN
    INSERT INTO crm_leads (company, person, designation, email, phone, mobile, website, source, event, category, application, industry, address, city, state, country, pincode, gstin, requirement, owner_id)
    VALUES (r.company, r.person, r.designation, r.email, r.phone, r.mobile, r.website, r.source, r.event, r.category, r.application, r.industry, r.address, r.city, r.state, r.country, r.pincode, r.gstin, r.requirement, r.owner_id)
    RETURNING id INTO v_id;
  ELSE
    UPDATE crm_leads SET company = r.company, person = r.person, designation = r.designation, email = r.email, phone = r.phone, mobile = r.mobile, website = r.website,
      source = r.source, event = r.event, category = r.category, application = r.application, industry = r.industry, address = r.address, city = r.city, state = r.state,
      country = r.country, pincode = r.pincode, gstin = r.gstin, requirement = r.requirement, owner_id = r.owner_id, updated_at = now()
     WHERE id = p_id RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'There is no such lead' USING ERRCODE = 'RC008'; END IF;
  END IF;
  RETURN v_id;
END $$;

-- Won is not set here: a lead is won by making it a customer.
CREATE FUNCTION set_crm_lead_status(p_id bigint, p_status text, p_note text) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a actor := _actor(); l crm_leads;
BEGIN
  PERFORM _require_crm(a, 'Changing leads');
  SELECT * INTO l FROM crm_leads WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'There is no such lead' USING ERRCODE = 'RC008'; END IF;
  IF p_status NOT IN ('new', 'contacted', 'not_relevant') THEN RAISE EXCEPTION 'Choose a status' USING ERRCODE = 'RC008'; END IF;
  IF l.party_id IS NOT NULL THEN RAISE EXCEPTION '% is a customer already', l.company USING ERRCODE = 'RC008'; END IF;
  UPDATE crm_leads SET status = p_status, updated_at = now() WHERE id = p_id;
  INSERT INTO crm_activities (kind, lead_id, subject, body, by_id, by_name)
  VALUES ('change', p_id, 'Marked ' || replace(p_status, '_', ' '), nullif(btrim(p_note), ''), a.user_id, (SELECT name FROM app_users WHERE id = a.user_id));
  RETURN p_id;
END $$;

CREATE FUNCTION save_crm_contact(p_id bigint, p jsonb) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a actor := _actor(); r crm_contacts := jsonb_populate_record(NULL::crm_contacts, p); v_id bigint;
BEGIN
  PERFORM _require_crm(a, 'Changing contacts');
  r.name := _require_text(r.name, 'Name');
  IF p_id IS NULL THEN
    IF r.party_id IS NULL THEN RAISE EXCEPTION 'Choose the customer' USING ERRCODE = 'RC008'; END IF;
    INSERT INTO crm_contacts (party_id, name, designation, email, phone, mobile, notes, owner_id)
    VALUES (r.party_id, r.name, r.designation, r.email, r.phone, r.mobile, r.notes, a.user_id) RETURNING id INTO v_id;
  ELSE
    UPDATE crm_contacts SET party_id = r.party_id, name = r.name, designation = r.designation, email = r.email, phone = r.phone, mobile = r.mobile, notes = r.notes,
      is_active = coalesce(r.is_active, true) WHERE id = p_id RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'There is no such contact' USING ERRCODE = 'RC008'; END IF;
  END IF;
  RETURN v_id;
END $$;

CREATE FUNCTION save_crm_deal(p_id bigint, p jsonb) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a actor := _actor(); r crm_deals := jsonb_populate_record(NULL::crm_deals, p); d crm_deals; v_id bigint;
BEGIN
  PERFORM _require_crm(a, 'Changing deals');
  r.title := _require_text(r.title, 'Requirement');
  r.owner_id := _crm_owner(coalesce(r.owner_id, a.user_id));
  IF p_id IS NOT NULL THEN
    SELECT * INTO d FROM crm_deals WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'There is no such deal' USING ERRCODE = 'RC008'; END IF;
  END IF;
  IF r.party_id IS NULL AND d.company IS NULL THEN RAISE EXCEPTION 'Choose the customer' USING ERRCODE = 'RC008'; END IF;
  IF r.contact_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM crm_contacts WHERE id = r.contact_id AND party_id IS NOT DISTINCT FROM r.party_id) THEN
    RAISE EXCEPTION 'That contact is not at this customer' USING ERRCODE = 'RC008';
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO crm_deals (title, party_id, contact_id, amount, is_new, closes_on, source, details, owner_id)
    VALUES (r.title, r.party_id, r.contact_id, r.amount, r.is_new, r.closes_on, r.source, r.details, r.owner_id) RETURNING id INTO v_id;
  ELSE
    UPDATE crm_deals SET title = r.title, party_id = r.party_id, contact_id = r.contact_id, amount = r.amount, is_new = r.is_new, closes_on = r.closes_on,
      source = r.source, details = r.details, owner_id = r.owner_id, updated_at = now() WHERE id = p_id RETURNING id INTO v_id;
  END IF;
  RETURN v_id;
END $$;

CREATE FUNCTION _crm_stage_name(p_stage text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_stage WHEN 'inquiry' THEN 'Inquiry received' WHEN 'rnd' THEN 'R&D' WHEN 'trial' THEN 'Trial sample sent' WHEN 'quotation' THEN 'Quotation'
                      WHEN 'won' THEN 'Won' WHEN 'lost' THEN 'Lost' END $$;

CREATE FUNCTION move_crm_deal(p_id bigint, p_stage text, p_note text) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a actor := _actor(); d crm_deals; v_note text := nullif(btrim(p_note), '');
BEGIN
  PERFORM _require_crm(a, 'Changing deals');
  SELECT * INTO d FROM crm_deals WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'There is no such deal' USING ERRCODE = 'RC008'; END IF;
  IF _crm_stage_name(p_stage) IS NULL THEN RAISE EXCEPTION 'Choose a stage' USING ERRCODE = 'RC008'; END IF;
  IF p_stage = d.stage THEN RAISE EXCEPTION 'It is at % already', _crm_stage_name(p_stage) USING ERRCODE = 'RC008'; END IF;
  IF p_stage = 'lost' THEN v_note := _require_text(p_note, 'Why it was lost'); END IF;
  UPDATE crm_deals SET stage = p_stage, lost_reason = CASE WHEN p_stage = 'lost' THEN v_note END, updated_at = now(),
    closes_on = CASE WHEN p_stage IN ('won', 'lost') THEN (now() AT TIME ZONE 'Asia/Kolkata')::date ELSE closes_on END,
    probability = CASE p_stage WHEN 'won' THEN 100 WHEN 'lost' THEN 0 ELSE probability END WHERE id = p_id;
  INSERT INTO crm_activities (kind, deal_id, subject, body, by_id, by_name)
  VALUES ('change', p_id, _crm_stage_name(d.stage) || ' → ' || _crm_stage_name(p_stage), v_note, a.user_id, (SELECT name FROM app_users WHERE id = a.user_id));
  RETURN p_id;
END $$;

-- p_on: lead, party, contact or deal. p_next_on also sets the next follow-up.
CREATE FUNCTION log_crm_activity(p_on text, p_id bigint, p_kind text, p_body text, p_direction text, p_outcome text, p_next_on date, p_next text) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a actor := _actor(); v_id bigint; v_name text; v_outcome text := nullif(btrim(p_outcome), '');
BEGIN
  PERFORM _require_crm(a, 'Writing in the CRM');
  IF p_kind NOT IN ('call', 'note', 'meeting') THEN RAISE EXCEPTION 'Choose a call, a note or a meeting' USING ERRCODE = 'RC008'; END IF;
  SELECT name INTO v_name FROM app_users WHERE id = a.user_id;
  INSERT INTO crm_activities (kind, lead_id, party_id, contact_id, deal_id, body, direction, outcome, by_id, by_name)
  VALUES (p_kind, CASE p_on WHEN 'lead' THEN p_id END, CASE p_on WHEN 'party' THEN p_id END, CASE p_on WHEN 'contact' THEN p_id END, CASE p_on WHEN 'deal' THEN p_id END,
          _require_text(p_body, 'What was said'), CASE WHEN p_kind = 'call' THEN coalesce(p_direction, 'out') END, CASE WHEN p_kind = 'call' THEN v_outcome END, a.user_id, v_name)
  RETURNING id INTO v_id;
  IF p_on = 'lead' AND p_kind <> 'note' AND v_outcome IS DISTINCT FROM 'No answer' THEN
    UPDATE crm_leads SET status = 'contacted', updated_at = now() WHERE id = p_id AND status = 'new';
  END IF;
  IF p_next_on IS NOT NULL THEN PERFORM add_crm_follow_up(p_on, p_id, coalesce(nullif(btrim(p_next), ''), 'Follow up'), p_next_on, a.user_id); END IF;
  RETURN v_id;
END $$;

CREATE FUNCTION add_crm_follow_up(p_on text, p_id bigint, p_subject text, p_due_on date, p_owner_id bigint) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a actor := _actor(); v_id bigint;
BEGIN
  PERFORM _require_crm(a, 'Setting a follow-up');
  IF p_due_on IS NULL OR p_due_on < (now() AT TIME ZONE 'Asia/Kolkata')::date THEN RAISE EXCEPTION 'Choose today or a later date' USING ERRCODE = 'RC008'; END IF;
  INSERT INTO crm_activities (kind, lead_id, party_id, contact_id, deal_id, subject, due_on, by_id, by_name)
  SELECT 'task', CASE p_on WHEN 'lead' THEN p_id END, CASE p_on WHEN 'party' THEN p_id END, CASE p_on WHEN 'contact' THEN p_id END, CASE p_on WHEN 'deal' THEN p_id END,
         _require_text(p_subject, 'What to do'), p_due_on, u.id, u.name FROM app_users u WHERE u.id = _crm_owner(p_owner_id)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

CREATE FUNCTION finish_crm_follow_up(p_id bigint, p_note text) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a actor := _actor(); t crm_activities;
BEGIN
  PERFORM _require_crm(a, 'Finishing a follow-up');
  UPDATE crm_activities SET done_at = now(), outcome = nullif(btrim(p_note), '') WHERE id = p_id AND kind = 'task' AND done_at IS NULL RETURNING * INTO t;
  IF t.id IS NULL THEN RAISE EXCEPTION 'That follow-up is done already' USING ERRCODE = 'RC008'; END IF;
  RETURN p_id;
END $$;

-- Makes a lead a customer: a new party or one we have, the person as its contact, and a deal if there is a requirement.
CREATE FUNCTION make_crm_customer(p_lead_id bigint, p_party_id bigint, p_state text, p_deal_title text) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a actor := _actor(); l crm_leads; v_party bigint := p_party_id; v_contact bigint; v_deal text := nullif(btrim(p_deal_title), '');
BEGIN
  PERFORM _require_crm(a, 'Making a customer');
  SELECT * INTO l FROM crm_leads WHERE id = p_lead_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'There is no such lead' USING ERRCODE = 'RC008'; END IF;
  IF l.party_id IS NOT NULL THEN RAISE EXCEPTION '% is a customer already', l.company USING ERRCODE = 'RC008'; END IF;
  IF v_party IS NULL THEN
    IF EXISTS (SELECT 1 FROM parties WHERE lower(name) = lower(btrim(l.company))) THEN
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

CREATE VIEW crm_lead_list AS
SELECT l.id, l.company, l.person, l.designation, l.email, l.email_2, l.phone, l.mobile, l.other_phones, l.website, l.source, l.event, l.category, l.application, l.industry, l.vip,
       l.priority, l.handled_by, l.address, l.city, l.state, l.country, l.pincode, l.gstin, l.pan, l.requirement, l.status, l.party_id, p.name AS party, l.owner_id, u.name AS owner,
       l.created_at, x.last_at, x.touches, x.next_on::text AS next_on
  FROM crm_leads l JOIN app_users u ON u.id = l.owner_id LEFT JOIN parties p ON p.id = l.party_id
  LEFT JOIN LATERAL (SELECT max(v.happened_at) FILTER (WHERE v.kind <> 'task') AS last_at, count(*) FILTER (WHERE v.kind <> 'task')::int AS touches,
                            min(v.due_on) FILTER (WHERE v.kind = 'task' AND v.done_at IS NULL) AS next_on
                       FROM crm_activities v WHERE v.lead_id = l.id) x ON true;

CREATE VIEW crm_contact_list AS
SELECT c.id, c.party_id, coalesce(p.name, c.company) AS company, c.name, c.designation, c.email, c.email_2, c.phone, c.mobile, c.other_phones, c.market, c.segment,
       c.address, c.city, c.state, c.country, c.pincode, c.notes, c.is_active, u.name AS owner
  FROM crm_contacts c JOIN app_users u ON u.id = c.owner_id LEFT JOIN parties p ON p.id = c.party_id;

CREATE VIEW crm_deal_list AS
SELECT d.id, d.title, d.party_id, coalesce(p.name, d.company) AS company, d.contact_id, c.name AS contact, coalesce(c.mobile, c.phone) AS contact_phone, d.stage, d.amount, d.is_new,
       d.probability, d.closes_on::text AS closes_on, d.source, d.lost_reason, d.details, d.owner_id, u.name AS owner, d.created_at, d.updated_at, x.last_at, x.next_on::text AS next_on
  FROM crm_deals d JOIN app_users u ON u.id = d.owner_id LEFT JOIN parties p ON p.id = d.party_id LEFT JOIN crm_contacts c ON c.id = d.contact_id
  LEFT JOIN LATERAL (SELECT max(v.happened_at) FILTER (WHERE v.kind <> 'task') AS last_at, min(v.due_on) FILTER (WHERE v.kind = 'task' AND v.done_at IS NULL) AS next_on
                       FROM crm_activities v WHERE v.deal_id = d.id) x ON true;

-- Everything with a party, whether it was written on the party, a contact, a deal or the lead it was.
CREATE VIEW crm_activity_list AS
SELECT v.id, v.kind, v.lead_id, v.contact_id, v.deal_id, v.about_id, coalesce(v.party_id, d.party_id, c.party_id, l.party_id) AS party_id,
       coalesce(l.company, p.name, dp.name, d.company, cp.name, c.company) AS company, coalesce(c.name, l.person) AS person, d.title AS deal,
       v.subject, v.body, v.direction, v.outcome, v.seconds, v.happened_at, v.due_on::text AS due_on, v.priority, v.done_at, v.by_id, v.by_name,
       (v.kind = 'task' AND v.done_at IS NULL) AS is_open, ((now() AT TIME ZONE 'Asia/Kolkata')::date - v.due_on) AS days_over
  FROM crm_activities v LEFT JOIN crm_leads l ON l.id = v.lead_id LEFT JOIN parties p ON p.id = v.party_id
  LEFT JOIN crm_deals d ON d.id = v.deal_id LEFT JOIN parties dp ON dp.id = d.party_id
  LEFT JOIN crm_contacts c ON c.id = v.contact_id LEFT JOIN parties cp ON cp.id = c.party_id;

CREATE VIEW crm_customer_list AS
SELECT p.id, p.name, p.gstin, p.pan, p.address, p.city, p.state, p.country, p.pincode, p.website, p.phone, p.other_phones, p.ship_to, p.industry, p.vip, p.notes, p.is_active,
       (SELECT count(*)::int FROM crm_contacts c WHERE c.party_id = p.id) AS contacts,
       (SELECT count(*)::int FROM crm_deals d WHERE d.party_id = p.id AND d.stage NOT IN ('won', 'lost')) AS open_deals,
       (SELECT count(*)::int FROM crm_deals d WHERE d.party_id = p.id) AS deals, x.touches, x.last_at, x.next_on::text AS next_on
  FROM parties p LEFT JOIN (SELECT v.party_id, count(*) FILTER (WHERE v.kind <> 'task')::int AS touches, max(v.happened_at) FILTER (WHERE v.kind <> 'task') AS last_at, min(v.due_on) FILTER (WHERE v.is_open) AS next_on
                              FROM crm_activity_list v GROUP BY v.party_id) x ON x.party_id = p.id;

CREATE FUNCTION crm_leads_for_me() RETURNS SETOF crm_lead_list
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM _require_crm(_actor(), 'The CRM');
  RETURN QUERY SELECT * FROM crm_lead_list v ORDER BY v.created_at DESC, v.id DESC;
END $$;

CREATE FUNCTION crm_contacts_for_me() RETURNS SETOF crm_contact_list
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM _require_crm(_actor(), 'The CRM');
  RETURN QUERY SELECT * FROM crm_contact_list v ORDER BY v.is_active DESC, v.name, v.id;
END $$;

CREATE FUNCTION crm_deals_for_me() RETURNS SETOF crm_deal_list
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM _require_crm(_actor(), 'The CRM');
  RETURN QUERY SELECT * FROM crm_deal_list v ORDER BY v.created_at DESC, v.id DESC;
END $$;

CREATE FUNCTION crm_customers_for_me() RETURNS SETOF crm_customer_list
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM _require_crm(_actor(), 'The CRM');
  RETURN QUERY SELECT * FROM crm_customer_list v ORDER BY v.is_active DESC, v.last_at DESC NULLS LAST, v.name;
END $$;

-- What is still to be done, the oldest first.
CREATE FUNCTION crm_follow_ups_for_me() RETURNS SETOF crm_activity_list
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM _require_crm(_actor(), 'The CRM');
  RETURN QUERY SELECT * FROM crm_activity_list v WHERE v.is_open ORDER BY v.due_on NULLS LAST, v.id;
END $$;

-- One record's history, newest first; without p_on, the latest of everything.
CREATE FUNCTION crm_timeline_for_me(p_on text, p_id bigint) RETURNS SETOF crm_activity_list
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM _require_crm(_actor(), 'The CRM');
  RETURN QUERY SELECT * FROM crm_activity_list v
    WHERE CASE p_on WHEN 'lead' THEN v.lead_id = p_id WHEN 'party' THEN v.party_id = p_id WHEN 'contact' THEN v.contact_id = p_id WHEN 'deal' THEN v.deal_id = p_id
                    ELSE NOT v.is_open END
    ORDER BY v.is_open DESC, coalesce(v.done_at, v.happened_at) DESC, v.id DESC LIMIT 500;
END $$;

-- The number beside the menu: my own follow-ups that are due today or late.
CREATE FUNCTION crm_waiting() RETURNS TABLE (due int)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT count(*)::int FROM crm_activities
   WHERE kind = 'task' AND done_at IS NULL AND by_id = (_actor()).user_id AND due_on <= (now() AT TIME ZONE 'Asia/Kolkata')::date
$$;

GRANT EXECUTE ON FUNCTION save_crm_lead, set_crm_lead_status, save_crm_contact, save_crm_deal, move_crm_deal, log_crm_activity, add_crm_follow_up, finish_crm_follow_up,
  make_crm_customer, crm_leads_for_me, crm_contacts_for_me, crm_deals_for_me, crm_customers_for_me, crm_follow_ups_for_me, crm_timeline_for_me, crm_waiting TO rc_app;

-- migrate:down
-- Forward-only.
