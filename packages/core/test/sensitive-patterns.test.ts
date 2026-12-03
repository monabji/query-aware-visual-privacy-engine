import { describe, expect, it } from "vitest";
import { SENSITIVE_PATTERNS_VERSION, findSensitiveText, sensitiveTextRegions } from "../src/text/sensitive-patterns.js";
import type { OcrLine, OcrResult } from "../src/text/ocr.js";
import { syntheticOcr } from "./helpers.js";

function categories(lines: string[]): string[] {
  return findSensitiveText(syntheticOcr(lines)).map((m) => m.category).sort();
}

describe("value patterns", () => {
  it("finds emails, phone numbers and long identifiers", () => {
    expect(categories(["contact jane.roe@example.org"])).toEqual(["email_address"]);
    expect(categories(["call +1 555 010 0199 today"])).toEqual(["phone_number"]);
    expect(categories(["Member ID AB12345678"])).toEqual(["identifier_number"]);
  });

  it("ignores short numbers such as doses and lot codes with few digits", () => {
    expect(categories(["Take 2 tablets 500 mg"])).toEqual([]);
    expect(categories(["LOT A12B"])).toEqual([]);
  });

  it("does not treat date-shaped tokens as identifiers", () => {
    expect(categories(["Best before 2027-09"])).toEqual([]);
    expect(categories(["Issued 2026-11-06"])).toEqual([]);
  });
});

describe("field labels", () => {
  it("marks the value after a name label, not the label itself", () => {
    const ocr = syntheticOcr(["Patient: Alex Example"]);
    const [match] = findSensitiveText(ocr);
    expect(match?.category).toBe("person_name");
    expect(match?.wordIndices).toEqual([1, 2]);
  });

  it("keeps a value that OCR joined to its label in one word", () => {
    const matches = findSensitiveText(syntheticOcr(["DOB:17/12/1951", "EXP 06/2027"]));
    expect(matches).toEqual([{ category: "date_of_birth", lineIndex: 0, wordIndices: [0], mechanism: "field_label" }]);
    expect(categories(["Tel:07700900693"])).toContain("phone_number");
  });

  it("stops a private field before a same-line expiry field", () => {
    const matches = findSensitiveText(syntheticOcr(["Patient: Sam Placeholder Use by 11/2026"]));
    expect(matches.filter((match) => match.category === "person_name")).toEqual([{
      category: "person_name",
      lineIndex: 0,
      wordIndices: [1, 2],
      mechanism: "field_label",
    }]);
  });

  it("stops an address continuation before a new printed field", () => {
    const matches = findSensitiveText(syntheticOcr(["Address:", "12 Sample Street", "EXP 02/2027"]));
    expect(matches.filter((match) => match.category === "postal_address").map((match) => match.lineIndex)).toEqual([1]);
  });

  it("does not treat product or brand names as personal names", () => {
    expect(categories(["Product name: Paracetamol"])).toEqual([]);
  });

  it("does not treat a customer-care line as a name field", () => {
    expect(categories(["Customer care line"])).toEqual([]);
    expect(categories(["Customer name: Pat Example"])).toEqual(["person_name"]);
  });

  it("continues an address onto following lines until another label", () => {
    const matches = findSensitiveText(
      syntheticOcr(["Address: 12 Sample Street", "Exampletown", "Name: Sam Placeholder"]),
    );
    const address = matches.filter((m) => m.category === "postal_address").map((m) => m.lineIndex);
    expect(address).toEqual([0, 1]);
    expect(matches.some((m) => m.category === "person_name" && m.lineIndex === 2)).toBe(true);
  });

  it("treats the next line as the value when a label ends its line", () => {
    const matches = findSensitiveText(syntheticOcr(["Prescribed for", "Jo Fictional"]));
    expect(matches).toContainEqual({
      category: "person_name",
      lineIndex: 1,
      wordIndices: [0, 1],
      mechanism: "field_label",
    });
  });
});

/** OCR lines placed at explicit positions, as an engine returns separate boxes. */
function placedOcr(items: ReadonlyArray<{ text: string; x: number; y: number }>): OcrResult {
  const charWidth = 10;
  const height = 16;
  return {
    engine: "test-fixture",
    lines: items.map(({ text, x, y }): OcrLine => {
      let cursor = x;
      const words = text.split(" ").map((word) => {
        const bounds = { x: cursor, y, width: word.length * charWidth, height };
        cursor += (word.length + 1) * charWidth;
        return { text: word, bounds, confidence: 0.95 };
      });
      return { words, bounds: { x, y, width: cursor - charWidth - x, height } };
    }),
  };
}

describe("labels with values in separate OCR lines on the same row", () => {
  // OCR returns the label column before the value column, as seen in the browser.
  const form = placedOcr([
    { text: "Patient:", x: 130, y: 210 },
    { text: "DOB:", x: 130, y: 250 },
    { text: "Amoxicillin 500 mg capsules", x: 130, y: 290 },
    { text: "Jo Fictional", x: 290, y: 211 },
    { text: "17/12/1951", x: 290, y: 249 },
  ]);

  it("masks the value to the right of the label, not the next line in OCR order", () => {
    const matches = findSensitiveText(form);
    expect(matches).toContainEqual({ category: "person_name", lineIndex: 3, wordIndices: [0, 1], mechanism: "field_label" });
    expect(matches).toContainEqual({ category: "date_of_birth", lineIndex: 4, wordIndices: [0], mechanism: "field_label" });
    expect(matches.some((m) => m.lineIndex === 2)).toBe(false);
  });

  it("does not take a different field on the same row as the value", () => {
    const matches = findSensitiveText(placedOcr([
      { text: "Patient:", x: 100, y: 100 },
      { text: "Use by 11/2026", x: 300, y: 100 },
    ]));
    expect(matches.some((m) => m.lineIndex === 1)).toBe(false);
  });

  it("continues a same-row address value onto the line below it", () => {
    const matches = findSensitiveText(placedOcr([
      { text: "Address:", x: 100, y: 100 },
      { text: "12 Sample Street", x: 260, y: 100 },
      { text: "Exampletown EX1 2AB", x: 260, y: 120 },
      { text: "Store below 25 C", x: 100, y: 300 },
    ]));
    const address = matches.filter((m) => m.category === "postal_address").map((m) => m.lineIndex);
    expect(address).toEqual([1, 2]);
  });
});

describe("labels on a tilted row", () => {
  it("pairs a label with its value along the line's reading direction", () => {
    // A 7 degree tilt drops the value about 20 px below the label's box.
    const angle = (7 * Math.PI) / 180;
    const turn = (x: number, y: number) => ({ x: x * Math.cos(angle) - y * Math.sin(angle), y: x * Math.sin(angle) + y * Math.cos(angle) });
    const line = (text: string, x: number, y: number, width: number): OcrLine => {
      const polygon = [turn(x, y), turn(x + width, y), turn(x + width, y + 16), turn(x, y + 16)];
      const xs = polygon.map((p) => p.x);
      const ys = polygon.map((p) => p.y);
      const bounds = { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
      return { words: [{ text, bounds, confidence: 0.95, polygon }], bounds, polygon };
    };
    const ocr: OcrResult = {
      engine: "test-fixture",
      lines: [line("DOB:", 130, 250, 40), line("Notes", 130, 290, 50), line("17/12/1951", 290, 250, 100)],
    };
    const matches = findSensitiveText(ocr);
    expect(matches).toContainEqual({ category: "date_of_birth", lineIndex: 2, wordIndices: [0], mechanism: "field_label" });
    expect(matches.some((m) => m.lineIndex === 1)).toBe(false);
  });
});

describe("regions", () => {
  it("returns canonical word-box unions tagged with the detector version", () => {
    const [region] = sensitiveTextRegions(syntheticOcr(["Name: Ana Test"]));
    expect(region?.bounds).toEqual({ x: 60, y: 0, width: 80, height: 16 });
    expect(region?.source).toBe(SENSITIVE_PATTERNS_VERSION);
    expect(region?.kind).toBe("sensitive");
  });
});
