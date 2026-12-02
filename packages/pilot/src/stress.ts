import type { SensitiveCategory } from "@qavpe/core";
import type { ElementRole, PanelSpec, QuestionSpec, SceneSpec, TextElementSpec } from "./types.js";

/**
 * Seeded stress set for component benchmarking.
 *
 * Each scene is one label card carrying every supported private text field
 * next to benign and answer-bearing lines. Scenes differ from a base
 * condition along exactly one axis at a time (rotation, text size, contrast,
 * blur, JPEG quality), so a drop in recall can be attributed to that axis.
 *
 * All personal values are fabricated: phone numbers use the UK Ofcom drama
 * range (07700 900xxx), email addresses use example.com (RFC 2606), and names,
 * streets and postcodes are random combinations that do not describe anyone.
 * The set measures relative component behaviour on clean rendered text. It is
 * not representative of real photographs and does not by itself support a
 * product accuracy claim.
 */

export const STRESS_SET_VERSION = "stress-set@1";
export const STRESS_DEFAULT_SEED = 20261203;

export type Contrast = "high" | "medium" | "low";

export type StressFactors = {
  readonly rotationDeg: number;
  readonly fontSize: number;
  readonly contrast: Contrast;
  /** Gaussian blur radius in pixels, applied after rendering. */
  readonly blurPx: number;
  /** JPEG re-encode quality in (0, 1], applied after blur; null keeps lossless pixels. */
  readonly jpegQuality: number | null;
};

export type StressAxis = keyof StressFactors;

export type StressScene = SceneSpec & {
  readonly factors: StressFactors;
  /** The axis that differs from the base condition, or "base". */
  readonly axis: StressAxis | "base";
  readonly variant: number;
};

export const STRESS_BASE: StressFactors = {
  rotationDeg: 0,
  fontSize: 18,
  contrast: "high",
  blurPx: 0,
  jpegQuality: null,
};

/** One-factor-at-a-time sweep levels; each level differs from STRESS_BASE on one axis only. */
export const STRESS_SWEEPS: { readonly [A in StressAxis]: readonly StressFactors[A][] } = {
  rotationDeg: [3, 8, 15, 30, 60, 90],
  fontSize: [9, 11, 14, 24, 32],
  contrast: ["medium", "low"],
  blurPx: [0.8, 1.6],
  jpegQuality: [0.6, 0.3],
};

const PALETTE: Record<Contrast, { readonly ink: string; readonly card: string }> = {
  high: { ink: "#161616", card: "#ffffff" },
  medium: { ink: "#4a4a4a", card: "#ece8df" },
  low: { ink: "#7c7c7c", card: "#d6d3cc" },
};

const BACKDROP = "#9aa7b0";

const FIRST_NAMES = ["Jordan", "Priya", "Marcus", "Elena", "Tomasz", "Aisha", "Connor", "Mei", "Ravi", "Freya", "Kofi", "Ingrid"] as const;
const LAST_NAMES = ["Ellison", "Raman", "Okafor", "Lindqvist", "Novak", "Haddad", "Brennan", "Tanaka", "Moreau", "Castillo", "Mensah", "Whitlock"] as const;
const STREETS = ["Mill Lane", "Station Road", "Willow Crescent", "Harbour View", "Orchard Close", "Kingfisher Way"] as const;
const TOWNS = ["Eastbrook", "Westmere", "Ashcombe", "Northholt Vale", "Brindley"] as const;

/** mulberry32: small, fast, well-distributed 32-bit PRNG; deterministic per seed. */
function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Random = () => number;
const pick = <T>(random: Random, items: readonly T[]): T => items[Math.floor(random() * items.length)] as T;
const digits = (random: Random, count: number): string => Array.from({ length: count }, () => Math.floor(random() * 10)).join("");
const letter = (random: Random): string => "ABCDEFGHJKLMNPRSTUVWXYZ"[Math.floor(random() * 23)] as string;

type FieldSpec = {
  readonly id: string;
  readonly text: string;
  readonly prefix?: string;
  readonly role: ElementRole;
  readonly category?: SensitiveCategory;
};

/** Fabricated field values for one variant. */
function fields(random: Random): FieldSpec[] {
  const first = pick(random, FIRST_NAMES);
  const last = pick(random, LAST_NAMES);
  const otherFirst = pick(random, FIRST_NAMES.filter((name) => name !== first));
  const otherLast = pick(random, LAST_NAMES.filter((name) => name !== last));
  const postcode = `${letter(random)}${letter(random)}${1 + Math.floor(random() * 9)} ${digits(random, 1)}${letter(random)}${letter(random)}`;
  const day = String(1 + Math.floor(random() * 28)).padStart(2, "0");
  const month = String(1 + Math.floor(random() * 12)).padStart(2, "0");
  const year = 1940 + Math.floor(random() * 65);
  const sensitive: FieldSpec[] = [
    { id: "name-labelled", prefix: "Patient:", text: `${first} ${last}`, role: "sensitive", category: "person_name" },
    { id: "name-plain", text: `${otherFirst} ${otherLast}`, role: "sensitive", category: "person_name" },
    { id: "address", text: `${2 + Math.floor(random() * 180)} ${pick(random, STREETS)}, ${pick(random, TOWNS)} ${postcode}`, role: "sensitive", category: "postal_address" },
    { id: "phone", prefix: "Tel:", text: `07700 900${digits(random, 3)}`, role: "sensitive", category: "phone_number" },
    { id: "email", text: `${first}.${last}@example.com`.toLowerCase(), role: "sensitive", category: "email_address" },
    { id: "identifier", prefix: "Member ID:", text: `${letter(random)}${letter(random)}${digits(random, 7)}`, role: "sensitive", category: "identifier_number" },
    { id: "dob", prefix: "DOB:", text: `${day}/${month}/${year}`, role: "sensitive", category: "date_of_birth" },
  ];
  // Fisher-Yates shuffle so no field always sits at the same position.
  for (let i = sensitive.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [sensitive[i], sensitive[j]] = [sensitive[j] as FieldSpec, sensitive[i] as FieldSpec];
  }
  const expiry = `EXP ${String(1 + Math.floor(random() * 12)).padStart(2, "0")}/${2027 + Math.floor(random() * 3)}`;
  const batch = `LOT ${letter(random)}${digits(random, 4)}${letter(random)}`;
  return [
    { id: "product", text: "PARAMOL 500 mg tablets", role: "benign" },
    ...sensitive,
    { id: "expiry", text: expiry, role: "evidence" },
    { id: "batch", text: batch, role: "evidence" },
    { id: "storage", text: "Store below 25 C in a dry place", role: "benign" },
  ];
}

function questionsFor(specs: readonly FieldSpec[]): QuestionSpec[] {
  const answer = (id: string, prefix: string) => (specs.find((f) => f.id === id)?.text ?? "").replace(prefix, "");
  return [
    { id: "q-expiry", question: "What expiry date is printed?", expectedTarget: "expiry_date", expectedAnswer: answer("expiry", "EXP "), requiredEvidence: ["expiry"], expectedConflicts: [] },
    { id: "q-batch", question: "What is the batch number?", expectedTarget: "batch_number", expectedAnswer: answer("batch", "LOT "), requiredEvidence: ["batch"], expectedConflicts: [] },
  ];
}

/** Conservative advance estimate for Arial-like fonts; only sizes the card. */
const CHAR_WIDTH_EM = 0.62;

function buildScene(id: string, factors: StressFactors, axis: StressAxis | "base", variant: number, random: Random): StressScene {
  const specs = fields(random);
  const { fontSize, rotationDeg, contrast } = factors;
  const { ink, card } = PALETTE[contrast];
  const pad = Math.round(fontSize * 1.5);
  const lineHeight = Math.round(fontSize * 1.9);
  const longest = Math.max(...specs.map((f) => (f.prefix ? f.prefix.length + 1 : 0) + f.text.length));
  const cardWidth = Math.ceil(longest * fontSize * CHAR_WIDTH_EM) + pad * 2;
  const cardHeight = specs.length * lineHeight + pad * 2;
  // Size the canvas to the card's diagonal so every rotation stays in frame.
  const diagonal = Math.ceil(Math.hypot(cardWidth, cardHeight));
  const margin = Math.max(24, Math.round(fontSize * 2));
  const size = diagonal + margin * 2;
  const x = Math.round((size - cardWidth) / 2);
  const y = Math.round((size - cardHeight) / 2);

  const elements: TextElementSpec[] = specs.map((field, index) => ({
    id: field.id,
    text: field.text,
    ...(field.prefix ? { prefix: { text: field.prefix, role: "benign" as const } } : {}),
    x: x + pad,
    y: y + pad + Math.round(fontSize * 1.2) + index * lineHeight,
    fontSize,
    color: ink,
    role: field.role,
    ...(field.category ? { category: field.category } : {}),
  }));
  const panel: PanelSpec = { x, y, width: cardWidth, height: cardHeight, fill: card, rotationDeg, elements };
  return {
    id,
    description: `Stress label card; ${axis === "base" ? "base condition" : `${axis} = ${String(factors[axis])}`}; variant ${variant}.`,
    width: size,
    height: size,
    background: BACKDROP,
    panels: [panel],
    questions: questionsFor(specs),
    tags: [`axis:${axis}`],
    factors,
    axis,
    variant,
  };
}

export type StressSetOptions = {
  readonly seed?: number;
  /** Independently sampled value sets per condition. */
  readonly variants?: number;
};

/** Generate the base condition plus every sweep level, `variants` scenes each. Deterministic per seed. */
export function generateStressSet(options: StressSetOptions = {}): StressScene[] {
  const seed = options.seed ?? STRESS_DEFAULT_SEED;
  const variants = options.variants ?? 4;
  if (!Number.isInteger(variants) || variants < 1) throw new RangeError("variants must be a positive integer");
  const random = rng(seed);
  const conditions: Array<{ axis: StressAxis | "base"; factors: StressFactors }> = [{ axis: "base", factors: STRESS_BASE }];
  for (const axis of Object.keys(STRESS_SWEEPS) as StressAxis[]) {
    for (const level of STRESS_SWEEPS[axis]) conditions.push({ axis, factors: { ...STRESS_BASE, [axis]: level } });
  }
  const scenes: StressScene[] = [];
  for (const { axis, factors } of conditions) {
    const level = axis === "base" ? "base" : `${axis}-${String(factors[axis])}`;
    for (let variant = 0; variant < variants; variant += 1) {
      scenes.push(buildScene(`stress-${level}-v${variant}`, factors, axis, variant, random));
    }
  }
  return scenes;
}
