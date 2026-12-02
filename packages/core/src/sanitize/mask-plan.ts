import type { Region } from "../contracts.js";
import {
  boxToPolygon,
  clipBox,
  expandBox,
  isAxisAligned,
  orientedRectangle,
  pointInPolygon,
  polygonBounds,
  readingDirection,
  rectangleExtents,
  toPixelBox,
  type Box,
  type Polygon,
  type Size,
} from "../geometry.js";

/**
 * Opaque mask planning. Each mask is a shape in canonical coordinates:
 * an axis-aligned whole-pixel box, or a rectangle following rotated text so
 * the mask does not spill onto neighbouring lines. Rendering and checking
 * both use `rasterizeMasks`, so they agree on exactly which pixels are
 * masked. Planning is pure; rendering is environment-specific.
 */

export const MASK_PLAN_VERSION = "mask-plan@2";

export type MaskMargin = { readonly pixels: number; readonly fractionOfShortSide: number };

/** Provisional default; must be validated against labelled examples (see docs/MODEL_AND_EVALUATION.md). */
export const DEFAULT_TEXT_MARGIN: MaskMargin = { pixels: 2, fractionOfShortSide: 0.15 };

/** Opaque fill. RGB only: outputs are flattened with no alpha channel semantics. */
export const MASK_COLOR = { r: 0, g: 0, b: 0 } as const;

export type MaskPlan = {
  readonly version: string;
  readonly imageSize: Size;
  /** Mask outlines; a pixel is masked when its centre lies inside any shape. */
  readonly shapes: readonly Polygon[];
  /** Whole-pixel axis-aligned bounds of each shape, clipped to the image. */
  readonly boxes: readonly Box[];
  readonly regionIds: readonly string[];
};

/** Plan for user-drawn or other axis-aligned boxes (already whole pixels). */
export function boxShape(box: Box): Polygon {
  return boxToPolygon(box);
}

function rotatedShape(polygon: Polygon, imageSize: Size, margin: MaskMargin): { shape: Polygon; box: Box } | null {
  const tight = orientedRectangle(polygon, readingDirection(polygon));
  const [along, across] = rectangleExtents(tight);
  const pad = Math.max(margin.pixels, Math.min(along, across) * margin.fractionOfShortSide);
  const shape = orientedRectangle(polygon, readingDirection(polygon), pad);
  const clipped = clipBox(toPixelBox(polygonBounds(shape)), imageSize);
  return clipped && clipped.width > 0 && clipped.height > 0 ? { shape, box: clipped } : null;
}

export function planMasks(regions: readonly Region[], imageSize: Size, margin: MaskMargin = DEFAULT_TEXT_MARGIN): MaskPlan {
  const shapes: Polygon[] = [];
  const boxes: Box[] = [];
  const regionIds: string[] = [];
  for (const region of regions) {
    if (region.polygon.length === 4 && !isAxisAligned(region.polygon)) {
      const rotated = rotatedShape(region.polygon, imageSize, margin);
      if (!rotated) continue;
      shapes.push(rotated.shape);
      boxes.push(rotated.box);
      regionIds.push(region.id);
      continue;
    }
    const expanded = expandBox(region.bounds, imageSize, margin);
    if (!expanded) continue;
    const clipped = clipBox(toPixelBox(expanded), imageSize);
    if (clipped && clipped.width > 0 && clipped.height > 0) {
      shapes.push(boxShape(clipped));
      boxes.push(clipped);
      regionIds.push(region.id);
    }
  }
  return { version: MASK_PLAN_VERSION, imageSize, shapes, boxes, regionIds };
}

/** Combine plans for the same image (e.g. text and face masks). */
export function mergePlans(first: MaskPlan, ...rest: readonly MaskPlan[]): MaskPlan {
  return rest.reduce(
    (merged, plan) => ({
      ...merged,
      shapes: [...merged.shapes, ...plan.shapes],
      boxes: [...merged.boxes, ...plan.boxes],
      regionIds: [...merged.regionIds, ...plan.regionIds],
    }),
    first,
  );
}

/** Visit every pixel whose centre lies inside `shape`, within `box`. */
function forEachShapePixel(shape: Polygon, box: Box, visit: (x: number, y: number) => boolean | void): void {
  const axisAligned = isAxisAligned(shape);
  for (let y = box.y; y < box.y + box.height; y += 1) {
    for (let x = box.x; x < box.x + box.width; x += 1) {
      if (!axisAligned && !pointInPolygon({ x: x + 0.5, y: y + 0.5 }, shape)) continue;
      if (visit(x, y) === false) return;
    }
  }
}

/** Per-pixel mask (1 = masked) in row-major order. */
export function rasterizeMasks(plan: MaskPlan): Uint8Array {
  const { width, height } = plan.imageSize;
  const raster = new Uint8Array(width * height);
  plan.shapes.forEach((shape, index) => {
    const box = plan.boxes[index];
    if (box) forEachShapePixel(shape, box, (x, y) => void (raster[y * width + x] = 1));
  });
  return raster;
}

/**
 * Check a decoded RGBA buffer: every pixel of each planned shape must equal
 * the mask colour and be fully opaque. Returns the indices of failing
 * shapes. Lossy encodings will fail this check by design; masks are verified
 * on the final decoded artifact.
 */
export function verifyOpaqueMasks(
  rgba: Uint8ClampedArray | Uint8Array,
  plan: Pick<MaskPlan, "imageSize" | "shapes" | "boxes">,
  color: { r: number; g: number; b: number } = MASK_COLOR,
): number[] {
  const size = plan.imageSize;
  if (rgba.length !== size.width * size.height * 4) {
    throw new RangeError("pixel buffer does not match image size");
  }
  const failing: number[] = [];
  plan.shapes.forEach((shape, index) => {
    const box = plan.boxes[index];
    if (!box) return;
    let ok = true;
    forEachShapePixel(shape, box, (x, y) => {
      const offset = (y * size.width + x) * 4;
      if (rgba[offset] !== color.r || rgba[offset + 1] !== color.g || rgba[offset + 2] !== color.b || rgba[offset + 3] !== 255) {
        ok = false;
        return false;
      }
      return true;
    });
    if (!ok) failing.push(index);
  });
  return failing;
}

/** Fraction of image pixels covered by the plan (secondary diagnostic only). */
export function maskedAreaFraction(plan: MaskPlan): number {
  const raster = rasterizeMasks(plan);
  let total = 0;
  for (const value of raster) total += value;
  return total / raster.length;
}
