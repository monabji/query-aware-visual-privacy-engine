import { describe, expect, it } from "vitest";
import { minimizeToEvidence } from "../src/query/minimize.js";
import { groundTextField } from "../src/query/text-anchor-grounding.js";
import { resolveQueryPolicy } from "../src/query/policy.js";
import { mergePlans, planMasks } from "../src/sanitize/mask-plan.js";
import { sensitiveTextRegions } from "../src/text/sensitive-patterns.js";
import { syntheticOcr } from "./helpers.js";

const size = { width: 300, height: 100 };

describe("minimizeToEvidence", () => {
  const ocr = syntheticOcr(["PARAMOL 500 mg", "BATCH: K2291", "EXP 08/2027", "Patient: Jo Fictional"]);

  it("masks every line except the grounded evidence", () => {
    const relevant = groundTextField(ocr, "expiry_date");
    const result = minimizeToEvidence(ocr, relevant, size);
    expect(result.evidenceLines).toBe(1);
    expect(result.regions.map((r) => r.id)).toEqual(["not-needed-0", "not-needed-1", "not-needed-3"]);
    expect(result.regions.every((r) => r.kind === "not_needed")).toBe(true);
  });

  it("never covers the evidence it keeps", () => {
    const relevant = groundTextField(ocr, "expiry_date");
    const { plan } = minimizeToEvidence(ocr, relevant, size, { pixels: 6, fractionOfShortSide: 0 });
    expect(resolveQueryPolicy(relevant, plan).state).toBe("masked_preview");
  });

  it("does nothing without evidence", () => {
    const result = minimizeToEvidence(ocr, [], size);
    expect(result.plan.shapes).toEqual([]);
    expect(result.regions).toEqual([]);
  });

  it("keeps private content inside an evidence line masked and reports the conflict", () => {
    const mixed = syntheticOcr(["EXP 08/2027 Tel: 07700 900123", "PARAMOL 500 mg"]);
    const relevant = groundTextField(mixed, "expiry_date");
    const sensitive = planMasks(sensitiveTextRegions(mixed), size);
    const plan = mergePlans(sensitive, minimizeToEvidence(mixed, relevant, size).plan);
    expect(sensitive.shapes.length).toBeGreaterThan(0);
    expect(plan.regionIds).toEqual(expect.arrayContaining([...sensitive.regionIds]));
    expect(plan.regionIds).toContain("not-needed-1");
  });
});
