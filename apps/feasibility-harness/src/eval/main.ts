import "../styles.css";
import {
  groundTextField,
  maskedAreaFraction,
  mergePlans,
  minimizeToEvidence,
  parseQueryIntent,
  planMasks,
  polygonCoverage,
  sensitiveTextRegions,
  type MaskPlan,
  type Polygon,
  type Region,
} from "@qavpe/core";
import { MediaPipeFaceAdapter } from "../adapters/face-mediapipe.js";
import { BertNerAdapter } from "../adapters/ner-transformers.js";
import { PaddleOcrAdapter } from "../adapters/ocr-paddle.js";
import { StageError, timed } from "../adapters/types.js";
import { describeEnvironment } from "../measure/environment.js";
import { installEgressGuard } from "../measure/network-audit.js";
import { renderMasked, type MaskFill } from "../pipeline/clean-artifact.js";
import { decodeImageFile } from "../pipeline/image-input.js";

declare const __HARNESS_REVISION__: string;

// Keep a direct handle for writes to this dev server's eval bridge only.
const localFetch = window.fetch.bind(window);
installEgressGuard();

const EVAL_REPORT_VERSION = "real-photo-eval@1";
const FACE_MARGIN = { pixels: 4, fractionOfShortSide: 0.25 };

type ManifestItem = {
  id: string;
  file: string;
  set: "private" | "nonprivate" | "receipt";
  question: string;
  regions: { cls: string; polygon: [number, number][] }[];
};

/** Content-free per-image record: ids, classes, numbers. */
type ItemRecord = {
  id: string;
  set: ManifestItem["set"];
  status: "ok" | "failed";
  reasonCode?: string;
  width?: number;
  height?: number;
  intent?: string;
  evidenceFound?: boolean;
  masks?: number;
  maskedArea?: number;
  minimizedArea?: number;
  categories?: string[];
  /** Coverage of each annotated private region by the private-only masks. */
  regions?: { cls: string; coverage: number; minimizedCoverage: number | null }[];
  ms?: { ocr: number; ner: number; faces: number; total: number };
};

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`missing #${id}`);
  return found as T;
}
const ui = {
  load: element<HTMLButtonElement>("load"),
  run: element<HTMLButtonElement>("run"),
  cancel: element<HTMLButtonElement>("cancel"),
  start: element<HTMLInputElement>("start"),
  count: element<HTMLInputElement>("count"),
  status: element<HTMLParagraphElement>("status"),
  log: element<HTMLPreElement>("log"),
};
const log = (line: string) => {
  ui.log.textContent = `${new Date().toLocaleTimeString()}  ${line}\n${ui.log.textContent ?? ""}`.slice(0, 20000);
};

const models = { ocr: new PaddleOcrAdapter("/vendor/paddle-models/"), ner: new BertNerAdapter(), faces: new MediaPipeFaceAdapter() };
let abort: AbortController | null = null;

async function save(path: string, body: Blob | string): Promise<void> {
  if (!/^[\w./-]+$/.test(path) || path.includes("..")) throw new Error("bad output path");
  const response = await localFetch(`/__eval/out/${path}`, { method: "POST", body });
  if (!response.ok) throw new Error(`save failed: ${response.status}`);
}

/** Evaluation copies are JPEG (q 0.92) for every variant alike, to save disk. */
async function saveJpeg(path: string, canvas: HTMLCanvasElement): Promise<void> {
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("encode"))), "image/jpeg", 0.92));
  await save(path, blob);
}

async function saveVariant(path: string, source: HTMLCanvasElement, plan: MaskPlan, fill: MaskFill): Promise<void> {
  const masked = renderMasked(source, plan, fill);
  try {
    await saveJpeg(path, masked);
  } finally {
    masked.width = masked.height = 0;
  }
}

async function evaluate(item: ManifestItem): Promise<ItemRecord> {
  const started = performance.now();
  const response = await localFetch(`/__eval/image/${item.file}`);
  if (!response.ok) throw new StageError("decode", "MISSING_IMAGE");
  const decoded = await decodeImageFile(await response.blob());
  const source = decoded.canvas;
  try {
    const size = { width: source.width, height: source.height };
    const ocr = await timed(() => models.ocr.run(source));
    const unread = models.ocr.unreadRegions;
    const patterns = sensitiveTextRegions(ocr.value);
    const ner = await timed(() => models.ner.run(ocr.value));
    const faces = await timed(() => models.faces.run(source));
    const text: Region[] = [...patterns, ...ner.value, ...unread];
    const plan = mergePlans(planMasks(text, size), planMasks(faces.value, size, FACE_MARGIN));

    const intent = item.question ? parseQueryIntent(item.question) : null;
    const evidence = intent?.task === "read_text_field" ? groundTextField(ocr.value, intent.target) : [];
    const minimized = evidence.length > 0 ? mergePlans(plan, minimizeToEvidence(ocr.value, evidence, size).plan) : null;

    const scale = decoded.scale;
    const regions = item.regions.map((region) => {
      const polygon: Polygon = region.polygon.map(([x, y]) => ({ x: x * scale, y: y * scale }));
      return {
        cls: region.cls,
        coverage: polygon.length >= 3 ? polygonCoverage(polygon, plan.shapes, 24) : 0,
        minimizedCoverage: minimized && polygon.length >= 3 ? polygonCoverage(polygon, minimized.shapes, 24) : null,
      };
    });

    await saveJpeg(`original/${item.id}.jpg`, source);
    await saveVariant(`black/${item.id}.jpg`, source, plan, "opaque");
    await saveVariant(`smooth/${item.id}.jpg`, source, plan, "smooth");
    if (minimized) await saveVariant(`minimized/${item.id}.jpg`, source, minimized, "opaque");

    return {
      id: item.id,
      set: item.set,
      status: "ok",
      width: size.width,
      height: size.height,
      intent: intent ? (intent.task === "read_text_field" ? intent.target : intent.reasonCode) : "NO_QUESTION",
      evidenceFound: evidence.length > 0,
      masks: plan.shapes.length,
      maskedArea: maskedAreaFraction(plan),
      ...(minimized ? { minimizedArea: maskedAreaFraction(minimized) } : {}),
      categories: [...new Set([...text, ...faces.value].map((r) => r.category))].sort(),
      regions,
      ms: { ocr: ocr.ms, ner: ner.ms, faces: faces.ms, total: performance.now() - started },
    };
  } finally {
    source.width = source.height = 0;
  }
}

ui.load.addEventListener("click", async () => {
  ui.load.disabled = true;
  for (const [name, adapter] of Object.entries(models)) {
    ui.status.textContent = `Loading ${name}…`;
    await adapter.load("wasm");
  }
  ui.status.textContent = "Models loaded.";
  ui.run.disabled = false;
});

ui.cancel.addEventListener("click", () => abort?.abort());

ui.run.addEventListener("click", async () => {
  ui.run.disabled = true;
  ui.cancel.disabled = false;
  abort = new AbortController();
  const manifest = (await (await localFetch("/__eval/manifest")).json()) as { version: string; items: ManifestItem[] };
  const start = Number(ui.start.value) || 0;
  const items = manifest.items.slice(start, start + (Number(ui.count.value) || manifest.items.length));
  const records: ItemRecord[] = [];
  for (const [index, item] of items.entries()) {
    if (abort.signal.aborted) break;
    ui.status.textContent = `Image ${index + 1} of ${items.length}`;
    try {
      records.push(await evaluate(item));
    } catch (error) {
      const reasonCode = error instanceof StageError ? error.reasonCode : error instanceof Error ? error.name : "UNKNOWN";
      records.push({ id: item.id, set: item.set, status: "failed", reasonCode });
      log(`${item.id}: failed (${reasonCode})`);
    }
    if ((index + 1) % 10 === 0) log(`${index + 1}/${items.length} done`);
  }
  const report = {
    reportVersion: EVAL_REPORT_VERSION,
    generatedAt: new Date().toISOString(),
    harnessRevision: __HARNESS_REVISION__,
    dataset: manifest.version,
    range: { start, count: items.length, completed: records.length },
    environment: await describeEnvironment(),
    adapters: Object.values(models).map((m) => m.info.id),
    records,
  };
  await save(`reports/redaction-${start}-${start + records.length}.json`, JSON.stringify(report));
  (window as unknown as { __evalReport: unknown }).__evalReport = report;
  ui.status.textContent = `Finished ${records.length} images.`;
  ui.run.disabled = false;
  ui.cancel.disabled = true;
});
