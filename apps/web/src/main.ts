import "./styles.css";
import {
  boxShape,
  groundTextField,
  mergePlans,
  minimizeToEvidence,
  parseQueryIntent,
  planMasks,
  resolveQueryPolicy,
  reviewQuestion,
  sensitiveTextRegions,
  type Box,
  type MaskPlan,
  type OcrResult,
  type Region,
  type Size,
} from "@qavpe/core";
import { BertNerAdapter } from "../../feasibility-harness/src/adapters/ner-transformers.js";
import { MediaPipeFaceAdapter } from "../../feasibility-harness/src/adapters/face-mediapipe.js";
import { StageError } from "../../feasibility-harness/src/adapters/types.js";
import { installEgressGuard } from "../../feasibility-harness/src/measure/network-audit.js";
import { decodeImageFile, InputError } from "../../feasibility-harness/src/pipeline/image-input.js";
import { checkArtifact, encodePng, renderMasked, type MaskFill } from "../../feasibility-harness/src/pipeline/clean-artifact.js";
import { PaddleOcrAdapter } from "../../feasibility-harness/src/adapters/ocr-paddle.js";

// The only content path is sendApproved() below, which posts one approved
// artifact and question to this origin's /api/answer (D25). Every other
// request that carries a body is refused by the guard.
const nativeFetch = window.fetch.bind(window);
installEgressGuard();
const ANSWER_PATH = "/api/answer";
const SEND_TIMEOUT_MS = 180_000;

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
  question: element<HTMLTextAreaElement>("question"),
  minimize: element<HTMLInputElement>("minimize"),
  fill: element<HTMLSelectElement>("fill"),
  queryReview: element<HTMLParagraphElement>("query-review"),
  outgoing: element<HTMLDivElement>("outgoing"),
  outgoingQuestion: element<HTMLElement>("outgoing-question"),
  sendBlocked: element<HTMLParagraphElement>("send-blocked"),
  approve: element<HTMLInputElement>("approve"),
  send: element<HTMLButtonElement>("send"),
  stopSend: element<HTMLButtonElement>("stop-send"),
  sendStatus: element<HTMLParagraphElement>("send-status"),
  answerBox: element<HTMLDivElement>("answer-box"),
  answer: element<HTMLParagraphElement>("answer"),
  answerMeta: element<HTMLParagraphElement>("answer-meta"),
};

type Models = { ocr: PaddleOcrAdapter; ner: BertNerAdapter; faces: MediaPipeFaceAdapter };
let models: Models | null = null;
let generation = 0;
let busy = false;
let analyzing = false;
let previewUrl: string | null = null;
let sourceCanvas: HTMLCanvasElement | null = null;
let autoPlan: MaskPlan | null = null;
let autoCategories: string[] = [];
let unreadCount = 0;
let manualBoxes: Box[] = [];
let dragStart: { x: number; y: number } | null = null;

/** The exact request shown for approval. The digest binds the PNG bytes to the question. */
type Outgoing = { readonly bytes: Uint8Array; readonly question: string; readonly digest: string; readonly blocked: string | null };
let outgoing: Outgoing | null = null;
let approvedDigest: string | null = null;
let sendController: AbortController | null = null;
let sendToken = 0;

async function requestDigest(bytes: Uint8Array, question: string): Promise<string> {
  const text = new TextEncoder().encode(question);
  const joined = new Uint8Array(text.length + 1 + bytes.length);
  joined.set(text, 0);
  joined.set(bytes, text.length + 1);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", joined));
  return Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("");
}

function base64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function stopSending(): void {
  sendToken += 1;
  sendController?.abort();
  sendController = null;
}

/** Query review for the current artifact. Notes name categories and fields, never OCR text. */
type QueryReview = { question: string; notes: string[]; evidence: Region[] };
let queryReview: QueryReview | null = null;

const FIELD_LABELS: Record<string, string> = {
  expiry_date: "expiry date",
  manufacture_date: "manufacture date",
  batch_number: "batch or lot number",
  strength: "strength",
};
const readable = (category: string) => FIELD_LABELS[category] ?? category.replaceAll("_", " ");

/**
 * Review the question locally and, when its answer evidence is found, plan
 * masks for the text it does not need. Private masks are never removed.
 */
function reviewQuery(question: string, ocr: OcrResult, size: Size, minimize: boolean): { review: QueryReview; extraPlan: MaskPlan | null } {
  const notes: string[] = [];
  const found = reviewQuestion(question).categories;
  if (found.length > 0) {
    notes.push(`Your question appears to contain: ${found.map(readable).join(", ")}. It would be sent as written, so consider removing it.`);
  }
  const intent = parseQueryIntent(question);
  if (intent.task === "unsupported") {
    notes.push(intent.reasonCode === "MULTIPLE_TARGETS"
      ? "The question asks for more than one supported field, so answer evidence was not checked. Only private details were hidden."
      : "This question type is not supported yet, so answer evidence was not checked. Only private details were hidden.");
    return { review: { question, notes, evidence: [] }, extraPlan: null };
  }
  const label = readable(intent.target);
  const evidence = groundTextField(ocr, intent.target);
  if (evidence.length === 0) {
    notes.push(`No ${label} was found in the text, so only private details were hidden. Check that the answer is visible.`);
    return { review: { question, notes, evidence }, extraPlan: null };
  }
  if (!minimize) {
    notes.push(`Found text for the ${label}. Other text that is not private stays visible.`);
    return { review: { question, notes, evidence }, extraPlan: null };
  }
  const result = minimizeToEvidence(ocr, evidence, size);
  notes.push(`Kept ${result.evidenceLines} ${result.evidenceLines === 1 ? "line" : "lines"} with the ${label} visible and hid ${result.plan.shapes.length} other text ${result.plan.shapes.length === 1 ? "line" : "lines"}.`);
  return { review: { question, notes, evidence }, extraPlan: result.plan };
}

function showQueryReview(plan: MaskPlan): void {
  if (!queryReview) {
    ui.queryReview.hidden = true;
    ui.outgoing.hidden = true;
    return;
  }
  const notes = [...queryReview.notes];
  const conflicts = queryReview.evidence.length > 0 ? resolveQueryPolicy(queryReview.evidence, plan).conflicts : [];
  if (conflicts.length > 0) {
    notes.push("Part of the answer area is covered by a mask. Private masks stay in place; try a closer crop or check the answer is still readable.");
  }
  ui.queryReview.textContent = notes.join(" ");
  ui.queryReview.classList.toggle("conflict", conflicts.length > 0);
  ui.queryReview.hidden = false;
  ui.outgoingQuestion.textContent = queryReview.question;
  ui.outgoing.hidden = false;
}

function clearArtifact(): void {
  stopSending();
  outgoing = null;
  approvedDigest = null;
  ui.approve.checked = false;
  ui.sendBlocked.hidden = true;
  ui.sendStatus.textContent = "";
  ui.answer.textContent = "";
  ui.answerMeta.textContent = "";
  ui.answerBox.hidden = true;
  ui.stopSend.hidden = true;
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
  ui.preview.removeAttribute("src");
  ui.previewLink.removeAttribute("href");
  ui.download.removeAttribute("href");
  ui.previewSection.hidden = true;
  ui.summary.textContent = "";
  ui.queryReview.hidden = true;
  ui.outgoing.hidden = true;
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
  queryReview = null;
  ui.overlay.width = ui.overlay.height = 0;
}

function refreshControls(): void {
  ui.load.disabled = busy || models !== null;
  ui.analyze.disabled = busy || models === null || !ui.file.files?.length;
  ui.undo.disabled = busy || manualBoxes.length === 0;
  const sending = sendController !== null;
  ui.approve.disabled = busy || sending || !outgoing || outgoing.blocked !== null;
  ui.send.disabled = busy || sending || !outgoing || outgoing.blocked !== null || approvedDigest !== outgoing.digest;
}

function invalidate(message: string): void {
  if (models) generation += 1;
  analyzing = false;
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
    shapes: [...autoPlan.shapes, ...manualBoxes.map(boxShape)],
    boxes: [...autoPlan.boxes, ...manualBoxes],
    regionIds: [...autoPlan.regionIds, ...manualBoxes.map((_, index) => `manual-${index}`)],
  };
}

async function renderCurrent(current: number): Promise<void> {
  if (!sourceCanvas || !autoPlan) throw new Error("NO_PLAN");
  const plan = currentPlan();
  const fill: MaskFill = ui.fill.value === "smooth" ? "smooth" : "opaque";
  const masked = renderMasked(sourceCanvas, plan, fill);
  let artifact;
  try {
    artifact = await encodePng(masked);
  } finally {
    masked.width = masked.height = 0;
  }
  if (current !== generation) return;
  const check = await checkArtifact(artifact, plan, fill);
  if (current !== generation) return;
  if (!check.passed) throw new Error("OUTPUT_CHECK_FAILED");
  const request = queryReview ? { question: queryReview.question, digest: await requestDigest(artifact.bytes, queryReview.question) } : null;
  if (current !== generation) return;
  clearArtifact();
  if (request) {
    const privateInQuestion = reviewQuestion(request.question).categories;
    outgoing = {
      bytes: artifact.bytes,
      question: request.question,
      digest: request.digest,
      blocked: privateInQuestion.length > 0
        ? `Sending is blocked because the question appears to contain: ${privateInQuestion.map(readable).join(", ")}. Remove it and redact again.`
        : null,
    };
    ui.sendBlocked.textContent = outgoing.blocked ?? "";
    ui.sendBlocked.hidden = outgoing.blocked === null;
  }
  previewUrl = URL.createObjectURL(new Blob([artifact.bytes], { type: "image/png" }));
  ui.preview.src = previewUrl;
  ui.previewLink.href = previewUrl;
  ui.download.href = previewUrl;
  ui.download.download = "redacted-image.png";
  ui.overlay.width = artifact.width;
  ui.overlay.height = artifact.height;
  ui.previewSection.hidden = false;
  showQueryReview(plan);
  ui.summary.textContent = `${plan.boxes.length} masks applied. Detected: ${autoCategories.join(", ") || "none"}.${unreadCount ? " Unread text was masked." : ""}${manualBoxes.length ? ` ${manualBoxes.length} added by you.` : ""}${fill === "smooth" ? " Masks use the experimental smooth fill; look closely, edits are less obvious." : ""}`;
  ui.status.textContent = outgoing
    ? "Redacted image ready. Review every part, then approve sending if it looks right."
    : "Redacted image ready. Review every part before downloading.";
  refreshControls();
}

ui.approve.addEventListener("change", () => {
  approvedDigest = ui.approve.checked && outgoing && outgoing.blocked === null ? outgoing.digest : null;
  refreshControls();
});

const SEND_ERRORS: Record<string, string> = {
  NOT_PNG: "The server refused the image format.",
  DISALLOWED_CHUNK: "The server refused the PNG because it carried extra data.",
  BAD_QUESTION: "The server refused the question.",
  BAD_DIMENSIONS: "The image is too large for the answer server.",
  MODEL_FAILED: "The local model failed to answer.",
};

async function sendApproved(): Promise<void> {
  const request = outgoing;
  if (!request || request.blocked || sendController || busy) return;
  // Re-derive the binding from what is on screen; any mismatch blocks the send.
  const digest = await requestDigest(request.bytes, request.question);
  if (request !== outgoing || approvedDigest !== request.digest || digest !== request.digest || ui.question.value.trim() !== request.question) {
    approvedDigest = null;
    ui.approve.checked = false;
    ui.sendStatus.textContent = "The image or question changed after approval. Nothing was sent; review and approve again.";
    refreshControls();
    return;
  }
  // One approval allows one send.
  approvedDigest = null;
  ui.approve.checked = false;
  const token = ++sendToken;
  const controller = new AbortController();
  sendController = controller;
  const timer = window.setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
  ui.answerBox.hidden = true;
  ui.stopSend.hidden = false;
  ui.sendStatus.textContent = "Sending the approved image and question to the local model…";
  refreshControls();
  const started = performance.now();
  try {
    const response = await nativeFetch(ANSWER_PATH, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image: base64(request.bytes), question: request.question }),
      signal: controller.signal,
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
    const body: unknown = await response.json().catch(() => null);
    if (token !== sendToken) return;
    const result = body && typeof body === "object" ? body as Record<string, unknown> : {};
    if (!response.ok || typeof result.answer !== "string") {
      const code = typeof result.error === "string" ? result.error : "";
      ui.sendStatus.textContent = SEND_ERRORS[code] ?? "The local answer server is not reachable. Start it (see docs/SETUP.md) and send again.";
      return;
    }
    ui.answer.textContent = result.answer || "(The model returned an empty answer.)";
    ui.answerMeta.textContent = `Local SmolVLM-500M, ${((performance.now() - started) / 1000).toFixed(1)} s. Small models can be wrong; check the answer against the image.`;
    ui.answerBox.hidden = false;
    ui.sendStatus.textContent = "Answer received. Nothing is stored.";
  } catch {
    if (token === sendToken) {
      ui.sendStatus.textContent = controller.signal.aborted ? "Stopped. No answer was shown." : "The local answer server is not reachable. Start it (see docs/SETUP.md) and send again.";
    }
  } finally {
    window.clearTimeout(timer);
    if (token === sendToken) {
      sendController = null;
      ui.stopSend.hidden = true;
      refreshControls();
    }
  }
}

ui.send.addEventListener("click", () => void sendApproved());
ui.stopSend.addEventListener("click", () => {
  if (!sendController) return;
  sendController.abort();
});

ui.file.addEventListener("change", () => invalidate(""));
// The reviewed image and question form one request; changing either discards it.
const questionChanged = () => {
  if (sourceCanvas || analyzing) invalidate("The question changed. Select Redact private info again to update the image and review.");
};
ui.question.addEventListener("input", questionChanged);
ui.minimize.addEventListener("change", questionChanged);
ui.fill.addEventListener("change", () => {
  if (sourceCanvas && autoPlan && !busy) void rerenderWithManualMask();
});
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
  analyzing = true;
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
    const question = ui.question.value.trim();
    const query = question ? reviewQuery(question, ocr, size, ui.minimize.checked) : null;
    queryReview = query?.review ?? null;
    autoPlan = query?.extraPlan ? mergePlans(textPlan, facePlan, query.extraPlan) : mergePlans(textPlan, facePlan);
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
    if (current === generation) analyzing = false;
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
