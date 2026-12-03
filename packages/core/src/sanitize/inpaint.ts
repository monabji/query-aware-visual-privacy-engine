import type { Size } from "../geometry.js";

/**
 * Experimental smooth fill for masked pixels (D22). Not a privacy guarantee
 * beyond what the opaque mask already gives: it hides the same pixels, and
 * the fill is computed only from pixels outside the mask, so the hidden
 * content cannot influence the result. It does not reconstruct text or
 * objects; it blends the surrounding colours to reduce the visual disruption
 * of black boxes, which may help a model read the rest of the scene.
 *
 * Method: pull-push interpolation over an image pyramid, then a few Jacobi
 * smoothing passes on the masked pixels. Deterministic and integer-exact for
 * the same input, so a checker can recompute it.
 */

export const INPAINT_VERSION = "pull-push@1";

const SMOOTHING_PASSES = 8;

type Level = { width: number; height: number; colour: Float32Array; weight: Float32Array };

/**
 * Fill every masked pixel (mask value 1) of an RGBA buffer in place. Alpha
 * is set to 255 everywhere. Pixels outside the mask are left unchanged.
 */
export function inpaintMasked(rgba: Uint8ClampedArray | Uint8Array, size: Size, mask: Uint8Array): void {
  const { width, height } = size;
  const count = width * height;
  if (rgba.length !== count * 4 || mask.length !== count) throw new RangeError("buffer does not match image size");

  // Level 0: known pixels carry weight 1; masked pixels carry nothing.
  const base: Level = { width, height, colour: new Float32Array(count * 3), weight: new Float32Array(count) };
  for (let i = 0; i < count; i += 1) {
    if (mask[i]) continue;
    base.weight[i] = 1;
    base.colour[i * 3] = rgba[i * 4]!;
    base.colour[i * 3 + 1] = rgba[i * 4 + 1]!;
    base.colour[i * 3 + 2] = rgba[i * 4 + 2]!;
  }

  // Pull: average known colour into coarser levels.
  const levels: Level[] = [base];
  while (levels[levels.length - 1]!.width > 1 || levels[levels.length - 1]!.height > 1) {
    const fine = levels[levels.length - 1]!;
    const w = Math.ceil(fine.width / 2);
    const h = Math.ceil(fine.height / 2);
    const coarse: Level = { width: w, height: h, colour: new Float32Array(w * h * 3), weight: new Float32Array(w * h) };
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        let sw = 0;
        let r = 0;
        let g = 0;
        let b = 0;
        for (let dy = 0; dy < 2; dy += 1) {
          for (let dx = 0; dx < 2; dx += 1) {
            const fx = x * 2 + dx;
            const fy = y * 2 + dy;
            if (fx >= fine.width || fy >= fine.height) continue;
            const j = fy * fine.width + fx;
            const wj = fine.weight[j]!;
            sw += wj;
            r += fine.colour[j * 3]! * wj;
            g += fine.colour[j * 3 + 1]! * wj;
            b += fine.colour[j * 3 + 2]! * wj;
          }
        }
        const k = y * w + x;
        if (sw > 0) {
          coarse.colour[k * 3] = r / sw;
          coarse.colour[k * 3 + 1] = g / sw;
          coarse.colour[k * 3 + 2] = b / sw;
        }
        coarse.weight[k] = Math.min(1, sw);
      }
    }
    levels.push(coarse);
  }

  // Push: blend each level's partial colour with the coarser estimate.
  for (let l = levels.length - 2; l >= 0; l -= 1) {
    const fine = levels[l]!;
    const coarse = levels[l + 1]!;
    for (let y = 0; y < fine.height; y += 1) {
      for (let x = 0; x < fine.width; x += 1) {
        const j = y * fine.width + x;
        const wj = fine.weight[j]!;
        if (wj >= 1) continue;
        const k = (y >> 1) * coarse.width + (x >> 1);
        for (let c = 0; c < 3; c += 1) {
          fine.colour[j * 3 + c] = fine.colour[j * 3 + c]! * wj + coarse.colour[k * 3 + c]! * (1 - wj);
        }
      }
    }
  }

  // Smooth the filled pixels against their neighbours to remove block edges.
  const colour = base.colour;
  const filled: number[] = [];
  for (let i = 0; i < count; i += 1) if (mask[i]) filled.push(i);
  const next = new Float32Array(filled.length * 3);
  for (let pass = 0; pass < SMOOTHING_PASSES; pass += 1) {
    filled.forEach((i, n) => {
      const x = i % width;
      const y = (i - x) / width;
      let r = 0;
      let g = 0;
      let b = 0;
      let m = 0;
      for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]] as const) {
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const j = ny * width + nx;
        r += colour[j * 3]!;
        g += colour[j * 3 + 1]!;
        b += colour[j * 3 + 2]!;
        m += 1;
      }
      next[n * 3] = r / m;
      next[n * 3 + 1] = g / m;
      next[n * 3 + 2] = b / m;
    });
    filled.forEach((i, n) => {
      colour[i * 3] = next[n * 3]!;
      colour[i * 3 + 1] = next[n * 3 + 1]!;
      colour[i * 3 + 2] = next[n * 3 + 2]!;
    });
  }

  for (let i = 0; i < count; i += 1) {
    rgba[i * 4 + 3] = 255;
    if (!mask[i]) continue;
    rgba[i * 4] = Math.round(colour[i * 3]!);
    rgba[i * 4 + 1] = Math.round(colour[i * 3 + 1]!);
    rgba[i * 4 + 2] = Math.round(colour[i * 3 + 2]!);
  }
}

/**
 * Check a decoded artifact: recompute the fill from its unmasked pixels and
 * require every masked pixel to match exactly. A match shows the masked
 * pixels carry nothing beyond what the visible pixels determine.
 */
export function verifyInpaintedMasks(rgba: Uint8ClampedArray | Uint8Array, size: Size, mask: Uint8Array): number {
  const expected = new Uint8ClampedArray(rgba);
  inpaintMasked(expected, size, mask);
  let mismatched = 0;
  for (let i = 0; i < mask.length; i += 1) {
    if (!mask[i]) continue;
    const o = i * 4;
    if (rgba[o] !== expected[o] || rgba[o + 1] !== expected[o + 1] || rgba[o + 2] !== expected[o + 2] || rgba[o + 3] !== 255) mismatched += 1;
  }
  return mismatched;
}
