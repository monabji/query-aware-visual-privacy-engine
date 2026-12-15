"""Checks for the benchmark's fill methods (run: python -I research/eval/test_inpaint_methods.py)."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import numpy as np  # noqa: E402

import inpaint_methods as im  # noqa: E402

HIDDEN_INDEPENDENT = {"black", "smooth", "telea", "ns"}


def scene(seed):
    rng = np.random.default_rng(seed)
    img = np.full((60, 80, 3), 230, dtype=np.uint8)
    img[:, :, 0] = np.linspace(120, 240, 80, dtype=np.uint8)
    quads = [im.expand_quad([[20, 20], [55, 20], [55, 32], [20, 32]]), im.expand_quad([[8, 44], [40, 47], [39, 55], [7, 52]])]
    mask = im.mask_from_quads(quads, 60, 80)
    img[mask] = rng.integers(0, 256, size=(int(mask.sum()), 3), dtype=np.uint8)
    return img, mask, quads


class Methods(unittest.TestCase):
    def test_only_masked_pixels_change(self):
        img, mask, quads = scene(1)
        for name, fn in im.METHODS.items():
            out = fn(img, mask, quads)
            self.assertEqual(out.shape, img.shape, name)
            self.assertTrue(np.array_equal(out[~mask], img[~mask]), name)

    def test_fills_ignore_hidden_pixels(self):
        a, mask, quads = scene(1)
        b, _, _ = scene(2)
        for name, fn in im.METHODS.items():
            same = np.array_equal(fn(a, mask, quads), fn(b, mask, quads))
            self.assertEqual(same, name in HIDDEN_INDEPENDENT, name)

    def test_black_is_opaque(self):
        img, mask, quads = scene(3)
        self.assertTrue((im.fill_black(img, mask, quads)[mask] == 0).all())

    def test_smooth_matches_flat_background(self):
        img = np.full((40, 40, 3), 200, dtype=np.uint8)
        mask = np.zeros((40, 40), dtype=bool)
        mask[10:20, 10:30] = True
        img[mask] = 0
        out = im.fill_smooth(img, mask, [])
        self.assertTrue((out[mask] == 200).all())

    def test_expand_quad_grows_by_margin(self):
        q = im.expand_quad([[0, 0], [100, 0], [100, 20], [0, 20]])
        self.assertAlmostEqual(q[0][0], -5.0)
        self.assertAlmostEqual(q[2][1], 25.0)

    def test_deblur_attack_sharpens_light_blur(self):
        rng = np.random.default_rng(4)
        img = np.full((40, 120, 3), 240, dtype=np.uint8)
        img[14:26, 10:110] = rng.choice([30, 240], size=(12, 100, 1)).astype(np.uint8)
        quads = [np.array([[8, 12], [112, 12], [112, 28], [8, 28]], dtype=float)]
        mask = im.mask_from_quads(quads, 40, 120)
        blurred = im.METHODS["blur-light"](img, mask, quads)
        restored = im.deblur_attack(blurred, quads, 0.15, mask)
        err = lambda x: np.abs(x[mask].astype(int) - img[mask].astype(int)).mean()  # noqa: E731
        self.assertLess(err(restored), err(blurred))


if __name__ == "__main__":
    unittest.main()
