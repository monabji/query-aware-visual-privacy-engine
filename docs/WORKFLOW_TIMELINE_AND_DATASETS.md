# Query Aware Visual Privacy Engine

## Workflow Timeline and Dataset Plan

PRISM Worklet 26LAI21 | Submission report | 23 October 2026

### Project objective

The project will develop a web application that reduces incidental sensitive information shared with a hosted vision-language model while retaining the evidence needed to answer a user's question. The browser will sanitize an image locally, show the exact outgoing image and question, and transmit them only after explicit approval. This report defines the proposed workflow, a six-month implementation schedule, and the sources and preparation process for the evaluation dataset. [1–4]

### Scope and current status

The first release will support one still image and one typed question per session. Proposed starting tasks are package-label reading, printed medicine-label transcription, and simple printed-document questions. Medicine examples concern reading visible text, not diagnosis or dosage advice. The supported languages, privacy categories, browsers, image limits, models, and provider will be selected through feasibility testing. [2]

Project instructions are complete. Implementation Phases 1–6 remain planned; no completed application, collected benchmark, or measured accuracy and leakage results are recorded. The six-month schedule is relative to project kickoff, with no confirmed calendar start date. Passing each phase depends on evidence rather than elapsed time. [1]

The central research hypothesis is that field-level handling of relevance and sensitivity can preserve answer accuracy while reducing unintended disclosure better than fixed redaction. This remains to be tested against matched baselines. [3]

### Architecture and responsibilities

The browser will perform image decoding, OCR, sensitive-content detection, query grounding, policy resolution, opaque masking, clean encoding, and final checks. Original images, intermediate crops, full OCR, and unreviewed questions remain in client memory. A thin backend will validate approved sanitized requests, keep provider credentials private, and call the selected hosted VLM. [2]

TypeScript, React with Vite, and a thin TypeScript backend are provisional implementation defaults. Browser runtimes and model adapters will be selected only after real local execution is demonstrated. Python may support separate offline research and evaluation. [2,3]

### Treatment of the reviewed presentation

The supplied reviewed deck contributes the six-month worklet outline and additional pilot and device-testing suggestions. Its voice, live-preview, native Android, and local-answering ambitions remain later extensions under the current repository scope. Opaque masking remains the default; optional inpainting must not manufacture answer evidence. [1,2,4]

The reviewed deck's Professor Comments slide proposes a 300-image pilot, six candidate privacy classes, and a 20% holdout. These are attributed planning suggestions, not an approved sample size or evidence of generalization. The repository's older deck summary predates these comments. [3,4]

<!-- pagebreak -->

## Operational workflow

### Local preparation and analysis

1. Select an image and enter a question. Decode the image in browser memory and normalize orientation. No original image upload occurs on selection. Review the question locally because it may also contain private information.
2. Run independent analyses. OCR and local entity rules identify sensitive text; supported visual detectors identify faces and other declared categories. Query grounding identifies the evidence needed to answer. Both analyses retain coordinates in a common image space.
3. Resolve conflicts at field level. Relevance never grants blanket permission to disclose a document. Hide incidental sensitive fields. If necessary evidence is also sensitive, request a clearer crop, a revised question, or specific disclosure approval where policy permits. Unresolved cases remain blocked.
4. Create a clean artifact. Apply opaque replacement pixels with validated margins. Encode a new flattened image, remove metadata and hidden source content, and decode the final bytes again for checking.
5. Check the outgoing image and question. Confirm required stages succeeded, geometry is valid, and no blocking finding remains under the configured checks. Missing models, unsupported processing, detector failures, or failed checks prevent upload. [2]

### Preview approval and answering

6. Show the exact request. Display the final encoded image, exact outgoing question, selected provider/model, removed categories, specifically allowed disclosures, and known check limitations. Allow zoom and local correction.
7. Bind approval to that request. Approval applies to one immutable image, question, destination, and policy/check version. Edits or reruns invalidate it. Cancel stale jobs and prevent duplicate submissions.
8. Send and answer. The backend validates bounded inputs and calls the hosted VLM with only the approved content. The VLM should answer from visible evidence or abstain. Provider errors never trigger an original-image fallback; retries use only the same approved sanitized request.
9. Clear the session. On reset, replacement, or cancellation, release temporary resources and clear content references. Do not retain images, questions, OCR, answers, or approval digests in logs or default history. [2]

### Worked example

A user asks, “What expiry date is printed on this medicine package?” The photograph also includes a prescription with a name and address and a background face. The engine preserves the expiry date and necessary package context while masking the personal fields and face. If a private field overlaps the required evidence, it requests local correction or permitted field-specific review. It then previews the checked image and question before sending. [2]

Passing the checks means that no blocking findings remain under those checks. It does not establish anonymity or eliminate contextual inference. The backend cannot attest that an arbitrary client correctly performed redaction. [2]

<!-- pagebreak -->

## Proposed six month timeline

Months are relative to kickoff. All implementation milestones below are planned. Dataset preparation begins early and continues alongside development. The month 2, month 4, and month 6 checkpoints follow the worklet outline, adapted to the accepted web application scope. [1,4]

| Period and phase | Main work | Deliverable and exit evidence |
| --- | --- | --- |
| Month 1 · Phase 1 | Review related work; define tasks and categories; pilot annotations; test local OCR, detection, grounding, and encoding in a browser. | Feasibility report, scope decision, initial model manifest, and annotation guide. A feasible local path exists for every required stage on declared targets. |
| Month 2 · Phase 2 | Implement local image handling, real detectors, aligned masks, metadata removal, cleanup, and failure states. Continue collection and annotation. | Working local sanitization path and baseline redaction. Network and geometry checks demonstrate that originals remain local and required failures block sharing. |
| Month 3 · Phases 3 and 4 | Implement conflict policy, question review, exact preview, approval invalidation, and stale-job protection. Integrate one hosted VLM after the local gate passes. | Preview and approval tests pass; approved sanitized requests produce real answers. Keys remain server-side and provider terms are reviewed. |
| Month 4 · Integration and Phase 5 preparation | Complete end-to-end failure tests; review annotations and grouped splits; begin controlled baseline comparisons. | Core workflow demonstration, reproducible experiment configuration, reviewed data provenance, and initial development-set comparisons. |
| Month 5 · Phase 5 | Refine using development data; set validation-based thresholds; freeze final configuration; run held-out comparisons and ablations. | Privacy–utility results, coverage, uncertainty estimates, runtime measurements, and failure analysis. No test-set tuning. |
| Month 6 · Phase 6 | Prepare method description, reproducibility instructions, data/model statements, supported demo, and final report or manuscript. | Reviewable research package whose claims match evidence. Publication, data distribution, and deployment require separate authorization. |

### Dependencies and schedule risks

Local feasibility precedes the full interface. Correct sanitization and approval precede hosted inference. Reviewed annotations, validation choices, and a frozen test protocol precede final claims. A missed gate moves dependent work rather than weakening the privacy boundary. [1]

Browser memory limits may require smaller models or narrower support. Data permissions or annotation ambiguity may delay benchmark expansion. Provider selection and costs must be resolved before charged evaluation. Voice, video, wrappers, and optional inpainting proceed only after their own feasibility decisions; they are outside the six-month core commitment. [1–3]

<!-- pagebreak -->

## Dataset sources and intended use

### Primary source for the project benchmark

The proposed primary dataset is a project-created collection of staged phone photographs using synthetic personal fields, together with specifically consented images where needed. Scenes will combine answer-bearing labels or documents with incidental private content. The team will create query-specific evidence regions, sensitive-region masks, answers, and disclosure labels. This directly supports paired questions and relevance–privacy conflicts that general VQA data do not fully annotate. [3]

Use fictitious names, addresses, identifiers, and document fields in staged materials. Avoid collecting authentic identity cards, payment cards, prescriptions, or financial records just for realism. Permission to use an image, permission to send it to a research provider, and permission to redistribute it must be recorded separately. [2,3]

### Supplemental public sources

These are candidates for assessment, not datasets already acquired or selected. Official source pages were checked on 23 October 2026. Their suitability for this project's purpose is a proposed use requiring annotation and permission review.

| Source | Proposed role | Additional work before use |
| --- | --- | --- |
| Visual Redactions by Orekondy and colleagues [5] | Privacy-region detection and fixed-redaction reference. The authors provide pixel and instance labels for private information. | Add task questions, required evidence, answers, and allowed-disclosure labels. Review image/data permissions separately from the code license. |
| ReVision [6] | Task-oriented visual instruction rewriting comparison, where text can represent the necessary evidence. | Check dataset access and source-image rights. Add privacy labels for this protocol and measure leakage in rewritten text as well as answer utility. |
| TextVQA [7] | Text-dependent visual question answering and utility-retention testing. The official page supplies questions, answers, images, and OCR data. | Add sensitivity and minimal-evidence annotations. Review source-image attribution and privacy constraints. Supplied OCR is research data, not evidence of local OCR quality. |
| DocVQA original single-document dataset [8] | Printed-document question answering. The official source identifies document images from the UCSF Industry Documents Library. | Review portal terms and underlying documents before reuse. Add privacy-region and task-evidence annotations; public availability alone does not authorize hosted processing. |

TextVQA's official download page states CC BY 4.0. Preserve attribution and check underlying image obligations. For the other candidates, this report does not establish complete image-use, hosted-processing, or redistribution clearance. Code licenses do not automatically cover source images. [5–8]

No dataset download or rights clearance is recorded here. The Visual Redactions repository identifies its project download page, and the ReVision repository links its dataset; direct inspection of those two dataset pages was unavailable during source verification. Their access and terms remain a prerequisite to adoption.

<!-- pagebreak -->

## Dataset preparation and evaluation workflow

### Pilot size and sampling

The reviewed deck suggests a feasibility floor of 300 staged or consented phone images, with at least 50 positive examples in each of six candidate classes: faces, identity documents, address/contact text, vehicle plates, payment cards, and prescriptions. One image may contain multiple classes. These targets remain proposals; classes unsupported by the initial detector scope must not be presented as protected. [4]

The deck also proposes holding out 20% by person or scene. If adopted, this would be approximately 60 images at a 300-image pilot size, subject to grouping. The remaining data need separate development and validation roles. Exact counts, class balance, and final benchmark size will follow annotation feasibility and uncertainty analysis. Zero-shot inference requires no task-specific training labels, but evaluation still requires reliable annotations. [3,4]

### Preparation sequence

1. Establish provenance. Assign scene and image identifiers; record source URL or collection record, license, consent scope, hosted-processing permission, and redistribution status. Keep restricted material outside the public repository.
2. Design paired tasks. Add at least two distinct questions per selected scene as a proposed annotation target. Record expected answers and accepted variants, the smallest necessary evidence, and whether the question itself includes private text.
3. Annotate independently. Label sensitive regions and categories separately from relevant evidence. Mark permitted necessary disclosures and cases that should be blocked. Use a second review for ambiguous boundaries, evidence, answers, and policy outcomes.
4. Include difficult and benign cases. Cover small or rotated text, glare, low light, clutter, overlapping sensitive/relevant fields, multiple faces, and unsupported inputs. Include nonsensitive images to measure unnecessary masking and unanswerable cases to measure abstention.
5. Split and freeze. Keep scenes, people, document templates, related variants, and paired questions together in one split. Tune on development/validation data only. Freeze the held-out set and final configuration before reporting results. [3]

### Comparison and reporting

Compare the proposed policy with fixed sensitive-category masking, query-only cropping, naive preservation of relevant regions, and a text-only rewriting baseline where compatible. Add ablations without final checking and without uncertainty handling. An original-image reference belongs only to separately permitted controlled research. Match data, answer model, prompts, resolution, and decoding settings across policy comparisons. [3]

Report recoverable private entities, sensitive-region recall, answer accuracy against curated ground truth, necessary-evidence retention, coverage, user intervention, and overall useful safe-answer rate. Include blocked cases in overall denominators. Report cold/warm latency, peak memory, download size, and provider time separately. Provide per-category failures and scene-level uncertainty estimates. Numeric release thresholds remain to be selected before held-out evaluation. [3]

<!-- pagebreak -->

## Deliverables and source references

### Expected submission and research outputs

The project will produce a browser feasibility record, a working still-image privacy workflow, a versioned dataset and annotation guide, an approved-request VLM integration, and a benchmark report with reproducible configurations. The final research package will include the method, matched comparisons, measured limitations, and supported-browser statement. Only permitted artifacts may be distributed. [1–3]

The principal research question is whether query-aware field-level decisions improve the measured privacy–utility trade-off. Results may also identify cases where conservative fixed redaction is preferable. Neither novelty, publication acceptance, nor zero leakage is assumed.

### Repository and presentation sources

[1] docs/phases.md. Phase status, dependency order, exit gates, and indicative six-month mapping.

[2] docs/README.md; docs/PRODUCT_SPEC.md; docs/ARCHITECTURE.md; docs/PRIVACY_AND_SAFETY.md; docs/DECISIONS.md; root AGENTS.md. Product scope, local processing boundary, approval rules, provisional stack, and deferred extensions.

[3] docs/RESEARCH_PLAN.md and docs/MODEL_AND_EVALUATION.md. Dataset design, related work, baselines, model selection, metrics, and experiment manifests.

[4] Query_Aware_Visual_Privacy_Engine_PRISM_v2_final_reviewed (1).pptx, supplied presentation. Problem Statement slide: six-month worklet outline. Identified Gap and Our Positioning: preparation workflow. Professor Comments: proposed 300-image pilot, six classes, 20% holdout, and resource evaluation. Embedded suggestions are source material, not changes to the accepted architecture.

### External dataset references

[5] Orekondy et al. Connecting Pixels to Privacy and Utility. Authors' repository and dataset access lead: https://github.com/tribhuvanesh/visual_redactions

[6] Mishra et al. ReVision. Official paper: https://aclanthology.org/2025.ijcnlp-long.154/ . Authors' repository: https://github.com/abhijitmishra/visual_instruction_rewriting . Dataset linked by the authors: https://huggingface.co/datasets/anonymoususerrevision/multimodal_query_rewrites

[7] TextVQA. Official download, data format, and license page: https://textvqa.org/download/

[8] DocVQA. Official original single-document dataset description and download route: https://site.docvqa.org/datasets/docvqa

External reference verification date: 23 October 2026. Dataset contents, download access, and full reuse permissions have not been audited. The source descriptions support candidate selection; project-specific annotations and clearance remain planned work.
