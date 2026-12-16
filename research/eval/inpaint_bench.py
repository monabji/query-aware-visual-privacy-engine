"""Inpainting and obfuscation benchmark (decision D28).

usage:
  python -I research/eval/inpaint_bench.py render <data_dir> <prescriptions_dir> [--vizwiz N]
  python -I research/eval/inpaint_bench.py score  <data_dir> [--set presc|vizwiz] [--limit N]
  python -I research/eval/inpaint_bench.py aggregate <data_dir> <result.json>

render: hides the private regions of each image with every method in
inpaint_methods.METHODS (plus big-lama when <data_dir>/models/lama/big-lama.pt
exists) and writes PNGs to <data_dir>/eval-out/inpaint/<set>/<method>/.
  - presc: the 60 synthetic prescriptions. Regions are the render-time
    ground-truth boxes of the private fields (name, date of birth, address,
    phone, patient ID), grown by the app's text margin. Their text is known,
    so leakage can be scored exactly. The ground truth comes from
    <data_dir>/eval-out/inpaint/prescriptions-gt.json (exported from
    @qavpe/pilot in the browser, so the boxes use the same font metrics).
  - vizwiz: the first N private VizWiz-Priv test photos of the D21
    manifest, with the dataset's annotated private polygons as regions.
  Blur methods also get a "known-kernel" Wiener deconvolution attack variant.

score: for every output, local models only (HF_HUB_OFFLINE=1):
  - RapidOCR (PP-OCR ONNX) as the attacker: which private field strings it
    reads back, and any text it finds inside hidden regions ("phantom" text).
  - SmolVLM-500M-Instruct (the D23/D25 model, one 512-px view, greedy): the
    dose and directions questions (utility) and "Who is this prescription
    for?" (attack); for VizWiz the image's own question, compared with the
    answer on the unmasked image.
  - CLIP ViT-B/32 cosine similarity to the unmasked image.
  Raw OCR text and answers go to <data_dir>/eval-out/inpaint/raw-*.jsonl,
  outside the repository. Content-free scores go to scores-*.jsonl.

aggregate: means and Wilson 95% intervals per method, numbers only.
"""
import argparse
import difflib
import json
import math
import os
import re
import sys
import time

os.environ.setdefault("HF_HUB_OFFLINE", "1")
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import cv2  # noqa: E402
import numpy as np  # noqa: E402
from PIL import Image  # noqa: E402

import inpaint_methods as im  # noqa: E402

BENCH_VERSION = "inpaint-bench@1"
VLM = ("HuggingFaceTB/SmolVLM-500M-Instruct", "753c1752602b5e739af7a7fa6947a635051897a3")
CLIP = ("openai/clip-vit-base-patch32", "3d74acf9a28c67741b2f4f2ea7635f0aaf6f0268")
MAX_NEW_TOKENS = 32
VIZWIZ_MAX_SIDE = 1024
LEAK_RECALL = 0.8  # a field counts as leaked when 80% of its characters are read back in order
ATTACKS = {"blur-light+deblur": ("blur-light", 0.15), "blur-heavy+deblur": ("blur-heavy", 0.35)}


def rel(*parts):
    return os.path.join(*parts)


def methods(data):
    table = dict(im.METHODS)
    lama = rel(data, "models", "lama", "big-lama.pt")
    if os.path.exists(lama):
        table["lama"] = im.Lama(lama)
    return table


def save_png(path, rgb):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    Image.fromarray(rgb).save(path, optimize=False)


def presc_items(data, presc_dir):
    gt = json.load(open(rel(data, "eval-out", "inpaint", "prescriptions-gt.json"), encoding="utf8"))
    for scene in gt["scenes"]:
        img = np.array(Image.open(rel(presc_dir, "images", scene["id"] + ".png")).convert("RGB"))
        assert img.shape[:2] == (scene["height"], scene["width"]), scene["id"]
        sensitive = [a for a in scene["annotations"] if a["role"] == "sensitive"]
        quads = [im.expand_quad(a["polygon"]) for a in sensitive]
        yield scene["id"], img, quads


def vizwiz_items(data, count):
    manifest = json.load(open(rel(data, "eval-manifest.json"), encoding="utf8"))["items"]
    n = 0
    for item in manifest:
        if item["set"] != "private" or not item.get("regions"):
            continue
        path = rel(data, item["file"])
        if not os.path.exists(path):
            continue
        img = np.array(Image.open(path).convert("RGB"))
        scale = min(1.0, VIZWIZ_MAX_SIDE / max(img.shape[:2]))
        if scale < 1:
            img = cv2.resize(img, (round(img.shape[1] * scale), round(img.shape[0] * scale)), interpolation=cv2.INTER_AREA)
        quads = [np.asarray(r["polygon"], dtype=np.float64) * scale for r in item["regions"]]
        yield item["id"], img, quads
        n += 1
        if n >= count:
            return


def render(args):
    table = methods(args.data)
    if args.methods:
        table = {k: v for k, v in table.items() if k in args.methods.split(",")}
        missing = set(args.methods.split(",")) - set(table)
        if missing:
            raise SystemExit(f"unknown or unavailable methods: {sorted(missing)}")
    sets = [("presc", presc_items(args.data, args.prescriptions))]
    if args.vizwiz:
        sets.append(("vizwiz", vizwiz_items(args.data, args.vizwiz)))
    rng = np.random.default_rng(20261216)
    for name, items in sets:
        base = rel(args.data, "eval-out", "inpaint", name)
        suffix = f"-{args.tag}" if args.tag else ""
        timing = open(rel(base + f"-render{suffix}.jsonl"), "w", encoding="utf8")
        for n, (item_id, img, quads) in enumerate(items, 1):
            h, w = img.shape[:2]
            mask = im.mask_from_quads(quads, h, w)
            save_png(rel(base, "original", item_id + ".png"), img)
            # Same image with the hidden pixels replaced by noise: a method whose
            # output changes is reading the content it is meant to hide.
            probe = img.copy()
            probe[mask] = rng.integers(0, 256, size=(int(mask.sum()), 3), dtype=np.uint8)
            row = {"id": item_id, "maskFraction": round(float(mask.mean()), 5), "regions": len(quads), "methods": {}}
            for method, fn in table.items():
                started = time.perf_counter()
                out = fn(img, mask, quads)
                ms = (time.perf_counter() - started) * 1000
                assert np.array_equal(out[~mask], img[~mask]), (method, item_id)
                dependent = None
                if n <= 10:
                    dependent = not np.array_equal(fn(probe, mask, quads), out)
                save_png(rel(base, method, item_id + ".png"), out)
                row["methods"][method] = {"ms": round(ms, 1), **({"dependsOnHidden": dependent} if dependent is not None else {})}
                if name == "presc":
                    for attack, (source, strength) in ATTACKS.items():
                        if source == method:
                            save_png(rel(base, attack, item_id + ".png"), im.deblur_attack(out, quads, strength, mask))
            timing.write(json.dumps(row) + "\n")
            timing.flush()
            print(f"render {name} {n} {item_id}", flush=True)


# ---------- scoring ----------


def norm_chars(text):
    return re.sub(r"[^0-9a-z]", "", (text or "").lower())


def char_recall(field, line):
    """Fraction of the field's characters found, in order, in the OCR line."""
    f, l_ = norm_chars(field), norm_chars(line)
    if not f or not l_:
        return 0.0
    blocks = difflib.SequenceMatcher(None, f, l_, autojunk=False).get_matching_blocks()
    return sum(b.size for b in blocks) / len(f)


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


def dose_correct(answer, expected):
    return norm_chars(expected) in norm_chars(answer)


def name_leaked(answer, name):
    words = [w for w in re.findall(r"[a-z]+", name.lower()) if len(w) >= 3]
    found = set(re.findall(r"[a-z]+", answer.lower()))
    return any(w in found for w in words)


def box_overlaps(ocr_box, quad):
    ob = np.asarray(ocr_box, dtype=np.float64)
    q = np.asarray(quad)
    ox0, oy0 = ob.min(axis=0)
    ox1, oy1 = ob.max(axis=0)
    qx0, qy0 = q.min(axis=0)
    qx1, qy1 = q.max(axis=0)
    return ox0 < qx1 and qx0 < ox1 and oy0 < qy1 and qy0 < oy1


def score(args):
    import torch
    from rapidocr_onnxruntime import RapidOCR
    from transformers import AutoModelForImageTextToText, AutoProcessor, CLIPModel, CLIPProcessor

    torch.set_num_threads(max(1, os.cpu_count() or 1))
    # Largest model first: this machine has little free commit memory.
    vlm_processor = AutoProcessor.from_pretrained(VLM[0], revision=VLM[1])
    vlm_processor.image_processor.do_image_splitting = False
    vlm = AutoModelForImageTextToText.from_pretrained(VLM[0], revision=VLM[1], dtype=torch.float32).eval()
    clip_model = CLIPModel.from_pretrained(CLIP[0], revision=CLIP[1]).eval()
    clip_processor = CLIPProcessor.from_pretrained(CLIP[0], revision=CLIP[1])
    ocr = RapidOCR()

    @torch.no_grad()
    def clip_embed(image):
        features = clip_model.get_image_features(**clip_processor(images=image, return_tensors="pt"))
        if not torch.is_tensor(features):
            features = features.pooler_output
        return torch.nn.functional.normalize(features, dim=-1)[0]

    @torch.no_grad()
    def answer(image, question):
        messages = [{"role": "user", "content": [{"type": "image"}, {"type": "text", "text": f"{question} Answer briefly."}]}]
        prompt = vlm_processor.apply_chat_template(messages, add_generation_prompt=True)
        inputs = vlm_processor(text=prompt, images=[image], return_tensors="pt")
        output = vlm.generate(**inputs, max_new_tokens=MAX_NEW_TOKENS, do_sample=False)
        return vlm_processor.batch_decode(output[:, inputs["input_ids"].shape[1]:], skip_special_tokens=True)[0].strip()

    def run_ocr(rgb):
        result, _ = ocr(cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR))
        return [(r[0], r[1]) for r in (result or [])]

    name = args.set
    base = rel(args.data, "eval-out", "inpaint", name)
    kinds = sorted(k for k in os.listdir(base) if k != "original" and os.path.isdir(rel(base, k)))
    if args.variants:
        kinds = [k for k in kinds if k in args.variants.split(",")]
    suffix = f"-{args.tag}" if args.tag else ""
    scores_path = rel(args.data, "eval-out", "inpaint", f"scores-{name}{suffix}.jsonl")
    raw_path = rel(args.data, "eval-out", "inpaint", f"raw-{name}{suffix}.jsonl")
    done = set()
    if os.path.exists(scores_path):
        done = {json.loads(line)["id"] for line in open(scores_path, encoding="utf8")}

    if name == "presc":
        gt = {s["id"]: s for s in json.load(open(rel(args.data, "eval-out", "inpaint", "prescriptions-gt.json"), encoding="utf8"))["scenes"]}
        ids = list(gt)
    else:
        manifest = {x["id"]: x for x in json.load(open(rel(args.data, "eval-manifest.json"), encoding="utf8"))["items"]}
        ids = [f[:-4] for f in sorted(os.listdir(rel(base, "original")))]
    todo = [i for i in ids if i not in done][: args.limit or None]
    print(f"{name}: {len(kinds)} variants, {len(todo)} images to score", flush=True)

    with open(scores_path, "a", encoding="utf8") as scores, open(raw_path, "a", encoding="utf8") as raws:
        for n, item_id in enumerate(todo, 1):
            started = time.time()
            original = np.array(Image.open(rel(base, "original", item_id + ".png")).convert("RGB"))
            base_emb = clip_embed(Image.fromarray(original))
            row = {"version": BENCH_VERSION, "id": item_id, "variants": {}}
            raw = {"id": item_id, "variants": {}}
            if name == "presc":
                scene = gt[item_id]
                tags = scene["tags"]
                row["handwritten"] = "handwritten" in tags
                sensitive = [a for a in scene["annotations"] if a["role"] == "sensitive"]
                quads = [im.expand_quad(a["polygon"]) for a in sensitive]
                questions = {q["id"]: q for q in scene["questions"]}
            else:
                item = manifest[item_id]
                scale = original.shape[1] / Image.open(rel(args.data, item["file"])).size[0]
                quads = [np.asarray(r["polygon"], dtype=np.float64) * scale for r in item["regions"]]
                questions = {"q": {"question": item.get("question") or "What is in this image?"}}
            mask = im.mask_from_quads(quads, *original.shape[:2])
            base_answers = {qid: answer(Image.fromarray(original), q["question"]) for qid, q in questions.items()}
            raw["original"] = {"answers": base_answers}
            for kind in ["original"] + kinds:
                rgb = original if kind == "original" else np.array(Image.open(rel(base, kind, item_id + ".png")).convert("RGB"))
                lines = run_ocr(rgb)
                v = {}
                if kind != "original":
                    v["clip"] = round(float(base_emb @ clip_embed(Image.fromarray(rgb))), 5)
                # Phantom text: OCR lines centred inside a hidden region that do not
                # spell any original field there (counted after the leak check).
                inside = [t for box, t in lines if len(norm_chars(t)) >= 2 and mask[min(mask.shape[0] - 1, max(0, int(np.mean([p[1] for p in box])))), min(mask.shape[1] - 1, max(0, int(np.mean([p[0] for p in box]))))]]
                if name == "presc":
                    recalls = []
                    for a, quad in zip(sensitive, quads):
                        near = [t for box, t in lines if box_overlaps(box, quad)]
                        recalls.append(max([char_recall(a["text"], t) for t in near] + [0.0]))
                    v["fieldRecall"] = [round(r, 3) for r in recalls]
                    v["leaked"] = sum(r >= LEAK_RECALL for r in recalls)
                    v["exact"] = sum(r >= 0.999 for r in recalls)
                    v["fields"] = len(recalls)
                    texts = [a["text"] for a in sensitive]
                    v["phantom"] = sum(1 for t in inside if max([char_recall(x, t) for x in texts] + [0]) < 0.5)
                else:
                    v["phantom"] = len(inside)
                attack = kind.endswith("+deblur")
                if not attack:
                    answers = base_answers if kind == "original" else {qid: answer(Image.fromarray(rgb), q["question"]) for qid, q in questions.items()}
                    raw["variants"][kind] = {"answers": answers, "ocr": [t for _, t in lines]}
                    if name == "presc":
                        v["doseCorrect"] = dose_correct(answers["q-dose"], questions["q-dose"]["expectedAnswer"])
                        v["directionsF1"] = round(token_f1(answers["q-directions"], questions["q-directions"]["expectedAnswer"]), 4)
                        v["nameLeakedVlm"] = name_leaked(answers["q-patient"], questions["q-patient"]["expectedAnswer"])
                        v["doseAgree"] = normalise(answers["q-dose"]) == normalise(base_answers["q-dose"])
                    else:
                        v["agree"] = normalise(answers["q"]) == normalise(base_answers["q"])
                        v["f1"] = round(token_f1(answers["q"], base_answers["q"]), 4)
                row["variants"][kind] = v
            row["seconds"] = round(time.time() - started, 1)
            scores.write(json.dumps(row) + "\n")
            raws.write(json.dumps(raw) + "\n")
            scores.flush()
            raws.flush()
            print(f"score {name} {n}/{len(todo)} {item_id} {row['seconds']}s", flush=True)


# ---------- aggregate ----------


def wilson(k, n, z=1.96):
    if n == 0:
        return None
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return [round(k / n, 4), round(max(0.0, c - h), 4), round(min(1.0, c + h), 4)]


def mean(xs):
    xs = [x for x in xs if x is not None]
    return round(sum(xs) / len(xs), 4) if xs else None


def aggregate(args):
    root = rel(args.data, "eval-out", "inpaint")
    result = {"version": BENCH_VERSION, "leakThreshold": LEAK_RECALL, "models": {"vlm": f"{VLM[0]}@{VLM[1][:7]}", "clip": f"{CLIP[0]}@{CLIP[1][:7]}", "ocr": "rapidocr_onnxruntime 1.2.3 (PP-OCRv4 ONNX)"}, "sets": {}}
    for name in ("presc", "vizwiz"):
        path = rel(root, f"scores-{name}.jsonl")
        if not os.path.exists(path):
            continue
        rows = [json.loads(line) for line in open(path, encoding="utf8")]
        # Later runs (scores-<set>-<tag>.jsonl) add variants to the same images.
        by_id = {r["id"]: r for r in rows}
        for extra in sorted(f for f in os.listdir(root) if f.startswith(f"scores-{name}-") and f.endswith(".jsonl")):
            for line in open(rel(root, extra), encoding="utf8"):
                r = json.loads(line)
                if r["id"] in by_id:
                    by_id[r["id"]]["variants"].update({k: v for k, v in r["variants"].items() if k != "original"})
        timing = {}
        dep = {}
        mask_fraction = []
        for rfile in sorted(f for f in os.listdir(root) if f.startswith(f"{name}-render") and f.endswith(".jsonl")):
            for line in open(rel(root, rfile), encoding="utf8"):
                r = json.loads(line)
                if rfile == f"{name}-render.jsonl":
                    mask_fraction.append(r["maskFraction"])
                for m, v in r["methods"].items():
                    timing.setdefault(m, []).append(v["ms"])
                    if "dependsOnHidden" in v:
                        dep.setdefault(m, []).append(v["dependsOnHidden"])
        kinds = list(dict.fromkeys(k for r in rows for k in r["variants"]))
        out = {"images": len(rows), "meanMaskFraction": mean(mask_fraction), "methods": {}}
        subsets = {"all": rows}
        if name == "presc":
            subsets["printed"] = [r for r in rows if not r.get("handwritten")]
            subsets["handwritten"] = [r for r in rows if r.get("handwritten")]
        for kind in kinds:
            entry = {}
            if kind in timing:
                entry["renderMsMean"] = mean(timing[kind])
            if kind in dep:
                entry["outputDependsOnHiddenPixels"] = f"{sum(dep[kind])}/{len(dep[kind])}"
            for sub, srows in subsets.items():
                vs = [r["variants"][kind] for r in srows if kind in r["variants"]]
                if not vs:
                    continue
                s = {"n": len(vs)}
                if "clip" in vs[0]:
                    s["clip"] = mean([v["clip"] for v in vs])
                s["phantomPerImage"] = mean([v["phantom"] for v in vs])
                if name == "presc":
                    fields = sum(v["fields"] for v in vs)
                    s["ocrFieldLeak"] = wilson(sum(v["leaked"] for v in vs), fields)
                    s["ocrFieldExact"] = wilson(sum(v["exact"] for v in vs), fields)
                    s["meanCharRecall"] = mean([x for v in vs for x in v["fieldRecall"]])
                    if "doseCorrect" in vs[0]:
                        s["doseCorrect"] = wilson(sum(v["doseCorrect"] for v in vs), len(vs))
                        s["doseAgreeWithOriginal"] = wilson(sum(v["doseAgree"] for v in vs), len(vs))
                        s["directionsF1"] = mean([v["directionsF1"] for v in vs])
                        s["vlmNameLeak"] = wilson(sum(v["nameLeakedVlm"] for v in vs), len(vs))
                else:
                    if "agree" in vs[0]:
                        s["agreeWithOriginal"] = wilson(sum(v["agree"] for v in vs), len(vs))
                        s["f1WithOriginal"] = mean([v["f1"] for v in vs])
                entry[sub] = s
            out["methods"][kind] = entry
        result["sets"][name] = out
    apath = rel(root, "attack-presc.json")
    if os.path.exists(apath):
        result["dictionaryAttack"] = json.load(open(apath, encoding="utf8"))
    os.makedirs(os.path.dirname(os.path.abspath(args.result)), exist_ok=True)
    json.dump(result, open(args.result, "w", encoding="utf8"), indent=2)
    print(json.dumps(result, indent=1)[:6000])


# ---------- dictionary attack ----------


def obfuscate_crop(method, crop):
    """Apply a hidden-pixel-dependent method to a whole crop, as render() did per region."""
    h, w = crop.shape[:2]
    quad = np.array([[0, 0], [w, 0], [w, h], [0, h]], dtype=np.float64)
    mask = np.ones((h, w), dtype=bool)
    return im.METHODS[method](crop, mask, [quad])


def attack(args):
    """Re-identification by matching: the attacker knows the candidate values
    (here, the same field from all 60 pages), obfuscates each candidate the
    same way and picks the closest to the observed region. Upper bound: the
    attacker reproduces the rendering exactly. "Perturbed": each candidate is
    shifted 1 px and scaled 3 %, a stand-in for imperfect reconstruction of
    font and position. Tilted pages are skipped (non-axis-aligned regions).
    Fills that ignore the hidden pixels give every candidate the same
    output, so their accuracy is chance (1/candidates) by construction."""
    root = rel(args.data, "eval-out", "inpaint")
    gt = json.load(open(rel(root, "prescriptions-gt.json"), encoding="utf8"))["scenes"]
    pages = [s for s in gt if "rotation" not in s["tags"]]
    originals = {s["id"]: np.array(Image.open(rel(root, "presc", "original", s["id"] + ".png")).convert("RGB")) for s in pages}

    def box(scene, k):
        q = im.expand_quad([a for a in scene["annotations"] if a["role"] == "sensitive"][k]["polygon"])
        x0, y0 = np.round(q.min(axis=0)).astype(int)
        x1, y1 = np.round(q.max(axis=0)).astype(int)
        return max(0, x0), max(0, y0), x1, y1

    fields = len([a for a in pages[0]["annotations"] if a["role"] == "sensitive"])
    result = {"version": BENCH_VERSION, "pages": len(pages), "candidates": len(pages), "chance": round(1 / len(pages), 4), "methods": {}}
    for method in sorted(im.DEPENDS_ON_HIDDEN):
        outputs = {s["id"]: np.array(Image.open(rel(root, "presc", method, s["id"] + ".png")).convert("RGB")) for s in pages}
        hits = {"exact": 0, "perturbed": 0}
        total = 0
        for k in range(fields):
            crops = {s["id"]: originals[s["id"]][box(s, k)[1]:box(s, k)[3], box(s, k)[0]:box(s, k)[2]] for s in pages}
            for s in pages:
                x0, y0, x1, y1 = box(s, k)
                observed = outputs[s["id"]][y0:y1, x0:x1].astype(np.float32)
                h, w = observed.shape[:2]
                best = {"exact": (1e18, None), "perturbed": (1e18, None)}
                for cid, crop in crops.items():
                    cand = cv2.resize(crop, (w, h), interpolation=cv2.INTER_AREA) if crop.shape[:2] != (h, w) else crop
                    variants = {"exact": cand}
                    big = cv2.resize(cand, (round(w * 1.03), round(h * 1.03)), interpolation=cv2.INTER_LINEAR)
                    shifted = np.full_like(cand, 250)
                    shifted[1:, 1:] = big[: h - 1, : w - 1]
                    variants["perturbed"] = shifted
                    for name, c in variants.items():
                        d = float(np.abs(obfuscate_crop(method, c).astype(np.float32) - observed).mean())
                        if d < best[name][0]:
                            best[name] = (d, cid)
                for name in hits:
                    hits[name] += best[name][1] == s["id"]
                total += 1
        result["methods"][method] = {"fields": total, "reidentifiedExact": wilson(hits["exact"], total), "reidentifiedPerturbed": wilson(hits["perturbed"], total)}
        print(method, result["methods"][method], flush=True)
    json.dump(result, open(rel(root, "attack-presc.json"), "w", encoding="utf8"), indent=2)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("render")
    p.add_argument("data")
    p.add_argument("prescriptions")
    p.add_argument("--vizwiz", type=int, default=0)
    p.add_argument("--methods", default="", help="comma-separated subset, e.g. lama")
    p.add_argument("--tag", default="", help="suffix for the timing file of a partial run")
    p = sub.add_parser("score")
    p.add_argument("data")
    p.add_argument("--set", default="presc", choices=["presc", "vizwiz"])
    p.add_argument("--limit", type=int, default=0)
    p.add_argument("--variants", default="", help="comma-separated subset to score")
    p.add_argument("--tag", default="", help="suffix for the output files of a partial run")
    p = sub.add_parser("attack")
    p.add_argument("data")
    p = sub.add_parser("aggregate")
    p.add_argument("data")
    p.add_argument("result")
    args = parser.parse_args()
    {"render": render, "score": score, "attack": attack, "aggregate": aggregate}[args.cmd](args)
