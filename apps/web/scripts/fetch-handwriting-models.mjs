import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const target = join(root, "public", "models");
const origin = "https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0/";
const models = [
  ["PP-OCRv5_mobile_det_onnx_infer.tar", "781056046c9ed77a15c94681605db6a0f62317c2e9cce6931c71da2478d4bc30"],
  ["PP-OCRv5_mobile_rec_onnx_infer.tar", "f7e792bc836f36e7ef895ad47c426d75b0b75b1650caa6d63fe9418441ffba8c"],
];

await mkdir(target, { recursive: true });
for (const [name, expected] of models) {
  const output = join(target, name);
  const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
  try {
    if (digest(await readFile(output)) === expected) {
      process.stdout.write(`${name}: verified local copy\n`);
      continue;
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const response = await fetch(origin + name);
  if (!response.ok) throw new Error(`${name}: download failed (HTTP ${response.status})`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (digest(bytes) !== expected) throw new Error(`${name}: checksum mismatch`);
  const temporary = output + ".partial";
  try {
    await writeFile(temporary, bytes);
    await rename(temporary, output);
  } finally {
    await rm(temporary, { force: true });
  }
  process.stdout.write(`${name}: downloaded and verified\n`);
}
