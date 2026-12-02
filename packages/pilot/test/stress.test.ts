import { parseQueryIntent, polygonBounds } from "@qavpe/core";
import { describe, expect, it } from "vitest";
import { renderScene, type Canvas2D } from "../src/render.js";
import { generateStressSet, STRESS_BASE, STRESS_SWEEPS, type StressAxis } from "../src/stress.js";

function fakeContext(): Canvas2D {
  return {
    fillStyle: "",
    font: "",
    textBaseline: "",
    save() {},
    restore() {},
    translate() {},
    rotate() {},
    fillRect() {},
    fillText() {},
    measureText(text: string) {
      // Font size is read back from the current font string, like a canvas would.
      const size = Number(/(\d+)px/.exec(this.font)?.[1] ?? 10);
      const width = text.length * size * 0.55;
      return { width, actualBoundingBoxLeft: 0, actualBoundingBoxRight: width, actualBoundingBoxAscent: size * 0.75, actualBoundingBoxDescent: size * 0.2 };
    },
  };
}

const levelCount = Object.values(STRESS_SWEEPS).reduce((sum, levels) => sum + levels.length, 0);

describe("generateStressSet", () => {
  it("is deterministic for a seed and differs across seeds", () => {
    expect(generateStressSet({ seed: 7 })).toEqual(generateStressSet({ seed: 7 }));
    expect(generateStressSet({ seed: 7 })).not.toEqual(generateStressSet({ seed: 8 }));
  });

  it("emits the base plus every sweep level, per variant, with unique ids", () => {
    const scenes = generateStressSet({ variants: 3 });
    expect(scenes).toHaveLength((1 + levelCount) * 3);
    expect(new Set(scenes.map((s) => s.id)).size).toBe(scenes.length);
  });

  it("varies exactly one factor from the base condition", () => {
    for (const scene of generateStressSet({ variants: 1 })) {
      const changed = (Object.keys(STRESS_BASE) as StressAxis[]).filter((axis) => scene.factors[axis] !== STRESS_BASE[axis]);
      expect(changed).toEqual(scene.axis === "base" ? [] : [scene.axis]);
    }
  });

  it("places every supported text category in every scene, with fabricated contact values", () => {
    for (const scene of generateStressSet({ variants: 2 })) {
      const elements = scene.panels.flatMap((p) => p.elements);
      const categories = elements.filter((e) => e.role === "sensitive").map((e) => e.category);
      expect(new Set(categories)).toEqual(new Set(["person_name", "postal_address", "phone_number", "email_address", "identifier_number", "date_of_birth"]));
      for (const e of elements) {
        if (e.category === "phone_number") expect(e.text).toMatch(/^07700 900\d{3}$/);
        if (e.category === "email_address") expect(e.text).toMatch(/@example\.com$/);
      }
    }
  });

  it("asks questions the local intent parser understands, with answers present on the card", () => {
    const scene = generateStressSet({ variants: 1 })[0]!;
    const texts = scene.panels.flatMap((p) => p.elements).map((e) => e.text);
    for (const q of scene.questions) {
      const intent = parseQueryIntent(q.question);
      expect(intent.task === "read_text_field" ? intent.target : null).toBe(q.expectedTarget);
      expect(texts.some((t) => q.expectedAnswer && t.endsWith(q.expectedAnswer))).toBe(true);
    }
  });

  it("keeps every rendered element inside the canvas at every rotation and size", () => {
    for (const scene of generateStressSet({ variants: 1 })) {
      for (const annotation of renderScene(fakeContext(), scene).annotations) {
        const box = polygonBounds(annotation.polygon);
        expect(box.x, `${scene.id}/${annotation.elementId}`).toBeGreaterThanOrEqual(0);
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(scene.width);
        expect(box.y + box.height).toBeLessThanOrEqual(scene.height);
      }
    }
  });

  it("rejects a non-positive variant count", () => {
    expect(() => generateStressSet({ variants: 0 })).toThrow(RangeError);
  });
});
