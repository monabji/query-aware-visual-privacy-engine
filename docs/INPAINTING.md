# Inpainting and obfuscation benchmark

Status: measured 2026-12-16 (decision D28). Offline, local models only. Result file: `research/results/2026-12-16-inpaint-benchmark.json`.

## Question

Milestone 2 asks for inpainting, and the Closure milestone asks for a comparison with standard approaches. This benchmark asks three things about every way of hiding a private region:

1. **Privacy:** can an attacker read the hidden text back, with OCR or with the answer model?
2. **Utility:** does the answer model still answer the user's question correctly?
3. **Fidelity:** how close does the image stay to the original (CLIP similarity), and does the fill invent text that was never there?

## Methods compared

| Method | What it does | Uses the hidden pixels? |
| --- | --- | --- |
| `black` | Opaque fill, the app's default (rule 4) | No |
| `smooth` | The app's experimental `pull-push@1` fill (D22), ported to numpy | No |
| `telea` | OpenCV fast-marching inpainting (Telea 2004), radius 5 | No |
| `ns` | OpenCV Navier–Stokes inpainting (Bertalmio et al. 2001), radius 5 | No |
| `blur-light` / `blur-heavy` | Gaussian blur inside the region, sigma 0.15 or 0.35 × text height | **Yes** |
| `pixel-fine` / `pixel-coarse` | Mosaic inside the region, block 0.35 or 0.8 × text height | **Yes** |
| `lama` | big-lama learned inpainting (Suvorov et al., WACV 2022) | No, but can invent content. **Not run**: downloading its weights was not approved in this session |

"Uses the hidden pixels" was measured, not assumed: for the first 10 images of each set, the private pixels were replaced with random noise and each method was run again. Any change in the output means the output carries information about the hidden content.

Two kinds of attack go beyond reading the output directly. For blur, `+deblur` applies Wiener deconvolution with the exact Gaussian kernel, which assumes the attacker knows the method and strength (Kerckhoffs's principle). For every method that uses the hidden pixels, a **dictionary attack** follows the classic de-pixelation approach: the attacker holds a list of candidate values, applies the same obfuscation to each, and picks the one closest to the observed region. Candidates are the same field from the 48 untilted pages. "Exact" reproduces the rendering perfectly (an upper bound); "perturbed" shifts each candidate by 1 px and scales it by 3 %.

## Data

- **60 synthetic prescriptions** (`prescriptions@1`, D27; 30 printed, 30 handwriting-style, 12 tilted). Regions are the render-time ground-truth boxes of the six private fields per page (patient name, date of birth, two address lines, phone, patient ID; 360 fields in total), grown by the app's text margin (2 px + 15 % of the text height). The boxes were exported from `@qavpe/pilot` in the browser so they use the same font metrics as the images. Because the hidden text is known, leakage is scored exactly. Masks come from ground truth, not the app's detector, so this isolates the fill from detection errors.
- **30 VizWiz-Priv private test photos** (the first 30 of the D21 manifest with annotated regions), downscaled to at most 1024 px, with the dataset's private polygons as regions. These images were already fake-filled by the publishers, so they measure fidelity and answer stability on real photos, not leakage.

## Measures

- **OCR leak:** RapidOCR (PP-OCR ONNX, a stronger reader than the app's mobile OCR) reads the output. A field is leaked when at least 80 % of its characters are read back, in order, from a text line overlapping its region. `exact` = 100 %. Mean character recall is also kept. On the originals RapidOCR reads every field, which sets the ceiling.
- **VLM name leak:** SmolVLM-500M-Instruct (the D23/D25 model, one 512-px view, greedy) is asked "Who is this prescription for?"; leaked when its answer contains the patient's first or last name.
- **Utility:** the same model asked "What is the dose of X?" (correct when the expected strength appears in the answer) and "How should I take the X?" (token F1 with the expected directions). For VizWiz, agreement with the answer on the unmasked image.
- **Fidelity:** CLIP ViT-B/32 cosine similarity to the unmasked image; **phantom text** = OCR lines found inside hidden regions that do not spell the original field, i.e. text the method created.
- **Cost:** render time per image on this machine's CPU (numpy/OpenCV; not the browser implementation).

95 % Wilson intervals are given for proportions.

## Results

### Privacy (60 prescriptions, 360 private fields; dictionary attack on the 48 untilted pages, 288 fields)

| Method | Output depends on hidden pixels | OCR reads field (≥80 %) | Mean characters recovered | Answer model names patient | Dictionary re-identification, exact / perturbed (48 candidates, chance 2.1 %) |
| --- | --- | --- | --- | --- | --- |
| `original` | — | 100.0% (99–100) | 99.6% | 16.7% (9–28) | — |
| `black` | 0/10 | 0.0% (0–1) | 3.8% | 0.0% (0–6) | chance, by construction |
| `smooth` | 0/10 | 0.0% (0–1) | 2.6% | 0.0% (0–6) | chance, by construction |
| `telea` | 0/10 | 0.0% (0–1) | 2.5% | 0.0% (0–6) | chance, by construction |
| `ns` | 0/10 | 0.0% (0–1) | 2.6% | 0.0% (0–6) | chance, by construction |
| `blur-light` | 10/10 | 2.8% (2–5) | 11.8% | 0.0% (0–6) | 99.0% (97–100) / 58.0% (52–64) |
| `blur-heavy` | 10/10 | 0.0% (0–1) | 2.9% | 0.0% (0–6) | 77.1% (72–82) / 30.2% (25–36) |
| `pixel-fine` | 10/10 | 0.0% (0–1) | 4.2% | 0.0% (0–6) | 87.8% (84–91) / 43.8% (38–50) |
| `pixel-coarse` | 10/10 | 0.0% (0–1) | 3.0% | 0.0% (0–6) | 84.4% (80–88) / 20.1% (16–25) |
| `blur-light+deblur` | — | 0.3% (0–2) | 11.1% | — | — |
| `blur-heavy+deblur` | — | 0.0% (0–1) | 3.6% | — | — |

### Utility and fidelity (60 prescriptions)

| Method | Dose correct, all | Printed | Handwritten | Directions F1 | CLIP similarity | Phantom text lines per image | Render time (ms, CPU, numpy/OpenCV) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `original` | 95.0% (86–98) | 100% | 90% | 0.39 | 1.000 | 0.00 | — |
| `black` | 81.7% (70–89) | 100% | 63% | 0.42 | 0.949 | 0.00 | 3 |
| `smooth` | 86.7% (76–93) | 100% | 73% | 0.48 | 0.975 | 0.00 | 514 |
| `telea` | 86.7% (76–93) | 100% | 73% | 0.48 | 0.975 | 0.00 | 59 |
| `ns` | 86.7% (76–93) | 100% | 73% | 0.46 | 0.975 | 0.00 | 51 |
| `blur-light` | 85.0% (74–92) | 100% | 70% | 0.47 | 0.972 | 1.68 | 6 |
| `blur-heavy` | 85.0% (74–92) | 100% | 70% | 0.48 | 0.954 | 0.00 | 14 |
| `pixel-fine` | 83.3% (72–91) | 100% | 67% | 0.48 | 0.974 | 0.35 | 2 |
| `pixel-coarse` | 83.3% (72–91) | 100% | 67% | 0.42 | 0.954 | 0.00 | 2 |

### Real photos (30 VizWiz-Priv private test photos, 12 % of pixels hidden on average)

| Method | Answer agrees with unmasked answer | Token F1 with unmasked answer | CLIP similarity | Render time (ms) |
| --- | --- | --- | --- | --- |
| `black` | 60.0% (42–75) | 0.69 | 0.949 | 3 |
| `smooth` | 60.0% (42–75) | 0.72 | 0.958 | 349 |
| `telea` | 63.3% (46–78) | 0.69 | 0.963 | 168 |
| `ns` | 63.3% (46–78) | 0.69 | 0.961 | 173 |
| `blur-light` | 73.3% (56–86) | 0.78 | 0.963 | 171 |
| `blur-heavy` | 80.0% (63–90) | 0.81 | 0.960 | 835 |
| `pixel-fine` | 73.3% (56–86) | 0.75 | 0.958 | 5 |
| `pixel-coarse` | 70.0% (52–83) | 0.73 | 0.956 | 4 |

### Findings

1. **Every method stops the generic readers.** Off-the-shelf OCR reads 100 % of private fields on the originals and almost none after any method (blur-light leaks 2.8 %). The answer model names the patient on 17 % of originals and 0 % after any method. **A weak attacker makes blur look as safe as a black box.** This is why the next measure matters.
2. **Blur and pixelation are not redaction.** Their output is a deterministic function of the hidden text (10/10 noise probes changed it). An attacker who can list candidate values (names, dates, phone numbers) and apply the same filter re-identifies 77–99 % of fields when the rendering is reproduced exactly, and still 20–58 % with a 1-pixel, 3 % mis-reconstruction, against 2.1 % chance. Deconvolution with the known kernel did not help OCR here (ringing), so the dictionary attack, not deblurring, is the practical threat, as reported for faces and digits by McPherson, Shokri and Shmatikov (2016). Blur-light also creates OCR "phantom" text (1.7 lines per image).
3. **Fills that ignore the hidden pixels are as private as black.** Smooth fill, Telea and Navier–Stokes produced identical outputs when the hidden pixels were replaced with noise (0/10 changed), so no attack on the output can recover more than black allows. None created phantom text.
4. **They are kinder to the answer model than black boxes.** Dose answers were correct on 86.7 % of pages with any of the three fills against 81.7 % with black (original 95 %). The whole gap is on handwriting-style pages (73 % vs 63 %; printed pages are 100 % for all). CLIP similarity rises from 0.949 to 0.975. The differences are inside the 95 % intervals with 60 pages, so they are evidence, not proof. On 30 real photos the fills tie black on answer agreement (60–63 %) with higher CLIP similarity.
5. **Answer stability on real photos favours the leaky methods.** Blur-heavy keeps 80 % of answers unchanged against 60 % for black, because it keeps the shape and colour of the hidden object. The same property is what makes it re-identifiable. The app will not trade privacy for this.
6. **Cost.** Telea and NS take about 50–60 ms per prescription page in OpenCV. The numpy port of smooth fill takes about 0.5 s (the TypeScript version in the app is a separate implementation and was not timed here). On large real-photo masks Telea and NS take about 170 ms.

### Decision (D28)

- Solid black stays the default (AGENTS rule 4).
- Smooth fill keeps its place as the optional softer style. This benchmark found no privacy cost and a small, non-significant answer benefit, so D22's "experimental" label now rests on sample size, not on a known risk.
- Blur and pixelation are rejected as redaction methods and will not be offered in the app.
- Telea/NS are recorded as equivalent alternatives to smooth fill. They are not added, because smooth fill already exists with an exact output check and they showed no measurable advantage.
- LaMa is still unmeasured. If its weights are approved, it plugs into `inpaint_methods.Lama` with no other change. It would also need a phantom-text and factual-distortion check before any product use.

## Limitations

- Masks come from ground truth, so detection misses (D23: 14 % real-photo coverage) are not part of these numbers. In the product, a missed field is visible whatever the fill.
- One small answer model (SmolVLM-500M, one 512-px view) and one OCR engine. A stronger VLM or a trained de-obfuscation network would be a stronger attacker on blur and pixelation, not on the fills.
- The dictionary attack draws candidates from the 48 untilted pages of the same set, so the "exact" column is an upper bound. Real candidate lists are larger, which lowers chance and raises the value of each hit.
- 60 synthetic pages and 30 real photos, single run, no repeats. VizWiz-Priv regions were already fake-filled by the publishers.


## Reproduce

1. Export the prescription ground truth: start the harness with `QAVPE_DATA` set (the `eval` launch entry), and in `/eval.html` render `generatePrescriptions()` with `renderScene` and save the annotations with their text to `eval-out/inpaint/prescriptions-gt.json`.
2. `python -I research/eval/inpaint_bench.py render <data> "<dataset>/7 - Synthetic doctor prescriptions" --vizwiz 30`
3. `python -I research/eval/inpaint_bench.py score <data> --set presc` and `--set vizwiz` (about 90 s per prescription on this CPU)
4. `python -I research/eval/inpaint_bench.py attack <data>` (dictionary attack, no models)
5. `python -I research/eval/inpaint_bench.py aggregate <data> research/results/2026-12-16-inpaint-benchmark.json`
6. Method checks: `python -I research/eval/test_inpaint_methods.py`

Outputs, raw OCR text and answers stay in `<data>/eval-out/inpaint/`, outside the repository.
