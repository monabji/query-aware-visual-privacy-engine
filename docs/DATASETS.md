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

## Global candidates (searched 2026-12-16, not acquired)

A search for public datasets beyond VizWiz-Priv and CORD, focused on what the current data cannot test: unblurred private content, object-level masks, reference answers, text-removal ground truth and medicine packaging. None was downloaded: each needs its licence checked on the official page, and this machine had about 1 GB of free disk on the search date.

| Dataset | What it adds | Access as reported (verify before use) |
| --- | --- | --- |
| BIV-Priv-Seg (Penn State / CU Boulder, [arXiv 2407.18243](https://arxiv.org/abs/2407.18243)); BIV-Priv ([project page](https://home.cs.colorado.edu/~DrG/VisualPrivacy/BIV-Priv)) | 1,028 photos by blind participants with segmentation of every instance of 16 private object categories. The private objects are props, so the images are **not blurred** and contain no real personal data. Best match for object-level coverage and leakage tests on real photos | Via vizwiz.org object localization; licence not stated in the search results |
| VISPR (Orekondy et al., ICCV 2017) | About 22k Flickr photos with 68 privacy attributes; image-level labels, used by most privacy-VLM benchmarks | Licence and region annotations to check |
| PrivBench, PrivBench-H, PrivTune ([arXiv 2405.17423](https://arxiv.org/abs/2405.17423), [GitHub](https://github.com/laurenssam/Privacy-Aware-Visual-Language-Models)) | Compact benchmarks of 8 GDPR-aligned privacy categories, for testing whether a VLM recognises private content | CC BY-NC 4.0 per the repository |
| De-identified DocVQA, FUNSD and RVL-CDIP subsets ([EMNLP 2024](https://aclanthology.org/2024.emnlp-main.1198.pdf)) | Document images whose PII was replaced with realistic synthetic values, with DocVQA's extractive questions and **reference answers**. Allows question-aware minimisation to be scored for correctness, not only agreement | Released by the authors; terms to check |
| SCUT-EnsText | 3,562 real scene-text images (2,749 train, 813 test) with hand-made text-removed ground truth. The standard benchmark for text-erasure quality, so a learned fill can be compared with published numbers | Academic use; check terms |
| Roboflow pharmaceutical packaging set (described in a [Roboflow article](https://blog.roboflow.com/ocr-lot-code-and-expiry-date-verification/)) | 1,716 packaging photos with boxes for the product name and the batch/expiry strip, which are the app's supported fields | Roboflow Universe licence to check |
| Mobile-Captured Drug Packs ([Mendeley Data](https://data.mendeley.com/datasets/bsmy5jjysy)); Italian OTC medicines ([Hugging Face](https://huggingface.co/datasets/mennox/Italian-OTC-medicines)) | Phone photos of medicine packs; extra real medicine-label images for the supported question types | Licence to check; no field annotations confirmed |
| Rosheta ([arXiv 2612.11437](https://arxiv.org/pdf/2612.11437)) | 2,000 redacted photos of handwritten Egyptian prescriptions with a VLM reading benchmark | Research-only agreement |

Recommended order if disk space and approval allow: BIV-Priv-Seg first (real, unblurred, object masks), then de-identified DocVQA (reference answers), then SCUT-EnsText (only if learned inpainting is pursued).

## Handling rules

- Never commit images, annotations derived from images, OCR text or model answers to Git. Reports contain ids, categories and counts only, as in `research/results/`.
- Do not send these images to any hosted service. Evaluation uses local models only (decision D21).
- Downloads are untrusted data: scripts that read them live outside the data folder and run with Python's isolated mode.
