// npm start: the whole ERP on one port, for a server such as Render.
// It prepares the database first, then serves the screens and /api from the same address.
// Build the screens once before this with npm run build.
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
// The API decides how to set its sign-in cookie when it is loaded, so this comes first.
process.env.NODE_ENV = "production";

const { prepareDatabase } = await import("../packages/db/scripts/deploy.mjs");
await prepareDatabase();

const { createApp } = await import("../apps/api/src/app.ts");
const api = createApp();

const nextModule = createRequire(path.join(root, "apps/web/package.json"))("next");
const next = nextModule.default ?? nextModule;
const web = next({ dev: false, dir: path.join(root, "apps/web") });
await web.prepare();
const page = web.getRequestHandler();

const server = http.createServer((req, res) => {
  const url = req.url ?? "/";
  if (url === "/api" || url.startsWith("/api/") || url.startsWith("/api?")) api(req, res);
  else page(req, res);
});
const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? "0.0.0.0";
server.listen(port, host, () => console.log(`Ray Colors ERP on http://${host}:${port}`));
// Hosts put a proxy in front that keeps connections open; let the proxy be the side that closes them.
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;

const stop = () => server.close(() => process.exit(0));
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
