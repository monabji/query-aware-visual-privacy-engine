# Handwritten notes: implementation and evidence

Status: experimental local, redact-only path, 2026-12-02. This is not yet a supported privacy guarantee or a completed benchmark.

## What the app does

Load models, select a PNG, JPEG, WebP, or AVIF image, and choose **Redact private info**. The same local path handles printed and handwritten text. PP-OCRv5 detects and recognizes text locally. The local pattern, field-label, named-entity, and face stages propose opaque masks. A sensitive hit masks its entire detected text line because the browser OCR returns line geometry, not reliable word boxes. A named-entity hit that cannot be mapped to a smaller OCR span also masks its whole line. The app re-encodes and checks a PNG, then shows those exact bytes and offers a download. The user can drag over missed details to add opaque masks; each edit creates a new checked PNG. There is no question field, send action, or hosted image analysis in this path. Query-aware answering is deferred.

The model can miss handwriting or misread private values. The current automatic detector does not cover every kind of private information. Inspect the full masked image and add masks before using it elsewhere. A failed local stage or an unread detected region without geometry blocks output. Manual correction helps with visible misses but does not establish complete private-information coverage.

## Real handwriting data

The previous font-rendered examples from `hyperbots-inc/synthetic-handwritten-forms` were removed after the user clarified that actual handwriting is required. They are not evidence for this feature.

The [GoodNotes Handwriting Kollection source repository](https://github.com/GoodNotes/GNHK-dataset) describes camera-captured English handwriting from different writers and states CC BY 4.0. The original dataset link currently redirects to the GoodNotes homepage. For browser smoke tests, rows 0, 55, and 90 were fetched from the [community GNHK test mirror](https://huggingface.co/datasets/bhavya777/GNHK-test-dataset). The mirror's provenance and redistribution have not been independently audited, so these rows are **temporary local test inputs only**, not committed fixtures or a publication test set. Row 0 is a photographed personal note without an obvious private field; rows 55 and 90 are photographed learning session notes with handwritten names. The real samples were visually inspected. Original images and OCR strings are absent from this repository.

Reproduce the temporary sample selection through the Hugging Face dataset viewer API: `https://datasets-server.huggingface.co/rows?dataset=bhavya777/GNHK-test-dataset&config=default&split=train&offset=90&length=1`. Download the returned image URL to a temporary directory, then select it locally in the app. Do not upload a user's note to a dataset service. The API may change or the mirror may be removed.

The [GNHK paper](https://cdn.amazon.science/38/fe/4c3105fb43129bf59cc0aadb5d78/gnhk-a-dataset-for-english-handwriting-in-the-wild.pdf) reports real document images. This project's three smoke samples are not a statistical evaluation. Before publication, use a verified licensed source and an annotated, consented split with field-level boxes, count blocked cases, and report category recall, leakage, utility, latency, and uncertainty as specified in `MODEL_AND_EVALUATION.md` and `ANNOTATION_GUIDE.md`.

## Model and runtime

The browser adapter uses [PaddleOCR.js](https://github.com/PaddlePaddle/PaddleOCR/tree/main/paddleocr-js) 0.4.2 and official PP-OCRv5 mobile detection and recognition archives served from the app origin. ONNX Runtime Web WASM is also served locally. The [PP-OCRv5 documentation](https://github.com/PaddlePaddle/PaddleOCR/blob/main/docs/version3.x/algorithm/PP-OCRv5/PP-OCRv5.en.md) describes handwriting improvements; that is a model-maker claim, not a measured result here. Package and model details are pinned in `research/manifests/models.json`.

PaddleOCR.js currently evaluates generated JavaScript at module initialization. The web page CSP therefore includes `'unsafe-eval'` for this experimental integration. That broadens script execution capability; isolate the OCR runtime or find a CSP-compatible build before a production release. No third-party request receives the uploaded image. `npm run fetch:handwriting-models --workspace @qavpe/web` downloads the pinned archives before serving them from the app origin. A version-pinned postinstall patch retains the polygons of detected text that recognition skips; those areas are masked. The patch deliberately fails if the upstream bundle layout changes.

## Checks and open work

- TypeScript typecheck and web build passed on 2026-12-02.
- Desktop Chromium loaded the local OCR, sensitive-text, and face stages. Real GNHK row 0 processed into a checked PNG with zero detected masks. This verifies execution and output handling, not private-field recall.
- Rows 55 and 90 initially blocked because the SDK reported unread detections without geometry. With the pinned polygon patch, row 90 produced a checked PNG with 6 opaque masks. Visual inspection found the handwritten name field covered and a second name occurrence in the note body covered. This is one successful example, not measured recall; unrelated text was also masked.
- A user-supplied 415 × 739 JPEG handwritten medical note previously failed on an unmappable named-entity span. Conservative whole-line masking now lets it produce a checked PNG with 5 automatic masks. Visual review still found medical context and a signature visible; one manual mask was added and checked in the browser. This does not make medical notes a supported whole-document category. No image or OCR text was retained in the repository.
- Add a focused real-handwriting annotation set, evaluation across handwriting styles and private categories, and a worker or other responsiveness fix if main-thread inference stalls.
- Sending and approval remain unimplemented. Handwritten query answering remains out of scope.
