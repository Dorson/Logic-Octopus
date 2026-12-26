import test from "node:test";
import assert from "node:assert/strict";
import { projectVfsStorageGrowth } from "./vfs_storage_growth_model.mjs";

function reportFixture() {
  return {
    capacity: {
      accountedSize: 1_000,
      metadataSizeTotal: 1_000,
      maxSize: 100_000_000,
      metadataSizeMatchesTrackedSize: true,
    },
    classes: [
      { storageClass: "durable_epistemic_artifact", fileCount: 2, accountedSize: 1_000 },
      { storageClass: "operational_audit", fileCount: 1, accountedSize: 200 },
    ],
    recentMutations: {
      observedWindowMs: 60_000,
      sampledEventCount: 5,
      ringEntryCount: 5,
      ringCapacity: 512,
      byClass: [
        {
          storageClass: "durable_epistemic_artifact",
          eventCount: 3,
          succeeded: 3,
          rejectedOrStale: 0,
          positiveDeltaSize: 120,
          negativeDeltaSize: 30,
          netDeltaSize: 90,
        },
        {
          storageClass: "operational_audit",
          eventCount: 2,
          succeeded: 0,
          rejectedOrStale: 2,
          positiveDeltaSize: 0,
          negativeDeltaSize: 0,
          netDeltaSize: 0,
        },
      ],
    },
  };
}

test("VFS growth model projects 1 month, 1 year and 10 years from explicit observed rates", () => {
  const projection = projectVfsStorageGrowth(reportFixture());
  const artifacts = projection.classes.find(group => group.storageClass === "durable_epistemic_artifact");

  assert.deepEqual(projection.horizons.map(horizon => horizon.days), [30, 365, 3650]);
  assert.equal(artifacts.status, "LIMITED_ONE_TO_FIVE_MINUTE_SAMPLE");
  assert.equal(artifacts.rates.netBytesPerMinute, 90);
  assert.equal(artifacts.rates.grossPositiveBytesPerMinute, 120);

  assert.equal(artifacts.projections.oneMonth.observedNetScenario.rawDeltaBytes, 3_888_000);
  assert.equal(artifacts.projections.oneMonth.noDeletionScenario.rawDeltaBytes, 5_184_000);
  assert.equal(artifacts.projections.oneYear.observedNetScenario.rawDeltaBytes, 47_304_000);
  assert.equal(artifacts.projections.oneYear.noDeletionScenario.rawDeltaBytes, 63_072_000);
  assert.equal(artifacts.projections.tenYears.observedNetScenario.projectedSizeBytes, 100_000_000);
  assert.equal(artifacts.projections.tenYears.noDeletionScenario.projectedSizeBytes, 100_000_000);

  assert.equal(artifacts.projections.oneMonth.observedScenarioRange.spreadBytes, 1_296_000);
  assert.match(artifacts.projections.oneMonth.observedScenarioRange.interpretation, /not a statistical confidence interval/);
  assert.equal(artifacts.hardCapacityCeilingBytes, 100_000_000);
  assert.equal(projection.aggregate.projections.tenYears.observedNetScenario.projectedSizeBytes, 100_000_000);
});

test("VFS growth model never invents a zero-rate forecast for classes without successful mutations", () => {
  const projection = projectVfsStorageGrowth(reportFixture());
  const audit = projection.classes.find(group => group.storageClass === "operational_audit");

  assert.equal(audit.status, "NO_SUCCESSFUL_MUTATION_SAMPLE");
  assert.equal(audit.rates, null);
  assert.equal(audit.projections, null);
});

test("VFS growth model marks short samples as low observation quality and respects hard capacity", () => {
  const fixture = reportFixture();
  fixture.recentMutations.observedWindowMs = 5_000;
  const projection = projectVfsStorageGrowth(fixture);
  const artifacts = projection.classes.find(group => group.storageClass === "durable_epistemic_artifact");

  assert.equal(artifacts.status, "VERY_SHORT_OBSERVATION_WINDOW");
  assert.equal(projection.observation.sampleWindowLabel, "less than one minute");
  assert.ok(artifacts.projections.tenYears.noDeletionScenario.projectedSizeBytes <= artifacts.hardCapacityCeilingBytes);
});

test("VFS growth model with no successful mutation evidence reports no projection", () => {
  const fixture = reportFixture();
  fixture.recentMutations.observedWindowMs = 0;
  fixture.recentMutations.byClass = [];
  const projection = projectVfsStorageGrowth(fixture);

  assert.equal(projection.aggregate.status, "NO_SUCCESSFUL_MUTATION_SAMPLE");
  assert.equal(projection.aggregate.projections, null);
  assert.equal(projection.classes.every(group => group.projections === null), true);
  assert.equal(projection.capacity.hardBoundAvailable, true);
});

test("VFS growth model with unreconciled metadata does not claim a hard capacity bound", () => {
  const fixture = reportFixture();
  fixture.capacity.metadataSizeMatchesTrackedSize = false;
  const projection = projectVfsStorageGrowth(fixture);
  const artifacts = projection.classes.find(group => group.storageClass === "durable_epistemic_artifact");

  assert.equal(projection.capacity.hardBoundAvailable, false);
  assert.equal(artifacts.hardCapacityCeilingBytes, null);
  assert.equal(artifacts.projections.tenYears.hardCapacityCeilingBytes, null);
});


test("VFS growth model flags a one-event class that dominates the observed positive bytes", () => {
  const fixture = reportFixture();
  fixture.classes.push({
    storageClass: "derived_index",
    fileCount: 1,
    accountedSize: 402_348,
  });
  fixture.recentMutations.byClass.push({
    storageClass: "derived_index",
    eventCount: 1,
    succeeded: 1,
    positiveDeltaSize: 402_348,
    negativeDeltaSize: 0,
    netDeltaSize: 402_348,
  });
  fixture.recentMutations.sampledEventCount += 1;
  fixture.recentMutations.ringEntryCount += 1;

  const projection = projectVfsStorageGrowth(fixture);
  const derivedIndex = projection.classes.find(group => group.storageClass === "derived_index");

  assert.equal(derivedIndex.singleEventOnlySample, true);
  assert.equal(projection.aggregate.sampleQuality.dominantSingleEventClass, "derived_index");
  assert.ok(projection.aggregate.sampleQuality.dominantSingleEventPositiveByteShare > 0.5);
  assert.ok(projection.aggregate.sampleQuality.warnings.includes("ONE_EVENT_CLASS_DOMINATES_POSITIVE_BYTES"));
});

test("VFS growth model warns when the requested window fills the bounded mutation ring", () => {
  const fixture = reportFixture();
  fixture.recentMutations.ringEntryCount = 512;
  fixture.recentMutations.sampledEventCount = 512;

  const projection = projectVfsStorageGrowth(fixture);

  assert.equal(projection.observation.ringSaturated, true);
  assert.equal(projection.observation.ringMayBeTruncated, true);
  assert.equal(projection.aggregate.sampleQuality.ringMayBeTruncated, true);
  assert.ok(projection.aggregate.sampleQuality.warnings.includes("MUTATION_RING_FULL_OR_TRUNCATED"));
});

test("VFS growth model permits a complete short window when older entries have saturated the overall ring", () => {
  const fixture = reportFixture();
  fixture.recentMutations.ringEntryCount = 512;
  fixture.recentMutations.sampledEventCount = 16;

  const projection = projectVfsStorageGrowth(fixture);

  assert.equal(projection.observation.ringSaturated, true);
  assert.equal(projection.observation.ringMayBeTruncated, false);
  assert.equal(projection.aggregate.sampleQuality.ringMayBeTruncated, false);
  assert.equal(
    projection.aggregate.sampleQuality.warnings.includes("MUTATION_RING_FULL_OR_TRUNCATED"),
    false,
  );
});
