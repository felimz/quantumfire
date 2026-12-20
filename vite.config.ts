/// <reference types="vitest" />
import path from "path";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import {buildIdentityIntegration} from "./scripts/build-identity.mjs";

const identity=buildIdentityIntegration();

export default defineConfig({
  server: {
    port: 3000,
    host: "127.0.0.1",
    watch: {ignored:["**/.workspace/**"]},
  },
  plugins: [identity.plugin(),react()],
  worker: {plugins:()=>[identity.plugin({worker:true})]},
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/recharts") || id.includes("node_modules/d3-")) {
            return "vendor-charts";
          }
        },
      },
    },
  },
});
