import "./styles.css";
import { groundTextField, maskedAreaFraction, parseQueryIntent, planMasks, reviewQuestion, sensitiveTextRegions, type Region } from "@qavpe/core";
import { TesseractOcrAdapter } from "../../feasibility-harness/src/adapters/ocr-tesseract.js";
import { BertNerAdapter } from "../../feasibility-harness/src/adapters/ner-transformers.js";
import { MediaPipeFaceAdapter } from "../../feasibility-harness/src/adapters/face-mediapipe.js";
import { installEgressGuard } from "../../feasibility-harness/src/measure/network-audit.js";
import { decodeImageFile, InputError } from "../../feasibility-harness/src/pipeline/image-input.js";
import { checkArtifact, encodePng, renderMasked } from "../../feasibility-harness/src/pipeline/clean-artifact.js";

// Model assets are the only permitted network traffic. No request endpoint is
// present in this app, and the guard blocks undeclared destinations as well.
installEgressGuard();

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`Missing control: ${id}`);
  return found as T;
}

const ui = {
  load: element<HTMLButtonElement>("load"),
  modelStatus: element<HTMLParagraphElement>("model-status"),
  file: element<HTMLInputElement>("file"),
  question: element<HTMLTextAreaElement>("question"),
  analyze: element<HTMLButtonElement>("analyze"),
  cancel: element<HTMLButtonElement>("cancel"),
  status: element<HTMLParagraphElement>("status"),
  previewSection: element<HTMLElement>("preview-section"),
  preview: element<HTMLImageElement>("preview"),
  previewLink: element<HTMLAnchorElement>("preview-link"),
  summary: element<HTMLParagraphElement>("summary"),
};

type Models = { ocr: TesseractOcrAdapter; ner: BertNerAdapter; faces: MediaPipeFaceAdapter };
let models: Models | null = null;
let generation = 0;
let busy = false;
let previewUrl: string | null = null;

function clearPreview(): void {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
  ui.preview.removeAttribute("src");
  ui.previewLink.removeAttribute("href");
  ui.previewSection.hidden = true;
  ui.summary.textContent = "";
}

function refreshControls(): void {
  ui.load.disabled = busy || models !== null;
  ui.analyze.disabled = busy || models === null || !ui.file.files?.length || !ui.question.value.trim();
}

function invalidate(message: string): void {
  if (models) generation += 1;
  clearPreview();
  ui.status.textContent = message;
  refreshControls();
}

async function disposeModels(value: Models): Promise<void> {
  await Promise.allSettled([value.ocr.dispose(), value.ner.dispose(), value.faces.dispose()]);
}

ui.file.addEventListener("change", () => invalidate("Image changed. Prepare a new masked artifact."));
ui.question.addEventListener("input", () => invalidate("Question changed. Prepare a new masked artifact."));

ui.cancel.addEventListener("click", () => {
  generation += 1;
  busy = false;
  const old = models;
  models = null;
  ui.file.value = "";
  ui.question.value = "";
  clearPreview();
  ui.modelStatus.textContent = "Models are not loaded.";
  ui.status.textContent = "Session cleared. Any running analysis result will be discarded.";
  if (old) void disposeModels(old);
  refreshControls();
});

ui.load.addEventListener("click", async () => {
  const current = ++generation;
  busy = true;
  refreshControls();
  const loading: Models = { ocr: new TesseractOcrAdapter(), ner: new BertNerAdapter(), faces: new MediaPipeFaceAdapter() };
  try {
    ui.modelStatus.textContent = "Loading local OCR…";
    await loading.ocr.load("wasm");
    if (current !== generation) return;
    ui.modelStatus.textContent = "Loading local sensitive-text model…";
    await loading.ner.load("wasm");
    if (current !== generation) return;
    ui.modelStatus.textContent = "Loading local face detector…";
    await loading.faces.load("wasm");
    if (current !== generation) return;
    models = loading;
    ui.modelStatus.textContent = "Local models loaded. Face detection is provisional and has not been evaluated on consented face photos.";
    ui.status.textContent = "Choose a PNG or JPEG and enter a supported printed-field question.";
  } catch {
    if (current === generation) {
      ui.modelStatus.textContent = "A required local model could not load. Check browser support or connectivity and try again.";
      ui.status.textContent = "Processing is blocked.";
    }
  } finally {
    if (models !== loading) await disposeModels(loading);
    if (current === generation) busy = false;
    refreshControls();
  }
});

ui.analyze.addEventListener("click", async () => {
  const active = models;
  const file = ui.file.files?.[0];
  const question = ui.question.value.trim();
  if (!active || !file || !question || busy) return;
  const current = ++generation;
  const isStale = () => current !== generation || active !== models;
  clearPreview();
  busy = true;
  refreshControls();
  let source: HTMLCanvasElement | null = null;
  try {
    const intent = parseQueryIntent(question);
    if (intent.task === "unsupported") throw new Error("QUESTION_UNSUPPORTED");
    const questionFindings = reviewQuestion(question);
    if (questionFindings.categories.length > 0) throw new Error("QUESTION_SENSITIVE");
    ui.status.textContent = "Decoding image locally…";
    const decoded = await decodeImageFile(file);
    source = decoded.canvas;
    if (isStale()) return;
    ui.status.textContent = "Reading printed text locally…";
    const ocr = await active.ocr.run(source);
    if (isStale()) return;
    ui.status.textContent = "Detecting sensitive text locally…";
    const patterns = sensitiveTextRegions(ocr);
    const entities = await active.ner.run(ocr);
    if (isStale()) return;
    ui.status.textContent = "Detecting faces locally…";
    const faces = await active.faces.run(source);
    if (isStale()) return;
    const relevant = groundTextField(ocr, intent.target);
    if (relevant.length === 0) throw new Error("EVIDENCE_NOT_FOUND");
    const sensitive: Region[] = [...patterns, ...entities, ...faces];
    const size = { width: source.width, height: source.height };
    const textPlan = planMasks(sensitive.filter((region) => region.category !== "face"), size);
    const facePlan = planMasks(faces, size, { pixels: 4, fractionOfShortSide: 0.25 });
    const plan = { ...textPlan, boxes: [...textPlan.boxes, ...facePlan.boxes], regionIds: [...textPlan.regionIds, ...facePlan.regionIds] };
    ui.status.textContent = "Replacing detected regions and checking the new PNG…";
    const masked = renderMasked(source, plan);
    const artifact = await encodePng(masked);
    masked.width = masked.height = 0;
    if (isStale()) return;
    const check = await checkArtifact(artifact, plan);
    if (isStale()) return;
    if (!check.passed) throw new Error("OUTPUT_CHECK_FAILED");
    const url = URL.createObjectURL(new Blob([artifact.bytes], { type: "image/png" }));
    previewUrl = url;
    ui.preview.src = url;
    ui.previewLink.href = url;
    ui.previewSection.hidden = false;
    const categories = [...new Set(sensitive.map((region) => region.category))].sort();
    ui.summary.textContent = `${plan.boxes.length} opaque masks applied (${(maskedAreaFraction(plan) * 100).toFixed(1)}% of pixels). Detected categories: ${categories.join(", ") || "none"}. The question was checked locally for known patterns; no content was sent.`;
    ui.status.textContent = "Checked PNG ready for local review. Sending is disabled.";
  } catch (error) {
    if (!isStale()) {
      const code = error instanceof InputError ? error.reasonCode : error instanceof Error ? error.message : "UNKNOWN";
      const messages: Record<string, string> = {
        QUESTION_UNSUPPORTED: "This question is outside the four supported printed-field targets. Revise it locally.",
        QUESTION_SENSITIVE: "The question appears to contain a private field. Remove it before preparing a new artifact.",
        EVIDENCE_NOT_FOUND: "The requested printed field was not found. Try a clearer upright image or revise the question.",
        OUTPUT_CHECK_FAILED: "The outgoing PNG failed a local check. Nothing is available to share.",
        UNSUPPORTED_FORMAT: "Choose a PNG or JPEG image.",
        FILE_TOO_LARGE: "Choose an image no larger than 20 MB.",
        TOO_MANY_PIXELS: "Choose an image no larger than 24 megapixels.",
        DECODE_FAILED: "This image could not be decoded locally.",
      };
      ui.status.textContent = messages[code] ?? "A required local analysis step failed. Try a different supported image or clear the session.";
      clearPreview();
    }
  } finally {
    if (source) source.width = source.height = 0;
    if (active === models) busy = false;
    refreshControls();
  }
});

refreshControls();
