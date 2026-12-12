// Gives one person a temporary password from the command line:
//   npm run db:sign-in -- <username> "<name of the person>"
// For the very first sign-in of a new database, and for when nobody in Management can get in.
// Everyone else is given theirs in Setup, People.
import pg from "pg";
import { hashPassword, temporaryPassword } from "../../../apps/api/src/password.ts";
import { required } from "./env.mjs";

const [username, name] = process.argv.slice(2);
if (!username || !name) {
  console.error('Usage: npm run db:sign-in -- <username> "<name of the person>"');
  process.exit(1);
}
const db = new pg.Client({ connectionString: required("DATABASE_URL_OWNER") });
await db.connect();
try {
  await db.query("BEGIN");
  let { rows } = await db.query("SELECT id FROM app_users WHERE lower(name) = lower($1) AND is_active", [name]);
  if (rows.length > 1) throw new Error(`There are ${rows.length} people called ${name}`);
  if (rows.length === 0) {
    const { rows: [m] } = await db.query("SELECT count(*)::int AS n FROM app_users u JOIN positions p ON p.id = u.position_id WHERE p.is_management AND u.is_active");
    if (m.n > 0) throw new Error(`Nobody is called ${name}. Management adds people in Setup`);
    ({ rows } = await db.query("INSERT INTO app_users (name, position_id) SELECT $1, id FROM positions WHERE position_code = 'MANAGEMENT' RETURNING id", [name]));
    console.log(`${name} added as Management`);
  }
  const password = temporaryPassword();
  await db.query("SELECT give_sign_in($1, $2, $3)", [rows[0].id, username, await hashPassword(password)]);
  await db.query("COMMIT");
  console.log(`Username: ${username.toLowerCase()}\nTemporary password: ${password}\nIt must be changed at the first sign-in.`);
} catch (e) {
  await db.query("ROLLBACK");
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await db.end();
}
