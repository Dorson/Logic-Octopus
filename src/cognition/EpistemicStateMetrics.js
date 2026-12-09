/**
 * Derive the current scalar epistemic state from measured uncertainty signals.
 *
 * Lifetime counters (for example, cumulative verified inquiries) are deliberately
 * excluded: historical activity is not a measurement of current uncertainty.
 * @param {object} input
 * @param {number} [input.coherence]
 * @param {number} [input.stress]
 * @param {number[]} [input.activeEntropies]
 * @param {number} [input.previousEntropy]
 * @returns {{structuralDisorder:number, variationalTerm:number, targetEntropy:number, entropy:number}}
 */
export function calculateEpistemicStateMetrics({
  coherence = 0.5,
  stress = 0,
  activeEntropies = [],
  previousEntropy = 0.5
} = {}) {
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const finiteOr = (value, fallback) => Number.isFinite(value) ? value : fallback;

  const effectiveCoherence = clamp(finiteOr(coherence, 0.5), 0.25, 1.0);
  const normalizedStress = clamp(finiteOr(stress, 0), 0, 1);
  const structuralDisorder = clamp(
    (1.0 - effectiveCoherence) * 0.5 + normalizedStress * 0.25,
    0.05,
    0.85
  );

  const measuredEntropies = Array.isArray(activeEntropies)
    ? activeEntropies.filter(Number.isFinite).map((value) => clamp(value, 0, 1))
    : [];
  const variationalTerm = measuredEntropies.length > 0
    ? measuredEntropies.reduce((sum, value) => sum + value, 0) / measuredEntropies.length
    : structuralDisorder;

  const targetEntropy = clamp(
    0.55 * variationalTerm + 0.45 * structuralDisorder,
    0.04,
    0.95
  );
  const priorEntropy = clamp(finiteOr(previousEntropy, 0.5), 0.02, 1.0);
  const entropy = Number(clamp(0.75 * priorEntropy + 0.25 * targetEntropy, 0.02, 1.0).toFixed(4));

  return { structuralDisorder, variationalTerm, targetEntropy, entropy };
}
