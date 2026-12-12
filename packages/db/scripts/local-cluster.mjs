// A private PostgreSQL for this project, in .pgdata on port 5433.
// It uses the PostgreSQL programs already installed on the machine but does not
// touch any server that is already running.
import { spawnSync } from "node:child_process";
import { existsSync, writeFileSync, rmSync } from "node:fs";
import path from "node:path";
import { dbDir, rootDir } from "./env.mjs";

const PORT = "5433";
const DATA = path.join(rootDir, ".pgdata");
const DEV = { super: "postgres_dev", owner: "rc_owner_dev", app: "rc_app_dev", report: "rc_report_dev" };

function findBin() {
  if (process.env.PG_BIN) return process.env.PG_BIN;
  for (const v of ["18", "17", "16"]) {
    for (const dir of [`C:/Program Files/PostgreSQL/${v}/bin`, `/usr/lib/postgresql/${v}/bin`]) {
      if (existsSync(dir)) return dir;
    }
  }
  throw new Error("PostgreSQL 16+ programs not found. Set PG_BIN to their folder.");
}
const bin = findBin();

function run(program, args, { quiet = false, env = {} } = {}) {
  const r = spawnSync(path.join(bin, program), args, {
    stdio: quiet ? "ignore" : "inherit",
    env: { ...process.env, ...env },
  });
  if (r.error) throw r.error;
  return r.status;
}
function must(program, args, options) {
  if (run(program, args, options) !== 0) {
    console.error(`${program} failed`);
    process.exit(1);
  }
}
const running = () => run("pg_ctl", ["status", "-D", DATA], { quiet: true }) === 0;

const command = process.argv[2];
if (command === "start") {
  const fresh = !existsSync(DATA);
  if (fresh) {
    const pw = path.join(rootDir, ".pgpw.tmp");
    writeFileSync(pw, DEV.super);
    try {
      must(
        "initdb",
        ["-D", DATA, "-U", "postgres", "-E", "UTF8", "--locale=C", "-A", "scram-sha-256", `--pwfile=${pw}`],
        { quiet: true },
      );
    } finally {
      rmSync(pw, { force: true });
    }
  }
  if (!running()) {
    // stdio must be ignored: on Windows the server would otherwise hold our pipes open.
    must(
      "pg_ctl",
      ["start", "-w", "-D", DATA, "-l", path.join(DATA, "server.log"), "-o", `-p ${PORT} -c listen_addresses=127.0.0.1`],
      { quiet: true },
    );
  }
  if (fresh) {
    must(
      "psql",
      [
        "-q", "-v", "ON_ERROR_STOP=1", "-h", "127.0.0.1", "-p", PORT, "-U", "postgres", "-d", "postgres",
        "-v", `owner_pw=${DEV.owner}`, "-v", `app_pw=${DEV.app}`, "-v", `report_pw=${DEV.report}`,
        "-f", path.join(dbDir, "bootstrap/roles.sql"),
      ],
      { env: { PGPASSWORD: DEV.super } },
    );
  }
  console.log(`PostgreSQL is running on 127.0.0.1:${PORT}`);
} else if (command === "stop") {
  if (running()) must("pg_ctl", ["stop", "-w", "-m", "fast", "-D", DATA], { quiet: true });
  console.log("PostgreSQL stopped");
} else {
  console.error("Usage: local-cluster.mjs start|stop");
  process.exit(1);
}
