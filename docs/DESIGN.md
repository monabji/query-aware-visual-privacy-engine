# Local application design

Status: initial Phase 2 implementation, 2026-12-01. The visual treatment is provisional because no theme was selected.

The page follows the processing order: load local models, select a PNG or JPEG and enter a supported question, analyze, then inspect the checked masked artifact. Each step displays a plain-language state and a recovery action. The outgoing path remains disabled until the Phase 3 approval flow exists.

Use high contrast neutral surfaces, one prominent action per step, visible focus states, labeled controls, and status text announced through `aria-live`. Do not place private OCR strings or detected values in status messages. The preview shows the exact newly encoded PNG bytes, not a redrawn approximation. State changes clear stale preview URLs and invalidate pending work.

Keep persistent helper copy short. Show processing details only while a stage is running, and keep specific error and review messages when the user needs to act. The preview retains a concise reminder that detection can miss private details and that sending is disabled.

The initial view targets desktop Chromium, the sole measured browser. Other devices and browsers are not yet claimed. The preview should fit the viewport while allowing the user to open it at full size. No sensitive original-image thumbnail is needed in the first screen.

When a planned private mask intersects grounded answer evidence, show a review-required message without repeating OCR text. Keep the mask applied. Offer a clearer crop or revised question as the local recovery path; specific disclosure approval is not implemented yet.

The experimental handwriting mode uses an explicit text-type selector. It hides the question because this path only prepares a local masked PNG. Detected unread text regions receive opaque masks, and the preview calls out that unread text was masked. Keep the download and full-size preview visible for close inspection. This mode cannot claim that all private handwriting was found.
