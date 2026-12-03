"""Build the evaluation manifest from VizWiz-Priv annotations (no images read).

usage: python -I research/eval/build_manifest.py <data_dir>

Writes <data_dir>/eval-manifest.json, listing each locally available test
image with its question and private-region polygons. The manifest stays in
the data folder; it is never committed (see docs/DATASETS.md).
"""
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

out = os.path.join(data, "eval-manifest.json")
with open(out, "w", encoding="utf8") as f:
    json.dump({"version": "vizwiz-priv-test@1", "items": items}, f)
print(f"{len(items)} items -> {out}")
