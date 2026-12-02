import { boxToPolygon, pointInPolygon, polygonBounds, polygonCoverage, type OcrLine, type OcrResult, type Point, type Polygon, type Region, type Size } from "@qavpe/core";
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

/** Rotation range (degrees) that triggers a second, straightened pass. */
export const DESKEW_MIN_DEG = 15;
export const DESKEW_MAX_DEG = 75;
/** Straightened-pass detections must lie at least this much inside the image. */
const MIN_INSIDE_FRACTION = 0.9;

type DetectedLine = { readonly text: string; readonly score: number; readonly polygon: Polygon };

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function centre(polygon: Polygon): Point {
  const sum = polygon.reduce((acc, p) => ({ x: acc.x + p.x, y: acc.y + p.y }), { x: 0, y: 0 });
  return { x: sum.x / polygon.length, y: sum.y / polygon.length };
}

/**
 * Weighted median angle (degrees, in (-90, 90]) of the long edge of
 * elongated four-point detections, or null when there are none. Weights are
 * squared edge lengths, so long text lines outvote small fragments such as
 * single characters, which the detector boxes upright at any rotation.
 */
export function dominantAngle(polygons: readonly Polygon[]): number | null {
  const samples: { degrees: number; weight: number }[] = [];
  for (const polygon of polygons) {
    if (polygon.length !== 4) continue;
    const [a, b, c] = polygon as [Point, Point, Point, Point];
    const first = { x: b.x - a.x, y: b.y - a.y };
    const second = { x: c.x - b.x, y: c.y - b.y };
    const [long, short] = Math.hypot(first.x, first.y) >= Math.hypot(second.x, second.y) ? [first, second] : [second, first];
    const length = Math.hypot(long.x, long.y);
    if (length < 2 * Math.hypot(short.x, short.y)) continue;
    let degrees = (Math.atan2(long.y, long.x) * 180) / Math.PI;
    if (degrees <= -90) degrees += 180;
    if (degrees > 90) degrees -= 180;
    samples.push({ degrees, weight: length * length });
  }
  if (samples.length === 0) return null;
  samples.sort((x, y) => x.degrees - y.degrees);
  const half = samples.reduce((sum, s) => sum + s.weight, 0) / 2;
  let running = 0;
  for (const sample of samples) {
    running += sample.weight;
    if (running >= half) return sample.degrees;
  }
  return samples[samples.length - 1]!.degrees;
}

/** Mean colour of the outermost pixel ring, as a CSS colour. */
function borderColour(source: HTMLCanvasElement): string {
  const ctx = source.getContext("2d");
  if (!ctx) return "#fff";
  const { width, height } = source;
  const strips = [ctx.getImageData(0, 0, width, 1), ctx.getImageData(0, height - 1, width, 1), ctx.getImageData(0, 0, 1, height), ctx.getImageData(width - 1, 0, 1, height)];
  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;
  for (const strip of strips) {
    for (let i = 0; i < strip.data.length; i += 4) {
      r += strip.data[i]!;
      g += strip.data[i + 1]!;
      b += strip.data[i + 2]!;
      count += 1;
    }
  }
  return `rgb(${Math.round(r / count)}, ${Math.round(g / count)}, ${Math.round(b / count)})`;
}

/** Rotate onto a canvas large enough to hold the whole image, with a map back to source pixels. */
function rotateCanvas(source: HTMLCanvasElement, degrees: number): { canvas: HTMLCanvasElement; toSource: (p: Point) => Point } {
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(Math.abs(source.width * cos) + Math.abs(source.height * sin));
  canvas.height = Math.ceil(Math.abs(source.width * sin) + Math.abs(source.height * cos));
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new StageError("ocr", "INFERENCE_FAILED");
  // Pad with the image's own border colour: a contrasting fill creates
  // straight edges the detector reports as large text blocks.
  ctx.fillStyle = borderColour(source);
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate(radians);
  ctx.drawImage(source, -source.width / 2, -source.height / 2);
  // Inverse of the drawing transform: rotate by -degrees about the centres.
  const toSource = (p: Point): Point => {
    const dx = p.x - canvas.width / 2;
    const dy = p.y - canvas.height / 2;
    return { x: dx * cos + dy * sin + source.width / 2, y: -dx * sin + dy * cos + source.height / 2 };
  };
  return { canvas, toSource };
}

/**
 * Local line-level OCR for printed and handwritten text. A private hit masks
 * its entire detected line. Model archives are served from this origin under
 * `modelBaseUrl` (the web app serves them from `/models/`). Strongly rotated
 * text gets a second pass on a straightened copy; text rotated by more than
 * DESKEW_MAX_DEG (including upside-down) is not straightened.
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
    const size = { width: canvas.width, height: canvas.height };
    const first = await this.detect(canvas, size, null);

    // The recognizer reads near-horizontal lines only. When detected lines are
    // strongly rotated, read a straightened copy too and map it back.
    const angle = dominantAngle([...first.lines.map((l) => l.polygon), ...first.unread]);
    let lines = first.lines;
    let unread = first.unread;
    if (angle !== null && Math.abs(angle) >= DESKEW_MIN_DEG && Math.abs(angle) <= DESKEW_MAX_DEG) {
      const turned = rotateCanvas(canvas, -angle);
      const second = await this.detect(turned.canvas, size, turned.toSource);
      const readHere = (polygon: Polygon) => second.lines.some((line) => pointInPolygon(centre(polygon), line.polygon));
      lines = [...second.lines, ...first.lines.filter((line) => !readHere(line.polygon))];
      unread = [...second.unread, ...first.unread.filter((polygon) => !readHere(polygon))];
    }

    this.unreadRegions = unread.map((polygon, index) => ({
      id: `ocr-unread-${index}`,
      kind: "sensitive",
      category: "unread_text",
      polygon,
      bounds: polygonBounds(polygon),
      source: this.info.id,
    }));
    const result: OcrLine[] = lines.map(({ text, score, polygon }) => {
      const bounds = polygonBounds(polygon);
      // The SDK returns line polygons, not trustworthy word boxes. Every
      // recognized token keeps the whole-line outline, so detected private
      // words conservatively mask the full line.
      const words = text.split(/\s+/).map((token) => ({ text: token, bounds, polygon, confidence: score }));
      return { words, bounds, polygon };
    });
    result.sort((a, b) => a.bounds.y - b.bounds.y || a.bounds.x - b.bounds.x);
    return { engine: this.info.id, lines: result };
  }

  /**
   * One detection and recognition pass. `toSource` maps points from `input`
   * back to the original image; results are validated in original coordinates.
   */
  private async detect(input: HTMLCanvasElement, size: Size, toSource: ((p: Point) => Point) | null): Promise<{ lines: DetectedLine[]; unread: Polygon[] }> {
    let result;
    try {
      [result] = await this.pipeline!.predict(input, { textRecScoreThresh: 0 });
    } catch (cause) {
      throw new StageError("ocr", "INFERENCE_FAILED", { cause });
    }
    if (!result || result.image.width !== input.width || result.image.height !== input.height) {
      throw new StageError("ocr", "GEOMETRY_MISMATCH");
    }
    const withUnread = result as typeof result & { unreadBoxes?: [number, number][][] };
    if (!Array.isArray(withUnread.unreadBoxes) || result.metrics.detectedBoxes !== result.items.length + withUnread.unreadBoxes.length) {
      throw new StageError("ocr", "MISSING_UNREAD_GEOMETRY");
    }
    const imageOutline = boxToPolygon({ x: 0, y: 0, ...size });
    const polygonFor = (points: [number, number][]): Polygon | null => {
      if (points.length < 4) throw new StageError("ocr", "INVALID_GEOMETRY");
      let polygon: Polygon = points.map((point) => ({ x: point[0], y: point[1] }));
      if (toSource) {
        polygon = polygon.map(toSource);
        // Detections lying mostly in the padding are artefacts of the
        // straightened copy; the first pass still covers the real image.
        if (polygonCoverage(polygon, [imageOutline]) < MIN_INSIDE_FRACTION) return null;
        polygon = polygon.map((p) => ({ x: clamp(p.x, 0, size.width), y: clamp(p.y, 0, size.height) }));
      }
      let bounds;
      try {
        bounds = polygonBounds(polygon);
      } catch {
        throw new StageError("ocr", "INVALID_GEOMETRY");
      }
      if (bounds.width <= 0 || bounds.height <= 0 || bounds.x < 0 || bounds.y < 0 || bounds.x + bounds.width > size.width || bounds.y + bounds.height > size.height) {
        throw new StageError("ocr", "INVALID_GEOMETRY");
      }
      return polygon;
    };
    const unread = withUnread.unreadBoxes.map(polygonFor).filter((polygon): polygon is Polygon => polygon !== null);
    const lines: DetectedLine[] = [];
    for (const item of result.items) {
      const text = item.text.trim();
      if (!text || !Number.isFinite(item.score) || item.score < 0 || item.score > 1) {
        throw new StageError("ocr", "UNREAD_TEXT_REGION");
      }
      const polygon = polygonFor(item.poly);
      if (polygon) lines.push({ text, score: item.score, polygon });
    }
    return { lines, unread };
  }

  async dispose(): Promise<void> {
    await this.pipeline?.dispose();
    this.pipeline = null;
    this.unreadRegions = [];
  }
}
