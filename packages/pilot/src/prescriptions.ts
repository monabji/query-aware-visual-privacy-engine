import type { PanelSpec, QuestionSpec, SceneSpec, TextElementSpec } from "./types.js";

/**
 * Seeded synthetic doctor's prescriptions.
 *
 * Each scene is one full prescription page: clinic header, prescriber, a
 * patient block with private fields, an Rx list with doses and directions,
 * and a signature. Half the pages use a handwriting font for the values the
 * doctor would write, and some pages are slightly tilted, as in a photo.
 *
 * Every value is fabricated. Patient phones use the UK Ofcom drama range
 * (07700 900xxx), clinic phones the Manchester drama range (0161 496 0xxx),
 * and names, streets and identifiers are random combinations that do not
 * describe anyone. Drug names are common generics with typical strengths;
 * the directions are illustrative and are not medical advice.
 */

export const PRESCRIPTIONS_VERSION = "prescriptions@1";
export const PRESCRIPTIONS_DEFAULT_SEED = 20261204;
export const PRESCRIPTIONS_DEFAULT_COUNT = 60;

/** Handwriting-style stack available in desktop Chromium on Windows, with fallbacks. */
export const HANDWRITING_FONT_FAMILY = "'Segoe Print', 'Ink Free', 'Bradley Hand', 'Comic Sans MS', cursive";

const FIRST = ["Arjun", "Sofia", "Daniel", "Meera", "Oliver", "Leila", "Samuel", "Anika", "Hugo", "Zara", "Ethan", "Nadia", "Rohan", "Clara", "Tariq", "Isla"] as const;
const LAST = ["Kapoor", "Bennett", "Osei", "Fischer", "Iyer", "Lowell", "Ahmadi", "Sterling", "Nakamura", "Quinn", "Varga", "Delacroix", "Mbeki", "Hartley"] as const;
const STREETS = ["Elm Grove", "Canal Street", "Beacon Hill Road", "Primrose Avenue", "Foundry Lane", "Juniper Court", "Abbey Walk"] as const;
const TOWNS = ["Larkfield", "Southmoor", "Glenbury", "Riverton", "Ashby Cross"] as const;
const CLINICS = ["Riverside Family Clinic", "Greenway Medical Centre", "St Aldric Health Practice", "Oakbridge Surgery", "Meadowbank Medical Group"] as const;
const DOCTORS = ["Dr H. Ramesh", "Dr E. Callaghan", "Dr S. Adeyemi", "Dr L. Moretti", "Dr K. Sorensen", "Dr P. Banerjee"] as const;

const DRUGS = [
  { name: "Amoxicillin", strength: "500 mg", form: "capsules", sig: "1 capsule three times a day for 7 days" },
  { name: "Paracetamol", strength: "500 mg", form: "tablets", sig: "2 tablets every 6 hours when needed" },
  { name: "Ibuprofen", strength: "400 mg", form: "tablets", sig: "1 tablet twice a day after food" },
  { name: "Metformin", strength: "850 mg", form: "tablets", sig: "1 tablet with breakfast and dinner" },
  { name: "Amlodipine", strength: "5 mg", form: "tablets", sig: "1 tablet once a day in the morning" },
  { name: "Omeprazole", strength: "20 mg", form: "capsules", sig: "1 capsule before breakfast for 28 days" },
  { name: "Cetirizine", strength: "10 mg", form: "tablets", sig: "1 tablet at night for 14 days" },
  { name: "Atorvastatin", strength: "20 mg", form: "tablets", sig: "1 tablet at night" },
  { name: "Azithromycin", strength: "250 mg", form: "tablets", sig: "1 tablet daily for 5 days" },
  { name: "Salbutamol", strength: "100 mcg", form: "inhaler", sig: "2 puffs when needed, up to 4 times a day" },
] as const;

type Random = () => number;

/** mulberry32, as in the stress set: deterministic per seed. */
function rng(seed: number): Random {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T>(random: Random, items: readonly T[]): T => items[Math.floor(random() * items.length)] as T;
const digits = (random: Random, count: number): string => Array.from({ length: count }, () => Math.floor(random() * 10)).join("");
const letter = (random: Random): string => "ABCDEFGHJKLMNPRSTUVWXYZ"[Math.floor(random() * 23)] as string;
const two = (n: number): string => String(n).padStart(2, "0");

export type PrescriptionOptions = { readonly seed?: number; readonly count?: number };

function prescription(random: Random, index: number): SceneSpec {
  const handwritten = index % 2 === 1;
  const hand = handwritten ? HANDWRITING_FONT_FAMILY : undefined;
  const ink = handwritten ? "#1d2f6f" : "#1b1b1b";
  const W = 900;
  const H = 1180;
  const left = 70;

  const first = pick(random, FIRST);
  const last = pick(random, LAST);
  const dob = `${two(1 + Math.floor(random() * 28))}/${two(1 + Math.floor(random() * 12))}/${1938 + Math.floor(random() * 70)}`;
  const age = 2026 - Number(dob.slice(6));
  const sex = random() < 0.5 ? "F" : "M";
  const postcode = `${letter(random)}${letter(random)}${1 + Math.floor(random() * 9)} ${digits(random, 1)}${letter(random)}${letter(random)}`;
  const street = `${2 + Math.floor(random() * 160)} ${pick(random, STREETS)}`;
  const town = `${pick(random, TOWNS)} ${postcode}`;
  const phone = `07700 900${digits(random, 3)}`;
  const mrn = `${letter(random)}${digits(random, 7)}`;
  const issued = `${two(1 + Math.floor(random() * 28))}/${two(9 + Math.floor(random() * 3))}/2026`;
  const clinic = pick(random, CLINICS);
  const doctor = pick(random, DOCTORS);

  // Two to four distinct drugs.
  const pool = [...DRUGS];
  const drugs = Array.from({ length: 2 + Math.floor(random() * 3) }, () => pool.splice(Math.floor(random() * pool.length), 1)[0] as (typeof DRUGS)[number]);

  const value = (spec: Omit<TextElementSpec, "fontFamily" | "color">): TextElementSpec => ({ ...spec, ...(hand ? { fontFamily: hand } : {}), color: ink });
  const elements: TextElementSpec[] = [
    { id: "clinic", text: clinic, x: left, y: 90, fontSize: 32, fontWeight: "bold", role: "benign" },
    { id: "clinic-address", text: `${10 + Math.floor(random() * 80)} High Street, ${pick(random, TOWNS)}`, x: left, y: 128, fontSize: 18, color: "#444444", role: "benign" },
    { id: "clinic-phone", prefix: { text: "Tel:", role: "benign" }, text: `0161 496 0${digits(random, 3)}`, x: left, y: 156, fontSize: 18, color: "#444444", role: "benign" },
    { id: "prescriber", text: `${doctor}, MBBS  ·  Reg. No. ${digits(random, 5)}`, x: left, y: 196, fontSize: 18, color: "#444444", role: "benign" },
    { id: "issued", prefix: { text: "Date:", role: "benign" }, text: issued, x: 640, y: 196, fontSize: 18, role: "benign" },
    value({ id: "patient", prefix: { text: "Patient:", role: "benign" }, text: `${first} ${last}`, x: left, y: 270, fontSize: 24, role: "sensitive", category: "person_name" }),
    value({ id: "dob", prefix: { text: "DOB:", role: "benign" }, text: dob, x: left, y: 312, fontSize: 22, role: "sensitive", category: "date_of_birth" }),
    { id: "age", text: `Age/Sex: ${age} / ${sex}`, x: 520, y: 312, fontSize: 20, role: "benign" },
    value({ id: "address", prefix: { text: "Address:", role: "benign" }, text: street, x: left, y: 354, fontSize: 22, role: "sensitive", category: "postal_address" }),
    value({ id: "address-2", text: town, x: left + 112, y: 388, fontSize: 22, role: "sensitive", category: "postal_address" }),
    value({ id: "phone", prefix: { text: "Phone:", role: "benign" }, text: phone, x: left, y: 430, fontSize: 22, role: "sensitive", category: "phone_number" }),
    value({ id: "mrn", prefix: { text: "Patient ID:", role: "benign" }, text: mrn, x: 480, y: 430, fontSize: 22, role: "sensitive", category: "identifier_number" }),
    { id: "rx", text: "Rx", x: left, y: 530, fontSize: 48, fontWeight: "bold", role: "benign" },
  ];
  drugs.forEach((drug, i) => {
    const y = 600 + i * 110;
    elements.push(value({ id: `drug-${i + 1}`, prefix: { text: `${i + 1}. ${drug.name}`, role: "evidence" }, text: drug.strength, x: left + 20, y, fontSize: 26, role: "evidence" }));
    elements.push(value({ id: `drug-${i + 1}-form`, text: drug.form, x: left + 420, y, fontSize: 22, role: "benign" }));
    elements.push(value({ id: `sig-${i + 1}`, text: drug.sig, x: left + 50, y: y + 40, fontSize: 21, role: "evidence" }));
  });
  elements.push(value({ id: "signature", text: doctor.replace("Dr ", ""), x: 560, y: 1080, fontSize: 30, role: "benign" }));
  elements.push({ id: "signature-label", text: "Signature", x: 600, y: 1112, fontSize: 16, color: "#666666", role: "benign" });

  const rotationDeg = index % 5 === 4 ? (random() < 0.5 ? -3 : 3) : 0;
  const page: PanelSpec = { x: 0, y: 0, width: W, height: H, fill: handwritten ? "#fbf8f1" : "#ffffff", rotationDeg, elements };
  const rule: PanelSpec = { x: left, y: 220, width: W - 2 * left, height: 2, fill: "#9aa5b1", rotationDeg, elements: [] };
  const first1 = drugs[0] as (typeof DRUGS)[number];

  const questions: QuestionSpec[] = [
    { id: "q-dose", question: `What is the dose of ${first1.name}?`, expectedTarget: "strength", expectedAnswer: first1.strength, requiredEvidence: ["drug-1"], expectedConflicts: [] },
    { id: "q-directions", question: `How should I take the ${first1.name}?`, expectedTarget: null, expectedAnswer: first1.sig, requiredEvidence: ["sig-1"], expectedConflicts: [] },
    { id: "q-patient", question: "Who is this prescription for?", expectedTarget: null, expectedAnswer: `${first} ${last}`, requiredEvidence: ["patient"], expectedConflicts: ["patient"] },
  ];

  return {
    id: `prescription-${String(index + 1).padStart(3, "0")}`,
    description: `${handwritten ? "Handwritten" : "Printed"} prescription with ${drugs.length} items${rotationDeg ? `, tilted ${rotationDeg}°` : ""}`,
    width: rotationDeg ? W + 120 : W,
    height: rotationDeg ? H + 80 : H,
    background: rotationDeg ? "#c9cfd6" : "#ffffff",
    // The divider would rotate about its own centre, so tilted pages omit it.
    panels: rotationDeg ? [{ ...page, x: 60, y: 40 }].map((p) => ({ ...p, elements: p.elements.map((e) => ({ ...e, x: e.x + 60, y: e.y + 40 })) })) : [page, rule],
    questions,
    tags: ["prescription", handwritten ? "handwritten" : "printed", ...(rotationDeg ? ["rotation"] : [])],
  };
}

/** Generate fabricated prescription scenes; the same seed and count give the same scenes. */
export function generatePrescriptions(options: PrescriptionOptions = {}): SceneSpec[] {
  const random = rng(options.seed ?? PRESCRIPTIONS_DEFAULT_SEED);
  return Array.from({ length: options.count ?? PRESCRIPTIONS_DEFAULT_COUNT }, (_, index) => prescription(random, index));
}
