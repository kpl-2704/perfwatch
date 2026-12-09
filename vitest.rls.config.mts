import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Integration tests against a real Supabase project (.env.local): RLS and the
// detection pipeline. Kept out of `pnpm test` so unit tests never touch the
// network (PRD §14 rule 4). PageSpeed is always replaced by fixtures.
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./", import.meta.url)),
      "server-only": fileURLToPath(new URL("./tests/stubs/server-only.ts", import.meta.url)),
    },
  },
  test: {
    include: ["tests/rls/**/*.test.ts", "tests/integration/**/*.test.ts"],
    environment: "node",
    testTimeout: 30_000,
    fileParallelism: false,
  },
});
