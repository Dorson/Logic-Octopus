const HORIZONS = Object.freeze([
  { id: "oneMonth", label: "1 month", days: 30 },
  { id: "oneYear", label: "1 year", days: 365 },
  { id: "tenYears", label: "10 years", days: 3650 },
]);

const MINUTES_PER_DAY = 24 * 60;
function finiteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

function mutationRates(group, observedWindowMs) {
  const positive = finiteNumber(group?.positiveDeltaSize) ? Math.max(0, group.positiveDeltaSize) : 0;
  const negative = finiteNumber(group?.negativeDeltaSize) ? Math.max(0, group.negativeDeltaSize) : 0;
  const net = finiteNumber(group?.netDeltaSize) ? group.netDeltaSize : positive - negative;
  const scale = 60_000 / observedWindowMs;
  return {
    netBytesPerMinute: net * scale,
    grossPositiveBytesPerMinute: positive * scale,
    grossNegativeBytesPerMinute: negative * scale,
  };
}

function buildScenario(currentBytes, rates, horizon, hardCeilingBytes) {
  const minutes = horizon.days * MINUTES_PER_DAY;
  const rawNetDeltaBytes = rates.netBytesPerMinute * minutes;
  const rawNoDeletionDeltaBytes = rates.grossPositiveBytesPerMinute * minutes;
  const ceiling = finiteNumber(hardCeilingBytes) ? Math.max(currentBytes, hardCeilingBytes) : Number.POSITIVE_INFINITY;
  const netProjectedBytes = clamp(currentBytes + rawNetDeltaBytes, 0, ceiling);
  const noDeletionProjectedBytes = clamp(currentBytes + rawNoDeletionDeltaBytes, 0, ceiling);
  const low = Math.min(netProjectedBytes, noDeletionProjectedBytes);
  const high = Math.max(netProjectedBytes, noDeletionProjectedBytes);

  return {
    horizonDays: horizon.days,
    observedNetScenario: {
      rawDeltaBytes: rawNetDeltaBytes,
      projectedSizeBytes: netProjectedBytes,
    },
    noDeletionScenario: {
      rawDeltaBytes: rawNoDeletionDeltaBytes,
      projectedSizeBytes: noDeletionProjectedBytes,
      assumption: "continues the observed gross-positive write rate while assuming no future deletions",
    },
    observedScenarioRange: {
      lowerProjectedSizeBytes: low,
      upperProjectedSizeBytes: high,
      spreadBytes: high - low,
      interpretation: "scenario spread only; not a statistical confidence interval",
    },
    hardCapacityCeilingBytes: finiteNumber(hardCeilingBytes) ? hardCeilingBytes : null,
  };
}

function sampleStatus(group, observedWindowMs) {
  if (!group || !Number.isFinite(group.succeeded) || group.succeeded <= 0) {
    return "NO_SUCCESSFUL_MUTATION_SAMPLE";
  }
  if (!finiteNumber(observedWindowMs) || observedWindowMs <= 0) {
    return "NO_OBSERVATION_WINDOW";
  }
  if (observedWindowMs < 60_000) return "VERY_SHORT_OBSERVATION_WINDOW";
  if (observedWindowMs < 300_000) return "LIMITED_ONE_TO_FIVE_MINUTE_SAMPLE";
  return "OBSERVED_RATE_SAMPLE";
}

/**
 * Linear scenario projections from the bounded, process-local VFS mutation ring.
 * The model intentionally does not infer a rate when there are no successful
 * mutations. Its no-deletion scenario is an observed-rate sensitivity bound,
 * while the global VFS cap supplies a separate hard capacity ceiling.
 */
export function projectVfsStorageGrowth(report) {
  const capacity = report?.capacity || {};
  const recent = report?.recentMutations || {};
  const observedWindowMs = finiteNumber(recent.observedWindowMs) ? recent.observedWindowMs : 0;
  const ringEntryCount = finiteNumber(recent.ringEntryCount) ? recent.ringEntryCount : 0;
  const ringCapacity = finiteNumber(recent.ringCapacity) ? recent.ringCapacity : 0;
  const sampledEventCount = finiteNumber(recent.sampledEventCount) ? recent.sampledEventCount : 0;
  const mutationGroups = Array.isArray(recent.byClass) ? recent.byClass : [];
  const mutationByClass = new Map(mutationGroups.map(group => [group.storageClass, group]));

  const totalBytes = finiteNumber(capacity.accountedSize) ? capacity.accountedSize : null;
  const maxBytes = finiteNumber(capacity.maxSize) ? capacity.maxSize : null;
  const capacityReconciled = capacity.metadataSizeMatchesTrackedSize === true;
  const remainingCapacityBytes = totalBytes !== null && maxBytes !== null && capacityReconciled
    ? Math.max(0, maxBytes - totalBytes)
    : null;
  const hardCapacityBoundAvailable = remainingCapacityBytes !== null;

  const totalMutations = mutationGroups.reduce((sum, group) => sum + (finiteNumber(group.eventCount) ? group.eventCount : 0), 0);
  const totalSuccessful = mutationGroups.reduce((sum, group) => sum + (finiteNumber(group.succeeded) ? group.succeeded : 0), 0);
  const aggregateGroup = {
    succeeded: totalSuccessful,
    positiveDeltaSize: mutationGroups.reduce((sum, group) => sum + (finiteNumber(group.positiveDeltaSize) ? group.positiveDeltaSize : 0), 0),
    negativeDeltaSize: mutationGroups.reduce((sum, group) => sum + (finiteNumber(group.negativeDeltaSize) ? group.negativeDeltaSize : 0), 0),
  };
  aggregateGroup.netDeltaSize = aggregateGroup.positiveDeltaSize - aggregateGroup.negativeDeltaSize;

  const aggregateStatus = sampleStatus(aggregateGroup, observedWindowMs);
  const hasAggregateObservation = aggregateGroup.succeeded > 0 && observedWindowMs > 0;
  const aggregateRates = hasAggregateObservation
    ? mutationRates(aggregateGroup, observedWindowMs)
    : null;

  const totalPositiveDeltaBytes = aggregateGroup.positiveDeltaSize;
  const singleEventCandidates = mutationGroups
    .filter(group =>
      group.eventCount === 1 &&
      group.succeeded === 1 &&
      finiteNumber(group.positiveDeltaSize) &&
      group.positiveDeltaSize > 0
    )
    .sort((a, b) => b.positiveDeltaSize - a.positiveDeltaSize);
  const dominantSingleEventGroup = singleEventCandidates[0] || null;
  const dominantSingleEventShare = dominantSingleEventGroup && totalPositiveDeltaBytes > 0
    ? dominantSingleEventGroup.positiveDeltaSize / totalPositiveDeltaBytes
    : 0;
  const ringSaturated = recent.ringSaturated === true || (ringCapacity > 0 && ringEntryCount >= ringCapacity);
  const ringMayBeTruncated = typeof recent.ringMayBeTruncated === "boolean"
    ? recent.ringMayBeTruncated
    : ringSaturated && sampledEventCount >= ringCapacity;
  const sampleQualityWarnings = [];
  if (observedWindowMs < 300_000) sampleQualityWarnings.push("OBSERVATION_SHORTER_THAN_FIVE_MINUTES");
  if (ringMayBeTruncated) sampleQualityWarnings.push("MUTATION_RING_FULL_OR_TRUNCATED");
  if (dominantSingleEventShare >= 0.5) sampleQualityWarnings.push("ONE_EVENT_CLASS_DOMINATES_POSITIVE_BYTES");
  const sampleQuality = {
    ringMayBeTruncated,
    positiveDeltaBytes: totalPositiveDeltaBytes,
    dominantSingleEventClass: dominantSingleEventGroup?.storageClass ?? null,
    dominantSingleEventBytes: dominantSingleEventGroup?.positiveDeltaSize ?? 0,
    dominantSingleEventPositiveByteShare: dominantSingleEventShare,
    warnings: sampleQualityWarnings,
  };
  const aggregate = {
    status: aggregateStatus,
    currentBytes: totalBytes,
    mutationEventCount: totalMutations,
    successfulMutationCount: totalSuccessful,
    rates: aggregateRates,
    sampleQuality,
    hardCapacityCeilingBytes: hardCapacityBoundAvailable ? maxBytes : null,
    projections: aggregateRates && totalBytes !== null
      ? Object.fromEntries(HORIZONS.map(horizon => [
          horizon.id,
          buildScenario(totalBytes, aggregateRates, horizon, hardCapacityBoundAvailable ? maxBytes : null),
        ]))
      : null,
  };

  const classes = (Array.isArray(report?.classes) ? report.classes : []).map(group => {
    const mutationGroup = mutationByClass.get(group.storageClass);
    const status = sampleStatus(mutationGroup, observedWindowMs);
    const currentBytes = finiteNumber(group.accountedSize) ? Math.max(0, group.accountedSize) : 0;
    const rates = status === "NO_SUCCESSFUL_MUTATION_SAMPLE" || status === "NO_OBSERVATION_WINDOW"
      ? null
      : mutationRates(mutationGroup, observedWindowMs);
    const classHardCeilingBytes = hardCapacityBoundAvailable
      ? currentBytes + remainingCapacityBytes
      : null;

    return {
      storageClass: group.storageClass,
      currentBytes,
      mutationEventCount: finiteNumber(mutationGroup?.eventCount) ? mutationGroup.eventCount : 0,
      successfulMutationCount: finiteNumber(mutationGroup?.succeeded) ? mutationGroup.succeeded : 0,
      status,
      rates,
      singleEventOnlySample: mutationGroup?.eventCount === 1 && mutationGroup?.succeeded === 1,
      hardCapacityCeilingBytes: classHardCeilingBytes,
      hardCapacityCeilingAssumption: classHardCeilingBytes === null
        ? "unavailable because VFS tracked size and per-file metadata are not reconciled"
        : "assumes this class could consume all currently unused global VFS capacity while other classes remain unchanged; do not sum class ceilings",
      projections: rates
        ? Object.fromEntries(HORIZONS.map(horizon => [
            horizon.id,
            buildScenario(currentBytes, rates, horizon, classHardCeilingBytes),
          ]))
        : null,
    };
  });

  return {
    model: "linear-vfs-mutation-rate-scenarios",
    source: "read-only VFS diagnostic report; process-local bounded mutation ring",
    units: "VFS accounting units (string length for text; byteLength for binary), not browser quota bytes",
    observation: {
      observedWindowMs,
      sampledEventCount,
      ringEntryCount,
      ringCapacity,
      ringSaturated,
      ringMayBeTruncated,
      sampleWindowLabel: observedWindowMs >= 300_000
        ? "at least five minutes"
        : observedWindowMs >= 60_000
          ? "one to five minutes"
          : observedWindowMs > 0
            ? "less than one minute"
            : "no mutation observation",
    },
    capacity: {
      currentBytes: totalBytes,
      maxBytes,
      remainingCapacityBytes,
      hardBoundAvailable: hardCapacityBoundAvailable,
      metadataSizeMatchesTrackedSize: capacity.metadataSizeMatchesTrackedSize === true,
    },
    horizons: HORIZONS,
    aggregate,
    classes,
    interpretation: {
      observedNet: "successful positive writes minus successful deletion/shrink deltas in the sampled window",
      noDeletion: "successful positive deltas extrapolated while assuming no future deletions; this is a sensitivity scenario, not a guaranteed maximum rate",
      uncertainty: "the range between observed-net and no-deletion scenarios is a scenario spread, not a statistical confidence interval",
      hardBound: "the VFS global maxSize is the hard aggregate ceiling when tracked and metadata size reconcile; per-class ceilings assume all remaining capacity could belong to that class",
      noSample: "classes with no successful mutation in the sample are marked NO_SUCCESSFUL_MUTATION_SAMPLE rather than assigned a misleading zero-growth forecast",
      limitations: "linear extrapolation assumes the sampled rate persists; short windows, a full telemetry ring, workload changes and the global cap limit its predictive value",
      singleEventBurst: "when one storage class has exactly one successful mutation and contributes at least half of positive sample bytes, treat aggregate growth projections as dominated by a one-off event rather than a steady-state rate",
    },
  };
}

export { HORIZONS as VFS_GROWTH_HORIZONS };
