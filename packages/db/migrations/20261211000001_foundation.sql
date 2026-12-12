-- migrate:up

-- Functions are private unless a migration grants them by name.
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO rc_app, rc_report;

-- Error codes raised by this module. The API maps them to messages and screens.
--   RC001 insufficient stock        RC005 audit round still has open work
--   RC002 pool route refused        RC006 record cannot be changed or deleted
--   RC003 reserved for another WO   RC007 this user or position may not do this
--   RC004 self-approval refused     RC008 invalid input or state

-- ---------------------------------------------------------------- protection

CREATE FUNCTION _refuse_removal() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Nothing is ever deleted: % refused on %', TG_OP, TG_TABLE_NAME USING ERRCODE = 'RC006';
END $$;

CREATE FUNCTION _refuse_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is insert-only: UPDATE refused', TG_TABLE_NAME USING ERRCODE = 'RC006';
END $$;

-- Call for every new table: readable by app and reports, deletable by nobody (owner included).
CREATE PROCEDURE _protect_table(p_table regclass, p_insert_only boolean DEFAULT false)
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE format('CREATE TRIGGER no_delete BEFORE DELETE ON %s FOR EACH ROW EXECUTE FUNCTION _refuse_removal()', p_table);
  EXECUTE format('CREATE TRIGGER no_truncate BEFORE TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION _refuse_removal()', p_table);
  IF p_insert_only THEN
    EXECUTE format('CREATE TRIGGER no_update BEFORE UPDATE ON %s FOR EACH ROW EXECUTE FUNCTION _refuse_update()', p_table);
  END IF;
  EXECUTE format('GRANT SELECT ON %s TO rc_app, rc_report', p_table);
END $$;

-- ------------------------------------------------------------------- places
-- A movement goes from one place to another. Nine places are pools; the rest are
-- where material comes from or goes to outside the godowns.

CREATE TABLE places (
  code       text PRIMARY KEY,
  name       text NOT NULL,
  is_pool    boolean NOT NULL,
  sort_order int NOT NULL
);
CALL _protect_table('places', true);

INSERT INTO places (code, name, is_pool, sort_order) VALUES
  ('QUARANTINE', 'Quarantine',            true,  1),
  ('RM',         'RM',                    true,  2),
  ('CHIPS',      'Chips',                 true,  3),
  ('WASHING',    'Washing',               true,  4),
  ('REUSABLE',   'Reusable',              true,  5),
  ('OFF_BATCH',  'Off Batch',             true,  6),
  ('REJECTION',  'Rejection',             true,  7),
  ('FG',         'FG',                    true,  8),
  ('SCRAP',      'Scrap',                 true,  9),
  ('SUPPLIER',   'Supplier',              false, 10),
  ('PRODUCTION', 'Production',            false, 11),
  ('CUSTOMER',   'Customer return',       false, 12),
  ('DISPATCH',   'Dispatch',              false, 13),
  ('SALE',       'Direct sale',           false, 14),
  ('SAMPLE',     'Sample',                false, 15),
  ('TRANSIT',    'In transit',            false, 16),
  ('OPENING',    'Opening balance',       false, 17),
  ('ADJUSTMENT', 'Correction / variance', false, 18);

-- Every allowed route. A route that is not listed is refused.
-- via: when set, only that function may post it, because the route needs a document,
-- an approval or a reservation. post_movement() refuses such routes from the app.
CREATE TABLE pool_routes (
  from_place text NOT NULL REFERENCES places,
  to_place   text NOT NULL REFERENCES places,
  doc_type   text NOT NULL,
  via        text,
  PRIMARY KEY (from_place, to_place, doc_type)
);
CALL _protect_table('pool_routes', true);

INSERT INTO pool_routes (from_place, to_place, doc_type, via) VALUES
  ('SUPPLIER',   'QUARANTINE', 'goods_inward',    'goods inward'),
  ('QUARANTINE', 'RM',         'qc',              'QC release'),
  ('QUARANTINE', 'SUPPLIER',   'qc',              'QC release'),
  ('RM',         'PRODUCTION', 'issue',           'issue_material()'),
  ('CHIPS',      'PRODUCTION', 'issue',           'issue_material()'),
  ('WASHING',    'PRODUCTION', 'issue',           'issue_material()'),
  ('REUSABLE',   'PRODUCTION', 'issue',           'issue_material()'),
  ('OFF_BATCH',  'PRODUCTION', 'issue',           'issue_material()'),
  ('REJECTION',  'PRODUCTION', 'issue',           'issue_material()'),
  ('FG',         'PRODUCTION', 'issue',           'issue_material()'),
  ('PRODUCTION', 'RM',         'return',          'material return'),
  ('PRODUCTION', 'CHIPS',      'closure',         'work order closure'),
  ('PRODUCTION', 'WASHING',    'closure',         'work order closure'),
  ('PRODUCTION', 'REUSABLE',   'closure',         'work order closure'),
  ('PRODUCTION', 'OFF_BATCH',  'closure',         'work order closure'),
  ('PRODUCTION', 'FG',         'closure',         'work order closure'),
  ('PRODUCTION', 'SCRAP',      'closure',         'work order closure'),
  ('CUSTOMER',   'REJECTION',  'customer_return', 'customer return'),
  ('RM',         'SUPPLIER',   'purchase_return', NULL),
  ('RM',         'SCRAP',      'reclassify',      NULL),
  ('CHIPS',      'OFF_BATCH',  'reclassify',      NULL),
  ('WASHING',    'SCRAP',      'reclassify',      NULL),
  ('REUSABLE',   'OFF_BATCH',  'reclassify',      NULL),
  ('REUSABLE',   'SCRAP',      'reclassify',      NULL),
  ('OFF_BATCH',  'SCRAP',      'reclassify',      NULL),
  ('REJECTION',  'SCRAP',      'reclassify',      NULL),
  ('FG',         'OFF_BATCH',  'reclassify',      NULL),
  ('OFF_BATCH',  'SALE',       'sale',            NULL),
  ('REJECTION',  'SALE',       'sale',            NULL),
  ('SCRAP',      'SALE',       'sale',            NULL),
  ('OFF_BATCH',  'SAMPLE',     'sample',          NULL),
  ('REJECTION',  'SAMPLE',     'sample',          NULL),
  ('FG',         'SAMPLE',     'sample',          NULL),
  ('FG',         'DISPATCH',   'dispatch',        NULL),
  ('TRANSIT',    'ADJUSTMENT', 'transfer',        'receive_transfer()');

-- Every pool can be opened, corrected, transferred between godowns, and moved between bays.
INSERT INTO pool_routes (from_place, to_place, doc_type, via)
SELECT r.* FROM places p CROSS JOIN LATERAL (VALUES
  ('OPENING',    p.code,       'opening',    'opening balance'),
  ('ADJUSTMENT', p.code,       'correction', 'approve_correction()'),
  (p.code,       'ADJUSTMENT', 'correction', 'approve_correction()'),
  (p.code,       'TRANSIT',    'transfer',   'send_transfer()'),
  ('TRANSIT',    p.code,       'transfer',   'receive_transfer()'),
  (p.code,       p.code,       'relocation', NULL)
) AS r WHERE p.is_pool;

-- ------------------------------------------------------------------ masters

CREATE TABLE godowns (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  godown_code  text NOT NULL UNIQUE,
  godown_name  text NOT NULL CHECK (btrim(godown_name) <> ''),
  site_address text,
  is_active    boolean NOT NULL DEFAULT true
);
CALL _protect_table('godowns');

CREATE TABLE sub_locations (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sub_location_code text NOT NULL,
  godown_id         bigint NOT NULL REFERENCES godowns,
  name              text NOT NULL CHECK (btrim(name) <> ''),
  is_active         boolean NOT NULL DEFAULT true,
  UNIQUE (godown_id, sub_location_code),
  UNIQUE (id, godown_id)
);
CALL _protect_table('sub_locations');

CREATE TABLE items (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  item_code        text NOT NULL UNIQUE,
  item_name        text NOT NULL CHECK (btrim(item_name) <> ''),
  item_type        text NOT NULL CHECK (item_type IN ('RM', 'CHIP', 'PACKING', 'FG')),
  standard_pack_kg numeric(14,3) NOT NULL CHECK (standard_pack_kg > 0 AND standard_pack_kg <> 'NaN'),
  uom              text NOT NULL DEFAULT 'kg' CHECK (uom = 'kg'),
  is_active        boolean NOT NULL DEFAULT true
);
CALL _protect_table('items');

CREATE TABLE washing_categories (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  category_code text NOT NULL UNIQUE,
  name          text NOT NULL,
  is_active     boolean NOT NULL DEFAULT true
);
CALL _protect_table('washing_categories');

CREATE TABLE positions (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  position_code text NOT NULL UNIQUE,
  position_name text NOT NULL,
  is_head       boolean NOT NULL DEFAULT false,
  is_management boolean NOT NULL DEFAULT false,
  -- Pools this position is custodian of. An incharge may enter only for these.
  pools_handled text[] NOT NULL DEFAULT '{}'
    CHECK (pools_handled <@ ARRAY['QUARANTINE','RM','CHIPS','WASHING','REUSABLE','OFF_BATCH','REJECTION','FG','SCRAP']),
  is_active     boolean NOT NULL DEFAULT true,
  CHECK (is_head OR NOT is_management)
);
CALL _protect_table('positions');

CREATE TABLE app_users (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        text NOT NULL CHECK (btrim(name) <> ''),
  position_id bigint NOT NULL REFERENCES positions,
  is_active   boolean NOT NULL DEFAULT true
);
CALL _protect_table('app_users');

-- ---------------------------------------------------------------- who is it

CREATE TYPE actor AS (
  user_id bigint, position_id bigint, position_name text,
  is_head boolean, is_management boolean, pools_handled text[]
);

-- The API sets app.user_id per transaction. The position always comes from the user
-- record, so a caller cannot claim a position it does not hold.
CREATE FUNCTION _actor() RETURNS actor
LANGUAGE plpgsql STABLE AS $$
DECLARE
  v_user    bigint := nullif(current_setting('app.user_id', true), '')::bigint;
  v_claimed bigint := nullif(current_setting('app.position_id', true), '')::bigint;
  a actor;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'No user set for this transaction (app.user_id)' USING ERRCODE = 'RC007';
  END IF;
  SELECT u.id, p.id, p.position_name, p.is_head, p.is_management, p.pools_handled INTO a
    FROM app_users u JOIN positions p ON p.id = u.position_id
   WHERE u.id = v_user AND u.is_active AND p.is_active;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'User % is not an active user in an active position', v_user USING ERRCODE = 'RC007';
  END IF;
  IF v_claimed IS NOT NULL AND v_claimed <> a.position_id THEN
    RAISE EXCEPTION 'User % does not hold position %', v_user, v_claimed USING ERRCODE = 'RC007';
  END IF;
  RETURN a;
END $$;

-- "Any head may approve" is this one check.
CREATE FUNCTION _require_head(a actor, p_action text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT a.is_head THEN
    RAISE EXCEPTION '% needs a head; % cannot do this', p_action, a.position_name USING ERRCODE = 'RC007';
  END IF;
END $$;

CREATE FUNCTION _require_management(a actor, p_action text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT a.is_management THEN
    RAISE EXCEPTION '% needs Management; % cannot do this', p_action, a.position_name USING ERRCODE = 'RC007';
  END IF;
END $$;

CREATE FUNCTION _require_pool(a actor, p_pool text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT a.is_head AND NOT (p_pool = ANY (a.pools_handled)) THEN
    RAISE EXCEPTION '% does not handle the % pool', a.position_name, p_pool USING ERRCODE = 'RC007';
  END IF;
END $$;

CREATE FUNCTION _require_text(p_value text, p_label text) RETURNS text
LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF p_value IS NULL OR btrim(p_value) = '' THEN
    RAISE EXCEPTION '% is mandatory', p_label USING ERRCODE = 'RC008';
  END IF;
  RETURN btrim(p_value);
END $$;

-- Function arguments ignore numeric(14,3), so precision is checked here, never rounded away.
CREATE FUNCTION _check_kg(p_value numeric, p_label text, p_allow_zero boolean DEFAULT false) RETURNS void
LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF p_value IS NULL OR p_value = 'NaN' OR p_value >= 100000000000 OR p_value < 0
     OR (p_value = 0 AND NOT p_allow_zero) THEN
    RAISE EXCEPTION '% must be a weight %: got %', p_label,
      CASE WHEN p_allow_zero THEN 'of zero or more' ELSE 'above zero' END, p_value USING ERRCODE = 'RC008';
  END IF;
  IF p_value <> round(p_value, 3) THEN
    RAISE EXCEPTION '% has more than 3 decimal places: %', p_label, p_value USING ERRCODE = 'RC008';
  END IF;
END $$;

-- ------------------------------------------------------------ master upkeep
-- Masters are edited directly by the app, but the rule on who may edit sits here.

CREATE FUNCTION _guard_master() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF session_user = 'rc_owner' THEN RETURN NEW; END IF;   -- seeds and migrations
  IF TG_ARGV[0] = 'management' THEN
    PERFORM _require_management(_actor(), 'Changing ' || TG_TABLE_NAME);
  ELSE
    PERFORM _require_head(_actor(), 'Changing ' || TG_TABLE_NAME);
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER guard BEFORE INSERT OR UPDATE ON godowns            FOR EACH ROW EXECUTE FUNCTION _guard_master('head');
CREATE TRIGGER guard BEFORE INSERT OR UPDATE ON sub_locations      FOR EACH ROW EXECUTE FUNCTION _guard_master('head');
CREATE TRIGGER guard BEFORE INSERT OR UPDATE ON items              FOR EACH ROW EXECUTE FUNCTION _guard_master('head');
CREATE TRIGGER guard BEFORE INSERT OR UPDATE ON washing_categories FOR EACH ROW EXECUTE FUNCTION _guard_master('head');
CREATE TRIGGER guard BEFORE INSERT OR UPDATE ON positions          FOR EACH ROW EXECUTE FUNCTION _guard_master('management');
CREATE TRIGGER guard BEFORE INSERT OR UPDATE ON app_users          FOR EACH ROW EXECUTE FUNCTION _guard_master('management');

GRANT INSERT, UPDATE ON godowns, sub_locations, items, washing_categories, positions, app_users TO rc_app;

-- ---------------------------------------------------------------- numbering
-- A locked counter row, not a SEQUENCE: a rolled-back transaction gives its number back.

CREATE TABLE lot_counters (
  series      text PRIMARY KEY,
  prefix      text NOT NULL DEFAULT '',
  last_number int NOT NULL DEFAULT 0 CHECK (last_number BETWEEN 0 AND 99999)
);
CALL _protect_table('lot_counters');
-- 'purchase' is provisional: see docs/decisions.md.
INSERT INTO lot_counters (series, prefix) VALUES ('production', ''), ('purchase', 'P');

CREATE TABLE doc_counters (
  series      text PRIMARY KEY,
  prefix      text NOT NULL,
  last_number int NOT NULL DEFAULT 0
);
CALL _protect_table('doc_counters');
INSERT INTO doc_counters (series, prefix) VALUES
  ('work_order', 'WO-'), ('challan', 'CH-'), ('correction', 'COR-'), ('audit', 'AUD-');

-- Not granted to the app: a number taken without creating its lot would be a gap.
CREATE FUNCTION allocate_lot_no(p_series text DEFAULT 'production') RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  v_no text;
  v_last int;
BEGIN
  SELECT last_number INTO v_last FROM lot_counters WHERE series = p_series FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unknown lot series %', p_series USING ERRCODE = 'RC008';
  END IF;
  IF v_last >= 99999 THEN
    RAISE EXCEPTION 'Lot series % has used all 5-digit numbers', p_series USING ERRCODE = 'RC008';
  END IF;
  UPDATE lot_counters SET last_number = last_number + 1 WHERE series = p_series
    RETURNING prefix || lpad(last_number::text, 5, '0') INTO v_no;
  RETURN v_no;
END $$;

CREATE FUNCTION _next_doc_no(p_series text) RETURNS text
LANGUAGE sql AS $$
  UPDATE doc_counters SET last_number = last_number + 1 WHERE series = p_series
  RETURNING prefix || CASE WHEN last_number < 100000 THEN lpad(last_number::text, 5, '0') ELSE last_number::text END;
$$;

-- migrate:down
-- Forward-only. Stock history is never rolled back; write a new migration instead.
