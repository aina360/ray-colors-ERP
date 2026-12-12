// Builds a brand-new raycolors_test database from the migrations and seeds on every run.
// Rows can never be deleted, so a fresh database is the only way to start clean.
import pg from "pg";
// @ts-expect-error plain .mjs scripts, no types
import { required } from "../scripts/env.mjs";
// @ts-expect-error plain .mjs scripts, no types
import { migrate } from "../scripts/migrate.mjs";
// @ts-expect-error plain .mjs scripts, no types
import { seed } from "../scripts/seed.mjs";

const TEST_DB = "raycolors_test";

function pointAtTestDb(url: string): string {
  const u = new URL(url);
  u.pathname = `/${TEST_DB}`;
  return u.toString();
}

export default async function setup() {
  const owner: string = required("DATABASE_URL_OWNER");
  const app: string = required("DATABASE_URL_APP");

  const admin = new pg.Client({ connectionString: owner });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${TEST_DB}`);
  await admin.end();

  process.env.TEST_URL_OWNER = pointAtTestDb(owner);
  process.env.TEST_URL_APP = pointAtTestDb(app);
  migrate(process.env.TEST_URL_OWNER);
  await seed(process.env.TEST_URL_OWNER);
}
