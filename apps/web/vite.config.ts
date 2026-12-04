import { defineConfig } from "vite";
import { sharedConfig } from "../feasibility-harness/vite.shared.js";

// Reuse the pinned, same-origin WASM and worker asset pipeline measured in Phase 1.
// /api goes to the local answer server (D25), so the page stays same-origin.
const answerServer = process.env.QAVPE_ANSWER_SERVER ?? "http://127.0.0.1:8765";

export default defineConfig({
  ...sharedConfig,
  server: { ...sharedConfig.server, proxy: { "/api": { target: answerServer, changeOrigin: false } } },
});
