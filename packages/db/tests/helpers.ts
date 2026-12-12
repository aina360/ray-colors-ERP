import { randomUUID } from "node:crypto";
import pg from "pg";
import { expect } from "vitest";

// Weights come back as strings ("60.000") and are compared as strings: no floating point.
export const app = new pg.Pool({ connectionString: process.env.TEST_URL_APP, max: 20 });
export const owner = new pg.Pool({ connectionString: process.env.TEST_URL_OWNER, max: 10 });

export async function closePools() {
  await app.end();
  await owner.end();
}

/** One transaction as one user, the way the API will do it. */
export async function as<T>(userId: string, fn: (c: pg.PoolClient) => Promise<T>, pool = app): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    const result = await fn(c);
    await c.query("COMMIT");
    return result;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}

/** Calls one database function as a user and returns its value. */
export function call(userId: string, fn: string, ...args: unknown[]): Promise<any> {
  const slots = args.map((_, i) => `$${i + 1}`).join(", ");
  return as(userId, async (c) => {
    const values = args.map((a) => (a !== null && typeof a === "object" ? JSON.stringify(a) : a));
    return (await c.query(`SELECT ${fn}(${slots}) AS v`, values)).rows[0].v;
  });
}

export async function one(sql: string, ...params: unknown[]): Promise<any> {
  const r = await app.query(sql, params);
  expect(r.rows).toHaveLength(1);
  return r.rows[0];
}

export async function refused(p: Promise<unknown>, code: string, message?: RegExp) {
  const e: any = await p.then(
    () => undefined,
    (err) => err,
  );
  expect(e, "expected the database to refuse this").toBeDefined();
  expect({ code: e.code, message: e.message }).toMatchObject({ code });
  if (message) expect(e.message).toMatch(message);
}

const tag = () => randomUUID().slice(0, 8);

export async function insert(sql: string, ...params: unknown[]): Promise<string> {
  return (await owner.query(`${sql} RETURNING id`, params)).rows[0].id;
}

export async function makeUser(positionCode: string, name = positionCode): Promise<string> {
  return insert("INSERT INTO app_users (name, position_id) SELECT $1, id FROM positions WHERE position_code = $2", `${name} ${tag()}`, positionCode);
}

export const makeItem = (type = "RM", pack = "25") =>
  insert("INSERT INTO items (item_code, item_name, item_type, standard_pack_kg) VALUES ($1, $1, $2, $3)", `${type}-${tag()}`, type, pack);

export async function makeGodown(bays = 2): Promise<{ id: string; bays: string[] }> {
  const id = await insert("INSERT INTO godowns (godown_code, godown_name) VALUES ($1, $1)", `G-${tag()}`);
  const list: string[] = [];
  for (let i = 1; i <= bays; i++) {
    list.push(await insert("INSERT INTO sub_locations (sub_location_code, godown_id, name) VALUES ($1, $2, $1)", `B${i}`, id));
  }
  return { id, bays: list };
}

/**
 * Puts stock in place as rc_owner, the way the opening balance (Phase 3) will.
 * rc_app has no way to do this yet, which is itself one of the rules.
 */
export async function stock(o: {
  by: string; bay: string; kg: string; pool?: string; item?: string; lot?: string;
  bags?: number; loose?: string; cost?: string; originDate?: string;
}): Promise<{ lot: string; item: string; location: string; movement: string }> {
  const item = o.item ?? (await makeItem());
  return as(o.by, async (c) => {
    const lot = o.lot ?? (await c.query("SELECT _create_lot($1, $2, 'opening', $3, coalesce($4, current_date - 100)::date, NULL, NULL, $5) AS v",
      [o.pool ?? "RM", item, o.cost ?? "100.0000", o.originDate ?? null, `T${tag()}`])).rows[0].v;
    const movement = (await c.query("SELECT _move_in(_actor(), $1, 'OPENING', $2, $3, $4, $5, 'Test stock', 'opening', 'TEST') AS v",
      [lot, o.bay, o.kg, o.bags ?? null, o.loose ?? null])).rows[0].v;
    const location = (await c.query("SELECT id FROM stock_locations WHERE lot_id = $1 AND sub_location_id = $2", [lot, o.bay])).rows[0].id;
    return { lot, item, location, movement };
  }, owner);
}

export const at = (location: string) =>
  one("SELECT qty_kg, bag_count, loose_kg FROM stock_locations WHERE id = $1", location);
export const kgAt = async (location: string) => (await at(location)).qty_kg as string;

export async function makeWorkOrder(by: string): Promise<string> {
  return call(by, "create_work_order", await makeItem("FG"), "1000", "2027-01-31");
}

export const locationOf = async (lot: string, bay: string): Promise<string> =>
  (await one("SELECT id FROM stock_locations WHERE lot_id = $1 AND sub_location_id = $2", lot, bay)).id;
