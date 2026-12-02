import type { Region } from "../contracts.js";
import { polygonCoverage } from "../geometry.js";
import type { MaskPlan } from "../sanitize/mask-plan.js";

/** Conservative policy: relevance never removes a sensitive mask. */
export const QUERY_POLICY_VERSION = "field-conflict@1";

export type EvidenceConflict = {
  readonly relevantRegionId: string;
  readonly maskedFraction: number;
};

export type QueryPolicyResult = {
  readonly version: typeof QUERY_POLICY_VERSION;
  readonly state: "review_required" | "masked_preview";
  readonly conflicts: readonly EvidenceConflict[];
};

/** Any overlap may obscure answer evidence, so it requires local review. */
export function resolveQueryPolicy(relevant: readonly Region[], plan: MaskPlan): QueryPolicyResult {
  const conflicts = relevant
    .filter((region) => region.kind === "relevant")
    .map((region) => ({ relevantRegionId: region.id, maskedFraction: polygonCoverage(region.polygon, plan.shapes) }))
    .filter((conflict) => conflict.maskedFraction > 0);
  return {
    version: QUERY_POLICY_VERSION,
    state: conflicts.length > 0 ? "review_required" : "masked_preview",
    conflicts,
  };
}
