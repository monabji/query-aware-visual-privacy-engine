import type { Region } from "../contracts.js";
import { boxToPolygon, polygonCoverage, type Size } from "../geometry.js";
import { planMasks, type MaskMargin, type MaskPlan } from "../sanitize/mask-plan.js";
import type { OcrResult } from "../text/ocr.js";

/**
 * Query-aware minimisation: once answer evidence is grounded, mask the other
 * text lines too, so only what the question needs is shared.
 *
 * This only ever adds masks. It never removes a sensitive mask, so private
 * content inside an evidence line stays hidden and is reported by the policy
 * as a conflict. Masks that would touch evidence are dropped, so
 * minimisation alone never hides the answer.
 */

export const QUERY_MINIMIZATION_VERSION = "keep-evidence@1";

/** Small margin: not-needed text is benign, so masks hug the line. */
export const NOT_NEEDED_MARGIN: MaskMargin = { pixels: 1, fractionOfShortSide: 0.05 };

export type Minimization = {
  readonly version: typeof QUERY_MINIMIZATION_VERSION;
  /** Lines kept visible because they carry answer evidence. */
  readonly evidenceLines: number;
  readonly regions: readonly Region[];
  readonly plan: MaskPlan;
};

export function minimizeToEvidence(
  ocr: OcrResult,
  relevant: readonly Region[],
  imageSize: Size,
  margin: MaskMargin = NOT_NEEDED_MARGIN,
): Minimization {
  const evidence = relevant.filter((region) => region.kind === "relevant").map((region) => region.polygon);
  if (evidence.length === 0) {
    return { version: QUERY_MINIMIZATION_VERSION, evidenceLines: 0, regions: [], plan: planMasks([], imageSize, margin) };
  }
  const regions: Region[] = [];
  let evidenceLines = 0;
  ocr.lines.forEach((line, index) => {
    const polygon = line.polygon ?? boxToPolygon(line.bounds);
    if (evidence.some((target) => polygonCoverage(target, [polygon]) > 0)) {
      evidenceLines += 1;
      return;
    }
    regions.push({ id: `not-needed-${index}`, kind: "not_needed", category: "not_needed_text", polygon, bounds: line.bounds, source: QUERY_MINIMIZATION_VERSION });
  });
  const planned = planMasks(regions, imageSize, margin);
  const keep = planned.shapes.map((shape) => !evidence.some((target) => polygonCoverage(target, [shape]) > 0));
  const plan: MaskPlan = {
    ...planned,
    shapes: planned.shapes.filter((_, i) => keep[i]),
    boxes: planned.boxes.filter((_, i) => keep[i]),
    regionIds: planned.regionIds.filter((_, i) => keep[i]),
  };
  return { version: QUERY_MINIMIZATION_VERSION, evidenceLines, regions: regions.filter((r) => plan.regionIds.includes(r.id)), plan };
}
