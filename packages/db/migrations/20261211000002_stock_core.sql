-- migrate:up

-- Minimal work order: just enough for issues and reservations to refer to.
-- The work order module will extend this table.
CREATE TABLE work_orders (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  wo_no        text NOT NULL UNIQUE,
  lot_no       text NOT NULL UNIQUE,
  product_id   bigint NOT NULL REFERENCES items,
  planned_kg   numeric(14,3) NOT NULL CHECK (planned_kg > 0),
  target_date  date,
  status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'cancelled')),
  created_by   bigint NOT NULL REFERENCES app_users,
  created_at   timestamptz NOT NULL DEFAULT now(),
  ended_by     bigint REFERENCES app_users,
  ended_at     timestamptz,
  end_reason   text,
  CHECK ((status = 'open') = (ended_at IS NULL)),
  CHECK (status = 'open' OR (ended_by IS NOT NULL AND end_reason IS NOT NULL AND btrim(end_reason) <> ''))
);
CALL _protect_table('work_orders');

-- What the material is. A lot belongs to one pool for life; when part of it changes
-- pool (QC clears 4,000 of 5,000 kg), that part becomes a child lot with the same
-- number, cost, origin date and supplier batch.
CREATE TABLE stock_lots (
  id                   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  lot_no               text NOT NULL,
  pool                 text NOT NULL REFERENCES places
    CHECK (pool IN ('QUARANTINE','RM','CHIPS','WASHING','REUSABLE','OFF_BATCH','REJECTION','FG','SCRAP')),
  item_id              bigint NOT NULL REFERENCES items,
  origin               text NOT NULL CHECK (origin IN ('purchased', 'produced', 'opening', 'customer_return')),
  source_work_order_id bigint REFERENCES work_orders,
  supplier_batch_no    text,
  cost_per_kg          numeric(14,4) NOT NULL CHECK (cost_per_kg >= 0 AND cost_per_kg <> 'NaN'),
  origin_date          date NOT NULL,
  parent_lot_id        bigint REFERENCES stock_lots,
  non_moving_flag      boolean NOT NULL DEFAULT false,
  created_at           timestamptz NOT NULL DEFAULT now(),
  CHECK (origin <> 'purchased' OR (supplier_batch_no IS NOT NULL AND btrim(supplier_batch_no) <> '')),
  CHECK (origin <> 'produced' OR source_work_order_id IS NOT NULL),
  -- cost and origin date are part of the identity, so two costs can never share a lot
  CONSTRAINT stock_lots_identity UNIQUE (lot_no, pool, item_id, cost_per_kg, origin_date)
);
CALL _protect_table('stock_lots');
CREATE INDEX ON stock_lots (item_id, pool);
CREATE INDEX ON stock_lots (supplier_batch_no) WHERE supplier_batch_no IS NOT NULL;
CREATE INDEX ON stock_lots (parent_lot_id) WHERE parent_lot_id IS NOT NULL;

CREATE FUNCTION _guard_lot() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.cost_per_kg IS DISTINCT FROM OLD.cost_per_kg THEN
    RAISE EXCEPTION 'Cost per kg is write-once (lot %)', OLD.lot_no USING ERRCODE = 'RC006';
  ELSIF NEW.origin_date IS DISTINCT FROM OLD.origin_date THEN
    RAISE EXCEPTION 'Origin date never changes (lot %)', OLD.lot_no USING ERRCODE = 'RC006';
  ELSIF to_jsonb(NEW) - 'non_moving_flag' IS DISTINCT FROM to_jsonb(OLD) - 'non_moving_flag' THEN
    RAISE EXCEPTION 'A lot''s identity never changes (lot %)', OLD.lot_no USING ERRCODE = 'RC006';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard BEFORE UPDATE ON stock_lots FOR EACH ROW EXECUTE FUNCTION _guard_lot();

CREATE TABLE lot_tags (
  lot_id    bigint NOT NULL REFERENCES stock_lots,
  tag_type  text NOT NULL CHECK (tag_type IN ('washing_category', 'product')),
  tag_value text NOT NULL,
  added_by  bigint NOT NULL REFERENCES app_users,
  added_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (lot_id, tag_type, tag_value)
);
CALL _protect_table('lot_tags', true);

-- Where it is and how much. Written only by _apply_movement().
CREATE TABLE stock_locations (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  lot_id           bigint NOT NULL REFERENCES stock_lots,
  godown_id        bigint NOT NULL,
  sub_location_id  bigint NOT NULL,
  qty_kg           numeric(14,3) NOT NULL DEFAULT 0 CHECK (qty_kg >= 0 AND qty_kg <> 'NaN'),
  bag_count        int NOT NULL DEFAULT 0 CHECK (bag_count >= 0),
  loose_kg         numeric(14,3) NOT NULL DEFAULT 0 CHECK (loose_kg >= 0 AND loose_kg <= qty_kg),
  last_movement_at timestamptz,
  UNIQUE (lot_id, godown_id, sub_location_id),
  FOREIGN KEY (sub_location_id, godown_id) REFERENCES sub_locations (id, godown_id)
);
CALL _protect_table('stock_locations');
CREATE INDEX ON stock_locations (sub_location_id);

CREATE TABLE movements (
  id                   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  moved_at             timestamptz NOT NULL DEFAULT clock_timestamp(),
  item_id              bigint NOT NULL REFERENCES items,
  lot_id               bigint NOT NULL REFERENCES stock_lots,
  to_lot_id            bigint REFERENCES stock_lots,        -- set only when the pool changes
  from_location_id     bigint REFERENCES stock_locations,   -- empty when material enters the godowns
  to_location_id       bigint REFERENCES stock_locations,   -- empty when material leaves them
  from_place           text NOT NULL REFERENCES places,
  to_place             text NOT NULL REFERENCES places,
  qty_kg               numeric(14,3) NOT NULL CHECK (qty_kg >= 0 AND qty_kg <> 'NaN'),
  bags                 int NOT NULL CHECK (bags >= 0),
  loose_kg             numeric(14,3) NOT NULL CHECK (loose_kg >= 0),
  -- What actually changed at each end, so a reversal restores bags exactly.
  from_bag_delta       int NOT NULL DEFAULT 0,
  from_loose_delta     numeric(14,3) NOT NULL DEFAULT 0,
  to_bag_delta         int NOT NULL DEFAULT 0,
  to_loose_delta       numeric(14,3) NOT NULL DEFAULT 0,
  cost_per_kg          numeric(14,4) NOT NULL,
  reason               text NOT NULL CHECK (btrim(reason) <> ''),
  doc_type             text NOT NULL,
  doc_ref              text,
  is_reversal          boolean GENERATED ALWAYS AS (reverses_movement_id IS NOT NULL) STORED,
  reverses_movement_id bigint UNIQUE REFERENCES movements,
  user_id              bigint NOT NULL REFERENCES app_users,
  position_id          bigint NOT NULL REFERENCES positions,
  CHECK (qty_kg > 0 OR doc_type = 'correction'),            -- a bag-only correction moves 0 kg
  CHECK (from_location_id IS DISTINCT FROM to_location_id OR from_location_id IS NULL)
);
CALL _protect_table('movements', true);
CREATE INDEX ON movements (lot_id, moved_at);
CREATE INDEX ON movements (to_lot_id) WHERE to_lot_id IS NOT NULL;
CREATE INDEX ON movements (from_location_id);
CREATE INDEX ON movements (to_location_id);
CREATE INDEX ON movements (item_id, moved_at);
CREATE INDEX ON movements (doc_type, doc_ref);

-- A godown or bay that still holds stock cannot be switched off, and a bay never changes godown.
CREATE FUNCTION _guard_godown_in_use() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.is_active AND NOT NEW.is_active
     AND EXISTS (SELECT 1 FROM stock_locations WHERE godown_id = OLD.id AND qty_kg > 0) THEN
    RAISE EXCEPTION 'Godown % still holds stock', OLD.godown_code USING ERRCODE = 'RC008';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER in_use BEFORE UPDATE ON godowns FOR EACH ROW EXECUTE FUNCTION _guard_godown_in_use();

CREATE FUNCTION _guard_sub_location_in_use() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.godown_id <> OLD.godown_id THEN
    RAISE EXCEPTION 'A sub-location cannot change godown; create a new one' USING ERRCODE = 'RC006';
  END IF;
  IF OLD.is_active AND NOT NEW.is_active
     AND EXISTS (SELECT 1 FROM stock_locations WHERE sub_location_id = OLD.id AND qty_kg > 0) THEN
    RAISE EXCEPTION 'Sub-location % still holds stock', OLD.sub_location_code USING ERRCODE = 'RC008';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER in_use BEFORE UPDATE ON sub_locations FOR EACH ROW EXECUTE FUNCTION _guard_sub_location_in_use();

-- migrate:down
-- Forward-only.
