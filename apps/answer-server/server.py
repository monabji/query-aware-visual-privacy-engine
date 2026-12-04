"""Local answer server (decision D25).

usage: python -I apps/answer-server/server.py [--port 8765]

Accepts one already-redacted PNG and the question the user approved, asks
SmolVLM-500M-Instruct on this machine, and returns the answer. It listens on
127.0.0.1 only, keeps nothing on disk and logs no image, question or answer.

The server cannot check that redaction was correct: it only validates that the
request is a well-formed PNG with no text or metadata chunks and a question of
bounded length. Weights come from the local Hugging Face cache; run
research/eval/score_answers.py's download step once if the cache is empty.
"""
import argparse
import base64
import io
import json
import os
import struct
import sys
import threading
import time
import zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

os.environ.setdefault("HF_HUB_OFFLINE", "1")

VLM = ("HuggingFaceTB/SmolVLM-500M-Instruct", "753c1752602b5e739af7a7fa6947a635051897a3")
PROVIDER = "local-smolvlm-500m"
MAX_BODY = 16 * 1024 * 1024
MAX_PIXELS = 24_000_000
MAX_QUESTION = 500
MAX_NEW_TOKENS = 48
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
# The web app's checked artifact has only these chunks; text, EXIF, colour
# profiles and anything else are refused rather than stripped.
ALLOWED_CHUNKS = {b"IHDR", b"IDAT", b"IEND"}


class RequestError(Exception):
    def __init__(self, status, code):
        super().__init__(code)
        self.status = status
        self.code = code


def check_png(data):
    """Return (width, height) when data is a PNG with only allowed chunks and valid CRCs."""
    if not data.startswith(PNG_SIGNATURE):
        raise RequestError(400, "NOT_PNG")
    pos = len(PNG_SIGNATURE)
    width = height = None
    seen_end = False
    while pos + 12 <= len(data):
        length, kind = struct.unpack(">I4s", data[pos:pos + 8])
        body = data[pos + 8:pos + 8 + length]
        if len(body) != length or pos + 12 + length > len(data):
            raise RequestError(400, "TRUNCATED_PNG")
        (crc,) = struct.unpack(">I", data[pos + 8 + length:pos + 12 + length])
        if zlib.crc32(kind + body) & 0xFFFFFFFF != crc:
            raise RequestError(400, "BAD_CHUNK_CRC")
        if kind not in ALLOWED_CHUNKS:
            raise RequestError(400, "DISALLOWED_CHUNK")
        if kind == b"IHDR":
            width, height = struct.unpack(">II", body[:8])
        pos += 12 + length
        if kind == b"IEND":
            seen_end = True
            break
    if not seen_end or pos != len(data) or width is None:
        raise RequestError(400, "MALFORMED_PNG")
    if width * height > MAX_PIXELS or width == 0 or height == 0:
        raise RequestError(400, "BAD_DIMENSIONS")
    return width, height


def parse_request(raw):
    try:
        payload = json.loads(raw)
    except ValueError:
        raise RequestError(400, "BAD_JSON")
    if not isinstance(payload, dict) or set(payload) != {"image", "question"}:
        raise RequestError(400, "BAD_FIELDS")
    question = payload["question"]
    if not isinstance(question, str) or not question.strip() or len(question) > MAX_QUESTION:
        raise RequestError(400, "BAD_QUESTION")
    try:
        image = base64.b64decode(payload["image"], validate=True)
    except (ValueError, TypeError):
        raise RequestError(400, "BAD_IMAGE_ENCODING")
    check_png(image)
    return image, question.strip()


class Model:
    """Loads lazily on first use so /api/health answers immediately."""

    def __init__(self):
        self.lock = threading.Lock()
        self.ready = False
        self.error = None
        self.processor = self.model = None

    def load(self):
        if self.ready:
            return
        import torch
        from transformers import AutoModelForImageTextToText, AutoProcessor

        torch.set_num_threads(max(1, os.cpu_count() or 1))
        processor = AutoProcessor.from_pretrained(VLM[0], revision=VLM[1])
        # Same single 512-px view as the evaluation (D21): fast on CPU, weaker on fine print.
        processor.image_processor.do_image_splitting = False
        model = AutoModelForImageTextToText.from_pretrained(VLM[0], revision=VLM[1], dtype=torch.float32).eval()
        self.processor, self.model, self.ready = processor, model, True

    def answer(self, png, question):
        from PIL import Image

        with self.lock:
            self.load()
            image = Image.open(io.BytesIO(png))
            image.load()
            image = image.convert("RGB")
            messages = [{"role": "user", "content": [{"type": "image"}, {"type": "text", "text": f"{question} Answer briefly."}]}]
            prompt = self.processor.apply_chat_template(messages, add_generation_prompt=True)
            inputs = self.processor(text=prompt, images=[image], return_tensors="pt")
            output = self.model.generate(**inputs, max_new_tokens=MAX_NEW_TOKENS, do_sample=False)
            text = self.processor.batch_decode(output[:, inputs["input_ids"].shape[1]:], skip_special_tokens=True)[0]
            return text.strip()


MODEL = Model()


class Handler(BaseHTTPRequestHandler):
    server_version = "qavpe-answer"
    sys_version = ""

    def log_message(self, *args):
        # No access log: paths are fixed and bodies must never be recorded.
        pass

    def send_json(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path != "/api/health":
            return self.send_json(404, {"error": "NOT_FOUND"})
        self.send_json(200, {"provider": PROVIDER, "model": VLM[0], "revision": VLM[1], "loaded": MODEL.ready})

    def do_POST(self):
        if self.path != "/api/answer":
            return self.send_json(404, {"error": "NOT_FOUND"})
        try:
            if self.headers.get("Content-Type", "").split(";")[0].strip() != "application/json":
                raise RequestError(415, "BAD_CONTENT_TYPE")
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0 or length > MAX_BODY:
                raise RequestError(413, "BAD_LENGTH")
            image, question = parse_request(self.rfile.read(length))
            started = time.perf_counter()
            text = MODEL.answer(image, question)
            self.send_json(200, {"answer": text, "provider": PROVIDER, "revision": VLM[1], "ms": round((time.perf_counter() - started) * 1000)})
        except RequestError as error:
            self.send_json(error.status, {"error": error.code})
        except ValueError:
            self.send_json(400, {"error": "BAD_LENGTH"})
        except Exception as error:  # noqa: BLE001 - report the class only, never content
            print(f"answer failed: {type(error).__name__}", file=sys.stderr, flush=True)
            self.send_json(500, {"error": "MODEL_FAILED"})


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--preload", action="store_true", help="load the model before serving")
    args = parser.parse_args()
    if args.preload:
        MODEL.load()
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(f"answer server on http://127.0.0.1:{args.port} ({PROVIDER}, model {'loaded' if MODEL.ready else 'loads on first request'})", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
