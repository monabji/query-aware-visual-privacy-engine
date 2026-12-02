import "../styles.css";
import { STRESS_DEFAULT_SEED, type PipelineSummary, type RecallSlice } from "@qavpe/pilot";
import type { ProportionInterval } from "@qavpe/core";
import { installEgressGuard, watchCspViolations } from "../measure/network-audit.js";
import { BenchmarkRunner, PRODUCT_PIPELINE, type BenchmarkReport } from "./runner.js";

installEgressGuard();
watchCspViolations();

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`missing #${id}`);
  return found as T;
}

const ui = {
  load: element<HTMLButtonElement>("load"),
  loadStatus: element<HTMLParagraphElement>("load-status"),
  seed: element<HTMLInputElement>("seed"),
  variants: element<HTMLInputElement>("variants"),
  residual: element<HTMLInputElement>("residual"),
  run: element<HTMLButtonElement>("run"),
  cancel: element<HTMLButtonElement>("cancel"),
  runStatus: element<HTMLParagraphElement>("run-status"),
  current: element<HTMLDivElement>("current"),
  results: element<HTMLDivElement>("results"),
  download: element<HTMLButtonElement>("download"),
  log: element<HTMLPreElement>("log"),
};
ui.seed.value = String(STRESS_DEFAULT_SEED);

function log(line: string): void {
  ui.log.textContent += `${new Date().toISOString().slice(11, 19)}  ${line}\n`;
  ui.log.scrollTop = ui.log.scrollHeight;
}

const runner = new BenchmarkRunner(log);
let report: BenchmarkReport | null = null;
let abort: AbortController | null = null;

const pct = (value: number | null) => (value === null ? "–" : `${(value * 100).toFixed(1)}%`);
const interval = (p: ProportionInterval) => (p.rate === null ? "–" : `${pct(p.rate)} [${pct(p.low)}, ${pct(p.high)}] (n=${p.trials})`);

function table(caption: string, head: readonly string[], rows: readonly (readonly string[])[]): HTMLTableElement {
  const t = document.createElement("table");
  t.createCaption().textContent = caption;
  const hr = t.createTHead().insertRow();
  for (const h of head) {
    const th = document.createElement("th");
    th.textContent = h;
    hr.append(th);
  }
  const body = t.createTBody();
  for (const row of rows) {
    const tr = body.insertRow();
    for (const cell of row) tr.insertCell().textContent = cell;
  }
  return t;
}

/** One row per slice key, one column per pipeline, cell = recall. */
function matrix(caption: string, summaries: readonly PipelineSummary[], pick: (s: PipelineSummary) => readonly RecallSlice[]): HTMLTableElement {
  const keys = [...new Set(summaries.flatMap((s) => pick(s).map((slice) => slice.key)))];
  const rows = keys.map((key) => [key, ...summaries.map((s) => pct(pick(s).find((slice) => slice.key === key)?.recall.rate ?? null))]);
  return table(caption, ["", ...summaries.map((s) => s.pipeline)], rows);
}

function showResults(result: BenchmarkReport): void {
  report = result;
  (window as unknown as { __benchmarkReport?: BenchmarkReport }).__benchmarkReport = result;
  ui.results.replaceChildren();
  const residualFor = (pipeline: string) =>
    result.residual.filter((r) => r.pipeline === pipeline).map((r) => `${r.reader}: ${pct(r.recoverable.rate)}`).join("; ") || "–";
  ui.results.append(
    table(
      `Private fields masked, by pipeline (95% Wilson interval). Product configuration: ${PRODUCT_PIPELINE}.`,
      ["Pipeline", "Masked (recall)", "Not disclosed (incl. blocked)", "Not read", "Not detected", "Mask incomplete", "Blocked", "Evidence damaged", "Benign text over-masked", "Field labels masked", "Still readable after masking"],
      result.pipelines.map((s) => [
        s.pipeline,
        interval(s.overall.recall),
        pct(s.overall.protected.rate),
        String(s.overall.outcomes.not_read),
        String(s.overall.outcomes.not_detected),
        String(s.overall.outcomes.mask_incomplete),
        String(s.overall.outcomes.blocked),
        pct(s.evidenceDamaged.rate),
        pct(s.benignOverRedacted.rate),
        pct(s.labelsMasked.rate),
        residualFor(s.pipeline),
      ]),
    ),
    matrix("Recall by condition", result.pipelines, (s) => s.byLevel),
    matrix("Recall by category", result.pipelines, (s) => s.byCategory),
    matrix("Recall by field label", result.pipelines, (s) => s.byLabel),
  );
  ui.download.disabled = false;
}

ui.load.addEventListener("click", async () => {
  ui.load.disabled = true;
  ui.loadStatus.textContent = "Loading models…";
  await runner.loadAll();
  const failed = runner.loaded.filter((r) => r.status === "failed").map((r) => r.info.id);
  ui.loadStatus.textContent = failed.length ? `Loaded with failures: ${failed.join(", ")}. Failed engines are excluded.` : "All models loaded.";
  ui.run.disabled = runner.loaded.every((r) => r.status === "failed");
});

ui.run.addEventListener("click", async () => {
  const seed = Number(ui.seed.value);
  const variants = Number(ui.variants.value);
  if (!Number.isInteger(seed) || !Number.isInteger(variants) || variants < 1) {
    ui.runStatus.textContent = "Seed and variants must be whole numbers; variants at least 1.";
    return;
  }
  abort = new AbortController();
  ui.run.disabled = true;
  ui.cancel.disabled = false;
  ui.download.disabled = true;
  try {
    const result = await runner.run({ seed, variants, residual: ui.residual.checked }, abort.signal, ({ index, total, scene, canvas }) => {
      ui.runStatus.textContent = `Scene ${index + 1} of ${total}: ${scene.id}`;
      canvas.style.maxWidth = "320px";
      ui.current.replaceChildren(canvas);
    });
    showResults(result);
    ui.runStatus.textContent = abort.signal.aborted
      ? `Cancelled after ${result.dataset.completedScenes} of ${result.dataset.scenes} scenes; partial results shown.`
      : `Completed ${result.dataset.scenes} scenes.`;
  } catch (error) {
    ui.runStatus.textContent = `Run failed: ${error instanceof Error ? error.message : "unknown error"}`;
    console.error(error);
  } finally {
    ui.run.disabled = false;
    ui.cancel.disabled = true;
    abort = null;
  }
});

ui.cancel.addEventListener("click", () => abort?.abort());

ui.download.addEventListener("click", () => {
  if (!report) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `benchmark-${report.generatedAt.slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
});

window.addEventListener("pagehide", () => void runner.dispose());
