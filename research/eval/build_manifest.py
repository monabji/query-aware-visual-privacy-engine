"""Build the evaluation manifest from the local datasets.

usage: python -I research/eval/build_manifest.py <data_dir>

Writes <data_dir>/eval-manifest.json, listing each locally available test
image with its question, reference answer (CORD only) and private-region
polygons (VizWiz-Priv only). CORD receipts are extracted from the test
parquet into <data_dir>/cord-v2/test-images/ (needs pyarrow). The manifest
and images stay in the data folder; they are never committed (see
docs/DATASETS.md).
"""
import glob
import json
import os
import sys

data = sys.argv[1]
viz = os.path.join(data, "vizwiz-priv")
test = {x["image"]: x for x in json.load(open(os.path.join(viz, "Annotations", "test.json"), encoding="utf8"))}

items = []
for folder, private in (("filling-test", True), ("nonprivate-test", False)):
    root = os.path.join(viz, folder)
    if not os.path.isdir(root):
        continue
    for name in sorted(os.listdir(root)):
        record = test.get(os.path.splitext(name)[0] + ".jpg")
        if record is None:
            continue
        items.append({
            "id": os.path.splitext(name)[0],
            "file": f"vizwiz-priv/{folder}/{name}",
            "set": "private" if private else "nonprivate",
            "question": record.get("question") or "",
            "regions": [{"cls": r["class"], "polygon": r["polygon"]} for r in record.get("private_regions", [])],
        })

CORD_QUESTION = "What is the total amount on this receipt?"
cord_files = glob.glob(os.path.join(data, "cord-v2", "test-*.parquet"))
if cord_files:
    import pyarrow.parquet as pq

    out_dir = os.path.join(data, "cord-v2", "test-images")
    os.makedirs(out_dir, exist_ok=True)
    table = pq.read_table(cord_files[0])
    for index, (image, truth) in enumerate(zip(table.column("image").to_pylist(), table.column("ground_truth").to_pylist())):
        total = json.loads(truth)["gt_parse"].get("total")
        answer = total.get("total_price") if isinstance(total, dict) else None
        if not isinstance(answer, str) or not answer.strip():
            continue
        data_bytes = image["bytes"]
        ext = ".png" if data_bytes[:4] == b"\x89PNG" else ".jpg"
        name = f"cord-test-{index:03d}{ext}"
        path = os.path.join(out_dir, name)
        if not os.path.exists(path):
            with open(path, "wb") as f:
                f.write(data_bytes)
        items.append({
            "id": os.path.splitext(name)[0],
            "file": f"cord-v2/test-images/{name}",
            "set": "receipt",
            "question": CORD_QUESTION,
            "answer": answer.strip(),
            "regions": [],
        })

out = os.path.join(data, "eval-manifest.json")
with open(out, "w", encoding="utf8") as f:
    json.dump({"version": "vizwiz-priv-cord-test@2", "items": items}, f)
counts = {}
for item in items:
    counts[item["set"]] = counts.get(item["set"], 0) + 1
print(f"{len(items)} items {counts} -> {out}")
