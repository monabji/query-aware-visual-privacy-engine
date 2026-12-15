# Development setup

## Requirements

- Node.js 24 (see `.nvmrc`; 22 or later is supported) and npm 11.
- A Chromium-based desktop browser for the feasibility harness. Other browsers are part of the support matrix in `docs/SCOPE.md` and may lack WebGPU or memory measurement.

## Install

```bash
npm install
```

## Checks

```bash
npm run typecheck
```

```bash
npm test
```

End-to-end checks of the web app in a real browser are described in `E2E.md`.

`npm test` runs the Vitest suites for `@qavpe/core` (geometry, sensitive-text detection, intent parsing, grounding, mask planning, container inspection, statistics) and `@qavpe/pilot` (scene integrity, render geometry, the stress-set generator, and element scoring).

## Feasibility harness

```bash
npm run harness
```

Open `http://localhost:5173`. Then:

1. **Load models.** The first load downloads model weights and language data from the hosts listed in `research/manifests/models.json` and caches them in the browser. Later loads come from the cache. Runtime code (OCR worker and core, MediaPipe and ONNX Runtime WASM) is served from the dev server.
2. **Run pilot.** This renders the synthetic scenes, runs every local stage, scores the results against render-time ground truth, builds clean artifacts, and checks them.
3. **Download report JSON.** The report contains environment details, timings, counts, and network summaries. It contains no image content or text. Committed results record the browser engine and version in place of the raw user-agent string.

The report's `harnessRevision` is the commit at dev-server start. Restart the server after committing so that recorded runs carry the correct revision. Keep the browser window visible during measurement, because background tabs are throttled.

To compare backends, reload the page and choose WebGPU or WASM before loading. A failed model session can affect later sessions in the same page, so measure each backend in a fresh page. To measure a cold start, clear the site's storage in the browser's developer tools before loading.

The dev server sends `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`. These headers enable threaded WASM and whole-page memory measurement. The page's Content-Security-Policy limits network access to this origin and the declared model-asset hosts.

## Component benchmark

```bash
npm run fetch:handwriting-models --workspace @qavpe/web
npm run harness
```

Open `http://localhost:5173/benchmark.html`. The fetch command is needed once, because the benchmark loads the same pinned PP-OCRv5 archives as the web app.

1. **Load models.** This loads Tesseract, PP-OCRv5 and BERT NER on WASM.
2. **Run benchmark.** The seed and variant count select the stress set; the defaults reproduce the committed run. The residual read check re-reads each masked artifact with both OCR engines, which adds four OCR passes per scene.
3. **Download report JSON.** Save measured runs under `research/results/` with the date and `benchmark` in the file name, and replace the user-agent string with the browser engine and version before committing.

Method, metrics and current results are in `BENCHMARK.md`. The same revision and visibility rules as the feasibility harness apply.

## Local review app

```bash
npm run fetch:handwriting-models --workspace @qavpe/web
npm run dev --workspace @qavpe/web
```

The fetch command downloads two official model archives to the app's `public/models` directory and verifies pinned SHA-256 digests. They are omitted from Git. Open the local URL printed by Vite (usually `http://localhost:5173`). Load models, choose a PNG, JPEG, WebP, or AVIF image, then click **Redact private info**. Review the checked PNG, drag across missed details to add masks, and download it. Printed and handwritten text use the same experimental local path. Type a question before redacting to keep only the text it needs. See `HANDWRITING.md` for handwriting evidence and limits.

### Answers from the local model (optional)

Sending needs the local answer server (D25). It uses the evaluation virtual environment from `EVALUATION.md` (Python with `torch`, `transformers` and `Pillow`) and the SmolVLM weights already in the local Hugging Face cache:

```bash
<eval-venv>/Scripts/python -I apps/answer-server/server.py --preload
```

It listens on `127.0.0.1:8765`, and the dev server forwards `/api` to it (set `QAVPE_ANSWER_SERVER` to change the address). In the app, after redacting with a question, tick the approval box and click **Send for answer**. Only the checked PNG and that exact question are sent. Without the server, sending fails with a message and nothing else changes. Validation tests: `python -I apps/answer-server/test_server.py`.

The first model load may require roughly 156 MB of downloads on the WASM path, based on the Phase 1 desktop measurement. A browser that cannot load every required stage blocks processing. The app currently has no evaluated support beyond the measured desktop Chromium configuration in `docs/SCOPE.md`.

## Repository layout

| Path | Contents |
| --- | --- |
| `packages/core` | Shared contracts and pure, environment-independent logic, with tests |
| `packages/pilot` | Synthetic pilot scenes, seeded stress set, renderer, element scoring, and tests |
| `apps/feasibility-harness` | Browser research harness: shared local model adapters, Phase 1 feasibility page, component benchmark page |
| `apps/web` | Local still-image review app with approval and send, in progress |
| `apps/answer-server` | Local answer server (SmolVLM-500M) behind `POST /api/answer`, with validation tests |
| `research/eval` | Offline evaluation scripts (real-photo scoring, inpainting benchmark in `INPAINTING.md`; the benchmark also needs `opencv-python-headless` and `rapidocr_onnxruntime` in the evaluation virtual environment) |
| `research/manifests` | Pinned model and dataset manifests |
| `research/results` | Content-free measured results |
| `docs` | Project documentation |
