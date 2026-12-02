import type { Box, OcrResult, Polygon, Region } from "@qavpe/core";
import { describe, expect, it } from "vitest";
import {
  approximateSubstringSimilarity,
  fractionCovered,
  samplePolygon,
  scoreScene,
  summarizeRecords,
  type ElementRecord,
  type PipelineOutput,
} from "../src/scoring.js";
import type { ElementAnnotation, SceneSpec } from "../src/types.js";

const rect = (x: number, y: number, width: number, height: number): Polygon => [
  { x, y },
  { x: x + width, y },
  { x: x + width, y: y + height },
  { x, y: y + height },
];

const scene: SceneSpec = {
  id: "unit",
  description: "unit fixture",
  width: 400,
  height: 200,
  background: "#fff",
  tags: [],
  questions: [],
  panels: [
    {
      x: 0,
      y: 0,
      width: 400,
      height: 200,
      fill: "#fff",
      elements: [
        { id: "phone", prefix: { text: "Tel:", role: "benign" }, text: "07700 900123", x: 0, y: 0, fontSize: 10, role: "sensitive", category: "phone_number" },
        { id: "expiry", text: "EXP 02/2027", x: 0, y: 0, fontSize: 10, role: "evidence" },
      ],
    },
  ],
};

const annotations: ElementAnnotation[] = [
  { elementId: "phone-prefix", role: "benign", polygon: rect(0, 0, 40, 20) },
  { elementId: "phone", role: "sensitive", category: "phone_number", polygon: rect(50, 0, 120, 20) },
  { elementId: "expiry", role: "evidence", polygon: rect(0, 40, 110, 20) },
];

const ocrOf = (text: string, bounds: Box): OcrResult => ({ engine: "fixture", lines: [{ words: [{ text, bounds, confidence: 0.9 }], bounds }] });
const region = (bounds: Box): Region => ({ id: "r", kind: "sensitive", category: "phone_number", polygon: rect(bounds.x, bounds.y, bounds.width, bounds.height), bounds, source: "test" });
const phoneOf = (output: PipelineOutput) => scoreScene(scene, annotations, output).find((s) => s.elementId === "phone")!;
const PHONE_LINE = { x: 0, y: 0, width: 170, height: 20 };

describe("geometry sampling", () => {
  it("samples inside a rotated quadrilateral, so axis-aligned neighbours are not credited", () => {
    // A 45° diamond: its bounding box corners are outside the quad.
    const diamond: Polygon = [{ x: 50, y: 0 }, { x: 100, y: 50 }, { x: 50, y: 100 }, { x: 0, y: 50 }];
    const points = samplePolygon(diamond);
    expect(fractionCovered(points, [{ x: 0, y: 0, width: 20, height: 20 }])).toBe(0);
    expect(fractionCovered(points, [{ x: 0, y: 0, width: 100, height: 100 }])).toBe(1);
  });

  it("rejects non-quadrilateral annotations", () => {
    expect(() => samplePolygon([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }])).toThrow(RangeError);
  });
});

describe("approximateSubstringSimilarity", () => {
  it("finds an exact substring and tolerates small OCR errors", () => {
    expect(approximateSubstringSimilarity("07700900123", "tel07700900123")).toBe(1);
    expect(approximateSubstringSimilarity("07700900123", "tel077o0900123")).toBeCloseTo(1 - 1 / 11, 6);
    expect(approximateSubstringSimilarity("07700900123", "expiry")).toBeLessThan(0.5);
  });
});

describe("scoreScene failure attribution", () => {
  it("marks a fully masked element as covered", () => {
    expect(phoneOf({ ocr: ocrOf("Tel: 07700 900123", PHONE_LINE), sensitive: [region(PHONE_LINE)], masks: [PHONE_LINE], blocked: false }).outcome).toBe("covered");
  });

  it("marks a detected but partially masked element as mask_incomplete", () => {
    const half = { x: 50, y: 0, width: 60, height: 20 };
    expect(phoneOf({ ocr: ocrOf("Tel: 07700 900123", PHONE_LINE), sensitive: [region(half)], masks: [half], blocked: false }).outcome).toBe("mask_incomplete");
  });

  it("separates detector misses from OCR misses", () => {
    expect(phoneOf({ ocr: ocrOf("Tel: 07700 900123", PHONE_LINE), sensitive: [], masks: [], blocked: false }).outcome).toBe("not_detected");
    expect(phoneOf({ ocr: ocrOf("Tel: ~~~ ~~", PHONE_LINE), sensitive: [], masks: [], blocked: false }).outcome).toBe("not_read");
    expect(phoneOf({ ocr: { engine: "fixture", lines: [] }, sensitive: [], masks: [], blocked: false }).outcome).toBe("not_read");
  });

  it("does not credit OCR text that lies elsewhere in the image", () => {
    const elsewhere = { x: 0, y: 150, width: 170, height: 20 };
    expect(phoneOf({ ocr: ocrOf("07700 900123", elsewhere), sensitive: [], masks: [], blocked: false }).outcome).toBe("not_read");
  });

  it("records blocked runs and the label flag", () => {
    const score = phoneOf({ ocr: null, sensitive: [], masks: [], blocked: true });
    expect(score.outcome).toBe("blocked");
    expect(score.labelled).toBe(true);
  });

  it("measures masking of non-sensitive elements without assigning an outcome", () => {
    const scores = scoreScene(scene, annotations, { ocr: null, sensitive: [], masks: [{ x: 0, y: 0, width: 400, height: 100 }], blocked: false });
    expect(scores.find((s) => s.elementId === "expiry")).toMatchObject({ outcome: null, maskedFraction: 1 });
  });
});

describe("summarizeRecords", () => {
  const record = (pipeline: string, outcome: ElementRecord["outcome"], extra: Partial<ElementRecord> = {}): ElementRecord => ({
    pipeline,
    sceneId: "s",
    axis: "rotationDeg",
    level: "15",
    elementId: "e",
    role: "sensitive",
    category: "phone_number",
    labelled: true,
    maskedFraction: outcome === "covered" ? 1 : 0,
    outcome,
    ...extra,
  });

  it("keeps blocked elements in the denominator and reports protection separately", () => {
    const [summary] = summarizeRecords([record("p", "covered"), record("p", "blocked"), record("p", "not_read"), record("p", "not_detected")]);
    expect(summary!.overall.recall.rate).toBe(0.25);
    expect(summary!.overall.protected.rate).toBe(0.5);
    expect(summary!.overall.outcomes).toMatchObject({ covered: 1, blocked: 1, not_read: 1, not_detected: 1, mask_incomplete: 0 });
    expect(summary!.byLevel.map((s) => s.key)).toEqual(["rotationDeg=15"]);
  });

  it("summarizes pipelines separately and rates evidence damage and over-redaction", () => {
    const summaries = summarizeRecords([
      record("a", "covered"),
      record("b", "not_read"),
      record("a", null, { role: "evidence", category: null, maskedFraction: 0.5 }),
      record("a", null, { role: "benign", category: null, maskedFraction: 0.2 }),
      record("a", null, { role: "benign", category: null, elementId: "phone-prefix", maskedFraction: 1 }),
    ]);
    expect(summaries.map((s) => s.pipeline)).toEqual(["a", "b"]);
    expect(summaries[0]!.evidenceDamaged.rate).toBe(1);
    expect(summaries[0]!.benignOverRedacted).toMatchObject({ rate: 0, trials: 1 });
    expect(summaries[0]!.labelsMasked).toMatchObject({ rate: 1, trials: 1 });
    expect(summaries[1]!.evidenceDamaged.rate).toBeNull();
  });
});
