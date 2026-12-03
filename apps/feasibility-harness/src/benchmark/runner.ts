import { SENSITIVE_PATTERNS_VERSION, planMasks, sensitiveTextRegions, summarizeTimings, wilsonInterval, type OcrResult, type ProportionInterval, type Region } from "@qavpe/core";
import {
  generateStressSet,
  ocrRecovered,
  samplePolygon,
  scoreScene,
  SCORING_THRESHOLDS,
  SCORING_VERSION,
  STRESS_SET_VERSION,
  summarizeRecords,
  type ElementRecord,
  type PipelineOutput,
  type PipelineSummary,
  type StressScene,
} from "@qavpe/pilot";
import { BertNerAdapter } from "../adapters/ner-transformers.js";
import { PaddleOcrAdapter } from "../adapters/ocr-paddle.js";
import { TesseractOcrAdapter } from "../adapters/ocr-tesseract.js";
import { StageError, timed, type LocalAdapter } from "../adapters/types.js";
import { describeEnvironment, type EnvironmentReport } from "../measure/environment.js";
import { blockedRequests, cspViolations, summarizeResources } from "../measure/network-audit.js";
import { decodeArtifact, encodePng, renderMasked } from "../pipeline/clean-artifact.js";
import type { AdapterLoadResult, FeasibilityReport, StageTiming } from "../report.js";
import { renderStressScene } from "./render.js";

declare const __HARNESS_REVISION__: string;

export const BENCHMARK_REPORT_VERSION = "benchmark-report@1";

/** Detector combinations compared on top of each OCR engine. */
export const DETECTOR_SETS = ["patterns", "ner", "patterns+ner"] as const;
export type DetectorSet = (typeof DETECTOR_SETS)[number];

/** The combination the web app ships today. */
export const PRODUCT_PIPELINE = "paddleocr-v5-handwriting/patterns+ner";

type OcrEngine = LocalAdapter<HTMLCanvasElement, OcrResult> & { readonly unreadRegions?: readonly Region[] };

export type ResidualRead = {
  readonly pipeline: string;
  /** OCR engine used to read the masked artifact. */
  readonly reader: string;
  /** Sensitive elements whose text is still recoverable at their location after masking. */
  readonly recoverable: ProportionInterval;
};

export type BenchmarkReport = {
  readonly reportVersion: typeof BENCHMARK_REPORT_VERSION;
  readonly generatedAt: string;
  readonly harnessRevision: string;
  readonly environment: EnvironmentReport;
  readonly dataset: { readonly version: string; readonly seed: number; readonly variants: number; readonly scenes: number; readonly completedScenes: number };
  readonly scoring: { readonly version: string; readonly thresholds: typeof SCORING_THRESHOLDS };
  readonly productPipeline: string;
  readonly adapters: readonly AdapterLoadResult[];
  readonly pipelines: readonly PipelineSummary[];
  readonly residual: readonly ResidualRead[];
  readonly timings: readonly StageTiming[];
  /** Content-free per-element outcomes (ids, categories, fractions) for offline re-analysis. */
  readonly records: readonly ElementRecord[];
  readonly network: FeasibilityReport["network"];
};

export type SceneProgress = { readonly index: number; readonly total: number; readonly scene: StressScene; readonly canvas: HTMLCanvasElement };

export class BenchmarkRunner {
  readonly engines: readonly OcrEngine[] = [new TesseractOcrAdapter(), new PaddleOcrAdapter("/vendor/paddle-models/")];
  readonly ner = new BertNerAdapter();
  private loadResults: AdapterLoadResult[] = [];

  constructor(private readonly log: (line: string) => void) {}

  get loaded(): readonly AdapterLoadResult[] {
    return this.loadResults;
  }

  private isLoaded(id: string): boolean {
    return this.loadResults.some((r) => r.info.id === id && r.status === "loaded");
  }

  async loadAll(): Promise<void> {
    this.loadResults = [];
    for (const adapter of [...this.engines, this.ner] as LocalAdapter<never, unknown>[]) {
      this.log(`Loading ${adapter.info.id}…`);
      try {
        const load = await adapter.load("wasm");
        this.loadResults.push({ info: adapter.info, status: "loaded", load });
        this.log(`Loaded ${adapter.info.id} on ${load.backend} in ${load.loadMs.toFixed(0)} ms`);
      } catch (error) {
        const reasonCode = error instanceof StageError ? error.reasonCode : "MODEL_LOAD_FAILED";
        this.loadResults.push({ info: adapter.info, status: "failed", reasonCode });
        this.log(`FAILED ${adapter.info.id}: ${reasonCode}`);
        console.error(error, error instanceof Error ? error.cause : undefined);
      }
    }
  }

  async run(options: { seed: number; variants: number; residual: boolean }, signal: AbortSignal, onScene?: (progress: SceneProgress) => void): Promise<BenchmarkReport> {
    const scenes = generateStressSet({ seed: options.seed, variants: options.variants });
    const engines = this.engines.filter((engine) => this.isLoaded(engine.info.id));
    if (engines.length === 0 || !this.isLoaded(this.ner.info.id)) throw new Error("load OCR and NER models before running");

    const records: ElementRecord[] = [];
    const residualCounts = new Map<string, { recoverable: number; total: number }>();
    const samples = new Map<string, { stage: StageTiming["stage"]; adapterId: string; first: number | null; warm: number[] }>();
    const sample = (key: string, stage: StageTiming["stage"], adapterId: string, ms: number) => {
      const entry = samples.get(key) ?? { stage, adapterId, first: null, warm: [] };
      if (entry.first === null) entry.first = ms;
      else entry.warm.push(ms);
      samples.set(key, entry);
    };
    let completed = 0;

    for (const [index, scene] of scenes.entries()) {
      if (signal.aborted) break;
      const { canvas, rendered } = await renderStressScene(scene);
      onScene?.({ index, total: scenes.length, scene, canvas });
      const size = { width: canvas.width, height: canvas.height };
      const level = scene.axis === "base" ? "base" : String(scene.factors[scene.axis]);

      for (const engine of engines) {
        let ocr: OcrResult | null = null;
        let unread: readonly Region[] = [];
        try {
          const { value, ms } = await timed(() => engine.run(canvas));
          sample(`ocr:${engine.info.id}`, "ocr", engine.info.id, ms);
          ocr = value;
          unread = engine.unreadRegions ?? [];
        } catch (error) {
          this.log(`  ${scene.id}: ${engine.info.id} blocked (${error instanceof StageError ? error.reasonCode : "UNKNOWN"})`);
        }

        let patterns: Region[] = [];
        let entities: Region[] | null = null;
        if (ocr) {
          const current = ocr;
          const p = await timed(async () => sensitiveTextRegions(current));
          sample(`patterns:${engine.info.id}`, "sensitive_text", SENSITIVE_PATTERNS_VERSION, p.ms);
          patterns = p.value;
          try {
            const n = await timed(() => this.ner.run(current));
            sample(`ner:${engine.info.id}`, "sensitive_text", this.ner.info.id, n.ms);
            entities = n.value;
          } catch (error) {
            this.log(`  ${scene.id}: NER failed on ${engine.info.id} output (${error instanceof StageError ? error.reasonCode : "UNKNOWN"})`);
          }
        }

        for (const detectors of DETECTOR_SETS) {
          const pipeline = `${engine.info.id}/${detectors}`;
          const usesNer = detectors !== "patterns";
          const blocked = ocr === null || (usesNer && entities === null);
          const sensitive: Region[] = blocked
            ? []
            : [...(detectors === "ner" ? [] : patterns), ...(usesNer ? (entities ?? []) : []), ...unread];
          const plan = planMasks(sensitive, size);
          const output: PipelineOutput = { ocr, sensitive, masks: plan.shapes, blocked };
          for (const score of scoreScene(scene, rendered.annotations, output)) {
            records.push({ ...score, pipeline, sceneId: scene.id, axis: scene.axis, level });
          }

          // Residual read: can an OCR engine still read private values in the shipped artifact?
          if (options.residual && detectors === "patterns+ner" && !blocked) {
            const artifact = await encodePng(renderMasked(canvas, plan));
            const decoded = await decodeArtifact(artifact);
            for (const reader of engines) {
              let reread: OcrResult;
              try {
                reread = await reader.run(decoded.canvas);
              } catch {
                continue; // A failed residual read is not evidence either way.
              }
              const key = `${pipeline}|${reader.info.id}`;
              const tally = residualCounts.get(key) ?? { recoverable: 0, total: 0 };
              for (const annotation of rendered.annotations.filter((a) => a.role === "sensitive")) {
                const text = scene.panels.flatMap((p) => p.elements).find((e) => e.id === annotation.elementId)?.text ?? "";
                tally.total += 1;
                if (ocrRecovered(samplePolygon(annotation.polygon), text, reread)) tally.recoverable += 1;
              }
              residualCounts.set(key, tally);
            }
          }
        }
      }
      completed += 1;
      if ((index + 1) % 6 === 0 || index === scenes.length - 1) this.log(`Scored ${index + 1}/${scenes.length} scenes`);
    }

    const timings: StageTiming[] = [...samples.values()].map((entry) => ({
      stage: entry.stage,
      adapterId: entry.adapterId,
      firstRunMs: entry.first,
      warm: entry.warm.length > 0 ? summarizeTimings(entry.warm) : null,
    }));
    const residual: ResidualRead[] = [...residualCounts.entries()].map(([key, tally]) => {
      const [pipeline, reader] = key.split("|") as [string, string];
      return { pipeline, reader, recoverable: wilsonInterval(tally.recoverable, tally.total) };
    });

    return {
      reportVersion: BENCHMARK_REPORT_VERSION,
      generatedAt: new Date().toISOString(),
      harnessRevision: __HARNESS_REVISION__,
      environment: await describeEnvironment(),
      dataset: { version: STRESS_SET_VERSION, seed: options.seed, variants: options.variants, scenes: scenes.length, completedScenes: completed },
      scoring: { version: SCORING_VERSION, thresholds: SCORING_THRESHOLDS },
      productPipeline: PRODUCT_PIPELINE,
      adapters: this.loadResults,
      pipelines: summarizeRecords(records),
      residual,
      timings,
      records,
      network: { resources: summarizeResources(), blockedRequests: blockedRequests(), cspViolations: cspViolations() },
    };
  }

  async dispose(): Promise<void> {
    for (const adapter of [...this.engines, this.ner]) await adapter.dispose();
    this.loadResults = [];
  }
}
