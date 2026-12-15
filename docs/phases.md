# Implementation phases

## How to use this plan

Proceed in dependency order and record evidence at each exit gate. Use small deliverables with real local processing. Keep incomplete gates open and mark work as planned, in progress, blocked, or complete. A phase is complete only when its stated deliverables exist and its relevant checks pass. Documentation does not establish app functionality.

The six-month outline comes from the source worklet and is a planning guide, not an agreed deadline or a reason to skip quality gates. Phase 1 is complete on a narrowed scope; no application phase is complete yet. Future dates, budget, device matrix, dataset size, provider, and numeric quality targets remain unselected.

## Status

| Phase | Status | Evidence or next action |
| --- | --- | --- |
| 0: Project instructions | Complete | Root `AGENTS.md` and eight canonical Markdown files in `docs/`; based on full chat and 14-slide deck |
| 1: Scope, research, and browser feasibility | Complete (narrowed scope), 2026-11-06 | Every required stage runs locally on desktop Chromium via WASM; visual grounding infeasible and dropped; faces provisional. See the completion record below and `docs/FEASIBILITY_RESULTS.md` |
| 2: Local still-image application | In progress, 2026-12-01 | `apps/web` has local model loading, image decode, OCR, sensitive-text/face detection, opaque PNG rendering, and byte checks. End-to-end browser checks pass on desktop Chrome (`docs/E2E.md`, 2026-12-04). Broader device evidence remains open |
| 3: Query-aware policy and exact preview | In progress, 2026-12-03 | The web app takes a typed question, reviews it locally, keeps only the grounded answer evidence visible for supported field questions (`keep-evidence@1`, D19), reports conflicts with `field-conflict@1`, and shows the exact outgoing question. End-to-end checks cover question review, invalidation on edit and stale results (`docs/E2E.md`). Approval bound to the exact PNG bytes and question, destination preview, one-send approvals and invalidation on any change are in place and tested (D25, `docs/E2E.md`). Field-level disclosure review and real-photo evaluation remain open |
| 4: Hosted VLM answer path | In progress, 2026-12-04 | A local stand-in works end to end: `apps/answer-server` runs SmolVLM-500M on this machine behind a validated `POST /api/answer` (D25). Provider selection, terms, credentials and hosted integration evidence remain open |
| 5: Benchmark and method refinement | Planned; component benchmark and first real-photo run in place, 2026-12-04 | Synthetic stress-set component comparison measured (`docs/BENCHMARK.md`). First real-photo run on 792 public images with a local VLM and CLIP (`docs/EVALUATION.md`, D23): masks change 32–53% of answers on masked images, over-redaction and object-level coverage are open. Grouped splits and the final comparison with the hosted model still require Phase 4 |
| 6: Research package and supported release | Planned | Requires held-out evidence and documented limitations |
| Extensions: Voice, video, wrappers | Deferred | Separate feasibility and authorization/scope decisions after the core gates |

## Phase 0: Project instructions

Deliverables: all agreed instruction files, a coherent source/decision map, accepted privacy boundaries, provisional model choices, and this phase sequence. Keep `AGENTS.md` at the root and supporting Markdown under `docs/`.

Exit gate: instructions distinguish current status from planned implementation, later user choices from superseded proposals, and hypotheses from measured findings. All referenced local documents exist and cross-links resolve. No software or benchmark accomplishment is implied.

## Phase 1: Scope, related work, and browser feasibility

Work:

- Read the required docs and compare directly related work, including ReVision. Record a defensible proposed difference before asserting novelty.
- Select a small initial task set, sensitive categories, supported language/script, formats, input limits, and browser/device matrix. Keep precise text extraction distinct from medical advice.
- Create a small consented/synthetic pilot with overlapping relevant and private fields and multiple questions per scene.
- Build a minimal browser feasibility page/harness for local OCR, face detection, query grounding, optional segmentation, and final encoding. This is web work, not a desktop-app prototype.
- Confirm actual runtime/model compatibility, licenses, resource costs, output geometry, cold/warm latency, and failure behavior. Keep original images local during this work.
- Record framework/runtime/model decisions, pilot annotations, evaluation metrics, and a plan to set numeric gates before held-out experiments.

Deliverables: browser feasibility evidence, initial model manifest, scope/browser support decision, related-work comparison, pilot dataset/annotation guide, and updated decisions.

Exit gate: at least one feasible local path for each required stage on the declared initial targets, or a candidly narrowed support scope that still respects the user-approved architecture. No hidden cloud fallback. A full UI scaffold without feasible local processing does not pass this phase.

## Phase 2: Local still-image application

Work:

- Scaffold the selected web app and create `docs/DESIGN.md` when UI work starts. Implement selection, local decoding, normalized orientation, model loading, and explicit session state.
- Integrate real local OCR/sensitive-text and visual detection for the chosen categories. Retain canonical geometry through crops and resizing.
- Add conservative opaque masking, clean output encoding, metadata removal, and local output decoding/checks.
- Add cancellation, reset, model-loading errors, unsupported-case behavior, and resource cleanup. Separate model assets from user content.
- Keep outbound VLM calls disabled until the approval flow is implemented in Phase 3.

Deliverables: working web application with a local sanitization path, meaningful targeted checks, supported-format/category documentation, and actual setup commands in `docs/README.md`.

Exit gate: original data stays local across selection, errors, reset, and processing; real masks align with image content; metadata is removed; mandatory-stage failure blocks sharing. Clearly labeled fixtures cannot serve as integration evidence.

## Phase 3: Query-aware policy and exact preview

Work:

- Add constrained local query parsing and grounding. Keep relevance and sensitivity independent.
- Implement field-level conflict decisions, safe defaults, local correction/recrop, clarification, and specific disclosure review where allowed.
- Review the outgoing question for private text. Prepare one immutable output artifact and show that exact artifact, question, and destination.
- Add final checks, stale-job protection, approval invalidation, and the only allowed transition to a send-capable state.
- Evaluate paired queries and challenging overlapping regions using pilot annotations.

Deliverables: complete local flow through preview and approval, documented policy version, targeted checks for conflict/race/approval behavior, and updated product acceptance evidence.

Exit gate: a relevant prescription does not automatically reveal a name; edits invalidate approval; failed checks block upload; the question and image both match preview. No app action can silently send raw content to repair a failure.

## Phase 4: Hosted VLM answer path

Work:

- Verify current serving support, license, revision visibility, privacy/retention terms, and cost for candidate providers. Prepare configuration within the user's existing authorization; do not create paid commitments by assumption.
- Implement one server adapter with credentials kept private, bounded payload validation, destination allowlists, content-free errors, and no user-content logging/storage.
- Send only the explicit approved request. Ask the VLM to use visible evidence and abstain when it cannot read the answer.
- Add response validation, safe answer rendering, cancellation, timeout/rate-limit handling, and sanitized-only retries.
- Inspect the complete network path and run controlled end-to-end examples, including failures, using permitted data.

Deliverables: actual approved-image-to-answer flow, provider manifest/terms record, configuration instructions, and integration evidence.

Exit gate: backend/provider receive only approved output content; no API key reaches the frontend; responses are real and not fabricated; provider failures never widen disclosure. Backend validation is not described as proof of correct client redaction.

## Phase 5: Benchmark and method refinement

Work:

- Finalize and review annotations, licenses, consent, scene-grouped splits, hard cases, and paired-query examples. Freeze the held-out split.
- Select validation-based thresholds and numeric quality/resource gates before final test evaluation.
- Implement the baselines and ablations in `RESEARCH_PLAN.md`, including fixed redaction, query-only alternatives, the naive relevance exemption, and compatible text-rewriting comparisons.
- Compare candidate answer VLMs separately from policy comparisons. Preserve matched prompts/configuration for primary method comparisons.
- Measure privacy, answer accuracy, coverage, necessary-evidence retention, intervention burden, browser compatibility, timing, memory, and cost.
- Review errors, improve the method on development data, then freeze a final configuration. Re-evaluate converted/quantized models rather than inheriting their original scores.

Deliverables: reproducible manifests, aggregate results and uncertainty, privacy–utility curves, ablation findings, failure taxonomy, and a supported contribution statement.

Exit gate: gains are demonstrated under matched conditions or the contribution is revised honestly; blocked cases remain in denominators; no raw private product data is used without separate research permission; no test-set tuning or fabricated results.

## Phase 6: Research package and supported release

Work:

- Complete the manuscript/method description, related-work positioning, system diagram, annotation guide, data/model statements, reproducibility instructions, and limitations.
- Package distributable code, configs, and permitted research artifacts. Keep restricted data and credentials out of published material.
- Align product support claims with measured browsers, categories, languages, and quality gates. Document unresolved misses and user-review requirements.
- Prepare release/deployment artifacts. Publish, incur ongoing costs, distribute data, or submit a paper only within explicit user authorization.

Deliverables: concrete reviewable research/release package and a working supported demo.

Exit gate: another authorized researcher can follow the instructions to reproduce the reported setup, and claims match evidence. Documentation cannot promise acceptance by a venue.

## Deferred extensions

| Extension | Required gate |
| --- | --- |
| Voice | Verifiably local recording/transcription, language/noise evaluation, transcript privacy review |
| Live camera preview | Redetection plus tracking, scene-change handling, no unprotected transmitted frames, measured temporal leakage/flicker/latency |
| Phone/desktop wrappers | Reused contracts/UI plus verified camera permissions, model execution, storage, and native-adapter behavior |
| Local answering | A working local model with independent quality/resource evaluation; blocked requests never fall back to cloud originals |
| Inpainting | Immutable removal of original pixels, leakage probes, factual-distortion evaluation, and clear generated-content treatment |
| Multilingual/fine-tuned models | Licensed/consented data, new benchmark slices, export/runtime reevaluation |

## Indicative six-month mapping

Month 1: Phase 1. Month 2: Phase 2 and ongoing annotation. Month 3: Phases 3–4. Month 4: complete core integration and begin controlled comparisons. Month 5: Phase 5, refinement and final frozen evaluation. Month 6: Phase 6. Extensions proceed only when core evidence supports them. This mapping can change without redefining the phase gates.

## Completion record format

For each phase update, record date, status, deliverable paths, relevant code/config revisions, checks actually performed, observations, unresolved issues, and the next dependent action. Keep records free of user images, questions, answers, private OCR, or content hashes. Do not mark complete merely because time ran out.

## Completion records

### Inpainting benchmark, 2026-12-16 (supports Phase 5 and the inpainting extension)

- Status: measured; inpainting extension gate partly met (leakage probes and comparison with standard approaches done; learned inpainting not measured).
- Deliverables: `research/eval/inpaint_methods.py`, `research/eval/inpaint_bench.py`, `research/eval/test_inpaint_methods.py`, `docs/INPAINTING.md`, `research/results/2026-12-16-inpaint-benchmark.json`, D28.
- Checks performed: 6/6 method tests (only masked pixels change; fills ignore hidden pixels; blur and pixelation do not; deblur attack sharpens). Benchmark on 60 synthetic prescriptions (360 private fields with known text) and 30 VizWiz-Priv photos, 8 methods plus 2 deblur attacks, RapidOCR and SmolVLM attackers, a dictionary re-identification attack, CLIP similarity, dose and directions answers.
- Observations: every method stops generic OCR and the answer model; blur and pixelation are re-identified on 77–99 % of fields by a dictionary attack (chance 2.1 %); smooth fill, Telea and NS are as private as black and answered dose questions on 86.7 % of pages against 81.7 % for black (not significant).
- Unresolved: LaMa weights not approved for download; masks were ground truth, so detection misses are outside these numbers; one small answer model.
- Next: LaMa (if approved) with phantom-text and factual-distortion checks; repeat on BIV-Priv-Seg once acquired.

### Approved send to a local answer server, 2026-12-04 (supports Phases 3 and 4)

- **Deliverables:**
  - local answer server with request validation (`apps/answer-server/server.py`) and its unit tests (`test_server.py`);
  - approval, send, stop and answer display in `apps/web`, with the egress guard kept for every other request;
  - four new end-to-end scenarios (`docs/E2E.md`);
  - clean clinical theme (`docs/DESIGN.md`, D26);
  - decisions D25 to D27.
- **Checks performed:** 
  - 23 end-to-end scenarios on desktop Chrome 158 (Windows, WASM) with the answer server running, all passing in two runs (`research/results/2026-12-04-web-e2e-send.json`, code at `5ef433f`; "-dirty" there marks only uncommitted docs);
  - the sent request was compared with the preview: exactly `image` and `question`, the shown question, and byte-identical PNG; 2 answer requests for 2 approved sends, and no other request carried a body;
  - answer-server validation tests (6), workspace typecheck, and the core and pilot Vitest suites (76 and 32 tests).
- **Observations:** on a synthetic printed prescription, with only the dose line kept visible, the local model answered the dose correctly in about 2 seconds on CPU.
- **Unresolved:** the answering model is a small local stand-in, not a hosted provider; no provider terms, credentials, rate limits or retention have been checked; answer quality on minimised real photos is unmeasured.
- **Next dependent action:** pick a hosted provider with Samsung, then swap the server adapter and repeat these checks.


### Web app end-to-end checks, 2026-12-04 (supports Phases 2 and 3)

- **Deliverables:**
  - browser runner (`apps/web/e2e/run.mjs`, `npm run e2e --workspace @qavpe/web`);
  - method, scenarios and limits (`docs/E2E.md`);
  - report (`research/results/2026-12-04-web-e2e.json`);
  - same-row and tilted-row label matching (`packages/core/src/text/sensitive-patterns.ts`);
  - decision D24.
- **Checks performed:**
  - 18 scenarios on desktop Chrome 158 (Windows, WASM) against the dev server, passing in consecutive runs;
  - coverage measured on the app's output PNGs, PNG chunks walked independently, and all requests audited;
  - the output PNGs inspected by eye;
  - workspace typecheck and the core and pilot Vitest suites (76 and 26 tests), including new tests for same-row and tilted values.
- **Observations:**
  - the first runs found that values printed to the right of their labels were missed and the next line in OCR order was masked instead, which left a name and a birth date visible;
  - a 7° tilt still lost the birth date until rows were measured along the reading direction;
  - at 30°, two blank areas are masked as unread text (over-redaction).
- **Unresolved:** one synthetic layout, one browser and machine; no approval, destination or send step exists to test yet.
- **Next dependent action:** extend the runner to the approval and send path when Phase 4 adds it.
- **Follow-up, same day:** the 7° pilot sticker was rechecked. The harness pilot (Tesseract) still misses the name and address. The web app (PP-OCRv5) masks the name, phone and address fully (grid coverage 1.0 each) and leaves the expiry, strength and product name visible. The miss belongs to the Phase 1 measurement path, not the app. The scene is now a 19th end-to-end scenario.

### Component benchmark rerun, 2026-12-03: three fixes measured (supports Phases 2 and 5)

- **Deliverables:**
  - rotated-text masks (`packages/core/src/sanitize/mask-plan.ts`, `mask-plan@2`; geometry helpers in `geometry.ts`);
  - straightened second OCR pass (`apps/feasibility-harness/src/adapters/ocr-paddle.ts`);
  - label-joined value fix (`packages/core/src/text/sensitive-patterns.ts`);
  - report (`research/results/2026-12-03-benchmark-wasm.json`, revision `74f6541`);
  - before/after comparison (`docs/BENCHMARK.md`);
  - decision D18.
- **Checks performed:**
  - workspace typecheck, both production builds, and the core and pilot Vitest suites (64 and 26 tests);
  - new tests for oriented geometry, OCR outlines, rotated mask rasters and the joined `DOB:` value;
  - a 72-scene run on desktop Chromium/WASM, with no blocked requests or CSP violations, and outcome counts re-aggregated from the records;
  - the web app redacted a locally generated 30° fixture with masks that follow each line and leave neighbouring lines readable.
- **Observations:** app-pipeline recall rose from 93.5% to 99.6% [98.6, 99.9]; evidence damage fell from 15.3% to 0.7%; no private field stayed readable to either OCR engine after masking. The two misses are partly masked addresses at 60° and at low contrast.
- **Unresolved:** the stress set is near ceiling and was used to find the fixes; real photographs, faces, combined degradations, mixed or upside-down orientations, other browsers and phones remain unmeasured.
- **Next dependent action:** add harder held-out conditions to the stress set, then real-photo evaluation under Phase 4.

### Component benchmark, 2026-12-03: first measured run (supports Phases 2 and 5)

- **Deliverables:**
  - seeded stress set and stage-attributed scoring (`packages/pilot/src/stress.ts`, `scoring.ts`);
  - Wilson intervals (`packages/core/src/measure/stats.ts`);
  - benchmark page (`apps/feasibility-harness/benchmark.html`);
  - report (`research/results/2026-12-02-benchmark-wasm.json`, revision `aea4d59`);
  - method and findings (`docs/BENCHMARK.md`);
  - decision D17.
- **Checks performed:**
  - workspace typecheck and both production builds;
  - Vitest suites for core and pilot;
  - a 72-scene run on desktop Chromium/WASM with all models loaded, no blocked requests and no CSP violations;
  - the 6,480 per-element records re-aggregated offline to exactly the page's summaries.
- **Observations:**
  - the app pipeline (PP-OCRv5, patterns and NER) masked 93.5% [90.9, 95.3] of 504 synthetic private fields;
  - the best Tesseract pipeline masked 57.7%;
  - the misses come from 60° rotation, degraded birth-date labels and axis-aligned masks on rotated text.
- **Unresolved:** real photographs, faces, combined degradations, other browsers and phones, scene-level bootstrap intervals.
- **Next dependent action:** implement orientation handling, polygon masks and an error-tolerant birth-date rule, then rerun the benchmark against this baseline.

### Phase 2 handwriting extension, 2026-12-02: experimental, gate open

- **Deliverables in progress:** browser PP-OCRv5 adapter, local unread-region masking, exact checked PNG preview/download, pinned asset fetch, real-handwriting source and limits (`docs/HANDWRITING.md`).
- **Checks performed:** full workspace typecheck and web production build; local model archives hash-checked; desktop Chromium processed a real photographed GNHK note without private fields into a checked PNG. A second real note with a handwritten name produced a checked PNG with 6 masks after unread-region geometry was retained. Visual inspection found the name field and a second occurrence covered.
- **Further local check:** the unified redact-only UI processed a user-supplied 415 × 739 JPEG handwritten medical note into a checked PNG with 5 automatic masks. An additional dragged mask regenerated a checked PNG, and undo restored the prior count. The earlier unmappable NER span failure now masks its full OCR line. Visual inspection still found medical context and a signature visible before manual correction.
- **Unresolved:** real category recall beyond these smoke samples, handwritten OCR failures, CSP `unsafe-eval`, other browsers and phones. Manual correction is available but incomplete coverage remains possible. Phase 2 and later approval/egress gates remain open.


### Phase 1, 2026-11-06: complete on a narrowed scope

- **Deliverables:** browser feasibility harness (`apps/feasibility-harness`); feasibility evidence (`docs/FEASIBILITY_RESULTS.md`, `research/results/2026-11-06-feasibility-*.json`); model manifest (`research/manifests/models.json`); scope and browser support decision (`docs/SCOPE.md`); related-work comparison (`docs/RELATED_WORK.md`); synthetic pilot set with paired questions (`packages/pilot`, `pilot-scenes@2`) and annotation guide (`docs/ANNOTATION_GUIDE.md`); decisions D10–D14 (`docs/DECISIONS.md`).
- **Code revision:** branch `feat/phase-1-feasibility`. Measured runs used commits `3614d05` (WASM) and `2ddfa62` (WebGPU; no harness source change in between).
- **Checks performed:** 47 Vitest checks in `@qavpe/core` and 8 in `@qavpe/pilot`; TypeScript strict typecheck of all workspaces; two harness pilot runs (WASM and WebGPU) on desktop Chromium 152, Windows 11, with the page visible.
- **Observations:** OCR, rule-based and NER sensitive-text detection, face detection, text-anchor grounding, opaque masking, PNG encoding, and artifact checks all run locally. On the synthetic pilot, 13 of 15 sensitive elements were covered, all 12 questions parsed correctly, all 9 answerable questions were grounded, and all 5 artifacts passed the checks. OWL-ViT failed on both backends. MediaPipe telemetry was detected and blocked.
- **Unresolved (carried to Phase 2):** face accuracy on consented images; rotated-text OCR; other desktop and phone browsers; clean WebGPU timing; unpinned `config.json` request; real-photograph pilot; full reading of arXiv 2609.15671 before any novelty claim; numeric gates, which are to be set from the Phase 2 photo pilot and validation data before any held-out run.
- **Next dependent action:** Phase 2 scaffold (React with Vite per D10), creating `docs/DESIGN.md` when UI work starts.
