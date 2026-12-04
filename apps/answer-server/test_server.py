"""Request validation checks for the answer server: python -I apps/answer-server/test_server.py"""
import base64
import json
import os
import struct
import sys
import unittest
import zlib

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import server  # noqa: E402


def chunk(kind, body=b""):
    return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body) & 0xFFFFFFFF)


def png(*extra, width=2, height=2):
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    raw = b"".join(b"\x00" + b"\x00\x00\x00" * width for _ in range(height))
    return server.PNG_SIGNATURE + chunk(b"IHDR", ihdr) + b"".join(extra) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND")


def request(image, question="What is the dose?", **more):
    return json.dumps({"image": base64.b64encode(image).decode(), "question": question, **more}).encode()


class Validation(unittest.TestCase):
    def code(self, raw):
        with self.assertRaises(server.RequestError) as caught:
            server.parse_request(raw)
        return caught.exception.code

    def test_accepts_clean_png(self):
        image, question = server.parse_request(request(png()))
        self.assertEqual(question, "What is the dose?")
        self.assertTrue(image.startswith(server.PNG_SIGNATURE))

    def test_rejects_text_and_exif_chunks(self):
        for kind in (b"tEXt", b"iTXt", b"zTXt", b"eXIf", b"iCCP", b"sRGB"):
            self.assertEqual(self.code(request(png(chunk(kind, b"comment\x00x")))), "DISALLOWED_CHUNK")

    def test_rejects_non_png_and_trailing_bytes(self):
        self.assertEqual(self.code(request(b"\xff\xd8\xff\xe0jpeg")), "NOT_PNG")
        self.assertEqual(self.code(request(png() + b"extra")), "MALFORMED_PNG")

    def test_rejects_bad_crc(self):
        broken = bytearray(png())
        broken[-1] ^= 1
        self.assertEqual(self.code(request(bytes(broken))), "BAD_CHUNK_CRC")

    def test_rejects_bad_fields_and_questions(self):
        self.assertEqual(self.code(b"not json"), "BAD_JSON")
        self.assertEqual(self.code(request(png(), extra="x")), "BAD_FIELDS")
        self.assertEqual(self.code(request(png(), question="  ")), "BAD_QUESTION")
        self.assertEqual(self.code(request(png(), question="x" * 501)), "BAD_QUESTION")

    def test_rejects_oversized_dimensions(self):
        self.assertEqual(self.code(request(png(width=6000, height=6000))), "BAD_DIMENSIONS")


if __name__ == "__main__":
    unittest.main()
