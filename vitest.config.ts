import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "path";
import {buildIdentityIntegration} from "./scripts/build-identity.mjs";

const identity=buildIdentityIntegration({context:"test"});

export default defineConfig({
  plugins: [identity.plugin(),react()],
  test: {
    globals: true,
    environment: "node",
    include: ["src/**/*.test.ts"],
    exclude: ["**/node_modules/**", "**/dist/**", "**/tests/**", "**/.workspace/**"],
    // Resource/CPU benchmarks share this suite. Serial files avoid competing
    // large simulation buffers and make their timing evidence reproducible.
    fileParallelism: false,
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
