# Local application design

Status: initial Phase 2 implementation, 2026-12-01. The visual treatment is provisional because no theme was selected.

The current page follows the processing order: load local models, select a PNG, JPEG, WebP, or AVIF image, optionally type a question, redact locally, then inspect the checked masked artifact. Dragging on the preview adds an opaque mask and regenerates the checked artifact; undo removes the last manual mask. Each step displays a plain-language state and a recovery action. Outgoing requests are deferred until the approval flow and a provider exist.

Use high contrast neutral surfaces, one prominent action per step, visible focus states, labeled controls, and status text announced through `aria-live`. Do not place private OCR strings or detected values in status messages. The preview shows the exact newly encoded PNG bytes, not a redrawn approximation. State changes clear stale preview URLs and invalidate pending work.

Keep persistent helper copy short. Show processing details only while a stage is running, and keep specific error and review messages when the user needs to act. The preview retains a concise reminder that detection can miss private details and that sending is disabled.

The initial view targets desktop Chromium, the sole measured browser. Other devices and browsers are not yet claimed. The preview should fit the viewport while allowing the user to open it at full size. No sensitive original-image thumbnail is needed in the first screen.

**Question review (D19, 2026-12-03).** The question box sits under the file input, with one line naming the supported field types. A checkbox, on by default, hides text the question does not need. After redaction, a review note under the summary says, in plain language and without repeating OCR text: whether the question itself appears to contain private categories; whether the question type is supported; whether the answer evidence was found; how many lines were kept and hidden; and, with an amber border, when a mask covers part of the answer area. Private masks stay applied in every case. An "Outgoing question" box shows the exact question that would be sent with the image above it, and states that nothing is sent because no provider is connected. Editing the question or the checkbox after redaction discards the preview and asks for a new run, so the shown image and question always belong together. Specific disclosure approval is not implemented yet.

A "Mask style" select offers solid black (default, recommended) or an experimental smooth fill (D22). Changing it regenerates and re-checks the artifact without re-running detection, and the summary notes when the smooth fill is in use because edits are harder to spot.

The current experimental path has no text-type selector; printed and handwritten images use the same local models. Detected unread text regions receive opaque masks, and the preview calls out that unread text was masked. Keep download and full-size preview visible for close inspection. Manual masks address visible misses but cannot establish that all private information was found.
