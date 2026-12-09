/**
 * Neutral starting statistics for an inquiry type with no observed outcomes.
 * Laplace smoothing supplies the prior; fabricated historical observations do not.
 * @returns {{total:number, verified:number, revised:number, disproven:number, meanEvidenceGain:number}}
 */
export function createEmptyInquiryYieldStats() {
  return { total: 0, verified: 0, revised: 0, disproven: 0, meanEvidenceGain: 0.5 };
}

/**
 * Calculate a smoothed selection score from observed inquiry outcomes.
 * Unknown/empty history is neutral (0.5 verification probability), not a fake success history.
 * @param {{total?:number, verified?:number, revised?:number}|null} stats
 * @returns {{verificationRate:number, revisionRate:number, compositeYieldScore:number}}
 */
export function calculateInquiryYieldMetrics(stats = null) {
  const count = (value, max = Number.MAX_SAFE_INTEGER) => {
    if (!Number.isFinite(value)) return 0;
    return Math.max(0, Math.min(max, Math.floor(value)));
  };

  const total = count(stats?.total);
  const verified = count(stats?.verified, total);
  const revised = count(stats?.revised, Math.max(0, total - verified));
  const denominator = total + 2;
  const verificationRate = (verified + 1) / denominator;
  const revisionRate = revised / denominator;
  const compositeYieldScore = Number((verificationRate * 0.8 + revisionRate * 0.4).toFixed(3));

  return { verificationRate, revisionRate, compositeYieldScore };
}
