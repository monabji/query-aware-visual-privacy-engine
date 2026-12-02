# Component benchmark

Status: first measured run, 2026-12-02. Synthetic stress set only. These results compare components under controlled conditions. They are not product accuracy on real photographs and do not support a release or publication claim on their own.

## Purpose

Choose and improve the local components with evidence. The benchmark answers three questions:

1. Which available OCR engine and sensitive-text detector combination misses the fewest private fields?
2. When a private field is missed, which stage failed?
3. Do the gaps call for a different pretrained model, an engineering fix, or a model trained by the project?

## Method

### Data: `stress-set@1`

`generateStressSet` in `packages/pilot/src/stress.ts` renders label cards with a fixed seed (default `20261203`). Each card carries the following:

| Kind | Elements |
| --- | --- |
| Sensitive, 7 per card | A name after `Patient:`; a second name with no label; an address with no label; a phone number after `Tel:`; an email address; an identifier after `Member ID:`; a birth date after `DOB:` |
| Evidence, 2 per card | An expiry date and a lot number, the answers to two paired questions |
| Benign | A product line, a storage line, and the four printed field labels |

The sensitive fields appear in a random order on each card. All values are fabricated. Phone numbers use the Ofcom drama range, email addresses use `example.com`, and names, streets and postcodes are random combinations.

Every condition changes exactly one factor from the base card (0°, 18 px text, high contrast, no blur, lossless):

| Axis | Levels |
| --- | --- |
| Rotation | 3°, 8°, 15°, 30°, 60°, 90° |
| Text size | 9, 11, 14, 24, 32 px |
| Contrast | medium, low |
| Gaussian blur | 0.8, 1.6 px |
| JPEG quality | 0.6, 0.3 |

The committed run uses 4 variants per condition: 72 scenes and 504 sensitive fields per pipeline. Ground truth is the rendered text quadrilateral, measured from the browser's font metrics at render time.

### Pipelines

Each scene runs through 2 OCR engines × 3 detector sets on WASM in one browser page:

- **OCR:** Tesseract.js 7.0.0 (`tesseract-js`), and PP-OCRv5 mobile via PaddleOCR.js 0.4.2 (`paddleocr-v5-handwriting`, the engine the web app uses).
- **Detectors:**
  - `patterns`: the project's deterministic value patterns and field labels (`sensitive-patterns@1`);
  - `ner`: `Xenova/bert-base-NER`;
  - `patterns+ner`: both.

Masks are planned exactly as in the app (`planMasks`, default text margin). PP-OCRv5 lines that it detects but cannot read are masked too, as in the app.

`paddleocr-v5-handwriting/patterns+ner` is the configuration the web app ships.

### Scoring: `element-scoring@1`

`packages/pilot/src/scoring.ts` places points on a 24 × 6 grid inside each element's true, possibly rotated, quadrilateral. Each sensitive field ends in exactly one outcome:

| Outcome | Meaning | Points to |
| --- | --- | --- |
| covered | Masks cover ≥ 98% of the field | — |
| mask_incomplete | A detector flagged the field, but part of it is still visible | Mask geometry or span expansion |
| not_detected | OCR read the text (≥ 0.8 approximate-substring similarity), but no detector flagged it | Sensitive-text detection |
| not_read | OCR did not recover the text | OCR |
| blocked | A required stage failed, so nothing would be shared | Availability, not leakage |

**Recall** is the share of sensitive fields `covered`, with a 95% Wilson interval. Other measures:

- **Evidence damaged:** more than 10% of an answer field is masked.
- **Benign text over-masked:** more than 50% of a standalone benign line is masked.
- **Field labels masked:** reported separately, because whole-line masks hide labels by design.
- **Residual read:** re-encodes the masked artifact, decodes it again, reads it with each OCR engine, and counts private fields still recoverable at their location.

Thresholds are provisional diagnostics, not release gates. Fields on one card share conditions, so the intervals understate uncertainty.

## Results (run of 2026-12-02)

Report: `research/results/2026-12-02-benchmark-wasm.json`, harness revision `aea4d59`. Environment: Chromium 156 on Windows 11, Intel Gen-12LP, 12 logical cores, WASM. All three models loaded, and nothing was blocked. There were no CSP violations and no blocked requests. Recomputing the summaries from the 6,480 per-element records reproduces the page's summaries exactly.

### Overall, 504 sensitive fields per pipeline

| Pipeline | Recall [95% CI] | Not read | Not detected | Mask incomplete | Evidence damaged | Benign text over-masked | Labels masked |
| --- | --- | --- | --- | --- | --- | --- | --- |
| tesseract / patterns | 46.6% [42.3, 51.0] | 145 | 110 | 14 | 4.9% | 0.0% | 0.0% |
| tesseract / ner | 20.0% [16.8, 23.8] | 144 | 207 | 52 | 1.4% | 0.7% | 2.4% |
| tesseract / patterns+ner | 57.7% [53.4, 62.0] | 142 | 8 | 63 | 5.6% | 0.7% | 2.4% |
| PP-OCRv5 / patterns | 68.8% [64.7, 72.7] | 13 | 127 | 17 | 11.8% | 6.3% | 92.4% |
| PP-OCRv5 / ner | 44.8% [40.6, 49.2] | 17 | 246 | 15 | 9.0% | 5.6% | 32.3% |
| **PP-OCRv5 / patterns+ner (app)** | **93.5% [90.9, 95.3]** | 13 | 14 | 6 | 15.3% | 9.0% | 92.4% |

### Still readable after masking (`patterns+ner`)

| Artifact from | Read by Tesseract | Read by PP-OCRv5 |
| --- | --- | --- |
| Tesseract pipeline | 1.4% [0.7, 2.8] | **26.0% [22.4, 30.0]** |
| PP-OCRv5 pipeline (app) | 1.6% [0.8, 3.1] | 3.2% [2.0, 5.1] |

### Recall by condition (`patterns+ner`)

| Condition | Tesseract | PP-OCRv5 |
| --- | --- | --- |
| Base | 85.7% | 100% |
| Rotation 3° / 8° / 15° / 30° | 71.4 / 10.7 / 0.0 / 0.0% | 100 / 92.9 / 100 / 92.9% |
| Rotation 60° / 90° | 0.0 / 78.6% | **46.4** / 92.9% |
| Text 9 / 11 / 14 / 24 / 32 px | 35.7 / 71.4 / 71.4 / 82.1 / 85.7% | 100 / 100 / 100 / 100 / 96.4% |
| Contrast medium / low | 85.7 / 85.7% | 100 / 92.9% |
| Blur 0.8 / 1.6 px | 82.1 / 21.4% | 92.9 / 92.9% |
| JPEG 0.6 / 0.3 | 85.7 / 85.7% | 92.9 / 89.3% |

Each cell has 28 fields, so a single cell's interval is wide.

### Recall by category

| Category | Tess patterns | Tess ner | Tess both | PP patterns | PP ner | PP both |
| --- | --- | --- | --- | --- | --- | --- |
| Person name | 31.9% | 70.1% | 70.1% | 54.9% | 97.2% | 97.2% |
| Postal address | 0.0% | 0.0% | 0.0% | 6.9% | 93.1% | 93.1% |
| Phone number | 76.4% | 0.0% | 76.4% | 97.2% | 8.3% | 97.2% |
| Email address | 47.2% | 0.0% | 48.6% | 94.4% | 4.2% | 95.8% |
| Identifier | 69.4% | 0.0% | 69.4% | 97.2% | 6.9% | 97.2% |
| Birth date | 69.4% | 0.0% | 69.4% | 76.4% | 6.9% | **76.4%** |

Unlabelled fields: PP-OCRv5 reaches 38.0% with patterns alone and 95.4% with both detectors. Labelled fields: 92.0% with either set that includes patterns.

### Speed (warm, per scene, WASM)

| Stage | p50 | p95 |
| --- | --- | --- |
| Tesseract OCR | 201 ms | 310 ms |
| PP-OCRv5 OCR | 885 ms | 1,424 ms |
| BERT NER | 238–249 ms | 278–323 ms |
| Patterns | < 1 ms | < 1 ms |

## Findings

1. **PP-OCRv5 is the better OCR engine for this task. Keep it.**
   - It misread 13 fields against Tesseract's 142.
   - It holds up under rotation up to 30°, 1.6 px blur and 9 px text, where Tesseract collapses (0% at 15–60° rotation, 21% at 1.6 px blur).
   - The cost is speed: about 4× slower OCR (885 ms against 201 ms median).
2. **The detectors complement each other. Keep both.**
   - Patterns catch structured values: phone numbers, emails, identifiers and labelled dates.
   - BERT NER catches unlabelled names and addresses. Patterns alone miss 93% of unlabelled addresses.
   - Neither alone exceeds 69% recall, while together they reach 93.5%.
3. **A weak OCR engine creates leaks that self-checks can't see.** Tesseract's own re-read finds only 1.4% of private fields still readable in its masked output, but PP-OCRv5 can read 26% of them. A residual check that uses the sanitizer's own engine is not evidence of safety. The residual reader should be at least as strong as the OCR an attacker or VLM could apply.
4. **What's left in the app's pipeline, by cause:**

   | Cause | Fields | Detail | Fix |
   | --- | --- | --- | --- |
   | **Steep rotation (60°)** | 13 not read | Every OCR miss is at 60°, where recall falls to 46% | OCR orientation handling |
   | **Birth dates under degradation** | 14 not detected | Blur, JPEG and some rotations corrupt the `DOB:` label | A label-independent date-of-birth rule, or a learned detector |
   | **Rotated geometry** | 6 incomplete masks | 5 of the 6 are on rotated text | Rotated masks |

5. **Over-redaction comes from geometry, not detection.**
   - Of the app pipeline's 22 damaged answer fields, 21 occur at 3–60° rotation, and the other at 9 px text. All of its over-masked benign lines occur at 8–60° rotation. The 90° condition causes none.
   - Axis-aligned mask boxes around a tilted text line also cover the lines next to it. At 30°, every answer field is damaged (8 of 8).
   - The 92% label-masking rate is the expected cost of whole-line masks.

## Pretrained models or our own?

On this evidence, the available pretrained models are adequate building blocks. The largest remaining gaps can be fixed with engineering, without training, and should be fixed first:

| Gap | Proposed change | Training needed |
| --- | --- | --- |
| 60° rotation not read | Detect text orientation (PP-OCR's orientation classifier, or try 0/90/180/270° and keep the best read) | No |
| Rotated masks spill onto neighbouring lines | Mask the OCR line polygon instead of its axis-aligned box | No |
| Birth date missed when `DOB:` is misread | Add a birth-date value rule tolerant to OCR errors; measure the false positives on expiry and lot dates | No |
| Tesseract word-level address masks leave numbers and postcodes visible | Not needed while PP-OCRv5 whole-line masking is used. If word-level masking returns, expand NER spans to the full address line | No |

Training becomes the right move only when real-photo evaluation shows a gap these fixes can't close. The likely first candidate is a PII-specific token classifier to replace `bert-base-NER`. The current model was trained on news text with only person, location, organisation and miscellaneous labels: on its own it finds 4–8% of birth dates, phone numbers, email addresses and identifiers. Training would need:

- licensed or consented labelled text;
- browser export and quantisation, and a re-run of this benchmark on the converted model;
- a frozen test split that is never used for training, as `MODEL_AND_EVALUATION.md` requires.

## Limitations

- Synthetic renders with one font family (Arial or the browser's substitute), flat backgrounds and no perspective, glare or handwriting. Real-photo recall is unmeasured, and the ranking may change.
- Faces are not in the stress set. Face detection is not benchmarked here.
- One condition at a time; combinations such as small text plus blur are not measured.
- One desktop browser on WASM; no WebGPU or phone measurements.
- Fields within a card are correlated, so the Wilson intervals are optimistic. Report scene-level bootstrap intervals before any publication.
- OCR read attribution uses fuzzy matching at 0.8 similarity, so a field read with several errors counts as "not read".

## Reproduce

See `SETUP.md` → Component benchmark. The same seed, variant count, code revision and browser should reproduce the outcome counts. Timings vary by machine and load.
