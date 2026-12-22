// Proves that other modules can plug into the store without changing it.
// Two stand-in modules are created here the way a real one would be: their own tables and
// functions, touching stock only through the store_* contract. They exist only in the test database.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { app, call, closePools, kgAt, makeGodown, makeItem, makeUser, makeWorkOrder, one, owner, refused, stock } from "./helpers.js";

let incharge: string, rmHead: string, prodHead: string, fgHead: string;
let G: { id: string; bays: string[] };

const STAND_INS = `
  -- production: closes a work order, posting everything that came out in one transaction
  CREATE TABLE demo_closures (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, work_order_id bigint NOT NULL REFERENCES work_orders, loss_kg numeric(14,3) NOT NULL);
  CALL _protect_table('demo_closures');
  CREATE FUNCTION demo_close_work_order(p_wo bigint, p_bay bigint, p_outputs jsonb) RETURNS numeric
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $f$
  DECLARE w work_orders; o record; v_in numeric; v_out numeric := 0;
  BEGIN
    SELECT * INTO STRICT w FROM work_orders WHERE id = p_wo;
    FOR o IN SELECT * FROM jsonb_to_recordset(p_outputs) AS x(pool text, item_id bigint, kg numeric) LOOP
      PERFORM store_move_in(store_create_lot(o.pool, o.item_id, 'produced', 150, current_date, NULL, w.id),
        'PRODUCTION', p_bay, o.kg, NULL, NULL, 'Work order output', 'closure', w.wo_no);
      v_out := v_out + o.kg;
    END LOOP;
    SELECT sum(kg_issued) INTO v_in FROM material_issues WHERE work_order_id = w.id;
    PERFORM end_work_order(w.id, 'closed', 'Production finished');
    INSERT INTO demo_closures (work_order_id, loss_kg) VALUES (w.id, v_in - v_out);
    RETURN v_in - v_out;
  END $f$;

  -- dispatch: reserves finished goods for an order, sends them out, and hears about reversals
  CREATE TABLE demo_dispatches (ref text PRIMARY KEY, sent_kg numeric(14,3) NOT NULL DEFAULT 0, invoiced boolean NOT NULL DEFAULT false);
  CALL _protect_table('demo_dispatches');
  CREATE FUNCTION demo_reserve(p_ref text, p_item bigint, p_kg numeric) RETURNS bigint
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $f$
  BEGIN
    INSERT INTO demo_dispatches (ref) VALUES (p_ref);
    RETURN store_reserve('dispatch', p_ref, 'DISPATCH', p_item, 'FG', p_kg, p_needed_by => current_date + 3);
  END $f$;
  CREATE FUNCTION demo_dispatch(p_ref text, p_location bigint, p_kg numeric) RETURNS bigint
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $f$
  BEGIN
    UPDATE demo_dispatches SET sent_kg = sent_kg + p_kg WHERE ref = p_ref;
    RETURN store_move_out(p_location, 'DISPATCH', NULL, p_kg, NULL, NULL, 'Customer dispatch', 'dispatch', p_ref, 'dispatch', p_ref);
  END $f$;
  CREATE FUNCTION demo_on_reverse(p_movement bigint, p_reason text) RETURNS void LANGUAGE plpgsql AS $f$
  DECLARE m movements; d demo_dispatches;
  BEGIN
    SELECT * INTO STRICT m FROM movements WHERE id = p_movement;
    SELECT * INTO d FROM demo_dispatches WHERE ref = m.doc_ref FOR UPDATE;
    IF d.invoiced THEN RAISE EXCEPTION '% is already invoiced', d.ref USING ERRCODE = 'RC008'; END IF;
    UPDATE demo_dispatches SET sent_kg = sent_kg - m.qty_kg WHERE ref = m.doc_ref;
  END $f$;
  UPDATE doc_types SET on_reverse = 'demo_on_reverse' WHERE code = 'dispatch';
  UPDATE pool_routes SET via = 'the dispatch module' WHERE doc_type = 'dispatch';
  GRANT EXECUTE ON FUNCTION demo_close_work_order, demo_reserve, demo_dispatch TO rc_app;`;

beforeAll(async () => {
  await owner.query(STAND_INS);
  [incharge, rmHead, prodHead, fgHead] = (await Promise.all(["RM_INCHARGE", "RM_HEAD", "PROD_HEAD", "FG_HEAD"].map((p) => makeUser(p)))) as [string, string, string, string];
  G = await makeGodown();
});
afterAll(async () => {
  const { rows } = await app.query("SELECT * FROM stock_mismatches");
  // Put back what the stand-ins changed, so the other test files see the real store.
  await owner.query("UPDATE doc_types SET on_reverse = '_dispatch_on_reverse' WHERE code = 'dispatch'");
  await owner.query("UPDATE pool_routes SET via = 'Sales → Dispatch' WHERE doc_type = 'dispatch'");
  await owner.query("DROP FUNCTION demo_close_work_order, demo_reserve, demo_dispatch, demo_on_reverse");
  await owner.query("DROP TABLE demo_closures, demo_dispatches");
  await closePools();
  expect(rows).toEqual([]);
});

test("a production module can close a work order: outputs, loss and release in one step", async () => {
  const rm = await stock({ by: rmHead, bay: G.bays[0]!, kg: "1000" });
  const wo = await makeWorkOrder(prodHead);
  const fg = (await one("SELECT product_id FROM work_orders WHERE id = $1", wo)).product_id;
  await call(prodHead, "reserve", wo, rm.item, "600");
  await call(incharge, "issue_material", wo, rm.location, "500", null, null, "Charge");

  // One bad output (Quarantine is not a production output) undoes the good ones too.
  await refused(call(prodHead, "demo_close_work_order", wo, G.bays[0], [{ pool: "FG", item_id: fg, kg: 480 }, { pool: "QUARANTINE", item_id: fg, kg: 5 }]), "RC002");
  expect((await app.query("SELECT 1 FROM stock_lots WHERE source_work_order_id = $1", [wo])).rowCount).toBe(0);

  const loss = await call(prodHead, "demo_close_work_order", wo, G.bays[0], [{ pool: "FG", item_id: fg, kg: 480 }, { pool: "SCRAP", item_id: fg, kg: 15.5 }]);
  expect(loss).toBe("4.500");
  const { rows } = await app.query("SELECT l.pool, l.lot_no = w.lot_no AS same_no, s.qty_kg FROM stock_lots l JOIN work_orders w ON w.id = l.source_work_order_id JOIN stock_locations s ON s.lot_id = l.id WHERE w.id = $1 ORDER BY 1", [wo]);
  expect(rows).toEqual([{ pool: "FG", same_no: true, qty_kg: "480.000" }, { pool: "SCRAP", same_no: true, qty_kg: "15.500" }]);
  expect(await one("SELECT consumed_kg, released_kg, open_kg FROM reservations WHERE work_order_id = $1", wo)).toEqual({ consumed_kg: "500.000", released_kg: "100.000", open_kg: "0.000" });
});

describe("a dispatch module", () => {
  test("reserves and uses up finished goods, and its claims are respected by production", async () => {
    const fg = await stock({ by: rmHead, bay: G.bays[0]!, kg: "1000", pool: "FG", item: await makeItem("FG") });
    const id = await call(fgHead, "demo_reserve", "DO-1", fg.item, "700");
    expect(await one("SELECT total_kg, reserved_kg, free_kg FROM item_stock WHERE item_id = $1", fg.item)).toEqual({ total_kg: "1000.000", reserved_kg: "700.000", free_kg: "300.000" });
    expect(await one("SELECT holder_type, holder_ref, work_order_id FROM open_reservations WHERE reservation_id = $1", id)).toEqual({ holder_type: "dispatch", holder_ref: "DO-1", work_order_id: null });

    const wo = await makeWorkOrder(prodHead);
    await refused(call(prodHead, "issue_material", wo, fg.location, "400", null, null, "Rework"), "RC003", /reserved for DO-1/);
    await call(fgHead, "demo_dispatch", "DO-1", fg.location, "700");
    expect(await one("SELECT status FROM reservations WHERE id = $1", id)).toEqual({ status: "consumed" });
    expect(await kgAt(fg.location)).toBe("300.000");
  });

  test("is told when its movement is reversed, and can refuse", async () => {
    const fg = await stock({ by: rmHead, bay: G.bays[0]!, kg: "100", pool: "FG", item: await makeItem("FG") });
    const id = await call(fgHead, "demo_reserve", "DO-2", fg.item, "60");
    const move = await call(fgHead, "demo_dispatch", "DO-2", fg.location, "60");

    await owner.query("UPDATE demo_dispatches SET invoiced = true WHERE ref = 'DO-2'");
    await refused(call(fgHead, "reverse_movement", move, "Wrong customer"), "RC008", /already invoiced/);
    expect(await kgAt(fg.location)).toBe("40.000");

    await owner.query("UPDATE demo_dispatches SET invoiced = false WHERE ref = 'DO-2'");
    await call(fgHead, "reverse_movement", move, "Wrong customer");
    expect(await kgAt(fg.location)).toBe("100.000");
    expect((await one("SELECT sent_kg FROM demo_dispatches WHERE ref = 'DO-2'")).sent_kg).toBe("0.000");
    expect(await one("SELECT consumed_kg, open_kg FROM reservations WHERE id = $1", id)).toEqual({ consumed_kg: "0.000", open_kg: "60.000" });
  });

  test("once it owns its route, nobody can dispatch around it", async () => {
    const fg = await stock({ by: rmHead, bay: G.bays[0]!, kg: "100", pool: "FG", item: await makeItem("FG") });
    await refused(call(fgHead, "post_movement", fg.location, "DISPATCH", "10", null, null, "Quick one", "dispatch"), "RC002", /only through the dispatch module/);
  });
});

describe("the boundary", () => {
  test("only the store's own writers change balances and movements, whatever modules are added", async () => {
    const { rows } = await owner.query(`
      SELECT proname FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND prokind IN ('f', 'p')
         AND prosrc ~* '(update|insert\\s+into|merge\\s+into)\\s+(only\\s+)?(public\\.)?"?(stock_locations|movements)\\y' ORDER BY 1`);
    // _location_for only opens an empty row; the quantity is written by _apply_movement alone.
    expect(rows.map((r) => r.proname)).toEqual(["_apply_movement", "_location_for"]);
  });

  test("the contract is for other modules, not for the app", async () => {
    const { rows } = await owner.query(`SELECT proname, has_function_privilege('rc_app', oid, 'EXECUTE') AS app FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname LIKE 'store\\_%' ORDER BY 1`);
    expect(rows).toEqual(["store_create_lot", "store_move_in", "store_move_out", "store_release", "store_reserve"].map((proname) => ({ proname, app: false })));
  });

  test("every reversal handler that is registered exists", async () => {
    const { rows } = await owner.query("SELECT code FROM doc_types WHERE on_reverse IS NOT NULL AND to_regprocedure(on_reverse || '(bigint,text)') IS NULL");
    expect(rows).toEqual([]);
  });
});
