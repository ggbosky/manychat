import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Tests run inside the real Workers runtime (Miniflare) with a local D1 database.
// Secrets below are test-only dummies; nothing reaches Meta (fetch is mocked in tests).
export default defineConfig(async () => {
  const migrations = await readD1Migrations("./migrations");
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            IG_APP_ID: "test-app-id",
            IG_APP_SECRET: "test-ig-secret",
            META_APP_SECRET: "test-meta-secret",
            WEBHOOK_VERIFY_TOKEN: "test-verify-token",
            ENCRYPTION_KEY: "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
            APP_URL: "https://flowdesk.test",
            PBKDF2_ITERATIONS: "10000",
            ALLOW_SIGNUP: "true",
          },
        },
      }),
    ],
    test: {
      include: ["test/**/*.test.ts"],
      setupFiles: ["./test/setup.ts"],
    },
  };
});
