/**
 * Shared lifecycle acceptance rule for matched baseline/candidate browser audits.
 *
 * The exact main baseline predates the provenance-attributed affective novelty
 * API. It is valid only when the legacy graph/context refresh path was observed.
 * A candidate must demonstrate the new trusted-input recorder and actual
 * production getter reads. A generic metric evaluation alone is insufficient.
 */
export function hasAffectiveNoveltyLifecycleEvidence(summary = {}) {
  if (!summary || typeof summary !== "object") return false;
  if (summary.affectiveNoveltyBaselineCompatibilityMode === true) {
    return Number.isFinite(summary.metricRefreshCount) &&
      summary.metricRefreshCount > 0 &&
      Number.isFinite(summary.graphNoveltyRefreshCount) &&
      Number.isFinite(summary.contextNoveltyRefreshCount) &&
      summary.graphNoveltyRefreshCount + summary.contextNoveltyRefreshCount > 0;
  }
  return summary.affectiveNoveltyRecorderAvailable === true &&
    Number.isFinite(summary.metricRefreshCount) &&
    summary.metricRefreshCount > 0 &&
    Number.isFinite(summary.affectiveNoveltyReadCount) &&
    summary.affectiveNoveltyReadCount > 0 &&
    Number.isFinite(summary.recordedAffectiveNoveltyInputCount) &&
    summary.recordedAffectiveNoveltyInputCount > 0;
}
