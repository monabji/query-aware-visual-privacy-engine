import { polygonBounds, type OcrLine, type OcrResult, type Region } from "@qavpe/core";
import { PaddleOCR } from "@paddleocr/paddleocr-js";
import { StageError, timed, type AdapterInfo, type Backend, type LoadReport, type LocalAdapter } from "./types.js";

const DET_ARCHIVE = "PP-OCRv5_mobile_det_onnx_infer.tar";
const REC_ARCHIVE = "PP-OCRv5_mobile_rec_onnx_infer.tar";

export const PADDLE_OCR_INFO: AdapterInfo = {
  stage: "ocr",
  id: "paddleocr-v5-handwriting",
  model: "PP-OCRv5 mobile detection and recognition",
  revision: "@paddleocr/paddleocr-js@0.4.2; pinned model archive hashes in research/manifests/models.json",
  runtime: "PaddleOCR.js / ONNX Runtime Web WASM",
  license: "Apache-2.0",
  assetHosts: [],
};

/**
 * Local line-level OCR for printed and handwritten text. A private hit masks
 * its entire detected line. Model archives are served from this origin under
 * `modelBaseUrl` (the web app serves them from `/models/`).
 */
export class PaddleOcrAdapter implements LocalAdapter<HTMLCanvasElement, OcrResult> {
  readonly info = PADDLE_OCR_INFO;
  private pipeline: Awaited<ReturnType<typeof PaddleOCR.create>> | null = null;
  unreadRegions: Region[] = [];

  constructor(private readonly modelBaseUrl = "/models/") {}

  async load(_preferred: Backend): Promise<LoadReport> {
    const { ms } = await timed(async () => {
      try {
        this.pipeline = await PaddleOCR.create({
          lang: "en",
          ocrVersion: "PP-OCRv5",
          textDetectionModelName: "PP-OCRv5_mobile_det",
          textRecognitionModelName: "PP-OCRv5_mobile_rec",
          textDetectionModelAsset: { url: this.modelBaseUrl + DET_ARCHIVE },
          textRecognitionModelAsset: { url: this.modelBaseUrl + REC_ARCHIVE },
          ortOptions: { backend: "wasm", wasmPaths: "/vendor/paddle-onnxruntime-web/", numThreads: 2, simd: true },
        });
      } catch (cause) {
        throw new StageError("ocr", "MODEL_LOAD_FAILED", { cause });
      }
    });
    return { backend: "wasm", loadMs: ms };
  }

  async run(canvas: HTMLCanvasElement): Promise<OcrResult> {
    if (!this.pipeline) throw new StageError("ocr", "NOT_LOADED");
    this.unreadRegions = [];
    let result;
    try {
      [result] = await this.pipeline.predict(canvas, { textRecScoreThresh: 0 });
    } catch (cause) {
      throw new StageError("ocr", "INFERENCE_FAILED", { cause });
    }
    if (!result || result.image.width !== canvas.width || result.image.height !== canvas.height) {
      throw new StageError("ocr", "GEOMETRY_MISMATCH");
    }
    const withUnread = result as typeof result & { unreadBoxes?: [number, number][][] };
    if (!Array.isArray(withUnread.unreadBoxes) || result.metrics.detectedBoxes !== result.items.length + withUnread.unreadBoxes.length) {
      throw new StageError("ocr", "MISSING_UNREAD_GEOMETRY");
    }
    const boundsFor = (points: [number, number][]) => {
      const polygon = points.map((point) => ({ x: point[0], y: point[1] }));
      if (polygon.length < 4) throw new StageError("ocr", "INVALID_GEOMETRY");
      let bounds;
      try {
        bounds = polygonBounds(polygon);
      } catch {
        throw new StageError("ocr", "INVALID_GEOMETRY");
      }
      if (bounds.width <= 0 || bounds.height <= 0 || bounds.x < 0 || bounds.y < 0 || bounds.x + bounds.width > canvas.width || bounds.y + bounds.height > canvas.height) {
        throw new StageError("ocr", "INVALID_GEOMETRY");
      }
      return { polygon, bounds };
    };
    this.unreadRegions = withUnread.unreadBoxes.map((points, index) => ({
      id: `ocr-unread-${index}`,
      kind: "sensitive",
      category: "unread_text",
      ...boundsFor(points),
      source: this.info.id,
    }));
    const lines: OcrLine[] = result.items.map((item) => {
      const text = item.text.trim();
      if (!text || !Number.isFinite(item.score) || item.score < 0 || item.score > 1) {
        throw new StageError("ocr", "UNREAD_TEXT_REGION");
      }
      const { bounds } = boundsFor(item.poly);
      // The SDK returns line polygons, not trustworthy word boxes. Every
      // recognized token retains the whole-line bounds, so detected private
      // words conservatively mask the full line.
      const words = text.split(/\s+/).map((token) => ({ text: token, bounds, confidence: item.score }));
      return { words, bounds };
    });
    lines.sort((a, b) => a.bounds.y - b.bounds.y || a.bounds.x - b.bounds.x);
    return { engine: this.info.id, lines };
  }

  async dispose(): Promise<void> {
    await this.pipeline?.dispose();
    this.pipeline = null;
    this.unreadRegions = [];
  }
}
