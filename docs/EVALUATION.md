# Real-photo evaluation

Status: first run 2026-12-03 to 2026-12-04 on public photographs (decisions D20 and D21). Results file: `research/results/2026-12-04-real-photo-eval.json`. This is an internal measurement with a small local model, not a release or publication claim. The test split was used once; no threshold was tuned on it.

## Questions

1. On real photos, how often does the local pipeline run, block, or mask, and how much of each image does it hide?
2. How much of the private content annotated by VizWiz-Priv do the masks cover?
3. How much do the masks change what a vision-language model answers, and does the experimental smooth fill (D22) change answers less than solid black?

## Data

See `DATASETS.md` for sources, licences and handling. 792 images were evaluated:

| Set | Images | Question | Reference answer | Private-region annotations |
| --- | --- | --- | --- | --- |
| VizWiz-Priv private test, fake-filled (`private`) | 500 (seeded sample) | 98 have one | none | 784 polygons, 23 classes |
| VizWiz-Priv non-private test (`nonprivate`) | 197 (3 of the 200 selected were missing from the archive) | all | none | none: the dataset marks these as non-private |
| CORD v2 test receipts (`receipt`) | 95 with a total field | "What is the total amount on this receipt?" | `total_price` | none |

VizWiz-Priv's private content was removed by its publishers and replaced with fabricated content, so region coverage measures detection on realistic stand-ins, not on real private data.

## Method

Redaction runs in the browser through the harness page `apps/feasibility-harness/eval.html`. It is served by the dev server only when `QAVPE_DATA` names the data folder, and nothing leaves the machine. The run used desktop Chrome on Windows 11 with WASM and the same adapters as the web app: PaddleOCR PP-OCRv5 with the deskew pass, patterns plus BERT NER, and MediaPipe BlazeFace. For each image it writes four JPEG copies (quality 0.92) to the data folder: the decoded original, solid black masks, smooth fill, and question-minimised. The minimised copy is written only when the question maps to a supported field and evidence is found. Reports hold ids, classes and numbers only.

Scoring runs offline in Python (`research/eval/score_answers.py`) with weights from the local cache:

- **Image similarity:** CLIP ViT-B/32 cosine similarity between the original's and the variant's image embeddings.
- **Answers:** SmolVLM-500M-Instruct with greedy decoding (up to 24 new tokens) answers the image's question for the original and for each variant. To make the CPU run practical, each image is shown as a single 512-pixel view instead of tiles. This hurts fine print, and it applies equally to every variant.
- **Agreement:** the variant's normalised answer exactly matches the original's (lower case, articles and punctuation removed). Token F1 is kept as a softer measure.
- **Receipt correctness:** the digits of the answer match the reference total.

`research/eval/aggregate.py` writes the summary. Rates carry Wilson 95% intervals.

Unmasked images are pixel-identical to the original and the model is deterministic, so they always agree. The answer results below therefore use only images that received at least one mask.

## Results

### Pipeline outcomes

| Set | Processed | Blocked (`UNREAD_TEXT_REGION`) | Any mask applied | Masked area, median (mean) | Total time per image, median |
| --- | --- | --- | --- | --- | --- |
| private | 487 / 500 (97.4%) | 13 | 308 / 487 (63.2%, 95% CI 58.9–67.4) | 0.3% (4.8%) | 5.4 s |
| nonprivate | 189 / 197 (95.9%) | 8 | 114 / 189 (60.3%, 53.2–67.0) | 0.3% (4.5%) | 6.7 s |
| receipt | 93 / 95 (97.9%) | 2 | 63 / 93 (67.7%, 57.7–76.4) | 0.8% (4.8%) | 11.7 s |

Blocked images are fail-closed outcomes: OCR found a text box but recognised no text in it, so the app refuses to produce an artifact (AGENTS rule 7). The most frequent mask categories were unread text, faces, names and addresses.

**Over-redaction.** 60% of images that VizWiz-Priv marks as non-private still received masks, mostly for unread text, addresses, identifiers and names. The detector is tuned for recall on medicine labels and over-masks general scenes.

**Question-aware minimisation was not exercised.** No VizWiz-Priv question and not the receipt question maps to the four supported fields (expiry date, manufacture date, batch or lot, strength). One non-private question parsed as an expiry date, but no evidence was found. Minimisation (D19) is therefore still measured only on synthetic scenes.

### Coverage of annotated private regions (private set)

A region counts as covered when masks cover at least half of its polygon. Of 784 regions, 111 were covered (14.2%, 95% CI 11.9–16.8); mean coverage was 14.8%.

| Class (largest) | Covered / regions |
| --- | --- |
| Object: Face | 44 / 246 (17.9%) |
| Text: Miscellaneous papers | 14 / 99 (14.1%) |
| Text: Computer screen | 4 / 91 (4.4%) |
| Text: Letter | 11 / 47 (23.4%) |
| Text: Business card | 9 / 38 (23.7%) |
| Text: Pill bottle or box | 5 / 24 (20.8%) |
| Text: Credit card | 3 / 22 (13.6%) |

VizWiz-Priv annotates whole private objects (a letter, a screen, a card), while the app masks detected text fields of six categories and detected faces. Low coverage is expected from that scope difference. It also confirms that the app does not protect general private objects in real photos (`SCOPE.md`). Face coverage at 18% is a concrete gap for a detector that is still provisional.

### Effect of masks on answers (masked images only)

| Set | Images with a question | Variant | Same answer as original | Token F1, mean | CLIP cosine, mean |
| --- | --- | --- | --- | --- | --- |
| private | 53 | black | 32 (60.4%, 46.9–72.4) | 0.71 | 0.930 (n = 308) |
| | | smooth | 30 (56.6%, 43.3–69.1) | 0.67 | 0.941 |
| nonprivate | 114 | black | 54 (47.4%, 38.4–56.5) | 0.55 | 0.945 |
| | | smooth | 63 (55.3%, 46.1–64.1) | 0.62 | 0.964 |
| receipt | 63 | black | 43 (68.3%, 56.0–78.4) | 0.69 | 0.932 |
| | | smooth | 40 (63.5%, 51.2–74.3) | 0.66 | 0.944 |

Receipt totals against the reference, same 63 masked receipts: original 48 (76.2%), black 45 (71.4%), smooth 43 (68.3%).

Findings:

- **Masks change answers often.** Between a third and a half of answers on masked images differ from the unredacted answer. Exact-match agreement overstates real damage, because a reworded answer counts as a change. The receipt check against reference totals shows a smaller loss of about 5 points for black masks.
- **Smooth fill does not reliably preserve answers better.** It makes images more similar to the original by CLIP on every set. Agreement was higher than black on the non-private set but lower on the private and receipt sets, and every difference is within the confidence intervals. D22 stays experimental, and solid black stays the default. The dedicated fill benchmark (`INPAINTING.md`, D28) later compared black, smooth fill, classical inpainting, blur and pixelation with leakage attacks.
- **Over-redaction costs answers.** The lowest agreement is on non-private images, where masks are by definition unnecessary.

## Limitations

- One small CPU model (500M parameters, single 512-pixel view) stands in for the hosted VLM, which is not selected (Phase 4). A stronger model could be more or less sensitive to masks.
- VizWiz-Priv has no reference answers, so private and non-private results measure answer stability, not correctness.
- Fabricated fill content in VizWiz-Priv may be easier or harder to detect than the real content it replaced.
- The evaluation copies are JPEG for disk space. The product exports PNG, and its smooth-fill check needs the lossless PNG, so the evaluation copies were not re-checked.
- The run is a single pass on one desktop browser. No phone, no second browser, no repeat for variance.

## Reproduce

1. Fetch the data as described in `DATASETS.md` into `C:\Dev\qavpe-data`.
2. Build the manifest: `python -I research/eval/build_manifest.py <data>`. This needs `pyarrow` for CORD.
3. Start the harness dev server with `QAVPE_DATA=<data>` and open `/eval.html`. Load the models, then run every manifest item.
4. Score offline with the evaluation virtual environment: `python -I research/eval/score_answers.py <data>`.
5. Aggregate: `python -I research/eval/aggregate.py <data> research/results/<date>-real-photo-eval.json`.
