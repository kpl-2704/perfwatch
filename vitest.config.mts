import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./", import.meta.url)),
      "server-only": fileURLToPath(new URL("./tests/stubs/server-only.ts", import.meta.url)),
    },
  },
  test: {
    include: ["tests/unit/**/*.test.ts"],
    environment: "node",
    coverage: {
      provider: "v8",
      include: ["lib/**/*.ts"],
      exclude: ["lib/supabase/**", "lib/**/*.types.ts"],
      // PRD §7.3: detection must have 100% branch coverage.
      thresholds: {
        "lib/detect/**": { branches: 100, functions: 100, lines: 100, statements: 100 },
      },
    },
  },
});
