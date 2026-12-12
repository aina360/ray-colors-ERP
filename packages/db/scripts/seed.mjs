import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { dbDir, required } from "./env.mjs";

export async function seed(url) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const dir = path.join(dbDir, "seeds");
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
      await client.query(readFileSync(path.join(dir, file), "utf8"));
    }
  } finally {
    await client.end();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await seed(required("DATABASE_URL_OWNER"));
  console.log("Seeded");
}
