import { parseQueryIntent } from "@qavpe/core";
import { describe, expect, it } from "vitest";
import { generatePrescriptions, PRESCRIPTIONS_DEFAULT_COUNT } from "../src/prescriptions.js";

const scenes = generatePrescriptions();
const elementsOf = (scene: (typeof scenes)[number]) => scene.panels.flatMap((p) => p.elements);

describe("synthetic prescriptions", () => {
  it("is deterministic for a seed and varies across seeds", () => {
    expect(generatePrescriptions()).toEqual(scenes);
    expect(generatePrescriptions({ seed: 7 })).not.toEqual(scenes);
    expect(scenes).toHaveLength(PRESCRIPTIONS_DEFAULT_COUNT);
  });

  it("has unique scene ids and unique element ids per scene", () => {
    expect(new Set(scenes.map((s) => s.id)).size).toBe(scenes.length);
    for (const scene of scenes) {
      const ids = elementsOf(scene).map((e) => e.id);
      expect(new Set(ids).size, scene.id).toBe(ids.length);
    }
  });

  it("carries every private patient field with a category", () => {
    for (const scene of scenes) {
      const sensitive = elementsOf(scene).filter((e) => e.role === "sensitive");
      expect(sensitive.map((e) => e.category).sort(), scene.id).toEqual(
        ["date_of_birth", "identifier_number", "person_name", "phone_number", "postal_address", "postal_address"],
      );
    }
  });

  it("mixes printed and handwritten pages and tilts some", () => {
    expect(scenes.filter((s) => s.tags.includes("handwritten")).length).toBe(scenes.length / 2);
    expect(scenes.some((s) => s.tags.includes("rotation"))).toBe(true);
  });

  it("asks a supported dose question and references only existing elements", () => {
    for (const scene of scenes) {
      const ids = new Set(elementsOf(scene).map((e) => e.id));
      for (const q of scene.questions) {
        for (const id of q.requiredEvidence) expect(ids.has(id), `${scene.id}/${q.id}/${id}`).toBe(true);
        const intent = parseQueryIntent(q.question);
        if (q.expectedTarget) expect(intent).toEqual({ task: "read_text_field", target: q.expectedTarget });
        else expect(intent.task).toBe("unsupported");
      }
    }
  });

  it("uses only fictional phone ranges", () => {
    for (const scene of scenes) {
      const phone = elementsOf(scene).find((e) => e.id === "phone")?.text ?? "";
      expect(phone).toMatch(/^07700 900\d{3}$/);
    }
  });
});
