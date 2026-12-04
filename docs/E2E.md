# End-to-end checks for the web app

`apps/web/e2e/run.mjs` drives the local review app (`apps/web`) in a real browser through the whole still-image flow: model loading, image decoding, OCR, detection, question review, masking, PNG checks, manual correction, and the failure paths. It complements the unit tests in `packages/core` and the component benchmark (`BENCHMARK.md`). It does not replace real-photo evaluation (`EVALUATION.md`).

## How it works

- The runner starts the locally installed Chrome in headless mode and controls it over the DevTools protocol, using the WebSocket client built into Node 22 and later. It adds no test framework and downloads no browser (D24).
- It opens the running dev server, so the page has the same headers, Content-Security-Policy and model assets as manual use.
- Each fixture is a synthetic pharmacy label drawn on a canvas inside the page. It has private fields (name, address, phone, email, member number, date of birth), non-private text (pharmacy, drug, storage) and the answer evidence (expiry date). All values are invented. No image file is read and no real data is used.
- Coverage is measured on the output the app produces: the fraction of black pixels on a 9 × 9 grid inset inside each field's outline. A private field passes at 0.9 or more. Visible text must stay below 0.2.
- Node walks the downloaded PNG's chunks independently of the app's own checks.
- DevTools network events record every request. `Network.setBlockedURLs` simulates a model download failure.

## Scenarios

| Scenario | What must hold |
| --- | --- |
| Model load failure | A blocked model download shows an error and processing stays disabled |
| Models load | All local models load from the dev server and the declared model hosts |
| Privacy-only redaction | Every private field is at least 90% covered, the expiry date and drug stay visible, the PNG has only `IHDR`, `IDAT` and `IEND` chunks, and its size matches the input |
| Question-aware redaction | For "What is the expiry date?", only the expiry stays visible, the review note is shown, and the outgoing question matches what was typed |
| No minimising | With minimising off, a supported question leaves non-private text visible |
| Question edited | Changing the question hides the reviewed image and removes the download link |
| Private question | An email address in the question is flagged in the question review |
| Private question blocks sending | With that flagged question, the approval box and send button stay disabled |
| Approval required and withdrawn | Send is disabled until approval; switching the fill (a new artifact) clears the approval; no answer request is made without approval |
| Answer server unreachable | With `/api/answer` blocked, sending shows "not reachable", no answer appears, and the approval is used up |
| Approved send matches the preview | The single request has exactly the fields `image` and `question`, the question equals the one shown, and the image is byte-identical to the preview PNG. Skipped if the answer server is not running |
| Unsupported question | The app says the question is unsupported and falls back to privacy-only masks |
| Manual mask | Dragging adds exactly one checked mask over the area, and undo removes it |
| Smooth fill | The experimental fill re-renders, is not black, and passes its exact check and chunk check |
| Rotated 30° and 7° | Every private field is covered on a tilted label |
| Pilot rotated sticker | On the Phase 1 pilot's 7° sticker scene, every private field is covered and no answer evidence is masked |
| Unsupported file, oversized file, corrupt PNG | The app rejects each one without producing output |
| Stale result | Replacing the file during analysis discards the old result and processes the new file |
| Clear session | Models unload, the file and output are removed, and processing is disabled |
| Network | The only requests with a body are approved POSTs to this origin's `/api/answer`, no more than the number of sends, and every request went to the dev server or a declared model host |

## Run it

```bash
npm run fetch:handwriting-models --workspace @qavpe/web
npm run dev --workspace @qavpe/web
```

To include the approved-send scenario, also start the local answer server (`docs/SETUP.md`); without it that one scenario is reported as skipped.

Then, in another terminal:

```bash
npm run e2e --workspace @qavpe/web -- --report research/results/web-e2e.json
```

Options:

- `--url` sets the app address (default `http://localhost:5173`).
- `--chrome` sets the browser path. The runner otherwise looks in the usual Chrome locations.
- `--profile` sets a browser profile folder. Reusing one keeps the model cache, so later runs skip the roughly 156 MB download.
- `--report` writes a JSON report with scenario names, outcomes, timings, counts and the code revision. It holds no image content or text.
- `--save` writes each scenario's output PNG to a folder for visual inspection. Keep these outside the repository.

The run exits with code 1 if any scenario fails. A full run takes about 3 minutes with cached models.

## Results

On 2026-12-04, all 18 scenarios passed on desktop Chrome 158 (Windows, WASM) in two consecutive runs. The pilot-sticker scenario was added later that day, and all 19 passed. The committed report is `research/results/2026-12-04-web-e2e.json`.

Later on 2026-12-04, four send scenarios were added with the local answer server (D25). All 23 passed in two runs with the server running; report `research/results/2026-12-04-web-e2e-send.json`. In the approved-send check, the request was byte-identical to the preview and the local model read the expiry year correctly.

The first runs found two detector faults on the synthetic label. Both are fixed and covered by unit tests in `packages/core/test/sensitive-patterns.test.ts`:

- **Value on the same row as its label.** OCR returned "Patient:" and the name as separate lines, and listed the label column before the value column. The detector treated the next line in OCR order as the value, so it masked the drug name and left the patient's name and date of birth visible. It now pairs a label with the nearest line to its right on the same printed row. Continuation lines must sit directly below.
- **Tilted labels.** The row test used axis-aligned boxes, so at 7° and 30° the value fell outside the label's row and the date of birth stayed visible. Rows are now measured along each line's reading direction.

At 30°, the output also has two masks over blank areas: the card's corner against the background and a small mark above the title. The report lists them as unread text. The straightened OCR pass found these regions but could not read them, and the app masks unread regions instead of sending them. This is over-redaction, not a leak, and it matches the over-redaction seen on real photos (`EVALUATION.md`).

### Rotated pilot sticker

The Phase 1 pilot's 7° rotated sticker was the remaining known leak. Rechecked on 2026-12-04: the harness pilot, which uses Tesseract, still misses the name and address. The web app, which uses PP-OCRv5, masks the name, phone and address fully and keeps the expiry, strength and product name visible. The runner now renders this scene with `@qavpe/pilot` and checks it on every run, using the scene's own ground-truth outlines.

## Limits

- One synthetic label layout with clean printed text. Passing here does not show that the app finds private data in real photographs. See `EVALUATION.md` for that.
- One browser on one machine. Other browsers, phones and WebGPU are untested by this runner.
- The send scenarios use the local answer server (D25), not a hosted provider. The answer itself is not graded; only that it arrives and what was sent.
- Coverage is sampled on a grid, so a thin unmasked sliver inside a field could pass. The output PNGs saved with `--save` were also inspected by eye.
