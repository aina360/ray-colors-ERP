import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    globalSetup: "tests/global-setup.ts",
    fileParallelism: false, // one shared database; audits sample everything in it
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
