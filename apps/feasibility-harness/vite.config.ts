import { fileURLToPath } from "node:url";
import { defineConfig, mergeConfig } from "vite";
import { sharedConfig } from "./vite.shared.js";

const page = (name: string) => fileURLToPath(new URL(name, import.meta.url));

export default defineConfig(
  mergeConfig(sharedConfig, {
    build: { rolldownOptions: { input: { harness: page("index.html"), benchmark: page("benchmark.html") } } },
  }),
);
