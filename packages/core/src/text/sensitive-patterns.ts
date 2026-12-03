import type { Region, SensitiveCategory } from "../contracts.js";
import { boxToPolygon, readingDirection, unionBoxes, type Point, type Polygon } from "../geometry.js";
import { lineText, wordOffsets, wordsInSpan, wordsOutline, type OcrLine, type OcrResult } from "./ocr.js";

/**
 * Deterministic sensitive-text detection over OCR output.
 *
 * Two mechanisms, both local and inspectable:
 *  1. Value patterns (email, phone, long identifiers, labelled birth dates).
 *  2. Field labels ("Name:", "Patient", "Address") whose following value is
 *     treated as sensitive, optionally continuing onto the next line.
 *
 * Names and addresses without a label need a local NER model; this module
 * does not claim to find them. Results are conservative word-box unions.
 */

export const SENSITIVE_PATTERNS_VERSION = "sensitive-patterns@2";

type ValuePattern = {
  readonly category: SensitiveCategory;
  readonly pattern: RegExp;
};

const VALUE_PATTERNS: readonly ValuePattern[] = [
  { category: "email_address", pattern: /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi },
  {
    category: "phone_number",
    // Optional country code, then 9+ digits allowing common separators.
    pattern: /(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,5}\)[\s.-]?)?\d(?:[\s.-]?\d){8,13}/g,
  },
  {
    category: "identifier_number",
    // Alphanumeric tokens with at least 6 digits, e.g. member, account, MRN numbers.
    pattern: /\b(?=[A-Z0-9-]*\d(?:[A-Z-]*\d){5})[A-Z0-9][A-Z0-9-]{5,}\b/gi,
  },
];

type FieldLabel = {
  readonly category: SensitiveCategory;
  readonly pattern: RegExp;
  /** Number of following lines also treated as the field value (e.g. multi-line addresses). */
  readonly continuationLines: number;
};

const FIELD_LABELS: readonly FieldLabel[] = [
  { category: "person_name", pattern: /\b(?:patient(?:\s+name)?|(?<!(?:product|brand|generic|drug|trade)\s)name|prescribed\s+for|customer\s+name|insured)\b\s*[:\-]?/i, continuationLines: 0 },
  { category: "postal_address", pattern: /\b(?:address|addr\.?)\b\s*[:\-]?/i, continuationLines: 2 },
  { category: "date_of_birth", pattern: /\b(?:dob|d\.o\.b\.?|date\s+of\s+birth|born)\b\s*[:\-]?/i, continuationLines: 0 },
  { category: "phone_number", pattern: /\b(?:tel|phone|mobile|ph)\b\.?\s*[:\-]?/i, continuationLines: 0 },
];

// A separate printed field can share one OCR line with a private value. Stop
// at recognised field anchors so a "Patient" value cannot consume "Use by".
// Unknown trailing content remains covered conservatively.
const OTHER_FIELD_ANCHOR = /\b(?:use\s+by|best\s+before|exp(?:iry|ires|iration)?(?:\s+date)?|mfg|mfd|manufactured(?:\s+on)?|batch|lot)\b\.?\s*[:\-]?/gi;

function nextFieldStart(text: string, valueStart: number): number {
  let end = text.length;
  for (const label of FIELD_LABELS) {
    const flags = label.pattern.flags.includes("g") ? label.pattern.flags : `${label.pattern.flags}g`;
    const pattern = new RegExp(label.pattern.source, flags);
    pattern.lastIndex = valueStart;
    const next = pattern.exec(text);
    if (next) end = Math.min(end, next.index);
  }
  OTHER_FIELD_ANCHOR.lastIndex = valueStart;
  const other = OTHER_FIELD_ANCHOR.exec(text);
  if (other) end = Math.min(end, other.index);
  return end;
}

export type SensitiveTextMatch = {
  readonly category: SensitiveCategory;
  readonly lineIndex: number;
  readonly wordIndices: readonly number[];
  readonly mechanism: "value_pattern" | "field_label";
};

function digitsIn(text: string): number {
  return (text.match(/\d/g) ?? []).length;
}

/** Date-shaped tokens (e.g. 2027-09, 2026-11-06) are handled as dates, not identifiers. */
const DATE_TOKEN = /^(?:\d{4}-\d{1,2}(?:-\d{1,2})?|\d{1,2}-\d{1,2}-\d{2,4})$/;

function valueMatches(line: OcrLine, lineIndex: number): SensitiveTextMatch[] {
  const text = lineText(line);
  const matches: SensitiveTextMatch[] = [];
  for (const { category, pattern } of VALUE_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      const start = match.index;
      const value = match[0];
      if (category === "phone_number" && digitsIn(value) < 9) continue;
      if (category === "identifier_number" && DATE_TOKEN.test(value)) continue;
      const wordIndices = wordsInSpan(line, start, start + value.length);
      if (wordIndices.length > 0) {
        matches.push({ category, lineIndex, wordIndices, mechanism: "value_pattern" });
      }
    }
  }
  return matches;
}

/** True when a line starts with another printed field label or anchor. */
function startsAnotherField(line: OcrLine): boolean {
  const text = lineText(line);
  return FIELD_LABELS.some((other) => other.pattern.test(text)) || nextFieldStart(text, 0) < text.length;
}

/** Largest gap along the reading direction, in label heights, between a label and a same-row value. */
const SAME_ROW_MAX_GAP = 12;

/**
 * A line's reading frame: `u` runs along the text, `n` points down the page.
 * Rotated lines use their OCR outline, so tilted labels still pair with
 * values on the same printed row.
 */
type Frame = { u: Point; n: Point; along: [number, number]; across: [number, number] };

function outlineOf(line: OcrLine): Polygon {
  return line.polygon && line.polygon.length === 4 ? line.polygon : boxToPolygon(line.bounds);
}

function extent(points: Polygon, axis: Point): [number, number] {
  const values = points.map((p) => p.x * axis.x + p.y * axis.y);
  return [Math.min(...values), Math.max(...values)];
}

function frameOf(line: OcrLine): Frame {
  const outline = outlineOf(line);
  const u = readingDirection(outline);
  const n = { x: -u.y, y: u.x };
  return { u, n, along: extent(outline, u), across: extent(outline, n) };
}

/**
 * OCR often returns a label and its value as separate lines when they are
 * spaced apart on one row ("Patient:      Jo Example"). Find the nearest line
 * after the label, along its reading direction, whose centre lies within the
 * label's row.
 */
function sameRowValue(lines: readonly OcrLine[], lineIndex: number): number | null {
  const label = frameOf(lines[lineIndex] as OcrLine);
  const height = label.across[1] - label.across[0];
  let best: { index: number; gap: number } | null = null;
  lines.forEach((candidate, index) => {
    if (index === lineIndex || candidate.words.length === 0) return;
    const outline = outlineOf(candidate);
    const [acrossMin, acrossMax] = extent(outline, label.n);
    const centre = (acrossMin + acrossMax) / 2;
    if (centre < label.across[0] || centre > label.across[1]) return;
    const gap = extent(outline, label.u)[0] - label.along[1];
    if (gap < -height / 2 || gap > SAME_ROW_MAX_GAP * height) return;
    if (!best || gap < best.gap) best = { index, gap };
  });
  const found = best as { index: number; gap: number } | null;
  if (!found || startsAnotherField(lines[found.index] as OcrLine)) return null;
  return found.index;
}

/**
 * The next line in OCR order continues a field only when it sits just below
 * the reference line in its reading frame; otherwise it belongs to a
 * different part of the page.
 */
function isJustBelow(reference: OcrLine, next: OcrLine): boolean {
  const frame = frameOf(reference);
  const height = frame.across[1] - frame.across[0];
  const top = extent(outlineOf(next), frame.n)[0];
  return top >= frame.across[0] + height / 2 && top <= frame.across[0] + height * 2.5;
}

function labelMatches(lines: readonly OcrLine[], lineIndex: number): SensitiveTextMatch[] {
  const line = lines[lineIndex];
  if (!line) return [];
  const text = lineText(line);
  const matches: SensitiveTextMatch[] = [];
  for (const label of FIELD_LABELS) {
    const found = label.pattern.exec(text);
    if (!found) continue;
    const valueStart = found.index + found[0].length;
    // Only words wholly inside the label are the label. OCR often joins a
    // label to its value ("DOB:17/12/1951"); such a word carries the value.
    const offsets = wordOffsets(line);
    const valueOnLine = wordsInSpan(line, valueStart, nextFieldStart(text, valueStart)).filter(
      (index) => (offsets[index] as { end: number }).end > valueStart,
    );
    let valueLine = lineIndex;
    if (valueOnLine.length > 0) {
      matches.push({ category: label.category, lineIndex, wordIndices: valueOnLine, mechanism: "field_label" });
    } else {
      const sameRow = sameRowValue(lines, lineIndex);
      if (sameRow !== null) {
        const value = lines[sameRow] as OcrLine;
        const words = wordsInSpan(value, 0, nextFieldStart(lineText(value), 0));
        if (words.length > 0) {
          matches.push({ category: label.category, lineIndex: sameRow, wordIndices: words, mechanism: "field_label" });
          valueLine = sameRow;
        }
      }
    }
    const hasValue = valueLine !== lineIndex || valueOnLine.length > 0;
    const continuation = hasValue ? label.continuationLines : Math.max(1, label.continuationLines);
    let previous = lines[valueLine] as OcrLine;
    for (let offset = 1; offset <= continuation; offset += 1) {
      const nextIndex = valueLine + offset;
      const next = lines[nextIndex];
      if (!next || next.words.length === 0 || nextIndex === lineIndex) break;
      if (startsAnotherField(next) || !isJustBelow(previous, next)) break;
      matches.push({
        category: label.category,
        lineIndex: nextIndex,
        wordIndices: next.words.map((_, index) => index),
        mechanism: "field_label",
      });
      previous = next;
    }
  }
  return matches;
}

/** Find sensitive spans in OCR output. Pure and deterministic. */
export function findSensitiveText(ocr: OcrResult): SensitiveTextMatch[] {
  const matches: SensitiveTextMatch[] = [];
  ocr.lines.forEach((line, lineIndex) => {
    matches.push(...valueMatches(line, lineIndex));
    matches.push(...labelMatches(ocr.lines, lineIndex));
  });
  return matches;
}

/** Convert matches to canonical-pixel regions (union of matched word boxes, unpadded). */
export function sensitiveTextRegions(ocr: OcrResult): Region[] {
  return findSensitiveText(ocr).map((match, index) => {
    const line = ocr.lines[match.lineIndex] as OcrLine;
    const words = match.wordIndices.map((wordIndex) => line.words[wordIndex] as OcrLine["words"][number]);
    return {
      id: `text-${index}`,
      kind: "sensitive",
      category: match.category,
      polygon: wordsOutline(words),
      bounds: unionBoxes(words.map((word) => word.bounds)),
      source: SENSITIVE_PATTERNS_VERSION,
    };
  });
}
