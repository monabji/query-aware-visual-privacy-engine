import { describe, expect, it } from "vitest";
import type { Region } from "../src/contracts.js";
import { boxToPolygon, polygonBounds, type Polygon } from "../src/geometry.js";
import { boxShape, maskedAreaFraction, planMasks, rasterizeMasks, verifyOpaqueMasks } from "../src/sanitize/mask-plan.js";

function region(id: string, x: number, y: number, width: number, height: number): Region {
  const bounds = { x, y, width, height };
  return { id, kind: "sensitive", category: "person_name", polygon: boxToPolygon(bounds), bounds, source: "test" };
}

const size = { width: 20, height: 10 };

describe("planMasks", () => {
  it("expands, rounds outward and clips to whole pixels", () => {
    const plan = planMasks([region("a", 1.5, 1.5, 4, 2)], size, { pixels: 1, fractionOfShortSide: 0 });
    expect(plan.boxes).toEqual([{ x: 0, y: 0, width: 7, height: 5 }]);
    expect(plan.regionIds).toEqual(["a"]);
  });

  it("drops regions entirely outside the image", () => {
    expect(planMasks([region("b", 50, 50, 2, 2)], size).boxes).toEqual([]);
  });

  it("keeps axis-aligned shapes equal to their boxes", () => {
    const plan = planMasks([region("a", 1.5, 1.5, 4, 2)], size, { pixels: 1, fractionOfShortSide: 0 });
    expect(plan.shapes).toEqual([boxShape(plan.boxes[0]!)]);
  });

  it("follows rotated text instead of masking its whole bounding box", () => {
    // A 40x6 line rotated 45 degrees around (50, 50).
    const c = Math.SQRT1_2;
    const corner = (u: number, v: number) => ({ x: 50 + u * c - v * c, y: 50 + u * c + v * c });
    const polygon: Polygon = [corner(-20, -3), corner(20, -3), corner(20, 3), corner(-20, 3)];
    const rotated: Region = { id: "r", kind: "sensitive", category: "person_name", polygon, bounds: polygonBounds(polygon), source: "test" };
    const big = { width: 100, height: 100 };
    const plan = planMasks([rotated], big, { pixels: 1, fractionOfShortSide: 0 });
    const raster = rasterizeMasks(plan);
    const at = (x: number, y: number) => raster[Math.floor(y) * big.width + Math.floor(x)];
    for (const p of polygon) expect(at(p.x, p.y), `corner ${p.x},${p.y}`).toBe(1);
    expect(at(50, 50)).toBe(1);
    // Bounding-box corners far from the line stay unmasked.
    const box = plan.boxes[0]!;
    expect(at(box.x + 1, box.y + 1)).toBe(0);
    expect(at(box.x + box.width - 2, box.y + box.height - 2)).toBe(0);
    const area = maskedAreaFraction(plan) * big.width * big.height;
    expect(area).toBeGreaterThan(40 * 6);
    expect(area).toBeLessThan(42 * 8 + 20);
  });
});

describe("verifyOpaqueMasks", () => {
  function image(fill: number): Uint8ClampedArray {
    const pixels = new Uint8ClampedArray(size.width * size.height * 4).fill(fill);
    return pixels;
  }

  function plan(box: { x: number; y: number; width: number; height: number }) {
    return { imageSize: size, shapes: [boxShape(box)], boxes: [box] };
  }

  function paint(pixels: Uint8ClampedArray, box: { x: number; y: number; width: number; height: number }): void {
    for (let y = box.y; y < box.y + box.height; y += 1) {
      for (let x = box.x; x < box.x + box.width; x += 1) {
        const o = (y * size.width + x) * 4;
        pixels.set([0, 0, 0, 255], o);
      }
    }
  }

  it("passes when every masked pixel is opaque mask colour", () => {
    const box = { x: 2, y: 2, width: 3, height: 3 };
    const pixels = image(200);
    paint(pixels, box);
    expect(verifyOpaqueMasks(pixels, plan(box))).toEqual([]);
  });

  it("flags a box with a single surviving original pixel", () => {
    const box = { x: 2, y: 2, width: 3, height: 3 };
    const pixels = image(200);
    paint(pixels, box);
    pixels.set([10, 0, 0, 255], (4 * size.width + 4) * 4);
    expect(verifyOpaqueMasks(pixels, plan(box))).toEqual([0]);
  });

  it("rejects buffers that do not match the image size", () => {
    expect(() => verifyOpaqueMasks(new Uint8ClampedArray(4), { imageSize: size, shapes: [], boxes: [] })).toThrow(RangeError);
  });
});

describe("maskedAreaFraction", () => {
  it("counts overlapping masks once", () => {
    const plan = {
      version: "t",
      imageSize: size,
      regionIds: ["a", "b"],
      boxes: [
        { x: 0, y: 0, width: 10, height: 10 },
        { x: 5, y: 0, width: 10, height: 10 },
      ],
    };
    const withShapes = { ...plan, shapes: plan.boxes.map(boxShape) };
    expect(maskedAreaFraction(withShapes)).toBeCloseTo(0.75);
  });
});
