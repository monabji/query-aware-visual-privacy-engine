import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

// PaddleOCR.js 0.4.2 reports unread detections only as a count. Preserve
// their polygons so the app can mask them instead of discarding their pixels.
const file = join(import.meta.dirname, "..", "node_modules", "@paddleocr", "paddleocr-js", "dist", "index.mjs");
let source;
try {
  source = await readFile(file, "utf8");
} catch (error) {
  if (error.code === "ENOENT") process.exit(0);
  throw error;
}
const edits = [
  ["const items = [];\n            for (let boxIdx = 0; boxIdx < recResults.length; boxIdx += 1) {", "const items = [];\n            const unreadBoxes = [];\n            for (let boxIdx = 0; boxIdx < detBoxes.length; boxIdx += 1) {"],
  ["if (rec.text && rec.score >= resolved.pipeline.scoreThresh) {\n                items.push({", "if (rec?.text && rec.score >= resolved.pipeline.scoreThresh) {\n                items.push({"],
  ["score: rec.score\n                });\n              }\n            }\n            perImageItems.push(items);", "score: rec.score\n                });\n              } else {\n                unreadBoxes.push(detBoxes[boxIdx].poly);\n              }\n            }\n            perImageItems.push({ items, unreadBoxes });"],
  ["const items = perImageItems[i] ?? [];\n          partials.push({", "const { items, unreadBoxes } = perImageItems[i] ?? { items: [], unreadBoxes: [] };\n          partials.push({"],
  ["items,\n            detectedBoxes: detBoxes.length,", "items,\n            unreadBoxes,\n            detectedBoxes: detBoxes.length,"],
  ["items: p.items,\n        metrics: {", "items: p.items,\n        unreadBoxes: p.unreadBoxes,\n        metrics: {"],
];
let changed = false;
for (const [before, after] of edits) {
  if (source.includes(after)) continue;
  if (!source.includes(before)) throw new Error("PaddleOCR.js 0.4.2 layout changed; review patch before using handwriting OCR");
  source = source.replace(before, after);
  changed = true;
}
if (changed) await writeFile(file, source);
