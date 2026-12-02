import "./styles.css";
import { planMasks, sensitiveTextRegions, type Box, type MaskPlan, type Region } from "@qavpe/core";
import { BertNerAdapter } from "../../feasibility-harness/src/adapters/ner-transformers.js";
import { MediaPipeFaceAdapter } from "../../feasibility-harness/src/adapters/face-mediapipe.js";
import { StageError } from "../../feasibility-harness/src/adapters/types.js";
import { installEgressGuard } from "../../feasibility-harness/src/measure/network-audit.js";
import { decodeImageFile, InputError } from "../../feasibility-harness/src/pipeline/image-input.js";
import { checkArtifact, encodePng, renderMasked } from "../../feasibility-harness/src/pipeline/clean-artifact.js";
import { PaddleOcrAdapter } from "../../feasibility-harness/src/adapters/ocr-paddle.js";

// Only model assets may leave the browser. There is no image submission path.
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
  analyze: element<HTMLButtonElement>("analyze"),
  cancel: element<HTMLButtonElement>("cancel"),
  status: element<HTMLParagraphElement>("status"),
  previewSection: element<HTMLElement>("preview-section"),
  preview: element<HTMLImageElement>("preview"),
  overlay: element<HTMLCanvasElement>("mask-overlay"),
  previewLink: element<HTMLAnchorElement>("preview-link"),
  download: element<HTMLAnchorElement>("download"),
  undo: element<HTMLButtonElement>("undo-mask"),
  summary: element<HTMLParagraphElement>("summary"),
};

type Models = { ocr: PaddleOcrAdapter; ner: BertNerAdapter; faces: MediaPipeFaceAdapter };
let models: Models | null = null;
let generation = 0;
let busy = false;
let previewUrl: string | null = null;
let sourceCanvas: HTMLCanvasElement | null = null;
let autoPlan: MaskPlan | null = null;
let autoCategories: string[] = [];
let unreadCount = 0;
let manualBoxes: Box[] = [];
let dragStart: { x: number; y: number } | null = null;

function clearArtifact(): void {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
  ui.preview.removeAttribute("src");
  ui.previewLink.removeAttribute("href");
  ui.download.removeAttribute("href");
  ui.previewSection.hidden = true;
  ui.summary.textContent = "";
  ui.overlay.getContext("2d")?.clearRect(0, 0, ui.overlay.width, ui.overlay.height);
}

function clearWork(): void {
  clearArtifact();
  if (sourceCanvas) sourceCanvas.width = sourceCanvas.height = 0;
  sourceCanvas = null;
  autoPlan = null;
  autoCategories = [];
  unreadCount = 0;
  manualBoxes = [];
  dragStart = null;
  ui.overlay.width = ui.overlay.height = 0;
}

function refreshControls(): void {
  ui.load.disabled = busy || models !== null;
  ui.analyze.disabled = busy || models === null || !ui.file.files?.length;
  ui.undo.disabled = busy || manualBoxes.length === 0;
}

function invalidate(message: string): void {
  if (models) generation += 1;
  clearWork();
  ui.status.textContent = message;
  refreshControls();
}

async function disposeModels(value: Models): Promise<void> {
  await Promise.allSettled([value.ocr.dispose(), value.ner.dispose(), value.faces.dispose()]);
}

function failureMessage(error: unknown): string {
  const code = error instanceof InputError || error instanceof StageError ? error.reasonCode : error instanceof Error ? error.message : "UNKNOWN";
  const messages: Record<string, string> = {
    MISSING_UNREAD_GEOMETRY: "Unread text could not be located safely. Try a clearer image.",
    INVALID_GEOMETRY: "Text positions could not be verified. Try a clearer image.",
    GEOMETRY_MISMATCH: "Text positions did not match the image.",
    OUTPUT_CHECK_FAILED: "The redacted PNG failed its local check.",
    UNSUPPORTED_FORMAT: "Choose a PNG, JPEG, WebP, or AVIF image.",
    FILE_TOO_LARGE: "Choose an image no larger than 20 MB.",
    TOO_MANY_PIXELS: "Choose an image no larger than 24 megapixels.",
    DECODE_FAILED: "This image could not be decoded locally.",
  };
  return messages[code] ?? (error instanceof StageError
    ? `Local ${error.stage.replaceAll("_", " ")} failed (${error.reasonCode}).`
    : "A required local analysis step failed.");
}

function currentPlan(): MaskPlan {
  if (!autoPlan) throw new Error("NO_PLAN");
  return {
    ...autoPlan,
    boxes: [...autoPlan.boxes, ...manualBoxes],
    regionIds: [...autoPlan.regionIds, ...manualBoxes.map((_, index) => `manual-${index}`)],
  };
}

async function renderCurrent(current: number): Promise<void> {
  if (!sourceCanvas || !autoPlan) throw new Error("NO_PLAN");
  const plan = currentPlan();
  const masked = renderMasked(sourceCanvas, plan);
  let artifact;
  try {
    artifact = await encodePng(masked);
  } finally {
    masked.width = masked.height = 0;
  }
  if (current !== generation) return;
  const check = await checkArtifact(artifact, plan);
  if (current !== generation) return;
  if (!check.passed) throw new Error("OUTPUT_CHECK_FAILED");
  clearArtifact();
  previewUrl = URL.createObjectURL(new Blob([artifact.bytes], { type: "image/png" }));
  ui.preview.src = previewUrl;
  ui.previewLink.href = previewUrl;
  ui.download.href = previewUrl;
  ui.download.download = "redacted-image.png";
  ui.overlay.width = artifact.width;
  ui.overlay.height = artifact.height;
  ui.previewSection.hidden = false;
  ui.summary.textContent = `${plan.boxes.length} masks applied. Detected: ${autoCategories.join(", ") || "none"}.${unreadCount ? " Unread text was masked." : ""}${manualBoxes.length ? ` ${manualBoxes.length} added by you.` : ""}`;
  ui.status.textContent = "Redacted image ready. Review every part before downloading.";
}

ui.file.addEventListener("change", () => invalidate(""));
ui.cancel.addEventListener("click", () => {
  generation += 1;
  busy = false;
  const old = models;
  models = null;
  ui.file.value = "";
  clearWork();
  ui.modelStatus.textContent = "Models are not loaded.";
  ui.status.textContent = "Session cleared.";
  if (old) void disposeModels(old);
  refreshControls();
});

ui.load.addEventListener("click", async () => {
  const current = ++generation;
  busy = true;
  refreshControls();
  const loading: Models = { ocr: new PaddleOcrAdapter(), ner: new BertNerAdapter(), faces: new MediaPipeFaceAdapter() };
  try {
    ui.modelStatus.textContent = "Loading local text reader…";
    await loading.ocr.load("wasm");
    if (current !== generation) return;
    ui.modelStatus.textContent = "Loading local sensitive-text detector…";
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
  if (!active || !file || busy) return;
  const current = ++generation;
  const isStale = () => current !== generation || active !== models;
  clearWork();
  busy = true;
  refreshControls();
  let source: HTMLCanvasElement | null = null;
  try {
    ui.status.textContent = "Decoding image locally…";
    source = (await decodeImageFile(file)).canvas;
    if (isStale()) return;
    ui.status.textContent = "Reading text locally…";
    const ocr = await active.ocr.run(source);
    if (isStale()) return;
    ui.status.textContent = "Detecting private text locally…";
    const patterns = sensitiveTextRegions(ocr);
    const entities = await active.ner.run(ocr);
    if (isStale()) return;
    ui.status.textContent = "Detecting faces locally…";
    const faces = await active.faces.run(source);
    if (isStale()) return;
    const unread = active.ocr.unreadRegions;
    const sensitive: Region[] = [...patterns, ...entities, ...unread, ...faces];
    const size = { width: source.width, height: source.height };
    const textPlan = planMasks(sensitive.filter((region) => region.category !== "face"), size);
    const facePlan = planMasks(faces, size, { pixels: 4, fractionOfShortSide: 0.25 });
    autoPlan = { ...textPlan, boxes: [...textPlan.boxes, ...facePlan.boxes], regionIds: [...textPlan.regionIds, ...facePlan.regionIds] };
    autoCategories = [...new Set(sensitive.map((region) => region.category))].sort();
    unreadCount = unread.length;
    sourceCanvas = source;
    source = null;
    ui.status.textContent = "Creating and checking redacted PNG…";
    await renderCurrent(current);
  } catch (error) {
    if (!isStale()) {
      clearWork();
      ui.status.textContent = `${failureMessage(error)} No redacted image was produced.`;
    }
  } finally {
    if (source) source.width = source.height = 0;
    if (active === models) busy = false;
    refreshControls();
  }
});

function pointOnOverlay(event: PointerEvent): { x: number; y: number } {
  const rect = ui.overlay.getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(ui.overlay.width, (event.clientX - rect.left) * ui.overlay.width / rect.width)),
    y: Math.max(0, Math.min(ui.overlay.height, (event.clientY - rect.top) * ui.overlay.height / rect.height)),
  };
}

function drawSelection(end: { x: number; y: number }): void {
  const ctx = ui.overlay.getContext("2d");
  if (!ctx || !dragStart) return;
  ctx.clearRect(0, 0, ui.overlay.width, ui.overlay.height);
  ctx.strokeStyle = "#d17a22";
  ctx.lineWidth = Math.max(2, ui.overlay.width / 400);
  ctx.strokeRect(dragStart.x, dragStart.y, end.x - dragStart.x, end.y - dragStart.y);
}

async function rerenderWithManualMask(): Promise<void> {
  const current = ++generation;
  clearArtifact();
  busy = true;
  refreshControls();
  try {
    ui.status.textContent = "Checking updated redacted PNG…";
    await renderCurrent(current);
  } catch (error) {
    if (current === generation) ui.status.textContent = `${failureMessage(error)} No redacted image was produced.`;
  } finally {
    if (current === generation) busy = false;
    refreshControls();
  }
}

ui.overlay.addEventListener("pointerdown", (event) => {
  if (!sourceCanvas || !autoPlan || busy) return;
  dragStart = pointOnOverlay(event);
  ui.overlay.setPointerCapture(event.pointerId);
});
ui.overlay.addEventListener("pointermove", (event) => {
  if (dragStart) drawSelection(pointOnOverlay(event));
});
ui.overlay.addEventListener("pointercancel", () => {
  dragStart = null;
  ui.overlay.getContext("2d")?.clearRect(0, 0, ui.overlay.width, ui.overlay.height);
});
ui.overlay.addEventListener("pointerup", (event) => {
  if (!dragStart || !sourceCanvas || busy) return;
  const end = pointOnOverlay(event);
  const left = Math.floor(Math.min(dragStart.x, end.x));
  const top = Math.floor(Math.min(dragStart.y, end.y));
  const box = { x: left, y: top, width: Math.ceil(Math.max(dragStart.x, end.x)) - left, height: Math.ceil(Math.max(dragStart.y, end.y)) - top };
  dragStart = null;
  ui.overlay.getContext("2d")?.clearRect(0, 0, ui.overlay.width, ui.overlay.height);
  if (box.width < 3 || box.height < 3) return;
  manualBoxes.push(box);
  void rerenderWithManualMask();
});
ui.undo.addEventListener("click", () => {
  if (busy || manualBoxes.length === 0) return;
  manualBoxes.pop();
  void rerenderWithManualMask();
});

refreshControls();
