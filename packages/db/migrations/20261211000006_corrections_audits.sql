-- migrate:up

-- ------------------------------------------------------------ audit rounds

CREATE TABLE audit_rounds (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  round_no         text NOT NULL UNIQUE,
  sample_pct       numeric(4,2) NOT NULL CHECK (sample_pct BETWEEN 5 AND 15),
  assigned_head_id bigint NOT NULL REFERENCES app_users,
  generated_by     bigint NOT NULL REFERENCES app_users,
  snapshot_at      timestamptz NOT NULL DEFAULT now(),
  status           text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'cleared')),
  cleared_by       bigint REFERENCES app_users,
  cleared_at       timestamptz,
  CHECK ((status = 'cleared') = (cleared_by IS NOT NULL AND cleared_at IS NOT NULL))
);
CALL _protect_table('audit_rounds');

CREATE TABLE audit_items (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  round_id         bigint NOT NULL REFERENCES audit_rounds,
  item_id          bigint NOT NULL REFERENCES items,
  pool             text NOT NULL REFERENCES places,
  godown_id        bigint NOT NULL REFERENCES godowns,
  book_kg          numeric(14,3) NOT NULL,              -- snapshot when the round was generated
  -- Net movement between snapshot and count, so normal issues do not look like differences
  -- (provisional: docs/decisions.md).
  moved_kg         numeric(14,3) NOT NULL DEFAULT 0,
  counted_bags     int CHECK (counted_bags >= 0),
  counted_loose_kg numeric(14,3) CHECK (counted_loose_kg >= 0),
  counted_kg       numeric(14,3) CHECK (counted_kg >= 0 AND counted_kg <> 'NaN'),
  counted_by       bigint REFERENCES app_users,
  counted_at       timestamptz,
  gap_kg           numeric(14,3) GENERATED ALWAYS AS (counted_kg - (book_kg + moved_kg)) STORED,
  tolerance_kg     numeric GENERATED ALWAYS AS (least(0.0025 * counted_kg, 5.000)) STORED,
  is_mismatch      boolean GENERATED ALWAYS AS
                     (abs(counted_kg - (book_kg + moved_kg)) > least(0.0025 * counted_kg, 5.000)) STORED,
  UNIQUE (round_id, item_id, pool, godown_id)
);
CALL _protect_table('audit_items');

-- Every count entered, including recounts. audit_items holds the latest.
CREATE TABLE audit_counts (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  audit_item_id    bigint NOT NULL REFERENCES audit_items,
  counted_bags     int,
  counted_loose_kg numeric(14,3),
  counted_kg       numeric(14,3) NOT NULL,
  counted_by       bigint NOT NULL REFERENCES app_users,
  counted_at       timestamptz NOT NULL DEFAULT now()
);
CALL _protect_table('audit_counts', true);

-- ------------------------------------------------------------- corrections
-- One table for both sources: 'issue_time' (physical differs) and 'audit'.

CREATE TABLE corrections (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  correction_no      text NOT NULL UNIQUE,
  source             text NOT NULL CHECK (source IN ('issue_time', 'audit')),
  audit_item_id      bigint REFERENCES audit_items,
  location_id        bigint NOT NULL REFERENCES stock_locations,
  book_kg            numeric(14,3) NOT NULL,
  actual_kg          numeric(14,3) NOT NULL CHECK (actual_kg >= 0 AND actual_kg <> 'NaN'),
  difference_kg      numeric(14,3) GENERATED ALWAYS AS (actual_kg - book_kg) STORED,
  book_bags          int NOT NULL,
  actual_bags        int NOT NULL CHECK (actual_bags >= 0),
  book_loose_kg      numeric(14,3) NOT NULL,
  actual_loose_kg    numeric(14,3) NOT NULL CHECK (actual_loose_kg >= 0),
  finding            text NOT NULL CHECK (btrim(finding) <> ''),
  status             text NOT NULL DEFAULT 'pending'
                       CHECK (status IN ('pending', 'head_approved', 'posted', 'rejected', 'reversed')),
  raised_by          bigint NOT NULL REFERENCES app_users,
  raised_position_id bigint NOT NULL REFERENCES positions,
  raised_at          timestamptz NOT NULL DEFAULT now(),
  raised_by_head     boolean NOT NULL,      -- a head's own spot correction needs no second approval
  approved_by        bigint REFERENCES app_users,
  approved_at        timestamptz,
  mgmt_approved_by   bigint REFERENCES app_users,
  mgmt_approved_at   timestamptz,
  rejected_by        bigint REFERENCES app_users,
  rejected_at        timestamptz,
  rejection_note     text,
  movement_id        bigint UNIQUE REFERENCES movements,
  CHECK ((source = 'audit') = (audit_item_id IS NOT NULL)),
  -- Self-approval is impossible even for whoever can write this table.
  CHECK (approved_by IS NULL OR approved_by <> raised_by),
  CHECK (mgmt_approved_by IS NULL OR mgmt_approved_by <> raised_by),
  CHECK (status NOT IN ('posted', 'reversed') OR (movement_id IS NOT NULL AND (
    (source = 'issue_time' AND (approved_by IS NOT NULL OR raised_by_head)) OR
    (source = 'audit' AND approved_by IS NOT NULL AND mgmt_approved_by IS NOT NULL))))
);
CALL _protect_table('corrections');
CREATE INDEX ON corrections (audit_item_id);
CREATE UNIQUE INDEX corrections_one_open ON corrections (location_id) WHERE status IN ('pending', 'head_approved');

-- Posts the difference found, not the figure counted: stock that moved between raising and
-- approval stays correct.
CREATE FUNCTION _post_correction(a actor, p_correction_id bigint) RETURNS bigint
LANGUAGE plpgsql AS $$
DECLARE
  c corrections;
  l stock_lots;
  v_bags int;
  v_loose numeric;
  v_move bigint;
BEGIN
  SELECT * INTO STRICT c FROM corrections WHERE id = p_correction_id;
  SELECT lo.* INTO STRICT l FROM stock_lots lo JOIN stock_locations s ON s.lot_id = lo.id WHERE s.id = c.location_id;
  v_bags := c.actual_bags - c.book_bags;
  v_loose := c.actual_loose_kg - c.book_loose_kg;
  IF c.difference_kg < 0 THEN
    v_move := _apply_movement(a, l.id, NULL, l.pool, 'ADJUSTMENT', c.location_id, NULL,
      -c.difference_kg, abs(v_bags), abs(v_loose), c.finding, 'correction', c.correction_no,
      p_from_bag_delta => v_bags, p_from_loose_delta => v_loose);
  ELSE
    v_move := _apply_movement(a, l.id, NULL, 'ADJUSTMENT', l.pool, NULL, c.location_id,
      c.difference_kg, abs(v_bags), abs(v_loose), c.finding, 'correction', c.correction_no,
      p_to_bag_delta => v_bags, p_to_loose_delta => v_loose);
  END IF;
  UPDATE corrections SET status = 'posted', movement_id = v_move WHERE id = c.id;
  RETURN v_move;
END $$;

-- "Physical differs". Named by lot and sub-location so that stock found where the books show
-- none can be raised too. A head's own spot correction posts at once; everything else waits.
CREATE FUNCTION raise_correction(
  p_lot_id bigint, p_sub_location_id bigint, p_actual_kg numeric, p_actual_bags int, p_actual_loose_kg numeric,
  p_finding text, p_audit_item_id bigint DEFAULT NULL
) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  l stock_lots;
  s stock_locations;
  k record;
  ai record;
  v_loc bigint;
  v_id bigint;
BEGIN
  PERFORM _require_text(p_finding, 'Finding');
  PERFORM _check_kg(p_actual_kg, 'Actual quantity', true);
  SELECT * INTO l FROM stock_lots WHERE id = p_lot_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Lot % does not exist', p_lot_id USING ERRCODE = 'RC008'; END IF;
  PERFORM _require_pool(a, l.pool);
  SELECT * INTO k FROM _packing(l.item_id, p_actual_kg, p_actual_bags, p_actual_loose_kg);

  v_loc := _location_for(l.id, p_sub_location_id);
  SELECT * INTO STRICT s FROM stock_locations WHERE id = v_loc FOR UPDATE;

  IF p_audit_item_id IS NOT NULL THEN
    SELECT i.*, r.status AS round_status INTO ai
      FROM audit_items i JOIN audit_rounds r ON r.id = i.round_id WHERE i.id = p_audit_item_id FOR UPDATE OF r;
    IF NOT FOUND OR ai.round_status <> 'open' THEN
      RAISE EXCEPTION 'That audit item is not in an open round' USING ERRCODE = 'RC008';
    END IF;
    IF (ai.item_id, ai.pool, ai.godown_id) IS DISTINCT FROM (l.item_id, l.pool, s.godown_id) THEN
      RAISE EXCEPTION 'That lot is not part of this audit item' USING ERRCODE = 'RC008';
    END IF;
    IF ai.is_mismatch IS NOT TRUE THEN
      RAISE EXCEPTION 'This audit item has no mismatch to correct' USING ERRCODE = 'RC008';
    END IF;
  END IF;

  IF (p_actual_kg, k.p_bags, k.p_loose) = (s.qty_kg, s.bag_count, s.loose_kg) THEN
    RAISE EXCEPTION 'Actual matches the book; there is nothing to correct' USING ERRCODE = 'RC008';
  END IF;
  IF EXISTS (SELECT 1 FROM corrections WHERE location_id = v_loc AND status IN ('pending', 'head_approved')) THEN
    RAISE EXCEPTION 'A correction for this location is already waiting for approval' USING ERRCODE = 'RC008';
  END IF;

  INSERT INTO corrections (correction_no, source, audit_item_id, location_id, book_kg, actual_kg, book_bags, actual_bags,
    book_loose_kg, actual_loose_kg, finding, raised_by, raised_position_id, raised_by_head)
  VALUES (_next_doc_no('correction'), CASE WHEN p_audit_item_id IS NULL THEN 'issue_time' ELSE 'audit' END,
    p_audit_item_id, v_loc, s.qty_kg, p_actual_kg, s.bag_count, k.p_bags, s.loose_kg, k.p_loose,
    btrim(p_finding), a.user_id, a.position_id, a.is_head)
  RETURNING id INTO v_id;

  IF a.is_head AND p_audit_item_id IS NULL THEN PERFORM _post_correction(a, v_id); END IF;
  RETURN v_id;
END $$;

-- Spot correction: one head, not the raiser. Audit correction: a head, then Management.
-- Management approving an audit correction first gives both approvals at once.
CREATE FUNCTION approve_correction(p_correction_id bigint) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  c corrections;
BEGIN
  SELECT * INTO c FROM corrections WHERE id = p_correction_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Correction % does not exist', p_correction_id USING ERRCODE = 'RC008'; END IF;
  IF c.raised_by = a.user_id THEN
    RAISE EXCEPTION 'You raised %, so someone else must approve it', c.correction_no USING ERRCODE = 'RC004';
  END IF;
  PERFORM _require_head(a, 'Approving a correction');
  IF c.status NOT IN ('pending', 'head_approved') THEN
    RAISE EXCEPTION '% is already %', c.correction_no, c.status USING ERRCODE = 'RC008';
  END IF;
  IF c.status = 'head_approved' THEN PERFORM _require_management(a, 'The second approval of an audit correction'); END IF;

  UPDATE corrections SET
    approved_by = coalesce(approved_by, a.user_id), approved_at = coalesce(approved_at, now()),
    mgmt_approved_by = CASE WHEN a.is_management THEN a.user_id END,
    mgmt_approved_at = CASE WHEN a.is_management THEN now() END,
    status = CASE WHEN source = 'audit' AND NOT a.is_management THEN 'head_approved' ELSE status END
   WHERE id = c.id;
  IF c.source = 'issue_time' OR a.is_management THEN
    PERFORM _post_correction(a, c.id);
    RETURN 'posted';
  END IF;
  RETURN 'head_approved';
END $$;

-- A head may reject; the raiser may withdraw.
CREATE FUNCTION reject_correction(p_correction_id bigint, p_note text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  c corrections;
BEGIN
  SELECT * INTO c FROM corrections WHERE id = p_correction_id FOR UPDATE;
  IF NOT FOUND OR c.status NOT IN ('pending', 'head_approved') THEN
    RAISE EXCEPTION 'Correction % is not waiting for approval', p_correction_id USING ERRCODE = 'RC008';
  END IF;
  IF c.raised_by <> a.user_id THEN PERFORM _require_head(a, 'Rejecting a correction'); END IF;
  UPDATE corrections SET status = 'rejected', rejected_by = a.user_id, rejected_at = now(),
    rejection_note = _require_text(p_note, 'Note') WHERE id = c.id;
END $$;

-- -------------------------------------------------------- running an audit

-- Samples every pool that has stock (at least one item each), then takes all godowns of each
-- sampled item. One statement, so every book figure is from the same moment.
CREATE FUNCTION create_audit_round(p_sample_pct numeric, p_head_id bigint) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  h record;
  v_id bigint;
BEGIN
  PERFORM _require_management(a, 'Starting an audit round');
  IF p_sample_pct IS NULL OR p_sample_pct NOT BETWEEN 5 AND 15 THEN
    RAISE EXCEPTION 'Sample must be between 5%% and 15%%' USING ERRCODE = 'RC008';
  END IF;
  SELECT u.name, p.is_head, p.pools_handled INTO h
    FROM app_users u JOIN positions p ON p.id = u.position_id WHERE u.id = p_head_id AND u.is_active;
  IF NOT FOUND OR NOT h.is_head THEN
    RAISE EXCEPTION 'An audit round is assigned to a head' USING ERRCODE = 'RC008';
  END IF;
  IF p_head_id = (SELECT assigned_head_id FROM audit_rounds ORDER BY id DESC LIMIT 1) THEN
    RAISE EXCEPTION '% counted the last round; assign a different head', h.name USING ERRCODE = 'RC008';
  END IF;

  INSERT INTO audit_rounds (round_no, sample_pct, assigned_head_id, generated_by)
  VALUES (_next_doc_no('audit'), p_sample_pct, p_head_id, a.user_id) RETURNING id INTO v_id;

  WITH held AS (
    SELECT l.item_id, l.pool, s.godown_id, sum(s.qty_kg) AS kg
      FROM stock_locations s JOIN stock_lots l ON l.id = s.lot_id
     GROUP BY 1, 2, 3 HAVING sum(s.qty_kg) > 0
  ), ranked AS (
    SELECT item_id, pool, row_number() OVER (PARTITION BY pool ORDER BY random()) AS n,
           count(*) OVER (PARTITION BY pool) AS of_n
      FROM (SELECT DISTINCT item_id, pool FROM held) d
  )
  INSERT INTO audit_items (round_id, item_id, pool, godown_id, book_kg)
  SELECT v_id, h2.item_id, h2.pool, h2.godown_id, h2.kg
    FROM ranked r JOIN held h2 USING (item_id, pool)
   WHERE r.n <= ceil(r.of_n * p_sample_pct / 100);
  IF NOT FOUND THEN RAISE EXCEPTION 'There is no stock to audit' USING ERRCODE = 'RC008'; END IF;

  IF EXISTS (SELECT 1 FROM audit_items WHERE round_id = v_id AND pool = ANY (h.pools_handled)) THEN
    RAISE EXCEPTION '% is custodian of some of this stock and cannot count it', h.name USING ERRCODE = 'RC007';
  END IF;
  RETURN v_id;
END $$;

-- p_counted_kg may be left out: it is then bags x standard pack plus loose.
CREATE FUNCTION record_count(p_audit_item_id bigint, p_counted_bags int, p_counted_loose_kg numeric, p_counted_kg numeric DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  i record;
  v_kg numeric;
  v_now numeric;
BEGIN
  SELECT ai.*, r.status AS round_status, r.assigned_head_id, it.standard_pack_kg INTO i
    FROM audit_items ai JOIN audit_rounds r ON r.id = ai.round_id JOIN items it ON it.id = ai.item_id
   WHERE ai.id = p_audit_item_id FOR UPDATE OF r;
  IF NOT FOUND OR i.round_status <> 'open' THEN
    RAISE EXCEPTION 'That audit item is not in an open round' USING ERRCODE = 'RC008';
  END IF;
  IF i.assigned_head_id <> a.user_id THEN
    RAISE EXCEPTION 'Only the head assigned to this round may enter counts' USING ERRCODE = 'RC007';
  END IF;
  IF EXISTS (SELECT 1 FROM corrections WHERE audit_item_id = i.id AND status <> 'rejected') THEN
    RAISE EXCEPTION 'A correction has been raised on this item; it can no longer be recounted' USING ERRCODE = 'RC008';
  END IF;
  IF p_counted_bags < 0 THEN RAISE EXCEPTION 'Bags cannot be negative' USING ERRCODE = 'RC008'; END IF;
  IF p_counted_loose_kg IS NOT NULL THEN PERFORM _check_kg(p_counted_loose_kg, 'Loose kg', true); END IF;
  v_kg := coalesce(p_counted_kg,
    (p_counted_bags - (p_counted_loose_kg > 0)::int) * i.standard_pack_kg + p_counted_loose_kg);
  PERFORM _check_kg(v_kg, 'Counted quantity', true);

  SELECT coalesce(sum(s.qty_kg), 0) INTO v_now
    FROM stock_locations s JOIN stock_lots l ON l.id = s.lot_id
   WHERE l.item_id = i.item_id AND l.pool = i.pool AND s.godown_id = i.godown_id;
  INSERT INTO audit_counts (audit_item_id, counted_bags, counted_loose_kg, counted_kg, counted_by)
  VALUES (i.id, p_counted_bags, p_counted_loose_kg, v_kg, a.user_id);
  UPDATE audit_items SET counted_bags = p_counted_bags, counted_loose_kg = p_counted_loose_kg, counted_kg = v_kg,
    moved_kg = v_now - book_kg, counted_by = a.user_id, counted_at = now() WHERE id = i.id;
END $$;

-- An item is resolved when it is counted, nothing is waiting for approval, and the posted
-- corrections bring the gap back inside tolerance.
CREATE VIEW audit_item_status AS
SELECT i.*, coalesce(c.posted_kg, 0) AS corrected_kg,
       i.gap_kg - coalesce(c.posted_kg, 0) AS remaining_gap_kg,
       coalesce(i.counted_kg IS NOT NULL AND coalesce(c.waiting, 0) = 0
                AND abs(i.gap_kg - coalesce(c.posted_kg, 0)) <= i.tolerance_kg, false) AS is_resolved
  FROM audit_items i
  LEFT JOIN (
    SELECT audit_item_id,
           sum(difference_kg) FILTER (WHERE status = 'posted') AS posted_kg,
           count(*) FILTER (WHERE status IN ('pending', 'head_approved')) AS waiting
      FROM corrections WHERE audit_item_id IS NOT NULL GROUP BY audit_item_id
  ) c ON c.audit_item_id = i.id;

CREATE FUNCTION clear_audit_round(p_round_id bigint) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
  r audit_rounds;
  v_uncounted int;
  v_open int;
BEGIN
  PERFORM _require_management(a, 'Clearing an audit round');
  SELECT * INTO r FROM audit_rounds WHERE id = p_round_id FOR UPDATE;
  IF NOT FOUND OR r.status <> 'open' THEN
    RAISE EXCEPTION 'Audit round % is not open', p_round_id USING ERRCODE = 'RC008';
  END IF;
  SELECT count(*) FILTER (WHERE counted_kg IS NULL), count(*) FILTER (WHERE counted_kg IS NOT NULL AND NOT is_resolved)
    INTO v_uncounted, v_open FROM audit_item_status WHERE round_id = r.id;
  IF v_uncounted + v_open > 0 THEN
    RAISE EXCEPTION 'Round % cannot be cleared: % not counted, % with an open mismatch', r.round_no, v_uncounted, v_open
      USING ERRCODE = 'RC005';
  END IF;
  UPDATE audit_rounds SET status = 'cleared', cleared_by = a.user_id, cleared_at = now() WHERE id = r.id;
END $$;

GRANT SELECT ON audit_item_status TO rc_app, rc_report;
GRANT EXECUTE ON FUNCTION raise_correction, approve_correction, reject_correction,
  create_audit_round, record_count, clear_audit_round TO rc_app;

-- migrate:down
-- Forward-only.
