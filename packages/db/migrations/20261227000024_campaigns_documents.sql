-- migrate:up

-- Campaigns and Documents of Sales (docs/crm-design.md). Zoho held no campaigns, and does not give out its documents.

-- --------------------------------------------------------------- campaigns

-- An exhibition, a mailing or anything else that brings leads. A lead belongs to the campaign its event names, so the
-- leads that came from Zoho with an exhibition join its campaign as soon as that is added.
CREATE TABLE crm_campaigns (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name       text NOT NULL CHECK (btrim(name) <> ''),
  type       text NOT NULL,
  status     text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'active', 'done', 'cancelled')),
  starts_on  date,
  ends_on    date CHECK (ends_on >= starts_on),
  place      text,
  budget     numeric(14,2) CHECK (budget >= 0),
  spent      numeric(14,2) CHECK (spent >= 0),
  details    text,
  owner_id   bigint NOT NULL REFERENCES app_users,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX crm_campaigns_name_key ON crm_campaigns (lower(name));
CREATE INDEX ON crm_leads (lower(event)) WHERE event IS NOT NULL;
CALL _protect_table('crm_campaigns');

CREATE FUNCTION save_crm_campaign(p_id bigint, p jsonb) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a actor := _actor(); r crm_campaigns := jsonb_populate_record(NULL::crm_campaigns, p); v_old text; v_id bigint := p_id;
BEGIN
  PERFORM _require_crm(a, 'Changing campaigns');
  r.name := _require_text(r.name, 'Name');
  r.type := _require_text(r.type, 'Type');
  r.owner_id := _crm_owner(coalesce(r.owner_id, a.user_id));
  IF r.ends_on < r.starts_on THEN RAISE EXCEPTION 'It cannot end before it starts' USING ERRCODE = 'RC008'; END IF;
  IF EXISTS (SELECT 1 FROM crm_campaigns WHERE lower(name) = lower(r.name) AND id IS DISTINCT FROM p_id) THEN
    RAISE EXCEPTION 'There is already a campaign called %', r.name USING ERRCODE = 'RC008';
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO crm_campaigns (name, type, status, starts_on, ends_on, place, budget, spent, details, owner_id)
    VALUES (r.name, r.type, coalesce(r.status, 'planned'), r.starts_on, r.ends_on, r.place, r.budget, r.spent, r.details, r.owner_id) RETURNING id INTO v_id;
  ELSE
    SELECT name INTO v_old FROM crm_campaigns WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'There is no such campaign' USING ERRCODE = 'RC008'; END IF;
    UPDATE crm_campaigns SET name = r.name, type = r.type, status = coalesce(r.status, status), starts_on = r.starts_on, ends_on = r.ends_on, place = r.place,
      budget = r.budget, spent = r.spent, details = r.details, owner_id = r.owner_id, updated_at = now() WHERE id = p_id;
    -- Its leads keep belonging to it under its new name.
    IF v_old <> r.name THEN UPDATE crm_leads SET event = r.name WHERE lower(event) = lower(v_old) AND business = 'Ray Colors'; END IF;
  END IF;
  RETURN v_id;
END $$;

CREATE VIEW crm_campaign_list AS
SELECT c.id, c.name, c.type, c.status, c.starts_on::text AS starts_on, c.ends_on::text AS ends_on, c.place, c.budget, c.spent, c.details, c.owner_id, u.name AS owner, c.created_at,
       x.leads, x.spoken, x.won, round(c.spent / nullif(x.leads, 0), 2) AS per_lead
  FROM crm_campaigns c JOIN app_users u ON u.id = c.owner_id
  CROSS JOIN LATERAL (SELECT count(*)::int AS leads, count(*) FILTER (WHERE l.status <> 'new')::int AS spoken, count(*) FILTER (WHERE l.status = 'won')::int AS won
                        FROM crm_leads l WHERE lower(l.event) = lower(c.name) AND l.business = 'Ray Colors') x;

CREATE FUNCTION crm_campaigns_for_me() RETURNS SETOF crm_campaign_list
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM _require_crm(_actor(), 'The CRM');
  RETURN QUERY SELECT * FROM crm_campaign_list v ORDER BY v.starts_on DESC NULLS LAST, v.id DESC;
END $$;

-- --------------------------------------------------------------- documents

-- A file, on its own or about a lead, a customer, a deal or a campaign. The file is in the database, in parts, so the
-- nightly copy of the database holds it too. Taking one away hides it.
CREATE TABLE crm_documents (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        text NOT NULL CHECK (btrim(name) <> ''),
  kind        text NOT NULL,
  file_name   text NOT NULL,
  size        int NOT NULL CHECK (size BETWEEN 1 AND 20971520),
  note        text,
  lead_id     bigint REFERENCES crm_leads,
  party_id    bigint REFERENCES parties,
  deal_id     bigint REFERENCES crm_deals,
  campaign_id bigint REFERENCES crm_campaigns,
  business    business NOT NULL DEFAULT 'Ray Colors',
  added_by    bigint NOT NULL REFERENCES app_users,
  created_at  timestamptz NOT NULL DEFAULT now(),
  complete    boolean NOT NULL DEFAULT false,      -- every part has arrived
  removed_at  timestamptz,
  removed_by  bigint REFERENCES app_users,
  CHECK (num_nonnulls(lead_id, party_id, deal_id, campaign_id) <= 1)
);
CALL _protect_table('crm_documents');

CREATE TABLE crm_document_parts (
  document_id bigint NOT NULL REFERENCES crm_documents,
  part        int NOT NULL CHECK (part > 0),
  bytes       bytea NOT NULL,
  PRIMARY KEY (document_id, part)
);
CALL _protect_table('crm_document_parts', true);
-- Files are compressed already.
ALTER TABLE crm_document_parts ALTER COLUMN bytes SET STORAGE EXTERNAL;

REVOKE SELECT ON crm_campaigns, crm_documents, crm_document_parts FROM rc_app, rc_report;

CREATE FUNCTION add_crm_document(p_on text, p_on_id bigint, p_name text, p_kind text, p_note text, p_file_name text, p_size int) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a actor := _actor(); v_business text := 'Ray Colors'; v_id bigint; v_file text := _require_text(p_file_name, 'The file');
BEGIN
  PERFORM _require_crm(a, 'Adding documents');
  IF v_file !~* '\.(pdf|png|jpe?g|webp|gif|heic|docx?|xlsx?|pptx?|csv|txt|zip)$' THEN
    RAISE EXCEPTION '% cannot be kept here. Use a PDF, a picture, Word, Excel, PowerPoint, CSV, text or ZIP', v_file USING ERRCODE = 'RC008';
  END IF;
  IF p_size IS NULL OR p_size < 1 THEN RAISE EXCEPTION '% is empty', v_file USING ERRCODE = 'RC008'; END IF;
  IF p_size > 20971520 THEN RAISE EXCEPTION '% is larger than 20 MB', v_file USING ERRCODE = 'RC008'; END IF;
  IF p_on IS NOT NULL THEN
    v_business := CASE p_on WHEN 'lead' THEN (SELECT business FROM crm_leads WHERE id = p_on_id) WHEN 'party' THEN (SELECT business FROM parties WHERE id = p_on_id)
                            WHEN 'deal' THEN (SELECT business FROM crm_deals WHERE id = p_on_id) WHEN 'campaign' THEN (SELECT 'Ray Colors' FROM crm_campaigns WHERE id = p_on_id) END;
    IF v_business IS NULL OR NOT _sees_business(a, v_business) THEN RAISE EXCEPTION 'There is no such record' USING ERRCODE = 'RC008'; END IF;
  END IF;
  INSERT INTO crm_documents (name, kind, file_name, size, note, lead_id, party_id, deal_id, campaign_id, business, added_by)
  VALUES (_require_text(p_name, 'Name'), _require_text(p_kind, 'What it is'), v_file, p_size, nullif(btrim(p_note), ''), CASE p_on WHEN 'lead' THEN p_on_id END, CASE p_on WHEN 'party' THEN p_on_id END,
          CASE p_on WHEN 'deal' THEN p_on_id END, CASE p_on WHEN 'campaign' THEN p_on_id END, v_business, a.user_id)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- The file comes in parts, in order. It shows once the last one is here.
CREATE FUNCTION add_crm_document_part(p_id bigint, p_part int, p_bytes bytea) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a actor := _actor(); d crm_documents; v_parts int; v_size bigint;
BEGIN
  PERFORM _require_crm(a, 'Adding documents');
  SELECT * INTO d FROM crm_documents WHERE id = p_id AND added_by = a.user_id AND NOT complete FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'There is no such document to add to' USING ERRCODE = 'RC008'; END IF;
  SELECT count(*), coalesce(sum(octet_length(bytes)), 0) + coalesce(octet_length(p_bytes), 0) INTO v_parts, v_size FROM crm_document_parts WHERE document_id = p_id;
  IF p_part IS DISTINCT FROM v_parts + 1 OR coalesce(octet_length(p_bytes), 0) = 0 OR v_size > d.size THEN
    RAISE EXCEPTION '% did not arrive whole. Add it again', d.file_name USING ERRCODE = 'RC008';
  END IF;
  INSERT INTO crm_document_parts VALUES (p_id, p_part, p_bytes);
  IF v_size = d.size THEN UPDATE crm_documents SET complete = true WHERE id = p_id; END IF;
  RETURN v_size = d.size;
END $$;

CREATE FUNCTION _my_crm_document(a actor, p_id bigint) RETURNS crm_documents
LANGUAGE plpgsql AS $$
DECLARE d crm_documents;
BEGIN
  SELECT * INTO d FROM crm_documents v WHERE v.id = p_id AND v.complete AND v.removed_at IS NULL AND _sees_business(a, v.business) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'There is no such document' USING ERRCODE = 'RC008'; END IF;
  IF d.added_by <> a.user_id THEN PERFORM _require_position(a, ARRAY['SALES_HEAD'], 'Changing a document that someone else added'); END IF;
  RETURN d;
END $$;

CREATE FUNCTION save_crm_document(p_id bigint, p_name text, p_kind text, p_note text) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a actor := _actor();
BEGIN
  PERFORM _require_crm(a, 'Changing documents');
  PERFORM _my_crm_document(a, p_id);
  UPDATE crm_documents SET name = _require_text(p_name, 'Name'), kind = _require_text(p_kind, 'What it is'), note = nullif(btrim(p_note), '') WHERE id = p_id;
  RETURN p_id;
END $$;

CREATE FUNCTION remove_crm_document(p_id bigint) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a actor := _actor();
BEGIN
  PERFORM _require_crm(a, 'Removing documents');
  PERFORM _my_crm_document(a, p_id);
  UPDATE crm_documents SET removed_at = now(), removed_by = a.user_id WHERE id = p_id;
  RETURN p_id;
END $$;

-- account_id: a document of a deal, or of a lead that became a customer, is also that customer's.
CREATE VIEW crm_document_list AS
SELECT d.id, d.name, d.kind, d.file_name, d.size, d.note, d.lead_id, d.party_id, d.deal_id, d.campaign_id, coalesce(d.party_id, e.party_id, l.party_id) AS account_id,
       coalesce(p.name, e.title, l.company, c.name) AS about, d.business, d.added_by, u.name AS added_by_name, d.created_at
  FROM crm_documents d JOIN app_users u ON u.id = d.added_by LEFT JOIN parties p ON p.id = d.party_id LEFT JOIN crm_deals e ON e.id = d.deal_id
  LEFT JOIN crm_leads l ON l.id = d.lead_id LEFT JOIN crm_campaigns c ON c.id = d.campaign_id
 WHERE d.complete AND d.removed_at IS NULL;

CREATE FUNCTION crm_documents_for_me() RETURNS SETOF crm_document_list
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a actor := _actor();
BEGIN
  PERFORM _require_crm(a, 'The CRM');
  RETURN QUERY SELECT * FROM crm_document_list v WHERE _sees_business(a, v.business) ORDER BY v.created_at DESC, v.id DESC;
END $$;

CREATE FUNCTION crm_document_file(p_id bigint) RETURNS TABLE (file_name text, bytes bytea)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a actor := _actor();
BEGIN
  PERFORM _require_crm(a, 'The CRM');
  RETURN QUERY SELECT d.file_name, (SELECT string_agg(f.bytes, ''::bytea ORDER BY f.part) FROM crm_document_parts f WHERE f.document_id = d.id)
    FROM crm_document_list d WHERE d.id = p_id AND _sees_business(a, d.business);
END $$;

REVOKE SELECT ON crm_campaign_list, crm_document_list FROM rc_app, rc_report;
GRANT EXECUTE ON FUNCTION save_crm_campaign, crm_campaigns_for_me, add_crm_document, add_crm_document_part, save_crm_document, remove_crm_document, crm_documents_for_me, crm_document_file TO rc_app;

-- migrate:down
-- Forward-only.
