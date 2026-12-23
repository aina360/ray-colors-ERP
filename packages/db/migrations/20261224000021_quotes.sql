-- migrate:up

-- The rest of what Zoho CRM holds: quotes with their lines, and associates (the agents and partners who bring
-- business) with their people. docs/crm-design.md.
-- Most of these belong to Darteno and Ray Nano, the other businesses on the same Zoho account. Each row says whose
-- it is. Sales sees Ray Colors' own; Management sees all three.

CREATE FUNCTION _sees_business(a actor, p_business text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$ SELECT p_business = 'Ray Colors' OR a.is_management $$;

INSERT INTO doc_counters (series, prefix) VALUES ('quote', 'QT-');

-- ------------------------------------------------------------------- tables

CREATE TABLE crm_quotes (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  quote_no      text,            -- a revision keeps the number of its first quote; a few in Zoho had none
  revision      int NOT NULL DEFAULT 0 CHECK (revision >= 0),
  revises_id    bigint REFERENCES crm_quotes,
  business      text NOT NULL DEFAULT 'Ray Colors' CHECK (business IN ('Ray Colors', 'Darteno', 'Ray Nano')),
  subject       text NOT NULL CHECK (btrim(subject) <> ''),
  party_id      bigint REFERENCES parties,
  company       text,            -- when the company is not one of our parties
  contact_id    bigint REFERENCES crm_contacts,
  contact_name  text,
  contact_phone text,
  contact_email text,
  deal_id       bigint REFERENCES crm_deals,
  deal_title    text,
  stage         text NOT NULL DEFAULT 'draft' CHECK (stage IN ('draft', 'sent', 'negotiation', 'won', 'lost')),
  quoted_on     date NOT NULL,
  valid_till    date,
  address       text,
  terms         text,
  discount      numeric(14,2) NOT NULL DEFAULT 0 CHECK (discount >= 0),
  lost_reason   text,
  owner_id      bigint REFERENCES app_users,
  owner_name    text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  zoho_id       text UNIQUE,
  CHECK (party_id IS NOT NULL OR company IS NOT NULL)
);
CALL _protect_table('crm_quotes');
CREATE INDEX ON crm_quotes (party_id);
CREATE INDEX ON crm_quotes (deal_id);
CREATE INDEX ON crm_quotes (revises_id);

CREATE TABLE crm_quote_lines (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  quote_id    bigint NOT NULL REFERENCES crm_quotes,
  line_no     int NOT NULL CHECK (line_no > 0),
  item_id     bigint REFERENCES items,
  product     text NOT NULL CHECK (btrim(product) <> ''),
  description text,
  hsn         text,
  qty         numeric(14,3) NOT NULL CHECK (qty >= 0),
  rate        numeric(14,2) NOT NULL CHECK (rate >= 0),
  discount    numeric(14,2) NOT NULL DEFAULT 0 CHECK (discount >= 0),
  tax_pct     numeric(5,2) NOT NULL DEFAULT 0 CHECK (tax_pct BETWEEN 0 AND 100),
  amount      numeric(16,2) GENERATED ALWAYS AS (round(qty * rate, 2) - discount) STORED CHECK (amount >= 0),
  tax         numeric(16,2) GENERATED ALWAYS AS (round((round(qty * rate, 2) - discount) * tax_pct / 100, 2)) STORED,
  zoho_id     text UNIQUE,
  UNIQUE (quote_id, line_no)
);
-- The lines of a draft are written afresh each time it is saved. Once the quote is sent they stay as they are.
CREATE FUNCTION _keep_sent_quote_lines() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT stage FROM crm_quotes WHERE id = OLD.quote_id) = 'draft' AND TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'The lines of a quote that was sent do not change' USING ERRCODE = 'RC006';
END $$;
CREATE TRIGGER no_delete BEFORE UPDATE OR DELETE ON crm_quote_lines FOR EACH ROW EXECUTE FUNCTION _keep_sent_quote_lines();
CREATE TRIGGER no_truncate BEFORE TRUNCATE ON crm_quote_lines FOR EACH STATEMENT EXECUTE FUNCTION _refuse_removal();

CREATE TABLE crm_associates (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name       text NOT NULL CHECK (btrim(name) <> ''),
  business   text NOT NULL DEFAULT 'Ray Colors' CHECK (business IN ('Ray Colors', 'Darteno', 'Ray Nano')),
  currency   text NOT NULL DEFAULT 'INR' CHECK (currency IN ('INR', 'USD')),
  email      text,
  country    text,
  notes      text,
  is_active  boolean NOT NULL DEFAULT true,
  owner_id   bigint REFERENCES app_users,
  owner_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  zoho_id    text UNIQUE
);
CALL _protect_table('crm_associates');

CREATE TABLE crm_associate_contacts (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  associate_id bigint NOT NULL REFERENCES crm_associates,
  name         text NOT NULL CHECK (btrim(name) <> ''),
  mobile       text,
  email        text,
  is_active    boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  zoho_id      text UNIQUE
);
CALL _protect_table('crm_associate_contacts');
CREATE INDEX ON crm_associate_contacts (associate_id);

REVOKE SELECT ON crm_quotes, crm_quote_lines, crm_associates, crm_associate_contacts FROM rc_app, rc_report;

-- ----------------------------------------------------------------- changes

CREATE FUNCTION _crm_quote(a actor, p_id bigint) RETURNS crm_quotes
LANGUAGE plpgsql AS $$
DECLARE q crm_quotes;
BEGIN
  SELECT * INTO q FROM crm_quotes WHERE id = p_id FOR UPDATE;
  IF q.id IS NULL OR NOT _sees_business(a, q.business) THEN RAISE EXCEPTION 'There is no such quote' USING ERRCODE = 'RC008'; END IF;
  IF q.business <> 'Ray Colors' THEN RAISE EXCEPTION 'This quote is %''s. It is kept as it was in Zoho', q.business USING ERRCODE = 'RC008'; END IF;
  RETURN q;
END $$;

-- Makes a quote, changes a draft (p_id), or makes the next revision of one that was sent (p_revises_id).
-- p holds the fields by their column names; p_lines is [{item_id, qty, rate, discount, tax_pct, description, hsn}].
CREATE FUNCTION save_crm_quote(p_id bigint, p_revises_id bigint, p jsonb, p_lines jsonb) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor(); r crm_quotes := jsonb_populate_record(NULL::crm_quotes, p); was crm_quotes; v_id bigint := p_id;
  v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  PERFORM _require_crm(a, 'Making a quote');
  r.subject := _require_text(r.subject, 'What it is for');
  r.owner_id := _crm_owner(coalesce(r.owner_id, a.user_id));
  r.discount := coalesce(r.discount, 0);
  IF p_id IS NOT NULL THEN
    was := _crm_quote(a, p_id);
    IF was.stage <> 'draft' THEN RAISE EXCEPTION 'It was sent already. Make a revision instead' USING ERRCODE = 'RC008'; END IF;
  ELSIF p_revises_id IS NOT NULL THEN
    was := _crm_quote(a, p_revises_id);
    IF was.stage IN ('draft', 'won') THEN RAISE EXCEPTION 'Only a quote that was sent and not won is revised' USING ERRCODE = 'RC008'; END IF;
    IF EXISTS (SELECT 1 FROM crm_quotes WHERE revises_id = p_revises_id) THEN RAISE EXCEPTION 'It has a newer revision. Revise that one' USING ERRCODE = 'RC008'; END IF;
  END IF;
  IF r.party_id IS NULL AND was.company IS NULL THEN RAISE EXCEPTION 'Choose the customer' USING ERRCODE = 'RC008'; END IF;
  IF r.contact_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM crm_contacts WHERE id = r.contact_id AND party_id IS NOT DISTINCT FROM r.party_id) THEN
    RAISE EXCEPTION 'That contact is not at this customer' USING ERRCODE = 'RC008';
  END IF;
  IF r.deal_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM crm_deals WHERE id = r.deal_id AND party_id IS NOT DISTINCT FROM r.party_id) THEN
    RAISE EXCEPTION 'That deal is not this customer''s' USING ERRCODE = 'RC008';
  END IF;
  IF r.valid_till < v_today THEN RAISE EXCEPTION 'It must be valid until today or later' USING ERRCODE = 'RC008'; END IF;
  IF jsonb_typeof(p_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(p_lines) = 0 THEN RAISE EXCEPTION 'Add at least one product' USING ERRCODE = 'RC008'; END IF;

  IF p_id IS NULL THEN
    INSERT INTO crm_quotes (quote_no, revision, revises_id, subject, party_id, company, contact_id, deal_id, quoted_on, valid_till, address, terms, discount, owner_id, owner_name)
    SELECT CASE WHEN was.id IS NULL THEN _next_doc_no('quote') ELSE coalesce(was.quote_no, _next_doc_no('quote')) END, coalesce(was.revision + 1, 0), was.id, r.subject, r.party_id, CASE WHEN r.party_id IS NULL THEN was.company END,
           r.contact_id, r.deal_id, v_today, r.valid_till, r.address, r.terms, r.discount, u.id, u.name
      FROM app_users u WHERE u.id = r.owner_id RETURNING id INTO v_id;
  ELSE
    UPDATE crm_quotes q SET quote_no = coalesce(q.quote_no, _next_doc_no('quote')), subject = r.subject, party_id = r.party_id, contact_id = r.contact_id, deal_id = r.deal_id, valid_till = r.valid_till, address = r.address,
      terms = r.terms, discount = r.discount, owner_id = u.id, owner_name = u.name, updated_at = now() FROM app_users u WHERE q.id = p_id AND u.id = r.owner_id;
    DELETE FROM crm_quote_lines WHERE quote_id = p_id;
  END IF;

  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(p_lines) AS l(item_id bigint, qty numeric, rate numeric, discount numeric)
             LEFT JOIN items i ON i.id = l.item_id AND i.item_type = 'FG' AND i.is_active WHERE i.id IS NULL) THEN
    RAISE EXCEPTION 'Choose a finished product on every line' USING ERRCODE = 'RC008';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(p_lines) AS l(qty numeric, rate numeric, discount numeric) WHERE coalesce(l.qty, 0) <= 0 OR coalesce(l.rate, 0) <= 0) THEN
    RAISE EXCEPTION 'Every line needs its kg and its rate' USING ERRCODE = 'RC008';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(p_lines) AS l(qty numeric, rate numeric, discount numeric) WHERE coalesce(l.discount, 0) > round(l.qty * l.rate, 2)) THEN
    RAISE EXCEPTION 'A discount is more than its line' USING ERRCODE = 'RC008';
  END IF;
  INSERT INTO crm_quote_lines (quote_id, line_no, item_id, product, description, hsn, qty, rate, discount, tax_pct)
  SELECT v_id, l.n, i.id, i.item_name, nullif(btrim(l.j->>'description'), ''), nullif(btrim(l.j->>'hsn'), ''), (l.j->>'qty')::numeric, (l.j->>'rate')::numeric,
         coalesce((l.j->>'discount')::numeric, 0), coalesce((l.j->>'tax_pct')::numeric, 0)
    FROM jsonb_array_elements(p_lines) WITH ORDINALITY AS l(j, n) JOIN items i ON i.id = (l.j->>'item_id')::bigint;
  IF r.discount > (SELECT sum(amount + tax) FROM crm_quote_lines WHERE quote_id = v_id) THEN RAISE EXCEPTION 'The discount is more than the quote' USING ERRCODE = 'RC008'; END IF;
  RETURN v_id;
END $$;

CREATE FUNCTION move_crm_quote(p_id bigint, p_stage text, p_note text) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a actor := _actor(); q crm_quotes; v_note text := nullif(btrim(p_note), '');
BEGIN
  PERFORM _require_crm(a, 'Changing quotes');
  q := _crm_quote(a, p_id);
  IF p_stage NOT IN ('sent', 'negotiation', 'won', 'lost') THEN RAISE EXCEPTION 'Choose what happened to it' USING ERRCODE = 'RC008'; END IF;
  IF p_stage = q.stage THEN RAISE EXCEPTION 'It is marked that already' USING ERRCODE = 'RC008'; END IF;
  IF EXISTS (SELECT 1 FROM crm_quotes WHERE revises_id = p_id) THEN RAISE EXCEPTION 'It has a newer revision. Change that one' USING ERRCODE = 'RC008'; END IF;
  IF p_stage = 'lost' THEN v_note := _require_text(p_note, 'Why it was lost'); END IF;
  UPDATE crm_quotes SET stage = p_stage, lost_reason = CASE WHEN p_stage = 'lost' THEN v_note END, updated_at = now() WHERE id = p_id;
  IF q.party_id IS NOT NULL OR q.deal_id IS NOT NULL THEN
    INSERT INTO crm_activities (kind, party_id, deal_id, subject, body, by_id, by_name)
    VALUES ('change', q.party_id, q.deal_id, format('Quote %s%s: %s', coalesce(q.quote_no, q.subject), CASE WHEN q.revision > 0 THEN ' R' || q.revision ELSE '' END, p_stage), v_note, a.user_id,
            (SELECT name FROM app_users WHERE id = a.user_id));
  END IF;
  RETURN p_id;
END $$;

CREATE FUNCTION _crm_associate(a actor, p_id bigint) RETURNS crm_associates
LANGUAGE plpgsql AS $$
DECLARE s crm_associates;
BEGIN
  SELECT * INTO s FROM crm_associates WHERE id = p_id;
  IF s.id IS NULL OR NOT _sees_business(a, s.business) THEN RAISE EXCEPTION 'There is no such associate' USING ERRCODE = 'RC008'; END IF;
  RETURN s;
END $$;

CREATE FUNCTION save_crm_associate(p_id bigint, p jsonb) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a actor := _actor(); r crm_associates := jsonb_populate_record(NULL::crm_associates, p); v_id bigint;
BEGIN
  PERFORM _require_crm(a, 'Changing associates');
  r.name := _require_text(r.name, 'Name');
  IF p_id IS NULL THEN
    INSERT INTO crm_associates (name, currency, email, country, notes, owner_id, owner_name)
    SELECT r.name, coalesce(r.currency, 'INR'), r.email, r.country, r.notes, u.id, u.name FROM app_users u WHERE u.id = a.user_id RETURNING id INTO v_id;
  ELSE
    PERFORM _crm_associate(a, p_id);
    UPDATE crm_associates SET name = r.name, currency = coalesce(r.currency, currency), email = r.email, country = r.country, notes = r.notes, is_active = coalesce(r.is_active, true)
     WHERE id = p_id RETURNING id INTO v_id;
  END IF;
  RETURN v_id;
END $$;

CREATE FUNCTION save_crm_associate_contact(p_id bigint, p_associate_id bigint, p jsonb) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a actor := _actor(); r crm_associate_contacts := jsonb_populate_record(NULL::crm_associate_contacts, p); v_id bigint;
BEGIN
  PERFORM _require_crm(a, 'Changing associates');
  PERFORM _crm_associate(a, p_associate_id);
  r.name := _require_text(r.name, 'Name');
  IF p_id IS NULL THEN
    INSERT INTO crm_associate_contacts (associate_id, name, mobile, email) VALUES (p_associate_id, r.name, r.mobile, r.email) RETURNING id INTO v_id;
  ELSE
    UPDATE crm_associate_contacts SET name = r.name, mobile = r.mobile, email = r.email, is_active = coalesce(r.is_active, true) WHERE id = p_id AND associate_id = p_associate_id RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'There is no such contact' USING ERRCODE = 'RC008'; END IF;
  END IF;
  RETURN v_id;
END $$;

-- ------------------------------------------------------------------- lists

CREATE VIEW crm_quote_list AS
SELECT q.id, q.quote_no, q.revision, q.revises_id, n.id AS revised_by_id, q.business, q.subject, q.party_id, coalesce(p.name, q.company) AS company, q.contact_id, coalesce(c.name, q.contact_name) AS contact,
       coalesce(q.contact_phone, c.mobile, c.phone) AS contact_phone, coalesce(q.contact_email, c.email) AS contact_email, q.deal_id, coalesce(d.title, q.deal_title) AS deal, q.stage,
       q.quoted_on::text AS quoted_on, q.valid_till::text AS valid_till, (q.stage IN ('sent', 'negotiation') AND n.id IS NULL AND q.valid_till < (now() AT TIME ZONE 'Asia/Kolkata')::date) AS is_expired,
       q.address, q.terms, q.lost_reason, x.amount, q.discount, x.tax, x.amount + x.tax - q.discount AS total, x.products, q.owner_id, coalesce(u.name, q.owner_name) AS owner, q.created_at
  FROM crm_quotes q LEFT JOIN parties p ON p.id = q.party_id LEFT JOIN crm_contacts c ON c.id = q.contact_id LEFT JOIN crm_deals d ON d.id = q.deal_id LEFT JOIN app_users u ON u.id = q.owner_id
  LEFT JOIN LATERAL (SELECT r.id FROM crm_quotes r WHERE r.revises_id = q.id ORDER BY r.revision DESC, r.id DESC LIMIT 1) n ON true
  LEFT JOIN LATERAL (SELECT coalesce(sum(l.amount), 0) AS amount, coalesce(sum(l.tax), 0) AS tax, string_agg(l.product, ', ' ORDER BY l.line_no) AS products FROM crm_quote_lines l WHERE l.quote_id = q.id) x ON true;

CREATE VIEW crm_associate_list AS
SELECT s.id, s.name, s.business, s.currency, s.email, s.country, s.notes, s.is_active, coalesce(u.name, s.owner_name) AS owner, s.created_at,
       (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'mobile', c.mobile, 'email', c.email, 'is_active', c.is_active) ORDER BY c.is_active DESC, c.name), '[]') FROM crm_associate_contacts c WHERE c.associate_id = s.id) AS people
  FROM crm_associates s LEFT JOIN app_users u ON u.id = s.owner_id;

CREATE FUNCTION crm_quotes_for_me() RETURNS SETOF crm_quote_list
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a actor := _actor();
BEGIN
  PERFORM _require_crm(a, 'The CRM');
  RETURN QUERY SELECT * FROM crm_quote_list v WHERE _sees_business(a, v.business) ORDER BY v.created_at DESC, v.id DESC;
END $$;

CREATE FUNCTION crm_quote_lines_for_me(p_quote_id bigint) RETURNS SETOF crm_quote_lines
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a actor := _actor();
BEGIN
  PERFORM _require_crm(a, 'The CRM');
  RETURN QUERY SELECT l.* FROM crm_quote_lines l JOIN crm_quotes q ON q.id = l.quote_id WHERE q.id = p_quote_id AND _sees_business(a, q.business) ORDER BY l.line_no;
END $$;

CREATE FUNCTION crm_associates_for_me() RETURNS SETOF crm_associate_list
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a actor := _actor();
BEGIN
  PERFORM _require_crm(a, 'The CRM');
  RETURN QUERY SELECT * FROM crm_associate_list v WHERE _sees_business(a, v.business) ORDER BY v.is_active DESC, v.name, v.id;
END $$;

GRANT EXECUTE ON FUNCTION save_crm_quote, move_crm_quote, save_crm_associate, save_crm_associate_contact, crm_quotes_for_me, crm_quote_lines_for_me, crm_associates_for_me TO rc_app;

-- migrate:down
-- Forward-only.
