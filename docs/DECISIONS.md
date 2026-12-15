# Decisions and open questions

## How to read this record

This record synthesizes the project conversation and deck through 2026-10-22. **Accepted** reflects explicit user direction or the architecture the user approved. **Specification detail** makes that direction concrete and can be refined without changing its boundary. **Provisional** is an implementation default subject to evidence. **Hypothesis** requires research. **Deferred** belongs to later scope. **Superseded** identifies advice the user replaced.

All supporting Markdown files live in `docs/`. Root `AGENTS.md` is the entry point and instructs agents to read this folder. Do not maintain competing copies of the specs.

## Accepted direction

| ID | Decision | Reason and consequence |
| --- | --- | --- |
| D01 | Web app is the primary prototype | User rejected a desktop prototype and proposed wrappers later. Start with browser execution and a web interface. |
| D02 | Original images remain on the client during privacy processing | User approved the flow that sanitizes/checks locally and sends only reviewed output. Remote raw-image redaction is not an implicit fallback. |
| D03 | Existing hosted VLMs may answer sanitized requests | User asked for hosted models and precise outputs, then accepted the resulting architecture. No specific provider/model is chosen. |
| D04 | Keep relevance and sensitivity separate | The approved flow detects both and resolves conflicts. Relevant private fields require explicit handling. |
| D05 | Preview and approval precede sharing | The approved flow shows the outgoing artifact and blocks failures. Approval is for that request, not blanket future access. |
| D06 | Pursue a defensible publishable contribution | User explicitly requires uniqueness. Method and benchmark evidence matter; publication and novelty remain unproven. |
| D07 | Phone and desktop wrappers may follow | Reuse UI/contracts where practical and validate native inference separately. No wrapper is required to complete the web MVP. |
| D08 | Generate agent docs plus `phases.md` | User requested all discussed files and a comprehensive summary after reviewing the chat and deck. |
| D09 | Keep every supporting Markdown file in one folder | Latest user instruction places `README.md`, `phases.md`, and the other specs in `docs/`, with only `AGENTS.md` outside. |
| D10 | 2026-11-06. Stack: TypeScript on npm workspaces, Vite for browser builds, Vitest for targeted checks. Product UI will use React with Vite (Phase 2); the thin backend stays TypeScript, framework chosen in Phase 4 | Confirms the provisional default; Next.js not chosen because a separate Vite client and API keep the client/server boundary explicit. Pinned versions are at least two weeks old at selection; TypeScript 6.0.3 chosen over the 7.x native compiler for ecosystem stability. Revisit if Phase 2 or 4 needs differ. |
| D11 | 2026-11-06. Repository layout: `packages/` for shared libraries (`core` contracts and pure logic, `pilot` synthetic scenes), `apps/` for runnable apps (`feasibility-harness` now, product web app and API later), `research/` for manifests and content-free results, `docs/` for all Markdown | User asked for a professional code hierarchy. Pure logic is testable in Node without a browser; browser-only adapters stay inside apps. |
| D12 | 2026-11-06. Every page that runs local models sets a Content-Security-Policy whose `connect-src` allows only the app origin and declared model-asset hosts. Runtime code (WASM, workers) is served from the app origin | The Phase 1 harness found that MediaPipe Tasks Vision 1.1.1 creates a usage logger unconditionally and POSTs protobuf usage records to `odml.pa.googleapis.com` with an embedded API key. Its public API has no opt-out. The CSP and the egress guard blocked it. The records observed are usage counters, not image content, but rule 9 forbids unrequested analytics. Revisit if a face detector without telemetry is selected. |
| D13 | 2026-11-06. First-release grounding is the deterministic text-anchor matcher over OCR (`text-anchor@1`) for four printed-text targets. Visual object grounding and segmentation are out of the first release | OWL-ViT (`Xenova/owlvit-base-patch32`) failed session creation on WebGPU and WASM with ONNX Runtime Web 1.31.0-dev. All supported targets are text fields. Revisit if a non-text target is proposed and a visual grounder runs in the browser. Evidence: `docs/FEASIBILITY_RESULTS.md`. |
| D14 | 2026-11-06. WASM with SIMD is the reference execution backend; WebGPU is optional acceleration and never required. Initial scope is recorded in `docs/SCOPE.md` | Every stage ran on WASM on the measured device; the WebGPU NER model is four times larger and was not retained in the browser cache. Revisit after a clean WebGPU timing and phone measurements. |

## Specification details

| ID | Detail | Why it follows from the accepted design |
| --- | --- | --- |
| S01 | Start with still photos and typed questions | Narrow initial scope makes the core flow measurable; voice/video remain on the roadmap. |
| S02 | Opaque masks are the default | They directly replace selected pixels. Inpainting is optional and can alter factual evidence. |
| S03 | Review outgoing question text too | A user's question can contain private facts independently of the image. |
| S04 | Approval binds exact bytes/question/destination and is invalidated by changes | Prevents stale previews, late jobs, and hidden destination changes from widening disclosure. |
| S05 | No content persistence or content logging by default | Keeps the browser/backend flow consistent with its privacy purpose. |
| S06 | Model/runtime failures block upload | A raw-image server fallback would break D02. |
| S07 | Keep provider keys on a thin backend | Protects credentials while limiting the backend's responsibility to approved requests. |
| S08 | Separate controlled research baselines from product traffic | Unredacted reference experiments require their own permitted data handling. |
| S09 | Plain evidence-based privacy language | Checks have limits; no zero-leakage, legal-compliance, or formal differential-privacy claim is established. |
| S10 | UI design context goes in `docs/DESIGN.md` when UI work begins | Complies with the folder rule and leaves visual decisions available to later implementation. |

## Provisional choices

- **2026-12-01, implementation choice for the first local app:** TypeScript with Vite and direct DOM rendering. The narrow still-image flow needs explicit state and a small UI; it reuses the measured browser adapters. React remains an option if later screens warrant it. This choice does not change the client/server privacy boundary.

- TypeScript, React with Vite, and a separate thin TypeScript API are a default starting stack. Next.js remains an alternative. Record the final choice before scaffolding.
- Transformers.js 4.3.1 on ONNX Runtime Web is in use for NER; Tesseract.js and MediaPipe use their own WASM runtimes. Measured on one desktop browser only (see `docs/FEASIBILITY_RESULTS.md`); other browsers and phones remain unmeasured.
- Printed English/Latin text and a small task/category list are initial scope proposals. Final support requires a Phase 1 record.
- Package-label, medicine-label transcription, and simple document questions are candidate domains, not a medical-advice feature.
- Grounding DINO/OWL-family grounding, SAM-family masks, OCR tools, local NER/patterns, and compact face/code detectors are candidates. The deck's software list is not an installation checklist. Phase 1 candidates and their measured status are in `research/manifests/models.json`; OWL-ViT is infeasible with the tested runtime (D13).
- Qwen2.5-VL and GLM-4.5V were hosted-VLM examples. Recheck their serving availability and compare task performance with other permitted models. No model has earned a "best" label.
- Pilot data determine the benchmark scale, supported matrix, thresholds, and practical latency budget. No number is yet agreed.

## Research hypotheses and source correction

The proposed distinctive element is a field-level policy combining independent relevance/sensitivity with conflict review and uncertainty, evaluated on paired queries and privacy–utility trade-offs. A benchmark and measured local browser implementation may support the contribution. These are hypotheses and engineering contributions, not a completed novelty proof.

The original discussion's broad claim that no prior work addresses task-oriented visual privacy is not an established result. The deck's image-only brief cites ReVision, which must be included in related work and representation comparisons. The research plan links the official source. Broaden the literature review before positioning a paper.

## Superseded or deferred suggestions

| Earlier suggestion or deck ambition | Current treatment |
| --- | --- |
| Desktop application prototype first | Superseded by web-first direction. Offline Python evaluation remains permissible. |
| Full original image to a hosted VLM for privacy reasoning | Outside accepted product boundary. Only a separately authorized controlled research workflow may use originals. |
| Keep all relevant regions automatically | Replaced by independent sensitivity analysis and field-level conflict handling. |
| Native Android/Kotlin/ML Kit as the first app | Deferred wrapper/native option, not a browser dependency. |
| SAM/LaMa and every other named model as mandatory components | Candidate/optional components, selected after feasibility and quality evidence. |
| Embedding similarity as the primary utility test | Secondary metric. Correct answers, necessary evidence, leakage, and coverage are primary. |
| FAISS/vector database in the MVP | Deferred until there is a concrete retrieval need. |
| Voice and live video immediately | Deferred until the still-image core works and is evaluated. |
| On-device answering fallback | Future capability. Present behavior is local correction/review or cancellation, never raw-image cloud fallback. |
| NPU/real-time processing assumed from model claims | Requires specific device/runtime measurements. |
| Formal privacy budget or guaranteed compliance | Not established by this architecture or redaction scoring. |

## Open questions and when to resolve them

| Question | Resolve by | Evidence needed |
| --- | --- | --- |
| Which desktop/phone browsers and devices are supported? | Phase 1 (partly resolved), Phase 2 | Desktop Chromium measured (`docs/SCOPE.md`); other desktop browsers and real phones still required |
| Which image formats, resolutions, tasks, languages and categories? | Resolved for first release 2026-11-06 (`docs/SCOPE.md`); limits to be checked on photographs in Phase 2 | Pilot examples, detector coverage and user-facing scope |
| Which framework and browser models? | Resolved 2026-11-06 (D10, D13, D14, `research/manifests/models.json`); face model provisional | Face accuracy on consented images |
| What rules govern necessary sensitive disclosures? | Phases 1–3 | Task/category policy, conflict examples and clear preview behavior |
| Which hosted VLM/provider and cost ceiling? | Before Phase 4 integration/charged use | Current APIs/terms, model comparison and user budget authorization where needed |
| What are leakage, accuracy, coverage, latency and resource gates? | Before frozen Phase 5 evaluation | Validation/pilot evidence and documented operational goals |
| What dataset size and distribution are defensible? | Phases 1–5 | Annotation pilot, sampling rationale and uncertainty analysis |
| What is the validated research contribution and target venue? | Phases 1–6 | Related-work review, matched baselines and reproducible results |
| When should voice, live preview, inpainting or wrappers be built? | After relevant core gates | A separate feasible scope and benefit relative to research work |

Routine implementation can proceed using recorded defaults; do not repeatedly ask the user to reconfirm accepted architecture. Material changes to the privacy boundary or new external costs require clear authorization.

## D15, 2026-12-02: experimental handwriting path

Status: provisional, outside the supported release scope. The user requested redaction of private information in uploaded *actual* handwritten notes. Font-rendered samples were removed. Use PP-OCRv5 in the browser for local line detection and recognition, mask a whole detected line when it contains a sensitive hit, and mask detected lines that recognition cannot read. Offer only a checked PNG download; do not answer or send handwritten content. The source and current smoke-test limits are in `HANDWRITING.md`. Revisit after real annotated handwriting evaluation, local correction, and a CSP-compatible runtime plan. This decision does not expand the privacy boundary.

## D16, 2026-12-02: unified local redaction before answering

Status: accepted for the current Phase 2 app. The user requested an upload-and-redact workflow for ordinary images and handwritten notes, with LLM use later. Use one local printed/handwritten path, show the checked PNG, and let the user add or undo opaque masks before downloading. Do not show a question or send action yet. PNG, JPEG, WebP, and AVIF are accepted when the browser can decode them within the existing size limits. This supersedes D15's separate handwriting mode without changing the client-only privacy boundary. Automatic coverage remains experimental; medical records are not supported as whole documents. Revisit task-aware policy, approval, and hosted answering in later phases.

## D17, 2026-12-03: component benchmark and model direction

Status: accepted for component selection; provisional for release. The user asked for a proper benchmark that shows results, can be extended, and shows whether the current models are the best choice or the project should build its own. Adopt the seeded one-factor stress set (`stress-set@1`) and stage-attributed element scoring (`element-scoring@1`) as the standard component comparison. Run it on the harness benchmark page and commit content-free reports under `research/results/`.

The first run (`docs/BENCHMARK.md`) supports keeping PP-OCRv5 together with both the patterns and BERT NER detectors: 93.5% recall, against 57.7% for the best Tesseract combination. Neither detector alone exceeds 69%. Tesseract remains only as a baseline. The remaining misses come from 60° rotation, birth dates when the `DOB:` label is degraded, and axis-aligned masks on rotated text. These call for engineering fixes (orientation handling, polygon masks, an error-tolerant birth-date rule) before any model training. Residual checks must use a reader at least as strong as the sanitizer's OCR: masked Tesseract output still exposed 26% of private fields to PP-OCRv5.

Do not train a project model yet. Revisit when real-photo, consented evaluation shows a gap these fixes cannot close. The first training candidate is a PII-specific token classifier to replace `bert-base-NER`; it needs licensed data, browser export, and re-benchmarking. Synthetic results do not support a product accuracy claim. Faces, real photographs, other browsers and combined degradations remain unmeasured.

## D18, 2026-12-03: rotated-text masks, deskew pass and label-joined values

Status: accepted. The user asked for the three engineering fixes D17 identified. Adopt them in the shared pipeline used by the web app and the benchmark:

- `mask-plan@2`: a rotated four-point text region is masked by a rectangle aligned with its reading direction. Rendering and the opaque-mask check share one pixel raster, so they agree on every masked pixel. Axis-aligned regions and manual masks are unchanged.
- The PP-OCRv5 adapter estimates the dominant text angle from its first pass, weighting by line length. At 15–75° it reads a straightened copy padded with the image's border colour, maps lines back, and drops second-pass detections lying mostly outside the image. First-pass results are kept unless a second-pass line read the same place, so the second pass only adds protection.
- The field-label rule keeps a value that OCR joined to its label in one word (`DOB:17/12/1951`).

Evidence: the rerun (`docs/BENCHMARK.md`) raised app-pipeline recall from 93.5% to 99.6% [98.6, 99.9]. Answer evidence damage fell from 15.3% to 0.7%, and PP-OCRv5 can no longer read any private field in the masked artifacts. D17's attribution of the birth-date misses to degraded labels was wrong; the cause was the joined word. The straightened pass roughly doubles OCR time on strongly rotated images. These are synthetic results on the set used to find the fixes; they do not support a product accuracy claim. D17's guidance not to train a model yet still holds, and harder held-out conditions are the next benchmark need.

## D19, 2026-12-03: question-aware minimisation in the web app

Status: accepted for the local review UI; provisional until evaluated on real photographs. The user asked to complete Milestone 2's query-aware redaction. The web app now accepts an optional typed question and reviews it locally (`reviewQuestion`, `parseQueryIntent`). For a supported field question with grounded evidence, `minimizeToEvidence` (`keep-evidence@1`) also masks every OCR line that carries no evidence. This only adds masks: private masks are never removed for relevance (AGENTS rule 3), and minimisation masks that would touch the evidence are dropped. `field-conflict@1` reports when any mask covers part of the answer area. Unsupported questions, or questions whose evidence is not found, fall back to private-only redaction and say so. Face masks are unaffected. Non-text content such as pictures and logos is not hidden by minimisation; that needs region-level grounding, which Phase 1 found infeasible in the browser.

## D20, 2026-12-03: first real-photo evaluation data

Status: accepted. With the user's approval for each download, acquire VizWiz-Priv v1.0 (CC BY 4.0) and CORD v2 test and validation (CC BY 4.0), stored outside the repository. Disk space limited the 23.6 GB fake-filled VizWiz-Priv archive to a seeded 500-image test sample, fetched by HTTP range requests. See `DATASETS.md` for licences, properties and handling rules. VizWiz-Priv's private content was removed or replaced by its publishers, so it measures detection on realistic stand-ins, not on real private data.

## D21, 2026-12-03: local model for answer-accuracy evaluation

Status: accepted. The user chose a local open vision-language model, run offline in Python, to measure how redaction changes answers. No hosted provider, API key or spending is involved, and evaluation images never leave the machine. Answer accuracy is measured as agreement with the same model's answer on the unredacted image, because VizWiz-Priv test questions have no reference answers. The specific model is chosen after checking disk space and CPU speed on this machine; the hosted product path (Phase 4) remains unselected.

## D22, 2026-12-03: experimental smooth fill

Status: experimental. Milestone 2 asks for inpainting. Add an optional "smooth fill" mask style (`pull-push@1`), with solid black remaining the default (AGENTS rule 4). The fill is computed only from pixels outside the masks: masked pixels are blackened first and given zero weight, so the hidden content cannot influence the output. The output check recomputes the fill from the decoded PNG's visible pixels and requires an exact match, replacing the opaque-colour check for this style. The fill hides the same pixels as a black mask; it is not a stronger privacy guarantee. It makes edits less visible to a person, which the UI states. Learned inpainting (for example LaMa) is not adopted: it can invent plausible text and objects, which the product spec forbids for answer evidence, and it is heavy in the browser. Whether the smooth fill helps answer accuracy or embedding similarity is measured in the local evaluation (D21).

## D23, 2026-12-04: first real-photo evaluation run and its consequences

Status: accepted. The answer model for D21 is SmolVLM-500M-Instruct (revision `753c175`), shown one 512-pixel view per image so the run fits this machine's CPU. CLIP ViT-B/32 (revision `3d74acf`) measures image similarity. CORD receipts are added with the question "What is the total amount on this receipt?" and the reference total. Answer results are reported only on images that received a mask, because unmasked images agree trivially. Results are in `EVALUATION.md`. Consequences: solid black stays the default, because smooth fill did not reliably preserve answers better (D22 stays experimental). Over-redaction of non-private scenes (60% masked), low coverage of VizWiz-Priv object-level private regions (14%) and faces (18%), and 3% fail-closed blocks are recorded as open problems. Question-aware minimisation is unmeasured on real photos, because no real question maps to a supported field. Revisit when the hosted model is selected (Phase 4) or the supported fields widen.

## D24, 2026-12-04: browser end-to-end checks without a test framework

Status: accepted. The web app's end-to-end checks (`docs/E2E.md`) drive the locally installed Chrome over the DevTools protocol from a plain Node script. Playwright or Puppeteer would add a large dependency and a browser download, which `AGENTS.md` asks to avoid for targeted checks. The DevTools protocol also allows network auditing and simulated download failures directly. Fixtures are synthetic labels drawn in the page, so no image file or real data is involved, and the report holds names, outcomes and numbers only. The first runs found that values on the same row as their label were missed, at 0° and when tilted. `sensitive-patterns` now pairs a label with the nearest line along its reading direction on the same row, and continues a field only onto lines directly below it. Its version becomes `sensitive-patterns@2`; earlier benchmark results were measured with `@1`. Consequences: the runner covers one browser and needs the dev server running. Revisit when Phase 4 adds the send path, or when other browsers are measured.

## D25, 2026-12-04: local answer server as the first answer path

Status: accepted as a stand-in; the hosted provider stays unselected. The user asked for answers to work now and chose a free local model over a paid hosted one. `apps/answer-server/server.py` runs SmolVLM-500M-Instruct (revision `753c175`, the D23 model, one 512-pixel view, greedy, up to 48 new tokens) on this machine and listens on `127.0.0.1:8765` only. The web app reaches it as same-origin `POST /api/answer` through the Vite dev proxy, so the page CSP is unchanged.

The request is JSON with exactly two fields, `image` (base64 PNG) and `question`. The server refuses anything else: wrong content type, a body over 16 MB, a question that is empty or over 500 characters, bytes that are not a PNG, bad chunk CRCs, trailing bytes, more than 24 megapixels, and any chunk other than `IHDR`, `IDAT` and `IEND`, so text, EXIF and colour-profile chunks are refused rather than stripped. It writes no access log and keeps nothing on disk. Errors carry a code, never content. It cannot verify that redaction was correct, and the docs and UI do not claim it does.

In the web app, the only content path is one function that posts the current artifact. The egress guard still refuses every other request with a body. Approval binds to a SHA-256 digest of the question and PNG bytes, taken when the artifact is shown. Sending recomputes the digest and compares it with the approved one and with the question on screen. Any change (new file, new question, mask edit, fill change, reset) clears the approval, and one approval allows one send. A question that the local review flags as containing private categories blocks sending. Sends can be stopped, time out after 180 seconds, and late responses are dropped. The answer is shown as plain text.

Alternatives: a hosted VLM needs a provider, terms review and a budget the user has not authorised; a browser-side VLM would be a different product (no server step) and is heavier than the redaction models. Consequences: Phase 4's flow, validation and approval binding exist and are tested end to end, but with a local model. Revisit when Samsung chooses a provider: the server adapter is the only part that changes, and provider terms, retention and limits must be checked then.

## D26, 2026-12-04: clean clinical visual theme

Status: accepted. The user chose a "clean clinical" look for the web app. Details are in `DESIGN.md`. The theme changes layout and styling only; control ids, wording of statuses and the processing order are unchanged, so the end-to-end checks still apply.

## D27, 2026-12-04: synthetic doctor's prescriptions

Status: accepted. The user asked for medical prescriptions in the dataset. Public prescription sets either hold cropped words for handwriting recognition or real patient pages, which the project cannot use (AGENTS rule on private data). `packages/pilot/src/prescriptions.ts` (`prescriptions@1`, seed `20261204`) generates 60 full prescription pages with fabricated clinics, prescribers and patients, half in a handwriting-style font and every fifth tilted 3 degrees, each with three paired questions: dose (supported), directions (unsupported) and "Who is this prescription for?" (answer is private and must stay masked). They are rendered to the local dataset folder, not committed. Consequences: the handwriting font depends on the fonts installed (Segoe Print on Windows), so renders are reproducible per machine, not across machines.

## D28, 2026-12-16: inpainting benchmark and the fill policy

Status: accepted. `research/eval/inpaint_bench.py` compares black, smooth fill (`pull-push@1`), OpenCV Telea and Navier–Stokes, two strengths each of Gaussian blur and pixelation, and (when approved) big-lama, on the 60 synthetic prescriptions with ground-truth private boxes and 30 VizWiz-Priv photos (`docs/INPAINTING.md`). Generic OCR and the answer model read almost nothing after any method. However, blur and pixelation outputs depend on the hidden pixels, and a dictionary attack re-identifies 77–99 % of fields (20–58 % with an imperfect reconstruction; 2.1 % chance). Smooth fill, Telea and NS ignore the hidden pixels (verified with noise probes), leak nothing measurable, create no phantom text, and answered dose questions on 86.7 % of pages against 81.7 % for black (inside the 95 % intervals) with higher CLIP similarity. Consequences: black stays the default. Smooth fill stays the optional style, now with privacy evidence. Blur and pixelation are rejected and will not be offered. Telea and NS are recorded as equivalent, not added. LaMa remains unmeasured because its weights were not approved for download. Revisit when LaMa is approved, a stronger answer model is selected, or a real-photo set with unblurred private content (BIV-Priv-Seg) is acquired.

## Future decision template


Record ID/date, status, decision, context/evidence, alternatives, consequences, affected docs, and revisit trigger. If a user changes direction, mark the old decision superseded and update the owning specs. Keep completed decision history but maintain one current source for each requirement.
