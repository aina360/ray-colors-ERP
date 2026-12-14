import { existsSync } from "node:fs";
import path from "node:path";
import { createApp } from "./app.ts";

const envFile = path.resolve(import.meta.dirname, "../../../.env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const HOST = "127.0.0.1";
const PORT = Number(process.env.API_PORT ?? 4000);

const server = createApp().listen(PORT, HOST, (e?: Error) => {
  if (e) throw e;
  console.log(`API on http://${HOST}:${PORT}`);
});
// The web app's proxy keeps connections open between requests. Node closes an idle one after 5 seconds,
// and a request sent on it at that moment failed with "The server did not answer". Keep them longer
// than the proxy does, so the proxy is always the side that closes.
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;
