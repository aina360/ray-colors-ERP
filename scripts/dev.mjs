// npm run dev: database, API and web app together. Ctrl+C stops the API and web app.
// The web app uses port 3000; if something else holds it, start with WEB_PORT=3100 (or --port 3100).
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";

const portArg = process.argv.indexOf("--port");
const webPort = String(portArg > 0 ? process.argv[portArg + 1] : process.env.WEB_PORT ?? 3000);
const root = path.resolve(import.meta.dirname, "..");
const db = spawnSync(process.execPath, ["packages/db/scripts/local-cluster.mjs", "start"], { cwd: root, stdio: "inherit" });
if (db.status !== 0) process.exit(1);

const children = [
  // Watch only the API's own code. Plain --watch also watches node_modules, where Windows reports changes that are
  // not edits; the API then restarted on its own and sign-ins at that moment failed.
  spawn(process.execPath, ["--watch-path=src", "src/server.ts"], { cwd: path.join(root, "apps/api"), stdio: "inherit" }),
  spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--hostname", "127.0.0.1", "--port", webPort], {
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
