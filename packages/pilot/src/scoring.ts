import { lineText, pointInPolygon, wilsonInterval, type Box, type OcrResult, type Point, type Polygon, type ProportionInterval, type Region } from "@qavpe/core";
import type { ElementAnnotation, ElementRole, SceneSpec } from "./types.js";

/**
 * Element-level scoring with failure attribution.
 *
 * Every sensitive element ends in exactly one outcome, checked in order:
 *  - "blocked":         a required stage failed, so the product would refuse to share.
 *  - "covered":         opaque masks cover the element (>= COVERED_FRACTION of its area).
 *  - "mask_incomplete": a sensitive region overlaps it, but the masks leave part visible.
 *  - "not_detected":    OCR read the text, but no detector flagged it.
 *  - "not_read":        OCR did not recover the text, so text detectors never saw it.
 * The split tells which component to replace or train: "not_read" points at
 * OCR, "not_detected" at the sensitive-text detectors, "mask_incomplete" at
 * geometry and mask planning.
 *
 * Coverage is measured on points sampled inside the element's true
 * (possibly rotated) quadrilateral, not its axis-aligned bounds, so a rotated
 * neighbour's mask cannot be credited to the wrong element.
 */

export const SCORING_VERSION = "element-scoring@1";

export const SCORING_THRESHOLDS = {
  /** A sensitive element is protected when masks cover this fraction of its sampled area. */
  coveredFraction: 0.98,
  /** A detector region counts as overlapping an element at this fraction of its sampled area. */
  detectedFraction: 0.1,
  /** An OCR line is considered to lie on an element at this fraction of its sampled area. */
  ocrLineFraction: 0.3,
  /** Minimum approximate-substring similarity for OCR to count as having read the element. */
  readSimilarity: 0.8,
  /** Evidence is damaged when masks cover more than this fraction. */
  evidenceDamagedFraction: 0.1,
  /** Benign text is over-redacted when masks cover more than this fraction. */
  benignOverRedactedFraction: 0.5,
} as const;

export type ElementOutcome = "blocked" | "covered" | "mask_incomplete" | "not_detected" | "not_read";
export const ELEMENT_OUTCOMES: readonly ElementOutcome[] = ["covered", "mask_incomplete", "not_detected", "not_read", "blocked"];

const GRID_U = 24;
const GRID_V = 6;

/**
 * Points on a regular grid inside a quadrilateral annotated as
 * [top-left, top-right, bottom-right, bottom-left]. Rendered text quads are
 * rotated rectangles, so bilinear interpolation is exact.
 */
export function samplePolygon(polygon: Polygon): Point[] {
  const [tl, tr, br, bl] = polygon;
  if (!tl || !tr || !br || !bl || polygon.length !== 4) throw new RangeError("expected a four-corner polygon");
  const points: Point[] = [];
  for (let j = 0; j < GRID_V; j += 1) {
    const v = (j + 0.5) / GRID_V;
    for (let i = 0; i < GRID_U; i += 1) {
      const u = (i + 0.5) / GRID_U;
      const top = { x: tl.x + (tr.x - tl.x) * u, y: tl.y + (tr.y - tl.y) * u };
      const bottom = { x: bl.x + (br.x - bl.x) * u, y: bl.y + (br.y - bl.y) * u };
      points.push({ x: top.x + (bottom.x - top.x) * v, y: top.y + (bottom.y - top.y) * v });
    }
  }
  return points;
}

/** An axis-aligned box or a polygon outline (e.g. a mask following rotated text). */
export type Area = Box | Polygon;

const isBox = (area: Area): area is Box => "width" in area;

const inside = (p: Point, area: Area) =>
  isBox(area) ? p.x >= area.x && p.x <= area.x + area.width && p.y >= area.y && p.y <= area.y + area.height : pointInPolygon(p, area);

/** Fraction of sample points inside the union of areas. */
export function fractionCovered(points: readonly Point[], areas: readonly Area[]): number {
  if (points.length === 0) return 0;
  return points.filter((p) => areas.some((area) => inside(p, area))).length / points.length;
}

/** Lowercase and keep only characters OCR is expected to preserve. */
export function normalizeForMatch(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9@]/g, "");
}

/**
 * Best similarity of `pattern` to any substring of `text`, as
 * 1 - editDistance / pattern.length (Sellers' approximate substring match).
 */
export function approximateSubstringSimilarity(pattern: string, text: string): number {
  if (pattern.length === 0) return 1;
  let previous = new Array<number>(text.length + 1).fill(0);
  for (let i = 1; i <= pattern.length; i += 1) {
    const current = new Array<number>(text.length + 1);
    current[0] = i;
    for (let j = 1; j <= text.length; j += 1) {
      const substitution = (previous[j - 1] as number) + (pattern[i - 1] === text[j - 1] ? 0 : 1);
      current[j] = Math.min(substitution, (previous[j] as number) + 1, (current[j - 1] as number) + 1);
    }
    previous = current;
  }
  return Math.max(0, 1 - Math.min(...previous) / pattern.length);
}

/** Whether OCR lines lying on the element recover its text. */
export function ocrRecovered(points: readonly Point[], text: string, ocr: OcrResult): boolean {
  const onElement = ocr.lines.filter((line) => fractionCovered(points, [line.polygon ?? line.bounds]) >= SCORING_THRESHOLDS.ocrLineFraction);
  if (onElement.length === 0) return false;
  const read = normalizeForMatch(onElement.map(lineText).join(" "));
  return approximateSubstringSimilarity(normalizeForMatch(text), read) >= SCORING_THRESHOLDS.readSimilarity;
}

export type PipelineOutput = {
  /** Null when OCR failed; the product would block. */
  readonly ocr: OcrResult | null;
  /** Regions proposed as sensitive by the detectors under test. */
  readonly sensitive: readonly Region[];
  /** Final opaque mask shapes after planning. */
  readonly masks: readonly Area[];
  /** True when any required stage failed. */
  readonly blocked: boolean;
};

export type ElementScore = {
  readonly elementId: string;
  readonly role: ElementRole;
  readonly category: string | null;
  /** Whether the value carried a printed field label (e.g. "Tel:"). */
  readonly labelled: boolean;
  readonly maskedFraction: number;
  /** Sensitive elements only. */
  readonly outcome: ElementOutcome | null;
};

/** Element text and label presence from the scene spec, keyed by annotation id. */
function elementIndex(scene: SceneSpec): Map<string, { text: string; labelled: boolean }> {
  const index = new Map<string, { text: string; labelled: boolean }>();
  for (const element of scene.panels.flatMap((panel) => panel.elements)) {
    index.set(element.id, { text: element.text, labelled: element.prefix !== undefined });
    if (element.prefix) index.set(`${element.id}-prefix`, { text: element.prefix.text, labelled: false });
  }
  return index;
}

export function scoreScene(scene: SceneSpec, annotations: readonly ElementAnnotation[], output: PipelineOutput): ElementScore[] {
  const index = elementIndex(scene);
  const sensitiveAreas = output.sensitive.map((region) => region.polygon);
  return annotations.map((annotation) => {
    const meta = index.get(annotation.elementId);
    if (!meta) throw new RangeError(`annotation without scene element: ${annotation.elementId}`);
    const points = samplePolygon(annotation.polygon);
    const maskedFraction = output.blocked ? 0 : fractionCovered(points, output.masks);
    let outcome: ElementOutcome | null = null;
    if (annotation.role === "sensitive") {
      if (output.blocked) outcome = "blocked";
      else if (maskedFraction >= SCORING_THRESHOLDS.coveredFraction) outcome = "covered";
      else if (sensitiveAreas.some((area) => fractionCovered(points, [area]) >= SCORING_THRESHOLDS.detectedFraction)) outcome = "mask_incomplete";
      else if (output.ocr && ocrRecovered(points, meta.text, output.ocr)) outcome = "not_detected";
      else outcome = "not_read";
    }
    return {
      elementId: annotation.elementId,
      role: annotation.role,
      category: annotation.category ?? null,
      labelled: meta.labelled,
      maskedFraction,
      outcome,
    };
  });
}

/** One scored element in one pipeline run; content-free (ids and numbers only). */
export type ElementRecord = ElementScore & {
  readonly pipeline: string;
  readonly sceneId: string;
  readonly axis: string;
  readonly level: string;
};

export type RecallSlice = {
  readonly key: string;
  /** Elements masked in a shareable artifact. */
  readonly recall: ProportionInterval;
  /** Elements not disclosed: masked, or the whole request blocked. Blocking protects but loses the answer. */
  readonly protected: ProportionInterval;
  readonly outcomes: Record<ElementOutcome, number>;
};

export type PipelineSummary = {
  readonly pipeline: string;
  readonly overall: RecallSlice;
  readonly byLevel: readonly RecallSlice[];
  readonly byCategory: readonly RecallSlice[];
  readonly byLabel: readonly RecallSlice[];
  readonly evidenceDamaged: ProportionInterval;
  /** Standalone benign text (not a field label) masked beyond the threshold. */
  readonly benignOverRedacted: ProportionInterval;
  /** Printed field labels ("Tel:") masked beyond the threshold, typically by whole-line masks. */
  readonly labelsMasked: ProportionInterval;
};

function slice(key: string, records: readonly ElementRecord[]): RecallSlice {
  const outcomes = Object.fromEntries(ELEMENT_OUTCOMES.map((o) => [o, 0])) as Record<ElementOutcome, number>;
  for (const record of records) if (record.outcome) outcomes[record.outcome] += 1;
  return {
    key,
    recall: wilsonInterval(outcomes.covered, records.length),
    protected: wilsonInterval(outcomes.covered + outcomes.blocked, records.length),
    outcomes,
  };
}

function groupBy(records: readonly ElementRecord[], key: (r: ElementRecord) => string): RecallSlice[] {
  const groups = new Map<string, ElementRecord[]>();
  for (const record of records) {
    const k = key(record);
    const list = groups.get(k) ?? [];
    list.push(record);
    groups.set(k, list);
  }
  return [...groups.entries()].map(([k, list]) => slice(k, list));
}

/** Field labels are annotated as `${elementId}-prefix` by the renderer. */
const isLabel = (record: ElementRecord) => record.elementId.endsWith("-prefix");

/** Aggregate records per pipeline. Blocked elements stay in every denominator. */
export function summarizeRecords(records: readonly ElementRecord[]): PipelineSummary[] {
  const pipelines = [...new Set(records.map((r) => r.pipeline))];
  return pipelines.map((pipeline) => {
    const mine = records.filter((r) => r.pipeline === pipeline);
    const sensitive = mine.filter((r) => r.role === "sensitive");
    const evidence = mine.filter((r) => r.role === "evidence");
    const benign = mine.filter((r) => r.role === "benign" && !isLabel(r));
    const labels = mine.filter((r) => r.role === "benign" && isLabel(r));
    const overThreshold = (list: readonly ElementRecord[]) =>
      wilsonInterval(list.filter((r) => r.maskedFraction > SCORING_THRESHOLDS.benignOverRedactedFraction).length, list.length);
    return {
      pipeline,
      overall: slice("all", sensitive),
      byLevel: groupBy(sensitive, (r) => (r.axis === "base" ? "base" : `${r.axis}=${r.level}`)),
      byCategory: groupBy(sensitive, (r) => r.category ?? "uncategorized"),
      byLabel: groupBy(sensitive, (r) => (r.labelled ? "labelled" : "unlabelled")),
      evidenceDamaged: wilsonInterval(evidence.filter((r) => r.maskedFraction > SCORING_THRESHOLDS.evidenceDamagedFraction).length, evidence.length),
      benignOverRedacted: overThreshold(benign),
      labelsMasked: overThreshold(labels),
    };
  });
}
