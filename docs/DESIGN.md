# Local application design

Status: initial Phase 2 implementation, 2026-12-01. The visual treatment is provisional because no theme was selected.

The current page follows the processing order: load local models, select a PNG, JPEG, WebP, or AVIF image, redact locally, then inspect the checked masked artifact. Dragging on the preview adds an opaque mask and regenerates the checked artifact; undo removes the last manual mask. Each step displays a plain-language state and a recovery action. Question input and outgoing requests are deferred until the approval flow exists.

Use high contrast neutral surfaces, one prominent action per step, visible focus states, labeled controls, and status text announced through `aria-live`. Do not place private OCR strings or detected values in status messages. The preview shows the exact newly encoded PNG bytes, not a redrawn approximation. State changes clear stale preview URLs and invalidate pending work.

Keep persistent helper copy short. Show processing details only while a stage is running, and keep specific error and review messages when the user needs to act. The preview retains a concise reminder that detection can miss private details and that sending is disabled.

The initial view targets desktop Chromium, the sole measured browser. Other devices and browsers are not yet claimed. The preview should fit the viewport while allowing the user to open it at full size. No sensitive original-image thumbnail is needed in the first screen.

When query grounding returns in a later phase, a planned private mask that intersects answer evidence must trigger review without repeating OCR text. Keep the mask applied. Specific disclosure approval is not implemented yet.

The current experimental path has no text-type selector; printed and handwritten images use the same local models. Detected unread text regions receive opaque masks, and the preview calls out that unread text was masked. Keep download and full-size preview visible for close inspection. Manual masks address visible misses but cannot establish that all private information was found.
