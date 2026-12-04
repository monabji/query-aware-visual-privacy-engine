# Evaluation datasets

Status: acquired 2026-12-03 with the user's approval for each download. These are the project's first real-photo evaluation sources. They are kept on the local machine only, under `C:\Dev\qavpe-data` (outside the repository), and must never be committed. `WORKFLOW_TIMELINE_AND_DATASETS.md` lists further candidates that were assessed but not acquired.

## Sources

| Dataset | Licence (checked 2026-12-03, official page) | What it provides | Local copy |
| --- | --- | --- | --- |
| VizWiz-Priv v1.0, Gurari et al., CVPR 2019 ([vizwiz.org](https://vizwiz.org/tasks-and-datasets/vizwiz-priv/)) | CC BY 4.0 | Photos taken by blind users; private-region polygons with 23 classes (faces, credit cards, letters, pill bottles, receipts, screens, …); a question for 1,373 test images and a `private` flag | `vizwiz-priv/Annotations/` (all splits), `HoleMean_Images.zip` (all private images, regions filled with a mean colour), `filling-test/` (500 test images, regions replaced with realistic fake content), `nonprivate-test/` (197 test images with questions; 3 of the 200 selected were missing from the archive) |
| CORD v2, Park et al. ([GitHub](https://github.com/clovaai/cord), [Hugging Face](https://huggingface.co/datasets/naver-clova-ix/cord-v2)) | CC BY 4.0 | 1,000 Indonesian receipts with OCR boxes and parse labels (items, prices, totals). Store and payment details were removed by the publishers | `cord-v2/` test and validation parquet files (train not downloaded); `cord-v2/test-images/` extracted by `research/eval/build_manifest.py` |

Attribution: cite both papers in any publication, and keep the CC BY 4.0 notice with derived annotations.

## Important properties

- **VizWiz-Priv contains no real private content.** The publishers removed it before release: the private regions are filled with a mean colour or replaced with fabricated content. The fake-filled images are the closest available test of detection recall on real photos, but the inserted content is synthetic and may be easier or harder to read than the original.
- **Questions without reference answers.** VizWiz-Priv test questions have no answers. Answer accuracy is therefore measured as agreement between the answer on the redacted image and the answer on the unredacted image from the same local model, not against ground truth.
- **Questions are free-form.** Few match the four field types the local question parser supports (expiry date, manufacture date, batch number, strength). Unsupported questions still test that redaction does not damage answers.
- **CORD has little personal data.** It serves as text-heavy answer evidence (totals, item prices) to measure over-redaction, not privacy recall.

## Sample selection

Selections are seeded (`20261203`) and stored next to the data as file lists (`select-*.txt`):

- `filling-test`: all 98 private test images that have a question, plus 402 other private test images, 500 in total.
- `nonprivate-test`: 200 non-private test images that have a question (197 present in the archive).
- CORD v2 test: the 95 receipts that have a `total_price`, asked "What is the total amount on this receipt?".

Only the test split is used for evaluation. Train and validation splits may be used for development and threshold tuning, never for reported results.

## Synthetic prescriptions

`packages/pilot/src/prescriptions.ts` (`prescriptions@1`, seed `20261204`, D27) generates 60 full prescription pages: clinic header, prescriber, patient name, date of birth, address, phone and patient ID, two to four medicines with dose and directions, and a signature. Odd-numbered pages use a handwriting-style font and every fifth page is tilted 3 degrees. Every value is invented; phones use the UK Ofcom drama ranges. Each page has three questions: the dose (a supported field), the directions (unsupported) and "Who is this prescription for?", whose answer is private and must stay masked. The pages are rendered in the browser to the local dataset folder with a `questions.csv` and field roles; they are not committed.

Public prescription datasets were reviewed first (RxHandBD and the Doctor's Handwritten Prescription BD set on Mendeley Data, an IEEE DataPort prescription set, a Roboflow handwriting set, and `lance-format/handwriting-ocr` on Hugging Face). They hold cropped words for handwriting recognition or pages from real patients, so none was downloaded.

## Handling rules

- Never commit images, annotations derived from images, OCR text or model answers to Git. Reports contain ids, categories and counts only, as in `research/results/`.
- Do not send these images to any hosted service. Evaluation uses local models only (decision D21).
- Downloads are untrusted data: scripts that read them live outside the data folder and run with Python's isolated mode.
