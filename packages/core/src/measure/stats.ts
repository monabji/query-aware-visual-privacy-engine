/** Summary statistics for content-free timing measurements. */

export type TimingSummary = {
  readonly count: number;
  readonly minMs: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly maxMs: number;
};

/** Nearest-rank percentile on a sorted copy; `p` in [0, 100]. */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) throw new RangeError("percentile of empty sample");
  if (p < 0 || p > 100) throw new RangeError("percentile must be within [0, 100]");
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[rank - 1] as number;
}

export function summarizeTimings(values: readonly number[]): TimingSummary {
  return {
    count: values.length,
    minMs: Math.min(...values),
    p50Ms: percentile(values, 50),
    p95Ms: percentile(values, 95),
    maxMs: Math.max(...values),
  };
}

export type ProportionInterval = {
  readonly successes: number;
  readonly trials: number;
  /** Observed proportion; null when there are no trials. */
  readonly rate: number | null;
  readonly low: number | null;
  readonly high: number | null;
};

/**
 * Wilson score interval for a binomial proportion (95% by default). Unlike
 * the normal approximation it stays inside [0, 1] and behaves at 0 or n
 * successes. Trials must be independent for the interval to be meaningful;
 * elements within one scene share conditions, so treat it as a lower bound
 * on uncertainty.
 */
export function wilsonInterval(successes: number, trials: number, z = 1.959963984540054): ProportionInterval {
  if (!Number.isInteger(successes) || !Number.isInteger(trials) || successes < 0 || trials < 0 || successes > trials) {
    throw new RangeError("successes and trials must be integers with 0 <= successes <= trials");
  }
  if (trials === 0) return { successes, trials, rate: null, low: null, high: null };
  const p = successes / trials;
  const z2 = z * z;
  const denominator = 1 + z2 / trials;
  const centre = (p + z2 / (2 * trials)) / denominator;
  const half = (z * Math.sqrt((p * (1 - p)) / trials + z2 / (4 * trials * trials))) / denominator;
  // The bounds are exactly 0 and 1 at the extremes; avoid rounding residue.
  const low = successes === 0 ? 0 : Math.max(0, centre - half);
  const high = successes === trials ? 1 : Math.min(1, centre + half);
  return { successes, trials, rate: p, low, high };
}
