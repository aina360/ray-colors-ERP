import path from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";

export const dbDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const rootDir = path.resolve(dbDir, "../..");

const envFile = path.join(rootDir, ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

export function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. Copy .env.example to .env first.`);
  return value;
}
