// Every browser suite, side by side: npm run test:browser (after npm run build)
// Only some of them: node tests/e2e/all.mjs entries lab
// Each lane has a database and an app of its own, raycolors_try_N on port 3100 + N, so the data you work with
// in raycolors is left alone. Run one suite by itself, such as npm run test:lab, and it does use raycolors.
import { spawn } from "node:child_process";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../..");
process.loadEnvFile(path.join(root, ".env"));
const named = process.argv.slice(2);
const suites = named.length ? named : ["test-plan", "day-at-ray", "entries", "lab", "hr"]; // the longest first
const lanes = Number(process.env.E2E_LANES ?? 2); // three need about 3 GB of free memory
const failed = [];

function run(file, env, onLine) {
  const child = spawn(process.execPath, [path.join(root, file)], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
  for (const out of [child.stdout, child.stderr]) out.on("data", (d) => onLine(String(d)));
  return child;
}
const ended = (child) => new Promise((done) => child.on("close", done));

async function lane(n) {
  const at = (url) => { const u = new URL(url); u.pathname = `/raycolors_try_${n}`; return u.toString(); };
  const base = `http://127.0.0.1:${3100 + n}`;
  const env = { ...process.env, DATABASE_URL_OWNER: at(process.env.DATABASE_URL_OWNER), DATABASE_URL_APP: at(process.env.DATABASE_URL_APP), HOST: "127.0.0.1", PORT: String(3100 + n), E2E_URL: base };
  let said = "";
  const keep = (t) => { said += t; };
  if (await ended(run("packages/db/scripts/demo.mjs", env, keep))) throw new Error(`Lane ${n} has no database: ${said}`);
  const app = run("scripts/start.mjs", env, keep);
  try {
    for (let i = 0; !(await fetch(`${base}/sign-in`).then((r) => r.ok, () => false)); i++) {
      if (i === 120 || app.exitCode !== null) throw new Error(`Lane ${n}'s app did not start: ${said}`);
      await new Promise((r) => setTimeout(r, 500));
    }
    for (let suite; (suite = suites.shift()); ) {
      const started = Date.now();
      let out = "";
      const code = await ended(run(`tests/e2e/${suite}.mjs`, env, (t) => { out += t; }));
      if (code) failed.push(suite);
      console.log(`\n===== ${suite}: ${code ? "FAILED" : "passed"} in ${Math.round((Date.now() - started) / 1000)} s\n${code ? out : out.trim().split("\n").slice(-2).join("\n")}`);
    }
  } finally { app.kill(); }
}

const ends = await Promise.allSettled(Array.from({ length: lanes }, (_, i) => lane(i + 1)));
for (const e of ends) if (e.status === "rejected") { failed.push("a lane"); console.error(e.reason.message); }
if (suites.length) failed.push(...suites);
console.log(failed.length ? `\nFailed: ${failed.join(", ")}` : "\nEvery browser suite passed.");
process.exit(failed.length ? 1 : 0);
