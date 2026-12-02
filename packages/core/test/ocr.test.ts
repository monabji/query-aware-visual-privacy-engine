import { describe, expect, it } from "vitest";
import { lineText, locateFragment, wordsInSpan, wordsOutline } from "../src/text/ocr.js";
import { syntheticOcr } from "./helpers.js";

describe("locateFragment", () => {
  it("finds a fragment case-insensitively and maps it to words", () => {
    const line = syntheticOcr(["Patient: Jo Fictional"]).lines[0]!;
    const span = locateFragment(lineText(line), "jo fictional");
    expect(span).toEqual({ start: 9, end: 21 });
    expect(wordsInSpan(line, span!.start, span!.end)).toEqual([1, 2]);
  });

  it("removes WordPiece markers", () => {
    expect(locateFragment("Sam Placeholder", "Place ##holder")).toEqual({ start: 4, end: 15 });
  });

  it("maps repeated fragments in order using the search start", () => {
    const text = "Lee met Lee";
    const first = locateFragment(text, "Lee");
    expect(first).toEqual({ start: 0, end: 3 });
    expect(locateFragment(text, "Lee", first!.end)).toEqual({ start: 8, end: 11 });
  });

  it("treats regex characters literally and returns null when absent", () => {
    expect(locateFragment("Total (net) 5", "(net)")).toEqual({ start: 6, end: 11 });
    expect(locateFragment("Patient: Jo", "Alex")).toBeNull();
    expect(locateFragment("anything", "  ")).toBeNull();
  });
});

describe("wordsOutline", () => {
  it("unions word boxes when words carry no polygon", () => {
    const words = [
      { text: "a", bounds: { x: 0, y: 0, width: 4, height: 2 }, confidence: 1 },
      { text: "b", bounds: { x: 6, y: 1, width: 4, height: 2 }, confidence: 1 },
    ];
    expect(wordsOutline(words)).toEqual([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 3 }, { x: 0, y: 3 }]);
  });

  it("keeps the orientation of rotated word polygons", () => {
    const polygon = [{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 8, y: 12 }, { x: -2, y: 2 }];
    const outline = wordsOutline([{ text: "a", bounds: { x: -2, y: 0, width: 12, height: 12 }, polygon, confidence: 1 }]);
    outline.forEach((p, i) => {
      expect(p.x).toBeCloseTo(polygon[i]!.x);
      expect(p.y).toBeCloseTo(polygon[i]!.y);
    });
  });
});
