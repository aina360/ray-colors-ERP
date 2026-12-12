import { spawnSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { resolveBinary } from "dbmate";
import { dbDir, required } from "./env.mjs";

export function migrate(url) {
  const r = spawnSync(
    resolveBinary(),
    ["--url", url, "--migrations-dir", path.join(dbDir, "migrations"), "--no-dump-schema", "migrate"],
    { encoding: "utf8" },
  );
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`Migration failed:\n${r.stdout}${r.stderr}`);
  return r.stdout;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(migrate(required("DATABASE_URL_OWNER")) || "Nothing to migrate");
}
