// npm run dev: database, API and web app together. Ctrl+C stops the API and web app.
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const db = spawnSync(process.execPath, ["packages/db/scripts/local-cluster.mjs", "start"], { cwd: root, stdio: "inherit" });
if (db.status !== 0) process.exit(1);

const children = [
  spawn(process.execPath, ["--watch", "src/server.ts"], { cwd: path.join(root, "apps/api"), stdio: "inherit" }),
  spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--hostname", "127.0.0.1", "--port", "3000"], {
    cwd: path.join(root, "apps/web"),
    stdio: "inherit",
  }),
];
let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  for (const c of children) c.kill();
  process.exitCode = code;
}
for (const c of children) c.on("exit", (code) => stop(code ?? 1));
process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));
