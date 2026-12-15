"""Mask-fill methods compared by the inpainting benchmark (decision D28).

Every method takes an RGB uint8 image, a boolean mask of pixels to hide and
the list of regions (one quad per hidden field), and returns a new RGB image.
Only pixels inside the mask change.

- black: the app's default opaque fill (MASK_COLOR).
- smooth: numpy port of the app's pull-push@1 fill (packages/core/src/sanitize/inpaint.ts).
  Masked pixels get zero weight, so hidden content cannot influence the fill.
- telea, ns: OpenCV's classical inpainting (Telea 2004; Bertalmio et al. 2001).
  Also computed only from unmasked pixels.
- blur-*, pixel-*: the obfuscations people commonly use. They are computed
  FROM the hidden pixels, so the output still depends on the private content.
- lama: big-lama (Suvorov et al. 2022), only when its TorchScript weights are
  present locally. Computed only from unmasked pixels, but can invent content.
"""
import math

import cv2
import numpy as np

SMOOTHING_PASSES = 8


def region_height(quad):
    q = np.asarray(quad, dtype=np.float64)
    if len(q) != 4:
        (_, _), (w, h), _ = cv2.minAreaRect(q.astype(np.float32))
        return max(1.0, min(w, h))
    return max(1.0, min(np.linalg.norm(q[1] - q[0]), np.linalg.norm(q[3] - q[0])))


def expand_quad(quad, margin_px=2.0, fraction=0.15):
    """Grow a quad along its own axes, like the app's DEFAULT_TEXT_MARGIN."""
    q = np.asarray(quad, dtype=np.float64)
    u = q[1] - q[0]
    v = q[3] - q[0]
    w, h = np.linalg.norm(u), np.linalg.norm(v)
    if w == 0 or h == 0:
        return q
    m = margin_px + fraction * min(w, h)
    du, dv = u / w * m, v / h * m
    return np.array([q[0] - du - dv, q[1] + du - dv, q[2] + du + dv, q[3] - du + dv])


def mask_from_quads(quads, height, width):
    mask = np.zeros((height, width), dtype=np.uint8)
    for quad in quads:
        cv2.fillPoly(mask, [np.round(quad).astype(np.int32)], 1)
    return mask.astype(bool)


def fill_black(img, mask, regions):
    out = img.copy()
    out[mask] = 0
    return out


def fill_smooth(img, mask, regions):
    h, w = mask.shape
    colour = img.astype(np.float64) * (~mask)[..., None]
    weight = (~mask).astype(np.float64)
    levels = [(colour, weight)]
    while levels[-1][1].shape[0] > 1 or levels[-1][1].shape[1] > 1:
        c, wt = levels[-1]
        fh, fw = wt.shape
        ph, pw = fh + (fh % 2), fw + (fw % 2)
        cp = np.zeros((ph, pw, 3))
        wp = np.zeros((ph, pw))
        cp[:fh, :fw] = c
        wp[:fh, :fw] = wt
        cw = cp * wp[..., None]
        sw = wp[0::2, 0::2] + wp[1::2, 0::2] + wp[0::2, 1::2] + wp[1::2, 1::2]
        sc = cw[0::2, 0::2] + cw[1::2, 0::2] + cw[0::2, 1::2] + cw[1::2, 1::2]
        cc = np.where(sw[..., None] > 0, sc / np.maximum(sw, 1e-12)[..., None], 0.0)
        levels.append((cc, np.minimum(1.0, sw)))
    for level in range(len(levels) - 2, -1, -1):
        c, wt = levels[level]
        cc, _ = levels[level + 1]
        up = np.repeat(np.repeat(cc, 2, axis=0), 2, axis=1)[: wt.shape[0], : wt.shape[1]]
        blend = wt < 1
        c[blend] = c[blend] * wt[blend][:, None] + up[blend] * (1 - wt[blend])[:, None]
    colour = levels[0][0]
    ones = np.ones((h, w))
    count = np.zeros((h, w))
    count[1:] += ones[:-1]
    count[:-1] += ones[1:]
    count[:, 1:] += ones[:, :-1]
    count[:, :-1] += ones[:, 1:]
    for _ in range(SMOOTHING_PASSES):
        s = np.zeros_like(colour)
        s[1:] += colour[:-1]
        s[:-1] += colour[1:]
        s[:, 1:] += colour[:, :-1]
        s[:, :-1] += colour[:, 1:]
        avg = s / count[..., None]
        colour = np.where(mask[..., None], avg, colour)
    out = img.copy()
    out[mask] = np.clip(np.round(colour[mask]), 0, 255).astype(np.uint8)
    return out


def _cv_inpaint(flag):
    def run(img, mask, regions):
        radius = 5
        bgr = cv2.cvtColor(img, cv2.COLOR_RGB2BGR)
        bgr[mask] = 0  # hidden pixels are not inputs to the fill
        out = cv2.inpaint(bgr, mask.astype(np.uint8), radius, flag)
        return cv2.cvtColor(out, cv2.COLOR_BGR2RGB)

    return run


def _per_region(img, regions, transform, mask=None):
    """Apply transform(crop, text_height) inside each region's polygon.

    The polygon is intersected with the shared mask: OpenCV rasterises a
    slanted edge slightly differently after translation."""
    out = img.copy()
    hgt, wid = img.shape[:2]
    for quad in regions:
        x0, y0 = np.floor(np.min(quad, axis=0)).astype(int)
        x1, y1 = np.ceil(np.max(quad, axis=0)).astype(int)
        x0, y0, x1, y1 = max(0, x0), max(0, y0), min(wid, x1), min(hgt, y1)
        if x1 <= x0 or y1 <= y0:
            continue
        local = np.zeros((y1 - y0, x1 - x0), dtype=np.uint8)
        cv2.fillPoly(local, [(np.round(quad).astype(np.int32) - [x0, y0]).astype(np.int32)], 1)
        crop = img[y0:y1, x0:x1]
        changed = transform(crop, region_height(quad))
        sel = local.astype(bool)
        if mask is not None:
            sel &= mask[y0:y1, x0:x1]
        out[y0:y1, x0:x1][sel] = changed[sel]
    return out


def blur_sigma(text_height, strength):
    return max(1.0, strength * text_height)


def _blur(strength):
    def run(img, mask, regions):
        def t(crop, h):
            s = blur_sigma(h, strength)
            return cv2.GaussianBlur(crop, (0, 0), sigmaX=s, sigmaY=s, borderType=cv2.BORDER_REFLECT)

        return _per_region(img, regions, t, mask)

    return run


def pixel_block(text_height, fraction):
    return max(2, int(round(fraction * text_height)))


def _pixelate(fraction):
    def run(img, mask, regions):
        def t(crop, h):
            b = pixel_block(h, fraction)
            ch, cw = crop.shape[:2]
            small = cv2.resize(crop, (max(1, math.ceil(cw / b)), max(1, math.ceil(ch / b))), interpolation=cv2.INTER_AREA)
            return cv2.resize(small, (cw, ch), interpolation=cv2.INTER_NEAREST)

        return _per_region(img, regions, t, mask)

    return run


class Lama:
    """big-lama TorchScript; input padded to a multiple of 8."""

    def __init__(self, path):
        import torch

        self.torch = torch
        self.model = torch.jit.load(path, map_location="cpu").eval()

    def __call__(self, img, mask, regions):
        torch = self.torch
        h, w = mask.shape
        ph, pw = (8 - h % 8) % 8, (8 - w % 8) % 8
        x = np.pad(img, ((0, ph), (0, pw), (0, 0)), mode="reflect").astype(np.float32) / 255
        m = np.pad(mask, ((0, ph), (0, pw))).astype(np.float32)
        x[m > 0] = 0
        with torch.no_grad():
            y = self.model(torch.from_numpy(x).permute(2, 0, 1)[None], torch.from_numpy(m)[None, None])
        y = (y[0].permute(1, 2, 0).numpy()[:h, :w] * 255).clip(0, 255).astype(np.uint8)
        out = img.copy()
        out[mask] = y[mask]
        return out


# Text-height-relative strengths: blur sigma 0.15h ("light") and 0.35h
# ("heavy"); pixel blocks 0.35h ("fine") and 0.8h ("coarse").
METHODS = {
    "black": fill_black,
    "smooth": fill_smooth,
    "telea": _cv_inpaint(cv2.INPAINT_TELEA),
    "ns": _cv_inpaint(cv2.INPAINT_NS),
    "blur-light": _blur(0.15),
    "blur-heavy": _blur(0.35),
    "pixel-fine": _pixelate(0.35),
    "pixel-coarse": _pixelate(0.8),
}

# Methods whose output is a function of the hidden pixels.
DEPENDS_ON_HIDDEN = {"blur-light", "blur-heavy", "pixel-fine", "pixel-coarse"}


def wiener_deblur(crop, sigma, nsr=0.01):
    """Attack: Wiener deconvolution with the known Gaussian kernel."""
    out = np.empty_like(crop)
    hgt, wid = crop.shape[:2]
    pad = int(3 * sigma) + 2
    yy, xx = np.mgrid[-pad : pad + 1, -pad : pad + 1]
    k = np.exp(-(xx**2 + yy**2) / (2 * sigma**2))
    k /= k.sum()
    for c in range(3):
        ch = np.pad(crop[..., c].astype(np.float64), pad, mode="reflect")
        kp = np.zeros_like(ch)
        kp[: k.shape[0], : k.shape[1]] = k
        kp = np.roll(kp, (-pad, -pad), axis=(0, 1))
        kf = np.fft.fft2(kp)
        g = np.conj(kf) / (np.abs(kf) ** 2 + nsr)
        rec = np.real(np.fft.ifft2(np.fft.fft2(ch) * g))
        out[..., c] = np.clip(rec[pad : pad + hgt, pad : pad + wid], 0, 255).astype(np.uint8)
    return out


def deblur_attack(img, regions, strength, mask=None):
    """Undo blur-* inside each region, assuming the attacker knows the method."""

    def t(crop, h):
        return wiener_deblur(crop, blur_sigma(h, strength))

    return _per_region(img, regions, t, mask)
