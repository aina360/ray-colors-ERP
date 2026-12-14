// Gets a hosted database ready, every time the server starts. Safe to run again and again.
//
// A host such as Render gives one database and one user (DATABASE_URL). From it this makes the
// ERP's own three logins, the same ones a local database has:
//   rc_owner   owns the tables; migrations and seeds only
//   rc_app     what the API signs in as: it can read, and change stock only through the database's functions
//   rc_report  read-only
// Their passwords come from RC_OWNER_PASSWORD, RC_APP_PASSWORD and RC_REPORT_PASSWORD.
// Then it brings the tables up to date, adds the master data once, and, when LOAD_DEMO_DATA is
// "true", the sample people and stock once (everyone's password is DEMO_PASSWORD).
//
// With no DATABASE_URL (this computer), nothing is done: the local database is set up by npm run db:start.
import pg from "pg";
import { loadDemoData } from "./demo-data.mjs";
import { required } from "./env.mjs";
import { migrate } from "./migrate.mjs";
import { seed } from "./seed.mjs";

const LOGINS = { rc_owner: "RC_OWNER_PASSWORD", rc_app: "RC_APP_PASSWORD", rc_report: "RC_REPORT_PASSWORD" };

/** The host's address with another login. A host's private address (no dots) needs no encryption. */
function address(base, user, password) {
  const u = new URL(base);
  if (user) {
    u.username = user;
    u.password = encodeURIComponent(password);
  }
  if (!u.searchParams.has("sslmode") && !u.hostname.includes(".")) u.searchParams.set("sslmode", "disable");
  return u.toString();
}

async function withClient(url, fn) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

export async function prepareDatabase() {
  const hostUrl = process.env.DATABASE_URL;
  if (!hostUrl) {
    required("DATABASE_URL_APP");
    return;
  }
  const passwords = Object.fromEntries(Object.entries(LOGINS).map(([login, key]) => [login, required(key)]));

  await withClient(address(hostUrl), async (db) => {
    for (const [login, password] of Object.entries(passwords)) {
      const exists = (await db.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [login])).rowCount > 0;
      const sql = exists
        ? `ALTER ROLE ${login} WITH LOGIN PASSWORD ${db.escapeLiteral(password)}`
        : `CREATE ROLE ${login} WITH LOGIN PASSWORD ${db.escapeLiteral(password)}`;
      try {
        await db.query(sql);
      } catch (e) {
        if (e.code !== "42501") throw e;
        throw new Error(
          `The database user may not ${exists ? "change" : "create"} the login ${login}. ` +
            "Use a database whose user can create logins (CREATEROLE), or create rc_owner, rc_app and rc_report by hand.",
        );
      }
    }
    // rc_owner makes the tables; the other two only need to see them.
    await db.query("GRANT USAGE, CREATE ON SCHEMA public TO rc_owner");
    await db.query("GRANT USAGE ON SCHEMA public TO rc_app, rc_report");
  });

  const ownerUrl = address(hostUrl, "rc_owner", passwords.rc_owner);
  console.log(migrate(ownerUrl).trim() || "Database tables are up to date");

  const counts = await withClient(ownerUrl, async (db) => (await db.query(
    "SELECT (SELECT count(*) FROM positions)::int AS positions, (SELECT count(*) FROM app_users)::int AS people",
  )).rows[0]);
  if (counts.positions === 0) {
    await seed(ownerUrl);
    console.log("Master data added");
  }
  if (counts.people === 0) {
    if (process.env.LOAD_DEMO_DATA === "true") console.log(await loadDemoData(ownerUrl, required("DEMO_PASSWORD")));
    else console.log("No one can sign in yet. Give Management a sign-in with npm run db:sign-in.");
  }

  process.env.DATABASE_URL_APP = address(hostUrl, "rc_app", passwords.rc_app);
}
