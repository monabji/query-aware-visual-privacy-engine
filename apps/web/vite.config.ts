import { defineConfig } from "vite";
import { sharedConfig } from "../feasibility-harness/vite.shared.js";

// Reuse the pinned, same-origin WASM and worker asset pipeline measured in Phase 1.
export default defineConfig(sharedConfig);
