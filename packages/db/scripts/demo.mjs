// Rebuilds the local development database from nothing, with made-up sample data.
// Rows can never be deleted, so starting over means a new database. For that reason this
// only ever runs against the project's own local server. raycolors_try_N are for tests/e2e/all.mjs.
import pg from "pg";
import { loadDemoData } from "./demo-data.mjs";
import { required } from "./env.mjs";
import { migrate } from "./migrate.mjs";
import { seed } from "./seed.mjs";

const url = new URL(required("DATABASE_URL_OWNER"));
const name = url.pathname.slice(1);
if (url.hostname !== "127.0.0.1" || url.port !== "5433" || !/^raycolors(_try_\d)?$/.test(name)) {
  console.error("Refused: sample data goes only into raycolors on 127.0.0.1:5433.");
  process.exit(1);
}

const adminUrl = new URL(url);
adminUrl.pathname = "/postgres";
const admin = new pg.Client({ connectionString: adminUrl.toString() });
await admin.connect();
// A running app holds connections that rc_owner may not close; the app lets go of them after
// 10 idle seconds, so wait for that.
for (let tries = 1; ; tries++) {
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    break;
  } catch (e) {
    if (e.code !== "55006" || tries === 30) throw e;
    if (tries === 1) console.log("Waiting for the running app to let go of the database...");
    await new Promise((r) => setTimeout(r, 1000));
  }
}
await admin.query(`CREATE DATABASE ${name}`);
await admin.end();
migrate(url.toString());
await seed(url.toString());

console.log(`${await loadDemoData(url.toString(), required("DEMO_PASSWORD"))} with DEMO_PASSWORD from .env`);
