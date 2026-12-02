import "./styles.css";
import { groundTextField, parseQueryIntent, planMasks, resolveQueryPolicy, reviewQuestion, sensitiveTextRegions, type Region } from "@qavpe/core";
import { TesseractOcrAdapter } from "../../feasibility-harness/src/adapters/ocr-tesseract.js";
import { BertNerAdapter } from "../../feasibility-harness/src/adapters/ner-transformers.js";
import { MediaPipeFaceAdapter } from "../../feasibility-harness/src/adapters/face-mediapipe.js";
import { installEgressGuard } from "../../feasibility-harness/src/measure/network-audit.js";
import { decodeImageFile, InputError } from "../../feasibility-harness/src/pipeline/image-input.js";
import { checkArtifact, encodePng, renderMasked } from "../../feasibility-harness/src/pipeline/clean-artifact.js";
import { HandwritingOcrAdapter } from "./handwriting-ocr.js";
import { StageError } from "../../feasibility-harness/src/adapters/types.js";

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
  mode: element<HTMLSelectElement>("mode"),
  file: element<HTMLInputElement>("file"),
  question: element<HTMLTextAreaElement>("question"),
  questionGroup: element<HTMLDivElement>("question-group"),
  analyze: element<HTMLButtonElement>("analyze"),
  cancel: element<HTMLButtonElement>("cancel"),
  status: element<HTMLParagraphElement>("status"),
  previewSection: element<HTMLElement>("preview-section"),
  preview: element<HTMLImageElement>("preview"),
  previewLink: element<HTMLAnchorElement>("preview-link"),
  download: element<HTMLAnchorElement>("download"),
  summary: element<HTMLParagraphElement>("summary"),
};

type InputMode = "printed" | "handwriting";
type Models = { ocr: TesseractOcrAdapter | HandwritingOcrAdapter; ner: BertNerAdapter; faces: MediaPipeFaceAdapter; mode: InputMode };
let models: Models | null = null;
let generation = 0;
let busy = false;
let previewUrl: string | null = null;

function clearPreview(): void {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
  ui.preview.removeAttribute("src");
  ui.previewLink.removeAttribute("href");
  ui.download.removeAttribute("href");
  ui.previewSection.hidden = true;
  ui.summary.textContent = "";
}

function refreshControls(): void {
  ui.load.disabled = busy || models !== null;
  ui.analyze.disabled = busy || models === null || models.mode !== ui.mode.value || !ui.file.files?.length || (ui.mode.value === "printed" && !ui.question.value.trim());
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

ui.file.addEventListener("change", () => invalidate(""));
ui.question.addEventListener("input", () => invalidate(""));
ui.mode.addEventListener("change", () => {
  generation += 1;
  busy = false;
  const old = models;
  models = null;
  clearPreview();
  ui.questionGroup.hidden = ui.mode.value === "handwriting";
  ui.modelStatus.textContent = "Models are not loaded.";
  ui.status.textContent = "Load models for this text type.";
  if (old) void disposeModels(old);
  refreshControls();
});

ui.cancel.addEventListener("click", () => {
  generation += 1;
  busy = false;
  const old = models;
  models = null;
  ui.file.value = "";
  ui.question.value = "";
  clearPreview();
  ui.modelStatus.textContent = "Models are not loaded.";
  ui.status.textContent = "Session cleared.";
  if (old) void disposeModels(old);
  refreshControls();
});

ui.load.addEventListener("click", async () => {
  const current = ++generation;
  busy = true;
  refreshControls();
  const mode: InputMode = ui.mode.value === "handwriting" ? "handwriting" : "printed";
  const loading: Models = { ocr: mode === "handwriting" ? new HandwritingOcrAdapter() : new TesseractOcrAdapter(), ner: new BertNerAdapter(), faces: new MediaPipeFaceAdapter(), mode };
  try {
    ui.modelStatus.textContent = mode === "handwriting" ? "Loading local handwriting OCR…" : "Loading local OCR…";
    await loading.ocr.load("wasm");
    if (current !== generation) return;
    ui.modelStatus.textContent = "Loading local sensitive-text model…";
    await loading.ner.load("wasm");
    if (current !== generation) return;
    ui.modelStatus.textContent = "Loading local face detector…";
    await loading.faces.load("wasm");
    if (current !== generation) return;
    models = loading;
    ui.modelStatus.textContent = "Models ready.";
    ui.status.textContent = "";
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
  if (!active || !file || (active.mode === "printed" && !question) || busy) return;
  const current = ++generation;
  const isStale = () => current !== generation || active !== models;
  clearPreview();
  busy = true;
  refreshControls();
  let source: HTMLCanvasElement | null = null;
  try {
    const intent = active.mode === "printed" ? parseQueryIntent(question) : null;
    if (intent?.task === "unsupported") throw new Error("QUESTION_UNSUPPORTED");
    if (active.mode === "printed" && reviewQuestion(question).categories.length > 0) throw new Error("QUESTION_SENSITIVE");
    ui.status.textContent = "Decoding image locally…";
    const decoded = await decodeImageFile(file);
    source = decoded.canvas;
    if (isStale()) return;
    ui.status.textContent = active.mode === "handwriting" ? "Reading handwriting locally…" : "Reading printed text locally…";
    const ocr = await active.ocr.run(source);
    if (isStale()) return;
    if (active.mode === "handwriting" && ocr.lines.length === 0) throw new Error("NO_TEXT_FOUND");
    ui.status.textContent = "Detecting sensitive text locally…";
    const patterns = sensitiveTextRegions(ocr);
    const entities = await active.ner.run(ocr);
    if (isStale()) return;
    ui.status.textContent = "Detecting faces locally…";
    const faces = await active.faces.run(source);
    if (isStale()) return;
    const relevant = intent?.task === "read_text_field" ? groundTextField(ocr, intent.target) : [];
    if (active.mode === "printed" && relevant.length === 0) throw new Error("EVIDENCE_NOT_FOUND");
    const unread = active.ocr instanceof HandwritingOcrAdapter ? active.ocr.unreadRegions : [];
    const sensitive: Region[] = [...patterns, ...entities, ...unread, ...faces];
    const size = { width: source.width, height: source.height };
    const textPlan = planMasks(sensitive.filter((region) => region.category !== "face"), size);
    const facePlan = planMasks(faces, size, { pixels: 4, fractionOfShortSide: 0.25 });
    const plan = { ...textPlan, boxes: [...textPlan.boxes, ...facePlan.boxes], regionIds: [...textPlan.regionIds, ...facePlan.regionIds] };
    const policy = resolveQueryPolicy(relevant, plan);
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
    ui.download.href = url;
    ui.download.download = active.mode === "handwriting" ? "masked-note.png" : "masked-image.png";
    ui.previewSection.hidden = false;
    const categories = [...new Set(sensitive.map((region) => region.category))].sort();
    ui.summary.textContent = `${plan.boxes.length} masks applied. Detected: ${categories.join(", ") || "none"}.${unread.length ? " Unread text regions were masked; check for missed writing." : ""}${policy.state === "review_required" ? " A mask overlaps the requested field. Use a clearer crop or revise the question." : ""}`;
    ui.status.textContent = policy.state === "review_required" ? "Review needed: a mask may hide the answer." : "Masked image ready.";
  } catch (error) {
    if (!isStale()) {
      const code = error instanceof InputError || error instanceof StageError ? error.reasonCode : error instanceof Error ? error.message : "UNKNOWN";
      const messages: Record<string, string> = {
        QUESTION_UNSUPPORTED: "This question is outside the four supported printed-field targets. Revise it locally.",
        QUESTION_SENSITIVE: "The question appears to contain a private field. Remove it before preparing a new artifact.",
        EVIDENCE_NOT_FOUND: "The requested printed field was not found. Try a clearer upright image or revise the question.",
        NO_TEXT_FOUND: "No handwritten text was detected. Try a clearer, upright note.",
        UNREAD_TEXT_REGION: "Some detected handwriting could not be read. Use a clearer note; no masked image was produced.",
        MISSING_UNREAD_GEOMETRY: "Unread handwriting could not be located safely. No masked image was produced.",
        INVALID_GEOMETRY: "Text positions could not be verified. Use a clearer note; no masked image was produced.",
        GEOMETRY_MISMATCH: "Text positions did not match the image. No masked image was produced.",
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
