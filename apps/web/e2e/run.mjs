// End-to-end checks for the web app (docs/E2E.md).
//
// Drives a locally installed Chrome over the DevTools protocol against a
// running dev server, using synthetic labels drawn in the page. No test
// framework or browser download is needed: Node 22+ provides WebSocket.
//
// usage: node apps/web/e2e/run.mjs [--url http://localhost:5173] [--chrome PATH]
//                                  [--profile DIR] [--report FILE] [--save DIR]
//
// The report holds scenario names, outcomes and numbers only.

import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, index, all) => (value.startsWith("--") ? [...pairs, [value.slice(2), all[index + 1]]] : pairs), []));
const URL_BASE = args.url ?? "http://localhost:5173";
const CHROME = args.chrome ?? process.env.CHROME ?? [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((path) => existsSync(path));
const PROFILE = args.profile ?? join(tmpdir(), "qavpe-e2e-profile");
const PORT = 9335;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

if (!CHROME) throw new Error("Chrome not found; pass --chrome PATH");

// ---------------------------------------------------------------- browser

const chrome = spawn(CHROME, [
  "--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`,
  "--no-first-run", "--no-default-browser-check", "--disable-extensions", "about:blank",
], { stdio: "ignore" });
let targets;
for (let attempt = 0; attempt < 60 && !targets; attempt += 1) {
  try {
    targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  } catch {
    await sleep(300);
  }
}
const socket = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
await new Promise((resolve) => socket.addEventListener("open", resolve));
let nextId = 0;
const pending = new Map();
const requests = [];
socket.addEventListener("message", (event) => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) {
    pending.get(message.id)(message);
    pending.delete(message.id);
  } else if (message.method === "Network.requestWillBeSent") {
    const { request } = message.params;
    requests.push({ id: message.params.requestId, url: request.url, method: request.method, hasBody: Boolean(request.hasPostData || request.postData) });
  }
});
const send = (method, params = {}) => new Promise((resolve) => {
  const id = ++nextId;
  pending.set(id, resolve);
  socket.send(JSON.stringify({ id, method, params }));
});
async function page(expression) {
  const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (result.result?.exceptionDetails) throw new Error(`page error: ${JSON.stringify(result.result.exceptionDetails).slice(0, 300)}`);
  return result.result?.result?.value;
}
async function waitFor(expression, timeoutMs, label) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await page(expression)) return;
    await sleep(250);
  }
  throw new Error(`timed out waiting for ${label}`);
}
const text = (id) => page(`document.getElementById(${JSON.stringify(id)}).textContent`);
const hidden = (id) => page(`document.getElementById(${JSON.stringify(id)}).hidden`);

// ---------------------------------------------------------------- fixtures

// Drawn in the page so no image file is needed. All values are fabricated:
// Ofcom drama-range phone, example.com email, invented names and address.
const FIXTURE_SOURCE = String.raw`
window.__fixture = async function (options) {
  const { rotation = 0, kind = "label" } = options || {};
  // Rotated labels get a margin so the card stays inside the image.
  const pad = rotation ? 260 : 0;
  const W = 1100 + 2 * pad, H = 760 + 2 * pad;
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#d0d8d4"; ctx.fillRect(0, 0, W, H);
  const cx = W / 2, cy = H / 2, angle = rotation * Math.PI / 180;
  ctx.save(); ctx.translate(cx, cy); ctx.rotate(angle); ctx.translate(-cx + pad, -cy + pad);
  ctx.fillStyle = "#faf9f6"; ctx.fillRect(70, 60, 960, 640);
  ctx.fillStyle = "#1f2a30"; ctx.textBaseline = "alphabetic";
  const fields = {};
  const put = (id, label, value, x, y, size, role) => {
    ctx.font = (label === null ? "bold " : "") + size + "px Arial";
    let vx = x;
    if (label) { ctx.font = "bold " + size + "px Arial"; ctx.fillText(label, x, y); vx = x + 160; ctx.font = size + "px Arial"; }
    ctx.fillText(value, vx, y);
    const m = ctx.measureText(value);
    fields[id] = { role, box: { x: vx, y: y - m.actualBoundingBoxAscent, width: m.width, height: m.actualBoundingBoxAscent + m.actualBoundingBoxDescent } };
  };
  if (kind === "label") {
    put("pharmacy", null, "CITY CARE PHARMACY", 130, 135, 34, "benign");
    put("name", "Patient:", "Jo Fictional", 130, 230, 22, "private");
    put("address", "Address:", "12 Sample Street, Exampletown EX1 2AB", 130, 272, 22, "private");
    put("phone", "Tel:", "07700 900123", 130, 314, 22, "private");
    put("email", "Email:", "jo.fictional@example.com", 130, 356, 22, "private");
    put("member", "Member ID:", "8841207", 130, 398, 22, "private");
    put("dob", "DOB:", "17/12/1951", 130, 440, 22, "private");
    put("drug", null, "Amoxicillin 500 mg capsules", 130, 520, 24, "benign");
    put("expiry", "", "Expiry date: 09/2027", 130, 566, 22, "evidence");
    put("storage", "", "Store below 25 C. Keep dry.", 130, 612, 18, "benign");
  } else {
    put("drug", null, "Paracetamol 500 mg tablets", 130, 200, 30, "benign");
    put("expiry", "", "EXP 02/2028", 130, 300, 26, "evidence");
    put("batch", "", "BATCH K2291", 130, 360, 26, "evidence");
  }
  ctx.restore();
  // Field boxes as rotated polygons in canvas pixels.
  const turn = (px, py) => {
    const dx = px + pad - cx, dy = py + pad - cy;
    return [cx + dx * Math.cos(angle) - dy * Math.sin(angle), cy + dx * Math.sin(angle) + dy * Math.cos(angle)];
  };
  for (const f of Object.values(fields)) {
    const b = f.box;
    f.polygon = [turn(b.x, b.y), turn(b.x + b.width, b.y), turn(b.x + b.width, b.y + b.height), turn(b.x, b.y + b.height)];
  }
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  return { blob, fields, width: W, height: H };
};

window.__setFile = function (blob, name, type) {
  const transfer = new DataTransfer();
  transfer.items.add(new File([blob], name, { type }));
  const input = document.getElementById("file");
  input.files = transfer.files;
  input.dispatchEvent(new Event("change", { bubbles: true }));
};

// Fraction of points inside each field polygon that are black in the output.
window.__coverage = async function (fields) {
  const href = document.getElementById("download").getAttribute("href");
  if (!href) return null;
  const bitmap = await createImageBitmap(await (await fetch(href)).blob());
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(bitmap, 0, 0);
  const data = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
  const out = {};
  for (const [id, f] of Object.entries(fields)) {
    const [a, b, , d] = f.polygon;
    let inside = 0, black = 0;
    // Sample a grid inset 10% from the box edges, mapped through the rotation.
    for (let i = 1; i < 10; i += 1) for (let j = 1; j < 10; j += 1) {
      const u = 0.1 + 0.8 * (i / 10), v = 0.1 + 0.8 * (j / 10);
      const x = Math.round(a[0] + (b[0] - a[0]) * u + (d[0] - a[0]) * v);
      const y = Math.round(a[1] + (b[1] - a[1]) * u + (d[1] - a[1]) * v);
      const o = (y * bitmap.width + x) * 4;
      inside += 1;
      if (data[o] < 16 && data[o + 1] < 16 && data[o + 2] < 16) black += 1;
    }
    out[id] = black / inside;
  }
  return out;
};

window.__pngBytes = async function () {
  const href = document.getElementById("download").getAttribute("href");
  const bytes = new Uint8Array(await (await fetch(href)).arrayBuffer());
  let s = "";
  for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(s);
};
`;

// ---------------------------------------------------------------- checks

/** Walk PNG chunks in Node, independent of the app's own check. */
function pngInfo(base64) {
  const bytes = Buffer.from(base64, "base64");
  const signature = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const chunks = [];
  let offset = 8;
  let width = 0;
  let height = 0;
  const idat = [];
  while (offset + 8 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString("latin1", offset + 4, offset + 8);
    if (type === "IHDR") {
      width = bytes.readUInt32BE(offset + 8);
      height = bytes.readUInt32BE(offset + 12);
    }
    if (type === "IDAT") idat.push(bytes.subarray(offset + 8, offset + 8 + length));
    chunks.push(type);
    offset += 12 + length;
  }
  let inflates = true;
  try {
    inflateSync(Buffer.concat(idat));
  } catch {
    inflates = false;
  }
  return { signature, chunks: [...new Set(chunks)], width, height, inflates };
}

const results = [];
async function scenario(name, run) {
  const started = Date.now();
  try {
    const detail = (await run()) ?? {};
    const outcome = detail.knownIssue ? "known-issue" : detail.skipped ? "skipped" : "pass";
    results.push({ name, outcome, ms: Date.now() - started, ...detail });
    console.log(`${{ "known-issue": "KNOWN", skipped: "SKIP ", pass: "PASS " }[outcome]}  ${name}`);
  } catch (error) {
    results.push({ name, outcome: "fail", ms: Date.now() - started, reason: error.message });
    console.log(`FAIL   ${name}: ${error.message}`);
  }
  // Synthetic outputs only; useful when a scenario fails.
  if (args.save && (await page(`!!document.getElementById("download").getAttribute("href")`))) {
    mkdirSync(args.save, { recursive: true });
    writeFileSync(join(args.save, `${String(results.length).padStart(2, "0")}.png`), Buffer.from(await page(`window.__pngBytes()`), "base64"));
  }
}
function expect(condition, message) {
  if (!condition) throw new Error(message);
}

async function freshPage() {
  await page(`location.reload()`).catch(() => {});
  await sleep(500);
  await waitFor(`document.readyState === "complete" && !!document.getElementById("load")`, 30000, "page load");
  await page(FIXTURE_SOURCE);
}
async function loadModels() {
  await page(`document.getElementById("load").click()`);
  await waitFor(`/Models ready|could not load/.test(document.getElementById("model-status").textContent)`, 30 * 60 * 1000, "models");
  expect(/Models ready/.test(await text("model-status")), `model load failed: ${await text("model-status")}`);
}
async function setOptions({ question = "", minimize = true, fill = "opaque" }) {
  await page(`(() => {
    const q = document.getElementById("question"); q.value = ${JSON.stringify(question)}; q.dispatchEvent(new Event("input", { bubbles: true }));
    const m = document.getElementById("minimize"); m.checked = ${minimize}; m.dispatchEvent(new Event("change", { bubbles: true }));
    const f = document.getElementById("fill"); f.value = ${JSON.stringify(fill)}; f.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
}
async function useFixture(options = {}) {
  await page(`(async () => { const f = await window.__fixture(${JSON.stringify(options)}); window.__current = f; window.__setFile(f.blob, "label.png", "image/png"); })()`);
}
async function analyze() {
  await page(`document.getElementById("analyze").click()`);
  await waitFor(`!document.getElementById("preview-section").hidden || /No redacted image/.test(document.getElementById("status").textContent)`, 180000, "analysis");
}
const coverage = () => page(`window.__coverage(window.__current.fields)`);
const answerRequests = () => requests.filter((r) => /^https?:/.test(r.url) && new URL(r.url).pathname === "/api/answer");
let sendsMade = 0;
const sendState = () => page(`({
  send: document.getElementById("send").disabled,
  approve: document.getElementById("approve").disabled,
  approved: document.getElementById("approve").checked,
  blocked: !document.getElementById("send-blocked").hidden,
  status: document.getElementById("send-status").textContent,
  answer: document.getElementById("answer-box").hidden ? null : document.getElementById("answer").textContent,
})`);
const approve = () => page(`(() => { const a = document.getElementById("approve"); a.checked = true; a.dispatchEvent(new Event("change", { bubbles: true })); })()`);
async function sendApproved() {
  await page(`document.getElementById("send").click()`);
  sendsMade += 1;
  await sleep(100);
  await waitFor(`!document.getElementById("send-status").textContent.startsWith("Sending")`, 240000, "send");
}
const masksApplied = async () => Number((await text("summary")).match(/^(\d+) masks/)?.[1] ?? NaN);

// ---------------------------------------------------------------- scenarios

await send("Page.enable");
await send("Network.enable");
await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
await send("Page.navigate", { url: URL_BASE });
await sleep(1500);
await freshPage();

await scenario("model load failure blocks processing", async () => {
  await send("Network.setCacheDisabled", { cacheDisabled: true });
  await send("Network.setBlockedURLs", { urls: ["*paddle*", "*.onnx*", "*.tar*", "*huggingface*", "*hf.co*", "*.tflite*", "*mediapipe*", "*tasks-vision*"] });
  await page(`document.getElementById("load").click()`);
  await waitFor(`/Models ready|could not load/.test(document.getElementById("model-status").textContent)`, 120000, "model status");
  const status = await text("model-status");
  await send("Network.setBlockedURLs", { urls: [] });
  await send("Network.setCacheDisabled", { cacheDisabled: false });
  expect(/could not load/.test(status), `expected a load failure, got: ${status}`);
  expect(await page(`document.getElementById("analyze").disabled`), "analyze should stay disabled");
  return { status: "blocked" };
});

await freshPage();
await scenario("models load locally", async () => {
  const before = Date.now();
  await loadModels();
  return { seconds: Math.round((Date.now() - before) / 1000) };
});

await scenario("privacy-only redaction masks every private field and passes PNG checks", async () => {
  await setOptions({ question: "" });
  await useFixture();
  await analyze();
  expect(!(await hidden("preview-section")), `no preview: ${await text("status")}`);
  const cover = await coverage();
  const privateIds = Object.entries(await page(`window.__current.fields`)).filter(([, f]) => f.role === "private").map(([id]) => id);
  const missed = privateIds.filter((id) => cover[id] < 0.9);
  expect(missed.length === 0, `private fields not covered: ${missed.join(", ")}`);
  expect(cover.expiry < 0.2 && cover.drug < 0.2, "evidence should stay visible without a question");
  const info = pngInfo(await page(`window.__pngBytes()`));
  expect(info.signature && info.inflates, "invalid PNG");
  expect(info.width === 1100 && info.height === 760, `dimensions ${info.width}x${info.height}`);
  const extra = info.chunks.filter((c) => !["IHDR", "IDAT", "IEND"].includes(c));
  expect(extra.length === 0, `unexpected PNG chunks: ${extra.join(", ")}`);
  expect(await hidden("outgoing"), "no question means no outgoing question box");
  return { masks: await masksApplied(), privateFields: privateIds.length, chunks: info.chunks };
});

await scenario("question-aware redaction keeps only the answer evidence", async () => {
  await setOptions({ question: "What is the expiry date?", minimize: true });
  await useFixture();
  await analyze();
  expect(!(await hidden("preview-section")), `no preview: ${await text("status")}`);
  const cover = await coverage();
  expect(cover.expiry < 0.2, `expiry covered ${cover.expiry}`);
  for (const id of ["name", "address", "phone", "email", "member", "dob"]) expect(cover[id] >= 0.9, `${id} visible`);
  expect(cover.pharmacy >= 0.9 && cover.drug >= 0.9 && cover.storage >= 0.9, "unneeded text should be hidden");
  expect(/Kept \d+ lines? with the expiry date/.test(await text("query-review")), "query review note missing");
  expect((await text("outgoing-question")) === "What is the expiry date?", "outgoing question differs");
  return { masks: await masksApplied() };
});

await scenario("without minimising, a supported question leaves non-private text visible", async () => {
  await setOptions({ question: "What is the expiry date?", minimize: false });
  await useFixture();
  await analyze();
  const cover = await coverage();
  expect(cover.expiry < 0.2 && cover.pharmacy < 0.2 && cover.drug < 0.2, "non-private text was hidden");
  expect(/Found text for the expiry date/.test(await text("query-review")), "review note missing");
});

await scenario("editing the question discards the reviewed image", async () => {
  expect(!(await hidden("preview-section")), "precondition: a reviewed image");
  await page(`(() => { const q = document.getElementById("question"); q.value += " Please"; q.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  expect(await hidden("preview-section"), "preview still shown after the question changed");
  expect(!(await page(`document.getElementById("download").getAttribute("href")`)), "download link survived");
  expect(/question changed/.test(await text("status")), "no invalidation message");
});

await scenario("private data in the question is flagged", async () => {
  await setOptions({ question: "Is this for jo.fictional@example.com, what is the expiry date?" });
  await useFixture();
  await analyze();
  expect(/appears to contain: email address/.test(await text("query-review")), `review: ${await text("query-review")}`);
});

await scenario("private data in the question blocks sending", async () => {
  const state = await sendState();
  expect(state.blocked && state.approve && state.send, `send not blocked: ${JSON.stringify(state)}`);
});

await scenario("sending needs approval, and changing the image withdraws it", async () => {
  await setOptions({ question: "What is the expiry date?" });
  await useFixture();
  await analyze();
  let state = await sendState();
  expect(state.send && !state.approve && !state.approved, `send available before approval: ${JSON.stringify(state)}`);
  await approve();
  state = await sendState();
  expect(!state.send, "send still disabled after approval");
  await page(`(() => { const f = document.getElementById("fill"); f.value = "smooth"; f.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  await waitFor(`/Redacted image ready/.test(document.getElementById("status").textContent)`, 60000, "re-render");
  state = await sendState();
  expect(!state.approved && state.send, `approval survived a new artifact: ${JSON.stringify(state)}`);
  await page(`(() => { const f = document.getElementById("fill"); f.value = "opaque"; f.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  await waitFor(`/Redacted image ready/.test(document.getElementById("status").textContent)`, 60000, "re-render");
  expect(answerRequests().length === 0, "a request was sent without approval");
});

await scenario("unreachable answer server fails closed with a message", async () => {
  await send("Network.setBlockedURLs", { urls: ["*/api/answer*"] });
  try {
    await approve();
    await sendApproved();
  } finally {
    await send("Network.setBlockedURLs", { urls: [] });
  }
  const state = await sendState();
  expect(/not reachable/.test(state.status), `status: ${state.status}`);
  expect(state.answer === null, "an answer was shown");
  expect(!state.approved && state.send, "approval was not used up");
});

await scenario("approved send carries exactly the shown image and question", async () => {
  const healthy = await page(`fetch("/api/health", { cache: "no-store" }).then((r) => r.ok).catch(() => false)`);
  if (!healthy) return { skipped: true, reason: "answer server not running (docs/SETUP.md)" };
  const before = answerRequests().length;
  const started = Date.now();
  await approve();
  await sendApproved();
  const state = await sendState();
  expect(state.answer !== null, `no answer: ${state.status}`);
  const sent = answerRequests().slice(before);
  expect(sent.length === 1, `expected one request, saw ${sent.length}`);
  const posted = JSON.parse((await send("Network.getRequestPostData", { requestId: sent[0].id })).result.postData);
  expect(Object.keys(posted).sort().join() === "image,question", `fields: ${Object.keys(posted)}`);
  expect(posted.question === (await text("outgoing-question")), "sent question differs from the shown one");
  expect(posted.image === (await page(`window.__pngBytes()`)), "sent image differs from the preview bytes");
  return { seconds: Math.round((Date.now() - started) / 100) / 10, answerHasExpiryYear: state.answer.includes("2027") };
});

await scenario("unsupported question falls back to privacy-only masks", async () => {
  await setOptions({ question: "Can I take this with food?" });
  await useFixture();
  await analyze();
  const cover = await coverage();
  expect(/not supported yet/.test(await text("query-review")), "fallback note missing");
  expect(cover.drug < 0.2 && cover.expiry < 0.2, "fallback should not hide non-private text");
  expect(cover.name >= 0.9, "private name visible");
});

await scenario("manual mask adds a checked mask and undo removes it", async () => {
  await setOptions({ question: "" });
  await useFixture();
  await analyze();
  const before = await masksApplied();
  const rect = await page(`(() => { const o = document.getElementById("mask-overlay"); o.scrollIntoView({ block: "center" }); const r = o.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
  // Drag over the drug line, which is not private and so not masked.
  const field = await page(`window.__current.fields.drug.box`);
  const sx = rect.x + (field.x - 4) * rect.w / 1100;
  const sy = rect.y + (field.y - 4) * rect.h / 760;
  const ex = rect.x + (field.x + field.width + 4) * rect.w / 1100;
  const ey = rect.y + (field.y + field.height + 4) * rect.h / 760;
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x: sx, y: sy, button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: ex, y: ey, button: "left" });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: ex, y: ey, button: "left", clickCount: 1 });
  await waitFor(`/1 added by you/.test(document.getElementById("summary").textContent)`, 30000, "manual mask");
  expect((await masksApplied()) === before + 1, "mask count did not grow by one");
  expect((await coverage()).drug >= 0.9, "manual mask does not cover the dragged area");
  await page(`document.getElementById("undo-mask").click()`);
  await waitFor(`!/added by you/.test(document.getElementById("summary").textContent) && !document.getElementById("preview-section").hidden`, 30000, "undo");
  expect((await masksApplied()) === before, "undo did not restore the count");
  expect((await coverage()).drug < 0.2, "undo left the mask");
});

await scenario("smooth fill re-renders and passes its exact check", async () => {
  await page(`(() => { const f = document.getElementById("fill"); f.value = "smooth"; f.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  await waitFor(`/smooth fill/.test(document.getElementById("summary").textContent)`, 60000, "smooth render");
  expect(!(await hidden("preview-section")), `no preview: ${await text("status")}`);
  const cover = await coverage();
  expect(cover.name < 0.5, "smooth fill should not be black");
  const info = pngInfo(await page(`window.__pngBytes()`));
  expect(info.chunks.every((c) => ["IHDR", "IDAT", "IEND"].includes(c)), "unexpected chunks");
  await page(`(() => { const f = document.getElementById("fill"); f.value = "opaque"; f.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  await waitFor(`!/smooth fill/.test(document.getElementById("summary").textContent) && !document.getElementById("preview-section").hidden`, 60000, "opaque render");
});

for (const rotation of [30, 7]) {
  await scenario(`label rotated ${rotation}° still masks private fields`, async () => {
    await setOptions({ question: "" });
    await useFixture({ rotation });
    await analyze();
    expect(!(await hidden("preview-section")), `no preview: ${await text("status")}`);
    const cover = await coverage();
    const missed = ["name", "address", "phone", "email", "member", "dob"].filter((id) => cover[id] < 0.9);
    expect(missed.length === 0, `not covered: ${missed.join(", ")}`);
    // Category names only, so over-redaction can be traced to a detector.
    const summary = await text("summary");
    return { masks: Number(/^(\d+) masks/.exec(summary)?.[1]), detected: /Detected: ([^.]*)\./.exec(summary)?.[1], unreadMasked: /Unread text/.test(summary) };
  });
}

await scenario("pilot rotated sticker masks every private field", async () => {
  // The Phase 1 pilot's 7° sticker, rendered by @qavpe/pilot through the dev server.
  const pilot = "/@fs/" + fileURLToPath(new URL("../../../packages/pilot/src/index.ts", import.meta.url)).replaceAll("\\", "/").replace(/^\//, "");
  await setOptions({ question: "" });
  await page(`(async () => {
    const { PILOT_SCENES, renderScene } = await import(${JSON.stringify(pilot)});
    const scene = PILOT_SCENES.find((s) => s.id === "rotated-sticker");
    const canvas = document.createElement("canvas");
    canvas.width = scene.width; canvas.height = scene.height;
    const { annotations } = renderScene(canvas.getContext("2d"), scene);
    const fields = {};
    annotations.forEach((a, i) => { fields[a.role + "-" + i] = { polygon: a.polygon.map((p) => [p.x, p.y]) }; });
    window.__current = { fields };
    window.__setFile(await new Promise((r) => canvas.toBlob(r, "image/png")), "sticker.png", "image/png");
  })()`);
  await analyze();
  expect(!(await hidden("preview-section")), `no preview: ${await text("status")}`);
  const cover = await coverage();
  const missed = Object.entries(cover).filter(([id, c]) => id.startsWith("sensitive") && c < 0.9).map(([id]) => id);
  const damaged = Object.entries(cover).filter(([id, c]) => id.startsWith("evidence") && c > 0.1).map(([id]) => id);
  expect(missed.length === 0, `private fields not covered: ${missed.join(", ")}`);
  expect(damaged.length === 0, `evidence masked: ${damaged.join(", ")}`);
  return { privateFields: Object.keys(cover).filter((id) => id.startsWith("sensitive")).length };
});

await scenario("unsupported file type is rejected without output", async () => {
  await page(`window.__setFile(new Blob(["GIF89a not an accepted format"], { type: "image/gif" }), "x.gif", "image/gif")`);
  await page(`document.getElementById("analyze").click()`);
  await waitFor(`/No redacted image/.test(document.getElementById("status").textContent)`, 30000, "rejection");
  expect(/PNG, JPEG, WebP, or AVIF/.test(await text("status")), await text("status"));
  expect(await hidden("preview-section"), "preview shown");
});

await scenario("oversized file is rejected without output", async () => {
  await page(`(() => { const b = new Uint8Array(21 * 1024 * 1024); b.set([137, 80, 78, 71, 13, 10, 26, 10]); window.__setFile(new Blob([b], { type: "image/png" }), "big.png", "image/png"); })()`);
  await page(`document.getElementById("analyze").click()`);
  await waitFor(`/No redacted image/.test(document.getElementById("status").textContent)`, 30000, "rejection");
  expect(/20 MB/.test(await text("status")), await text("status"));
});

await scenario("corrupt PNG fails closed", async () => {
  await page(`(() => { const b = new Uint8Array(4096); b.set([137, 80, 78, 71, 13, 10, 26, 10]); window.__setFile(new Blob([b], { type: "image/png" }), "bad.png", "image/png"); })()`);
  await page(`document.getElementById("analyze").click()`);
  await waitFor(`/No redacted image/.test(document.getElementById("status").textContent)`, 30000, "rejection");
  expect(await hidden("preview-section"), "preview shown");
});

await scenario("changing the file during analysis drops the stale result", async () => {
  await setOptions({ question: "" });
  await useFixture();
  await page(`document.getElementById("analyze").click()`);
  await sleep(300);
  await useFixture({ kind: "carton" });
  await sleep(8000);
  expect(await hidden("preview-section"), "a stale result was shown for the replaced file");
  await analyze();
  const fields = await page(`Object.keys(window.__current.fields).join(",")`);
  expect(fields.includes("batch") && !(await hidden("preview-section")), "new file did not process");
});

await scenario("clear session unloads models and removes the artifact", async () => {
  await page(`document.getElementById("cancel").click()`);
  expect(await hidden("preview-section"), "preview still shown");
  expect(/not loaded/.test(await text("model-status")), "models still loaded");
  expect(await page(`document.getElementById("file").files.length === 0`), "file still selected");
  expect(await page(`document.getElementById("analyze").disabled`), "analyze enabled without models");
});

await scenario("no request carried a body or went to an unexpected host", async () => {
  const allowed = [new URL(URL_BASE).host, "cdn.jsdelivr.net", "huggingface.co", "storage.googleapis.com"];
  // The only body allowed is an approved POST to this origin's /api/answer.
  const sends = answerRequests().filter((r) => r.method === "POST" && new URL(r.url).host === new URL(URL_BASE).host);
  const withBody = requests.filter((r) => r.hasBody && !sends.includes(r));
  expect(sends.length <= sendsMade, `${sends.length} answer requests for ${sendsMade} approved sends`);
  const hosts = [...new Set(requests.filter((r) => /^https?:/.test(r.url)).map((r) => new URL(r.url).host))];
  const unexpected = hosts.filter((h) => !allowed.some((a) => h === a || h.endsWith(".huggingface.co") || h.endsWith(".hf.co")));
  expect(withBody.length === 0, `requests with a body: ${withBody.length}`);
  expect(unexpected.length === 0, `unexpected hosts: ${unexpected.join(", ")}`);
  return { requests: requests.length, answerRequests: sends.length, approvedSends: sendsMade, hosts };
});

// ---------------------------------------------------------------- report

/** Commit of the checked-out code, marked "-dirty" when tracked files differ. */
function revision() {
  const git = (...gitArgs) => execFileSync("git", gitArgs, { cwd: dirname(fileURLToPath(import.meta.url)), encoding: "utf8" }).trim();
  try {
    return git("rev-parse", "--short", "HEAD") + (git("status", "--porcelain", "--untracked-files=no") ? "-dirty" : "");
  } catch {
    return null;
  }
}

const version = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
const report = {
  reportVersion: "web-e2e@1",
  generatedAt: new Date().toISOString(),
  revision: revision(),
  browser: version.Browser,
  platform: process.platform,
  url: URL_BASE,
  summary: { pass: results.filter((r) => r.outcome === "pass").length, fail: results.filter((r) => r.outcome === "fail").length, knownIssue: results.filter((r) => r.outcome === "known-issue").length, skipped: results.filter((r) => r.outcome === "skipped").length },
  results,
};
if (args.report) {
  mkdirSync(dirname(args.report), { recursive: true });
  writeFileSync(args.report, JSON.stringify(report, null, 2) + "\n");
}
console.log(JSON.stringify(report.summary));
// Let the socket close before exiting; exiting mid-close aborts Node on Windows.
await new Promise((resolve) => { socket.addEventListener("close", resolve, { once: true }); socket.close(); setTimeout(resolve, 2000); });
chrome.kill();
process.exitCode = report.summary.fail ? 1 : 0;
