"""Score redacted variants with local models (decision D21).

usage: python -I research/eval/score_answers.py <data_dir> [--limit N] [--variants black,smooth,minimized] [--manifest NAME]

For each image the eval page processed, this compares the original copy
with each redacted variant in <data_dir>/eval-out:

- CLIP ViT-B/32 image-embedding cosine similarity (original vs variant).
- SmolVLM-500M-Instruct answers to the image's question, greedy decoding.
  Agreement is the variant's normalised answer matching the original's;
  token F1 is also kept. CORD receipts have a reference total, so their
  answers are also scored against it.

Everything runs on this machine with weights from the local Hugging Face
cache (HF_HUB_OFFLINE=1). Raw answers are written only to
<data_dir>/eval-out/answers.jsonl, which stays outside the repository.
The content-free scores go to <data_dir>/eval-out/scores.jsonl.
"""
import argparse
import json
import os
import re
import time

os.environ.setdefault("HF_HUB_OFFLINE", "1")

import torch  # noqa: E402
from PIL import Image  # noqa: E402
from transformers import AutoModelForImageTextToText, AutoProcessor, CLIPModel, CLIPProcessor  # noqa: E402

VLM = ("HuggingFaceTB/SmolVLM-500M-Instruct", "753c1752602b5e739af7a7fa6947a635051897a3")
CLIP = ("openai/clip-vit-base-patch32", "3d74acf9a28c67741b2f4f2ea7635f0aaf6f0268")
SCORE_VERSION = "answer-score@1"
VLM_VIEW = "single-512"
MAX_NEW_TOKENS = 24

parser = argparse.ArgumentParser()
parser.add_argument("data")
parser.add_argument("--limit", type=int, default=0)
parser.add_argument("--variants", default="black,smooth,minimized")
parser.add_argument("--manifest", default="eval-manifest.json")
args = parser.parse_args()

out_dir = os.path.join(args.data, "eval-out")
manifest = {x["id"]: x for x in json.load(open(os.path.join(args.data, args.manifest), encoding="utf8"))["items"]}
variants = args.variants.split(",")

# Images the eval page finished: the latest record per id across reports.
done = {}
reports_dir = os.path.join(out_dir, "reports")
for name in sorted(os.listdir(reports_dir)):
    for record in json.load(open(os.path.join(reports_dir, name), encoding="utf8"))["records"]:
        done[record["id"]] = record
ids = [i for i, r in done.items() if r["status"] == "ok" and i in manifest]

scores_path = os.path.join(out_dir, "scores.jsonl")
answers_path = os.path.join(out_dir, "answers.jsonl")
finished = set()
if os.path.exists(scores_path):
    for line in open(scores_path, encoding="utf8"):
        finished.add(json.loads(line)["id"])
todo = [i for i in ids if i not in finished]
if args.limit:
    todo = todo[: args.limit]
print(f"{len(ids)} processed images, {len(finished)} already scored, {len(todo)} to score", flush=True)

torch.set_num_threads(max(1, os.cpu_count() or 1))
clip_model = CLIPModel.from_pretrained(CLIP[0], revision=CLIP[1]).eval()
clip_processor = CLIPProcessor.from_pretrained(CLIP[0], revision=CLIP[1])
vlm_processor = AutoProcessor.from_pretrained(VLM[0], revision=VLM[1])
# One 512-px view per image instead of tiling: about ten times faster on CPU,
# at the cost of fine print. Applied to the original and every variant alike.
vlm_processor.image_processor.do_image_splitting = False
vlm = AutoModelForImageTextToText.from_pretrained(VLM[0], revision=VLM[1], dtype=torch.float32).eval()


def normalise(text):
    text = text.lower().strip()
    text = re.sub(r"[^\w\s.]", " ", text)
    text = re.sub(r"\b(a|an|the)\b", " ", text)
    return " ".join(text.split()).rstrip(".")


def token_f1(a, b):
    ta, tb = normalise(a).split(), normalise(b).split()
    if not ta or not tb:
        return float(ta == tb)
    common = sum(min(ta.count(t), tb.count(t)) for t in set(ta))
    if common == 0:
        return 0.0
    p, r = common / len(ta), common / len(tb)
    return 2 * p * r / (p + r)


def digits(text):
    return re.sub(r"\D", "", text)


def total_correct(answer, reference):
    """A receipt total counts as correct when its digit string matches the
    reference, allowing a dropped trailing ".000"/",00" style suffix."""
    a, ref = digits(answer), digits(reference)
    if not a or not ref:
        return False
    return a == ref or a == ref.rstrip("0") or a.rstrip("0") == ref.rstrip("0")


@torch.no_grad()
def clip_embed(image):
    inputs = clip_processor(images=image, return_tensors="pt")
    features = clip_model.get_image_features(**inputs)
    if not torch.is_tensor(features):
        features = features.pooler_output
    return torch.nn.functional.normalize(features, dim=-1)[0]


@torch.no_grad()
def answer(image, question):
    messages = [{"role": "user", "content": [{"type": "image"}, {"type": "text", "text": f"{question} Answer briefly."}]}]
    prompt = vlm_processor.apply_chat_template(messages, add_generation_prompt=True)
    inputs = vlm_processor(text=prompt, images=[image], return_tensors="pt")
    output = vlm.generate(**inputs, max_new_tokens=MAX_NEW_TOKENS, do_sample=False)
    text = vlm_processor.batch_decode(output[:, inputs["input_ids"].shape[1]:], skip_special_tokens=True)[0]
    return text.strip()


def load(kind, image_id):
    path = os.path.join(out_dir, kind, f"{image_id}.jpg")
    return Image.open(path).convert("RGB") if os.path.exists(path) else None


with open(scores_path, "a", encoding="utf8") as scores, open(answers_path, "a", encoding="utf8") as answers:
    for n, image_id in enumerate(todo, 1):
        started = time.time()
        item = manifest[image_id]
        original = load("original", image_id)
        if original is None:
            continue
        question = item.get("question", "")
        base = clip_embed(original)
        base_answer = answer(original, question) if question else None
        row = {"version": SCORE_VERSION, "vlmView": VLM_VIEW, "id": image_id, "set": item["set"], "hasQuestion": bool(question), "variants": {}}
        raw = {"id": image_id, "original": base_answer}
        if base_answer is not None and item.get("answer"):
            row["originalCorrect"] = total_correct(base_answer, item["answer"])
        for kind in variants:
            image = load(kind, image_id)
            if image is None:
                continue
            v = {"clip": round(float(base @ clip_embed(image)), 5)}
            if question:
                text = answer(image, question)
                raw[kind] = text
                v["agree"] = normalise(text) == normalise(base_answer)
                v["f1"] = round(token_f1(text, base_answer), 4)
                if item.get("answer"):
                    v["correct"] = total_correct(text, item["answer"])
            row["variants"][kind] = v
        row["seconds"] = round(time.time() - started, 1)
        scores.write(json.dumps(row) + "\n")
        answers.write(json.dumps(raw) + "\n")
        scores.flush()
        answers.flush()
        print(f"{n}/{len(todo)} {image_id} {row['seconds']}s", flush=True)
