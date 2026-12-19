import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["tests/**/*.test.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary"],
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@convex": path.resolve(__dirname, "./convex"),
      "@candlepulse/core/client": path.resolve(__dirname, "./packages/core/src/client.ts"),
      "@candlepulse/core": path.resolve(__dirname, "./packages/core/src/index.ts"),
    },
  },
});
