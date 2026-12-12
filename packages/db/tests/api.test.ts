// The real API, started against the test database: what a browser can and cannot do.
import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { hashPassword } from "../../../apps/api/src/password.ts";
import { closePools, makeUser, owner } from "./helpers.js";

const BASE = "http://127.0.0.1:4010/api";
let api: ChildProcess;
let mgmt: string, clerk: string;
const PASSWORD = "seven blue drums";

async function send(where: string, o: { cookie?: string; body?: unknown } = {}) {
  const res = await fetch(`${BASE}/${where}`, {
    method: o.body === undefined ? "GET" : "POST",
    headers: { ...(o.cookie ? { cookie: o.cookie } : {}), ...(o.body === undefined ? {} : { "content-type": "application/json" }) },
    body: o.body === undefined ? undefined : JSON.stringify(o.body),
  });
  const set = res.headers.get("set-cookie");
  return { status: res.status, body: await res.json(), set, cookie: set?.split(";")[0] };
}
const signIn = (username: string, password: string) => send("auth/sign-in", { body: { username, password } });

beforeAll(async () => {
  mgmt = await makeUser("MANAGEMENT");
  clerk = await makeUser("RM_INCHARGE");
  await owner.query("SELECT give_sign_in($1, 'api.boss', $2)", [mgmt, await hashPassword(PASSWORD)]);
  await owner.query("UPDATE sign_in_accounts SET is_temporary = false WHERE user_id = $1", [mgmt]);
  api = spawn(process.execPath, ["src/server.ts"], {
    cwd: path.resolve(import.meta.dirname, "../../../apps/api"), stdio: "ignore",
    env: { ...process.env, DATABASE_URL_APP: process.env.TEST_URL_APP, API_PORT: "4010" },
  });
  for (let i = 0; i < 75 && !(await fetch(`${BASE}/health`).then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 200));
}, 20_000);
afterAll(async () => {
  api.kill();
  await closePools();
});

test("nothing but the health check answers without a sign-in", async () => {
  for (const where of ["core/users", "store/stock", "store/valuation", "auth/me", "no/such"]) {
    expect(await send(where), where).toMatchObject({ status: 401, body: { code: "SIGNED_OUT" } });
  }
  expect(await send("core/add-item", { body: { code: "X", name: "X", type: "RM", packKg: "25" } })).toMatchObject({ status: 401 });
  expect((await send("auth/give-sign-in", { body: { userId: clerk, username: "thief" } })).status).toBe(401);
  expect((await send("store/stock", { cookie: "rc_session=made-up" })).status).toBe(401);
});

test("claiming to be someone in a header does nothing", async () => {
  const res = await fetch(`${BASE}/store/stock`, { headers: { "x-user-id": mgmt } });
  expect(res.status).toBe(401);
});

test("a wrong password and an unknown name get the same answer", async () => {
  const a = await signIn("api.boss", "not this one");
  const b = await signIn("nobody.here", "not this one");
  expect([a.status, a.body]).toEqual([b.status, b.body]);
  expect(a.status).toBe(401);
  expect(a.set).toBeNull();
});

test("a first sign-in from start to finish", async () => {
  const boss = await signIn("API.Boss", PASSWORD);
  expect(boss.set).toMatch(/HttpOnly/);
  expect(boss.set).toMatch(/SameSite=Strict/);
  expect(JSON.stringify(boss.body)).not.toMatch(/scrypt/);
  expect((await send("store/stock", { cookie: boss.cookie })).status).toBe(200);

  const given = await send("auth/give-sign-in", { cookie: boss.cookie, body: { userId: clerk, username: "api.clerk" } });
  expect(given.status).toBe(200);
  const temporary = given.body.result as string;
  const me = await signIn("api.clerk", temporary);
  expect(me.body.must_change_password).toBe(true);
  expect(await send("store/stock", { cookie: me.cookie })).toMatchObject({ status: 403, body: { code: "MUST_CHANGE" } });

  const change = (current: string, next: string) => send("auth/change-password", { cookie: me.cookie, body: { current, next } });
  expect((await change(temporary, "short")).body.message).toMatch(/at least 10/);
  expect((await change(temporary, "api.clerk-2026")).body.message).toMatch(/too easy/);
  expect((await change(temporary, temporary)).status).toBe(400);
  expect((await change("wrong one", "nine green sacks")).body.message).toMatch(/current password is not right/);
  expect((await change(temporary, "nine green sacks")).status).toBe(200);
  expect((await send("store/stock", { cookie: me.cookie })).status).toBe(200);
  expect((await signIn("api.clerk", temporary)).status).toBe(401);

  // What the person may do still comes from their position.
  expect(await send("auth/give-sign-in", { cookie: me.cookie, body: { userId: mgmt, username: "taken.over" } })).toMatchObject({ status: 403, body: { code: "RC007" } });

  await send("auth/sign-out", { cookie: me.cookie, body: {} });
  expect((await send("auth/me", { cookie: me.cookie })).status).toBe(401);
});

test("an entry is recorded as the signed-in person, whatever the browser sends", async () => {
  const boss = await signIn("api.boss", PASSWORD);
  const res = await fetch(`${BASE}/store/create-work-order`, {
    method: "POST", headers: { cookie: boss.cookie!, "content-type": "application/json", "x-user-id": clerk },
    body: JSON.stringify({ productId: (await owner.query("INSERT INTO items (item_code, item_name, item_type, standard_pack_kg) VALUES ('API-FG', 'API-FG', 'FG', 25) RETURNING id")).rows[0].id, plannedKg: "100", targetDate: "2027-01-31" }),
  });
  expect(await res.json()).toMatchObject({ result: expect.anything() });
  const { rows } = await owner.query("SELECT w.* FROM work_orders w JOIN items i ON i.id = w.product_id WHERE i.item_code = 'API-FG'");
  expect(rows[0].created_by).toBe(mgmt);
});
