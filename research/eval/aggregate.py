"""Aggregate the real-photo evaluation into a content-free results file.

usage: python -I research/eval/aggregate.py <data_dir> <out.json> [manifest.json]

Reads the eval page reports and the local scores (ids, classes and numbers
only) and writes counts, rates with Wilson 95% intervals, and summary
statistics. No image, question, OCR text or answer is copied.
"""
import json
import math
import os
import statistics
import sys
from collections import Counter, defaultdict

data, out_path = sys.argv[1], sys.argv[2]
manifest_name = sys.argv[3] if len(sys.argv) > 3 else "eval-manifest.json"
out_dir = os.path.join(data, "eval-out")
manifest = json.load(open(os.path.join(data, manifest_name), encoding="utf8"))

records, report_meta = {}, []
for name in sorted(os.listdir(os.path.join(out_dir, "reports"))):
    report = json.load(open(os.path.join(out_dir, "reports", name), encoding="utf8"))
    report_meta.append({k: report[k] for k in ("reportVersion", "generatedAt", "harnessRevision", "dataset", "range", "adapters")})
    for record in report["records"]:
        records[record["id"]] = record

scores = {}
scores_path = os.path.join(out_dir, "scores.jsonl")
if os.path.exists(scores_path):
    for line in open(scores_path, encoding="utf8"):
        row = json.loads(line)
        scores[row["id"]] = row


def wilson(k, n):
    if n == 0:
        return None
    z = 1.959964
    p = k / n
    centre = (p + z * z / (2 * n)) / (1 + z * z / n)
    half = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / (1 + z * z / n)
    return [round(max(0, centre - half), 4), round(min(1, centre + half), 4)]


def rate(k, n):
    return {"k": k, "n": n, "rate": round(k / n, 4) if n else None, "ci95": wilson(k, n)}


def summary(values):
    if not values:
        return None
    values = sorted(values)
    return {
        "n": len(values),
        "mean": round(statistics.fmean(values), 4),
        "median": round(statistics.median(values), 4),
        "p10": round(values[int(0.1 * (len(values) - 1))], 4),
    }


by_set = defaultdict(list)
for record in records.values():
    by_set[record["set"]].append(record)

redaction = {}
for name, rows in sorted(by_set.items()):
    ok = [r for r in rows if r["status"] == "ok"]
    blocked = Counter(r.get("reasonCode", "UNKNOWN") for r in rows if r["status"] != "ok")
    regions = [g for r in ok for g in r.get("regions", [])]
    per_group, per_class = defaultdict(list), defaultdict(list)
    for g in regions:
        per_group[g["cls"].split(":")[0]].append(g["coverage"])
        per_class[g["cls"]].append(g["coverage"])
    redaction[name] = {
        "images": len(rows),
        "processed": rate(len(ok), len(rows)),
        "blocked": dict(blocked),
        "imagesWithAnyMask": rate(sum(1 for r in ok if r["masks"] > 0), len(ok)),
        "maskedArea": summary([r["maskedArea"] for r in ok]),
        "categories": dict(Counter(c for r in ok for c in r["categories"])),
        "intents": dict(Counter(r["intent"] for r in ok)),
        "evidenceFound": sum(1 for r in ok if r.get("evidenceFound")),
        "minimizedArea": summary([r["minimizedArea"] for r in ok if "minimizedArea" in r]),
        "msTotal": summary([r["ms"]["total"] for r in ok]),
        **(
            {
                "annotatedRegions": len(regions),
                "regionCoveredAtLeastHalf": rate(sum(1 for g in regions if g["coverage"] >= 0.5), len(regions)),
                "regionCoverage": summary([g["coverage"] for g in regions]),
                "regionCoveredAtLeastHalfByGroup": {k: rate(sum(1 for c in v if c >= 0.5), len(v)) for k, v in sorted(per_group.items())},
                "regionCoveredAtLeastHalfByClass": {k: rate(sum(1 for c in v if c >= 0.5), len(v)) for k, v in sorted(per_class.items())},
            }
            if regions
            else {}
        ),
    }

def variant_stats(rows, variant):
    have = [s["variants"][variant] for s in rows if variant in s["variants"]]
    if not have:
        return None
    v = {"images": len(have), "clipCosine": summary([h["clip"] for h in have])}
    asked = [h for h in have if "agree" in h]
    if asked:
        v["answerAgreement"] = rate(sum(1 for h in asked if h["agree"]), len(asked))
        v["answerTokenF1"] = summary([h["f1"] for h in asked])
    graded = [h for h in have if "correct" in h]
    if graded:
        v["correct"] = rate(sum(1 for h in graded if h["correct"]), len(graded))
    return v


def answer_block(rows):
    entry = {"images": len(rows), "withQuestion": sum(1 for s in rows if s["hasQuestion"])}
    graded = [s for s in rows if "originalCorrect" in s]
    if graded:
        entry["originalCorrect"] = rate(sum(1 for s in graded if s["originalCorrect"]), len(graded))
    for variant in ("black", "smooth", "minimized"):
        stats = variant_stats(rows, variant)
        if stats:
            entry[variant] = stats
    return entry


# Unmasked images are pixel-identical to the original and the model is
# deterministic, so they always agree. The masked-only block is the one that
# measures what redaction does to answers.
answers = {}
for name in sorted(by_set):
    rows = [s for s in scores.values() if s["set"] == name]
    if not rows:
        continue
    masked = [s for s in rows if records.get(s["id"], {}).get("masks", 0) > 0]
    answers[name] = {"all": answer_block(rows), "maskedOnly": answer_block(masked)}

result = {
    "resultVersion": "real-photo-eval-summary@1",
    "dataset": manifest["version"],
    "reports": report_meta,
    "scoring": {
        "version": next(iter(scores.values()))["version"] if scores else None,
        "vlmView": next(iter(scores.values())).get("vlmView") if scores else None,
        "vlm": "HuggingFaceTB/SmolVLM-500M-Instruct@753c1752602b5e739af7a7fa6947a635051897a3",
        "clip": "openai/clip-vit-base-patch32@3d74acf9a28c67741b2f4f2ea7635f0aaf6f0268",
        "decoding": "greedy, max 24 new tokens",
    },
    "redaction": redaction,
    "answers": answers,
}
with open(out_path, "w", encoding="utf8") as f:
    json.dump(result, f, indent=2)
    f.write("\n")
print(json.dumps({k: {"images": v["images"], "processed": v["processed"]["rate"]} for k, v in redaction.items()}))
