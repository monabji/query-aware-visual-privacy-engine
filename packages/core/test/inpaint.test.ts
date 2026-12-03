import { describe, expect, it } from "vitest";
import { inpaintMasked, verifyInpaintedMasks } from "../src/sanitize/inpaint.js";

const size = { width: 16, height: 12 };
const count = size.width * size.height;

function gradient(): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(count * 4);
  for (let i = 0; i < count; i += 1) {
    const x = i % size.width;
    rgba.set([x * 10, 100, 200 - x * 5, 255], i * 4);
  }
  return rgba;
}

function boxMask(): Uint8Array {
  const mask = new Uint8Array(count);
  for (let y = 3; y < 8; y += 1) for (let x = 4; x < 11; x += 1) mask[y * size.width + x] = 1;
  return mask;
}

describe("inpaintMasked", () => {
  it("ignores the hidden content entirely", () => {
    const mask = boxMask();
    const a = gradient();
    const b = gradient();
    for (let i = 0; i < count; i += 1) if (mask[i]) b.set([255, 0, 0, 255], i * 4);
    inpaintMasked(a, size, mask);
    inpaintMasked(b, size, mask);
    expect(Array.from(b)).toEqual(Array.from(a));
  });

  it("leaves unmasked pixels unchanged", () => {
    const mask = boxMask();
    const original = gradient();
    const filled = gradient();
    inpaintMasked(filled, size, mask);
    for (let i = 0; i < count; i += 1) if (!mask[i]) expect(filled.slice(i * 4, i * 4 + 4)).toEqual(original.slice(i * 4, i * 4 + 4));
  });

  it("fills a flat background with its own colour", () => {
    const rgba = new Uint8ClampedArray(count * 4);
    for (let i = 0; i < count; i += 1) rgba.set([40, 80, 120, 255], i * 4);
    const mask = boxMask();
    for (let i = 0; i < count; i += 1) if (mask[i]) rgba.set([0, 0, 0, 255], i * 4);
    inpaintMasked(rgba, size, mask);
    for (let i = 0; i < count; i += 1) expect(Array.from(rgba.slice(i * 4, i * 4 + 3))).toEqual([40, 80, 120]);
  });

  it("is verifiable: a recomputed fill matches, a tampered one does not", () => {
    const mask = boxMask();
    const rgba = gradient();
    inpaintMasked(rgba, size, mask);
    expect(verifyInpaintedMasks(rgba, size, mask)).toBe(0);
    const at = (5 * size.width + 6) * 4;
    rgba[at] = rgba[at]! ^ 0x40;
    expect(verifyInpaintedMasks(rgba, size, mask)).toBe(1);
  });
});
