import { describe, expect, it } from "vitest";
import { boxToPolygon } from "../src/geometry.js";
import { resolveQueryPolicy } from "../src/query/policy.js";
import { planMasks } from "../src/sanitize/mask-plan.js";
import type { Region } from "../src/contracts.js";

function region(id: string, kind: "sensitive" | "relevant", x: number): Region {
  const bounds = { x, y: 0, width: 10, height: 10 };
  return { id, kind, category: kind === "sensitive" ? "person_name" : "expiry_date", bounds, polygon: boxToPolygon(bounds), source: "test" };
}

describe("query policy", () => {
  const imageSize = { width: 40, height: 20 };

  it("requires review when necessary evidence overlaps a private mask", () => {
    const sensitive = region("name", "sensitive", 0);
    const relevant = region("date", "relevant", 5);
    const plan = planMasks([sensitive], imageSize, { pixels: 0, fractionOfShortSide: 0 });
    expect(resolveQueryPolicy([relevant], plan)).toEqual({
      version: "field-conflict@1",
      state: "review_required",
      conflicts: [{ relevantRegionId: "date", maskedFraction: 0.5 }],
    });
    expect(plan.regionIds).toEqual(["name"]);
  });

  it("keeps separated evidence in a masked preview", () => {
    const plan = planMasks([region("name", "sensitive", 0)], imageSize, { pixels: 0, fractionOfShortSide: 0 });
    expect(resolveQueryPolicy([region("date", "relevant", 20)], plan).state).toBe("masked_preview");
  });
});
