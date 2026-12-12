// Sign-in rules, attacked over a raw rc_app connection. Hashes here are plain text stand-ins:
// the real hashing is in apps/api/src/password.ts.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { app, call, closePools, makeUser, owner, refused } from "./helpers.js";

let mgmt: string, head: string;
const token = () => randomBytes(32).toString("hex");
const rows = async (sql: string, ...p: unknown[]) => (await app.query(sql, p)).rows;
const begin = async (name: string) => (await rows("SELECT * FROM begin_sign_in($1)", name))[0];
const person = async (t: string) => (await rows("SELECT * FROM session_person($1)", t))[0];
const start = (user: string, t: string) => app.query("SELECT start_session($1, $2, 'test')", [user, t]);
async function account(position = "RM_INCHARGE") {
  const user = await makeUser(position);
  const username = `u${randomBytes(4).toString("hex")}`;
  await call(mgmt, "give_sign_in", user, username, "hash-1");
  return { user, username };
}

beforeAll(async () => {
  mgmt = await makeUser("MANAGEMENT");
  head = await makeUser("RM_HEAD");
});
afterAll(closePools);

test("no role can read the password or session tables", async () => {
  for (const t of ["sign_in_accounts", "sign_in_sessions"]) {
    await refused(app.query(`SELECT * FROM ${t}`), "42501");
    const { rows: r } = await owner.query("SELECT has_table_privilege('rc_report', $1, 'SELECT') OR has_any_column_privilege('rc_report', $1, 'SELECT') AS can", [t]);
    expect(r[0].can, t).toBe(false);
  }
  const { fields } = await owner.query("SELECT * FROM sign_in_status LIMIT 0");
  expect(fields.map((f) => f.name)).toEqual(["user_id", "username", "is_temporary", "is_paused", "last_sign_in"]);
});

describe("giving a sign-in", () => {
  test("needs Management, and never for yourself", async () => {
    const user = await makeUser("RM_INCHARGE");
    await refused(call(head, "give_sign_in", user, "someone", "h"), "RC007", /needs Management/);
    await refused(call(mgmt, "give_sign_in", mgmt, "myself", "h"), "RC004");
    await refused(app.query("SELECT give_sign_in($1, 'nobody', 'h')", [user]), "RC007", /No user set/);
  });

  test("refuses a taken or badly written username", async () => {
    const { username } = await account();
    const user = await makeUser("RM_INCHARGE");
    await refused(call(mgmt, "give_sign_in", user, username.toUpperCase(), "h"), "RC008", /already has the username/);
    for (const bad of ["ab", "has space", "x@y", "a".repeat(41)]) await refused(call(mgmt, "give_sign_in", user, bad, "h"), "RC008");
  });

  test("a new temporary password signs the person out everywhere", async () => {
    const { user, username } = await account();
    const t = token();
    await start(user, t);
    await call(user, "change_password", "hash-2", t);
    expect((await person(t)).must_change_password).toBe(false);
    await call(mgmt, "give_sign_in", user, username, "hash-3");
    expect(await person(t)).toBeUndefined();
    const t2 = token();
    await start(user, t2);
    expect((await person(t2)).must_change_password).toBe(true);
  });
});

describe("guessing a password", () => {
  test("the fifth wrong try pauses the account, and the right password clears the count", async () => {
    const { user, username } = await account();
    for (let i = 0; i < 4; i++) expect(await begin(username.toUpperCase())).toEqual({ user_id: user, password_hash: "hash-1" });
    await start(user, token());
    for (let i = 0; i < 5; i++) expect(await begin(username)).toBeDefined();
    expect(await begin(username)).toBeUndefined();
    await owner.query("UPDATE sign_in_accounts SET paused_until = now() - interval '1 second' WHERE user_id = $1", [user]);
    expect(await begin(username)).toBeDefined();
  });

  test("twenty tries at the same moment still get only five", async () => {
    const { username } = await account();
    const got = await Promise.all(Array.from({ length: 20 }, () => begin(username)));
    expect(got.filter(Boolean)).toHaveLength(5);
  });

  test("an unknown username gives nothing away", async () => {
    expect(await begin("no-such-person")).toBeUndefined();
  });
});

describe("a session", () => {
  test("ends on sign-out, after 12 idle hours, and after 7 days", async () => {
    const { user } = await account();
    const [a, b, c, d] = [token(), token(), token(), token()];
    for (const t of [a, b, c, d]) await start(user, t);
    await app.query("SELECT end_session($1)", [a]);
    await owner.query("UPDATE sign_in_sessions SET last_seen_at = now() - interval '12 hours 1 minute' WHERE token_hash = $1", [b]);
    await owner.query("UPDATE sign_in_sessions SET started_at = now() - interval '7 days 1 minute' WHERE token_hash = $1", [c]);
    expect([await person(a), await person(b), await person(c)]).toEqual([undefined, undefined, undefined]);
    expect(await person(d)).toMatchObject({ id: user, position_name: "RM Store Incharge", is_head: false });
  });

  test("using the app keeps it alive", async () => {
    const { user } = await account();
    const t = token();
    await start(user, t);
    await owner.query("UPDATE sign_in_sessions SET last_seen_at = now() - interval '11 hours' WHERE token_hash = $1", [t]);
    await person(t);
    const { rows: r } = await owner.query("SELECT last_seen_at > now() - interval '1 minute' AS fresh FROM sign_in_sessions WHERE token_hash = $1", [t]);
    expect(r[0].fresh).toBe(true);
  });

  test("stops the moment the person is switched off, and they cannot sign in", async () => {
    const { user, username } = await account();
    const t = token();
    await start(user, t);
    await owner.query("UPDATE app_users SET is_active = false WHERE id = $1", [user]);
    expect(await person(t)).toBeUndefined();
    expect(await begin(username)).toBeUndefined();
  });

  test("changing your password keeps this device and signs out the others", async () => {
    const { user, username } = await account();
    const [here, other] = [token(), token()];
    await start(user, here);
    await start(user, other);
    await call(user, "change_password", "hash-2", here);
    expect(await person(here)).toBeDefined();
    expect(await person(other)).toBeUndefined();
    expect((await begin(username)).password_hash).toBe("hash-2");
  });
});
