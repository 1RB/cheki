import { defineConfig } from "vitest/config";
import path from "path";

// Node 25+ ships its own localStorage global, which shadows jsdom's in the UI
// tests (every one using storage then fails on `undefined`). Turn it off where
// the flag exists.
const execArgv = process.allowedNodeEnvironmentFlags.has("--no-experimental-webstorage")
  ? ["--no-experimental-webstorage"]
  : [];

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    execArgv,
    include: ["tests/**/*.test.ts", "tests/**/*.test.tsx"],
    css: false,
    coverage: {
      provider: "v8",
      reporter: ["text", "html"],
      include: ["src/lib/**/*.ts"],
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      // next/font/local is a compiler macro; tests that import layout.tsx get a stub.
      "next/font/local": path.resolve(__dirname, "./tests/mocks/next-font-local.ts"),
    },
  },
});
