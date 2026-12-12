-- migrate:up

-- One issue from several locations: all of it posts or none of it does. Each line is still its own
-- movement with its own lot's cost. p_lines: [{"location_id", "kg", "bags", "loose_kg"}, ...]
CREATE FUNCTION issue_materials(p_work_order_id bigint, p_lines jsonb, p_reason text, p_override_reason text DEFAULT NULL) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  ln record;
  n int := 0;
BEGIN
  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'Enter kg for at least one location' USING ERRCODE = 'RC008';
  END IF;
  -- A fixed order, so two issues cannot wait on each other.
  FOR ln IN
    SELECT x.* FROM jsonb_to_recordset(p_lines) AS x(location_id bigint, kg numeric, bags int, loose_kg numeric)
      LEFT JOIN stock_locations s ON s.id = x.location_id LEFT JOIN stock_lots l ON l.id = s.lot_id
     ORDER BY l.item_id, x.location_id
  LOOP
    PERFORM issue_material(p_work_order_id, ln.location_id, ln.kg, ln.bags, ln.loose_kg, p_reason, p_override_reason);
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

GRANT EXECUTE ON FUNCTION issue_materials TO rc_app;

-- Refusals are read by people, so they name pools and masters the way the screens do.
CREATE OR REPLACE FUNCTION _require_pool(a actor, p_pool text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT a.is_head AND NOT p_pool = ANY (a.pools_handled) THEN
    RAISE EXCEPTION '% does not handle %', a.position_name, (SELECT name FROM places WHERE code = p_pool) USING ERRCODE = 'RC007';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION _guard_master() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_what text := 'Changing ' || CASE TG_TABLE_NAME WHEN 'app_users' THEN 'people' WHEN 'sub_locations' THEN 'bays'
    WHEN 'washing_categories' THEN 'washing categories' ELSE TG_TABLE_NAME END;
BEGIN
  IF session_user = 'rc_owner' THEN RETURN NEW; END IF;   -- seeds and migrations
  IF TG_ARGV[0] = 'management' THEN
    PERFORM _require_management(_actor(), v_what);
  ELSE
    PERFORM _require_head(_actor(), v_what);
  END IF;
  RETURN NEW;
END $$;

-- migrate:down
-- Forward-only.
