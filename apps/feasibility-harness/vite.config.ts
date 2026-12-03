import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, mergeConfig, type Plugin } from "vite";
import { sharedConfig } from "./vite.shared.js";

const page = (name: string) => fileURLToPath(new URL(name, import.meta.url));

/**
 * Dev-server-only bridge for the real-photo evaluation (docs/EVALUATION.md).
 * Active only when QAVPE_DATA names the local data folder. It serves the
 * evaluation manifest and images to the eval page and writes the redacted
 * outputs back into `<QAVPE_DATA>/eval-out`, all on this machine. It is
 * not part of any build and never runs in the product.
 */
function evalData(): Plugin {
  const root = process.env.QAVPE_DATA ? resolve(process.env.QAVPE_DATA) : null;
  const inside = (base: string, relative: string): string | null => {
    const file = normalize(join(base, decodeURIComponent(relative)));
    return file.startsWith(base + sep) ? file : null;
  };
  const types: Record<string, string> = { ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg" };
  return {
    name: "qavpe-eval-data",
    apply: "serve",
    configureServer(server) {
      if (!root) return;
      const out = join(root, "eval-out");
      server.middlewares.use((req, res, next) => {
        const match = /^\/__eval\/(manifest|image|out)\/?([^?]*)/.exec(req.url ?? "");
        if (!match) return next();
        const [, kind, rest = ""] = match;
        if (kind === "manifest" || kind === "image") {
          const file = kind === "manifest" ? join(root, "eval-manifest.json") : inside(root, rest);
          if (req.method !== "GET" || !file || !existsSync(file) || !statSync(file).isFile()) {
            res.statusCode = 404;
            return res.end();
          }
          res.setHeader("Content-Type", types[extname(file)] ?? "application/octet-stream");
          res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
          return void createReadStream(file).pipe(res);
        }
        const target = inside(out, rest);
        if (req.method !== "POST" || !target || ![".jpg", ".json"].includes(extname(target))) {
          res.statusCode = 400;
          return res.end();
        }
        const chunks: Buffer[] = [];
        req.on("data", (chunk: Buffer) => chunks.push(chunk));
        req.on("end", () => {
          mkdirSync(dirname(target), { recursive: true });
          writeFileSync(target, Buffer.concat(chunks));
          res.statusCode = 204;
          res.end();
        });
      });
    },
  };
}

export default defineConfig(
  mergeConfig(sharedConfig, {
    plugins: [evalData()],
    build: { rolldownOptions: { input: { harness: page("index.html"), benchmark: page("benchmark.html") } } },
  }),
);
