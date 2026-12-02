import { describe, expect, it } from "vitest";
import { percentile, summarizeTimings, wilsonInterval } from "../src/measure/stats.js";

describe("percentile", () => {
  it("uses nearest rank", () => {
    const sample = [5, 1, 4, 2, 3];
    expect(percentile(sample, 50)).toBe(3);
    expect(percentile(sample, 95)).toBe(5);
    expect(percentile(sample, 0)).toBe(1);
  });

  it("rejects empty samples and out-of-range percentiles", () => {
    expect(() => percentile([], 50)).toThrow(RangeError);
    expect(() => percentile([1], 101)).toThrow(RangeError);
  });
});

describe("summarizeTimings", () => {
  it("summarizes a sample", () => {
    expect(summarizeTimings([10, 30, 20])).toEqual({ count: 3, minMs: 10, p50Ms: 20, p95Ms: 30, maxMs: 30 });
  });
});

describe("wilsonInterval", () => {
  it("matches published 95% Wilson bounds", () => {
    const half = wilsonInterval(5, 10);
    expect(half.rate).toBe(0.5);
    expect(half.low).toBeCloseTo(0.2366, 4);
    expect(half.high).toBeCloseTo(0.7634, 4);
  });

  it("stays inside [0, 1] at the extremes", () => {
    expect(wilsonInterval(0, 10).low).toBe(0);
    expect(wilsonInterval(0, 10).high).toBeCloseTo(0.2775, 4);
    expect(wilsonInterval(10, 10).low).toBeCloseTo(0.7225, 4);
    expect(wilsonInterval(10, 10).high).toBe(1);
  });

  it("reports no rate for zero trials and rejects invalid counts", () => {
    expect(wilsonInterval(0, 0)).toEqual({ successes: 0, trials: 0, rate: null, low: null, high: null });
    expect(() => wilsonInterval(3, 2)).toThrow(RangeError);
    expect(() => wilsonInterval(-1, 2)).toThrow(RangeError);
  });
});
