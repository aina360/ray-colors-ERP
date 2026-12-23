// The API as an Express app. server.ts runs it on its own port for development;
// scripts/start.mjs serves it beside the web app on one port in production.
import express, { type NextFunction, type Request, type Response } from "express";
import pg from "pg";
import { z } from "zod";
import { auth } from "./auth.ts";
import { id } from "./module.ts";
import { modules } from "./modules/index.ts";

// These open in the browser. Every other file is only ever saved, so that nothing inside it can run here.
const SHOWN: Record<string, string> = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" };

export function createApp() {
  const connectionString = process.env.DATABASE_URL_APP;
  if (!connectionString) throw new Error("DATABASE_URL_APP is not set. Copy .env.example to .env first.");
  const pool = new pg.Pool({ connectionString, max: 10 });
  pool.on("error", (e) => console.error("Database connection lost:", e.message));

  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "2mb" }));
  app.use((_req, res, next) => {
    res.set("cache-control", "no-store");
    next();
  });

  app.get("/api/health", async (_req, res) => {
    const { rows } = await pool.query("SELECT count(*)::int AS mismatches FROM stock_mismatches");
    res.json({ ok: rows[0].mismatches === 0, mismatches: rows[0].mismatches });
  });

  const { router, signedIn, passwordIsOwn, asPerson } = auth(pool);
  app.use("/api/auth", router);
  // Everything below needs a signed-in person who has chosen their own password.
  app.use("/api", signedIn, passwordIsOwn);

  const own = <T>(o: Record<string, T> | undefined, key: string): T | undefined => (o && Object.hasOwn(o, key) ? o[key] : undefined);

  app.get("/api/:module/:list", async (req, res, next) => {
    const list = own(modules.get(req.params.module)?.lists, req.params.list);
    if (!list) return next();
    if (typeof list === "string") return void res.json((await pool.query(list)).rows);
    const values = (list.params ?? []).map((p) => z.string(`${p} is missing`).trim().min(1).max(100).parse(req.query[p]));
    res.json(list.personal ? await asPerson(req.person, list.sql, values) : (await pool.query(list.sql, values)).rows);
  });

  app.post("/api/:module/:action", async (req, res, next) => {
    const action = own(modules.get(req.params.module)?.actions, req.params.action);
    if (!action) return next();
    const args = action.args(action.input.parse(req.body));
    const rows = await asPerson(req.person, action.sql, args);
    res.json({ result: rows[0]?.result ?? null });
  });

  // A file comes in parts of up to 2 MB, so that it passes any proxy in front of this.
  app.put("/api/:module/:file", express.raw({ type: "application/octet-stream", limit: "2mb" }), async (req, res, next) => {
    const file = own(modules.get(req.params.module)?.files, req.params.file);
    if (!file) return next();
    const at = z.object({ id, part: z.string().regex(/^\d{1,4}$/) }).parse(req.query);
    if (!Buffer.isBuffer(req.body)) return void res.status(400).json({ code: "INPUT", message: "The file did not arrive. Add it again" });
    const rows = await asPerson(req.person, file.add, [at.id, at.part, req.body]);
    res.json({ result: rows[0]?.result ?? null });
  });
  app.get("/api/:module/:file", async (req, res, next) => {
    const file = own(modules.get(req.params.module)?.files, req.params.file);
    if (!file) return next();
    const [found] = await asPerson(req.person, file.read, [id.parse(req.query.id)]);
    if (!found?.bytes) return void res.status(404).json({ code: "NOT_FOUND", message: "This document is not here any more" });
    const type = SHOWN[String(found.file_name).split(".").pop()!.toLowerCase()];
    res.set({
      "content-type": type ?? "application/octet-stream", "x-content-type-options": "nosniff",
      "content-disposition": `${type ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(found.file_name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`,
    });
    res.end(found.bytes);
  });

  app.use((_req, res) => void res.status(404).json({ code: "NOT_FOUND", message: "No such page" }));

  // The database's own refusals (RC0xx) are written for people and are shown as they are.
  const statusFor: Record<string, number> = { RC004: 403, RC007: 403, RC008: 400 };
  app.use((e: any, _req: Request, res: Response, _next: NextFunction) => {
    if (e instanceof z.ZodError) {
      const first = e.issues[0];
      const row = first?.path.find((p) => typeof p === "number");
      const message = first?.message ?? "Check the form";
      const field = String(first?.path.at(-1) ?? "");
      return void res.status(400).json({ code: "INPUT", field, message: row === undefined ? message : `Row ${row + 1}, ${field.replaceAll("_", " ")}: ${message}` });
    }
    if (typeof e?.code === "string" && /^RC0\d\d$/.test(e.code)) {
      return void res.status(statusFor[e.code] ?? 409).json({ code: e.code, message: e.message });
    }
    if (e?.code === "23505") return void res.status(409).json({ code: "TAKEN", message: "That code is already in use" });
    if (typeof e?.status === "number" && e.status < 500) return void res.status(e.status).json({ code: "INPUT", message: "That request could not be read" });
    console.error(e);
    res.status(500).json({ code: "SERVER", message: "Something went wrong. Nothing was saved." });
  });

  async function daily() {
    for (const m of modules.values()) {
      for (const sql of m.daily ?? []) await pool.query(sql).catch((e) => console.error(`Daily job of ${m.code} failed:`, e.message));
    }
  }
  void daily();
  setInterval(daily, 24 * 60 * 60 * 1000).unref();

  return app;
}
