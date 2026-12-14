#!/usr/bin/env node
import assert from "node:assert/strict";
import { LSHIndex, HierarchicalLSHIndex } from "../src/core/structs.js";

function makeSdr(fillWord) {
  const b = new Uint32Array(8);
  b.fill(fillWord >>> 0);
  return {
    b,
    popcount() {
      let count = 0;
      for (let i = 0; i < b.length; i++) {
        let value = b[i] >>> 0;
        value -= (value >>> 1) & 0x55555555;
        value = (value & 0x33333333) + ((value >>> 2) & 0x33333333);
        count += (((value + (value >>> 4)) & 0x0F0F0F0F) * 0x01010101) >>> 24;
      }
      return count;
    },
  };
}

const ORIGINAL = makeSdr(0xffffffff);
const REPLACEMENT = makeSdr(0);
const ALT = makeSdr(0);

function idsFor(index, sdr) {
  return new Set(index.query(sdr, 100));
}

function assertLocationIntegrity(tables, locs, bands, label) {
  const seen = new Map();
  for (let b = 0; b < bands; b++) {
    for (const [hash, bucket] of tables[b]) {
      for (let i = 0; i < bucket.length; i++) {
        const item = bucket[i];
        const id = item && item.id !== undefined ? item.id : item;
        const key = b + "::" + String(id);
        assert.equal(seen.has(key), false, label + ": duplicate id in one index: " + key);
        seen.set(key, true);
        const loc = locs.get(id);
        assert.ok(loc, label + ": missing location record for " + key);
        assert.equal(loc[b * 2], hash, label + ": location hash mismatch for " + key + " band " + b);
        assert.equal(loc[b * 2 + 1], i, label + ": location offset mismatch for " + key + " band " + b);
      }
    }
  }

  for (const [id, loc] of locs) {
    for (let b = 0; b < bands; b++) {
      const hash = loc[b * 2];
      const index = loc[b * 2 + 1];
      assert.notEqual(hash, -1, label + ": incomplete location record for " + id + " band " + b);
      assert.ok(index >= 0, label + ": negative location offset for " + id + " band " + b);
      const item = tables[b].get(hash)?.[index];
      const itemId = item && item.id !== undefined ? item.id : item;
      assert.equal(itemId, id, label + ": location points to a different id for " + id + " band " + b);
    }
  }
}

function assertIndexIntegrity(index, label) {
  assertLocationIntegrity(index.tables, index._locs, index.bands, label + " active");
  if (index.shadowTables) {
    assertLocationIntegrity(
      index.shadowTables,
      index._shadowLocs,
      index.shadowBands,
      label + " shadow"
    );
  }
}

// 1. Update and delete after a rebuild scan has already inserted shadow entries.
// The active index changes as production updateNodeSDR/removeNode do; the shadow
// must reflect the same mutations before commit.
{
  const index = new LSHIndex(4, 10);
  index.insert("updated", ORIGINAL);
  index.insert("deleted-after-scan", ORIGINAL);
  index.insert("deleted-before-scan", ORIGINAL);
  index.insert("survivor", ORIGINAL);

  index.prepareRebuild();
  index.insertShadow("updated", ORIGINAL);
  index.insertShadow("deleted-after-scan", ORIGINAL);
  index.insertShadow("survivor", ORIGINAL);

  index.remove("updated", ORIGINAL);
  index.insert("updated", REPLACEMENT);
  index.remove("deleted-after-scan", ORIGINAL);

  // Simulate the asynchronous rebuild reaching a snapshotted node that was
  // deleted before its turn. Its stale row must be suppressed by the tombstone.
  index.remove("deleted-before-scan", ORIGINAL);
  index.insertShadow("deleted-before-scan", ORIGINAL);

  assertIndexIntegrity(index, "pre-commit mutation test");
  index.commitRebuild();
  assertIndexIntegrity(index, "post-commit mutation test");

  const oldResults = idsFor(index, ORIGINAL);
  const newResults = idsFor(index, REPLACEMENT);
  assert.deepEqual([...oldResults].sort(), ["survivor"]);
  assert.deepEqual([...newResults].sort(), ["updated"]);
  assert.equal(index._shadowRemovedIds, null);
  assert.equal(index.shadowTables, null);
}

// 2. insertShadow() must be idempotent and relocate an existing ID when the
// rebuild-time hash changes. It must not leave the old hash bucket behind.
{
  const index = new LSHIndex(3, 10);
  index.prepareRebuild();
  index.insertShadow("changing", ORIGINAL);
  index.insertShadow("changing", REPLACEMENT);
  index.insertShadow("changing", REPLACEMENT);
  assertIndexIntegrity(index, "shadow repeated update");
  index.commitRebuild();
  assertIndexIntegrity(index, "shadow repeated update committed");
  assert.deepEqual([...idsFor(index, ORIGINAL)], []);
  assert.deepEqual([...idsFor(index, REPLACEMENT)], ["changing"]);
}

// 3. Swap-delete must repair the moved entry's active and shadow location slots.
{
  const index = new LSHIndex(4, 10);
  for (const id of ["first", "middle", "last"]) index.insert(id, ORIGINAL);

  index.prepareRebuild();
  for (const id of ["first", "middle", "last"]) index.insertShadow(id, ORIGINAL);
  index.remove("middle", ORIGINAL);

  assertIndexIntegrity(index, "swap-delete before commit");
  index.commitRebuild();
  assertIndexIntegrity(index, "swap-delete after commit");
  assert.deepEqual([...idsFor(index, ORIGINAL)].sort(), ["first", "last"]);
}

// 4. Exercise the same mutation sequence through HierarchicalLSHIndex, the
// production index type used by MemoryOrchestrator.
{
  const index = new HierarchicalLSHIndex([
    { bands: 4, bits: 10 },
    { bands: 2, bits: 8 },
  ]);
  index.insert("hierarchical-update", ORIGINAL);
  index.insert("hierarchical-delete", ORIGINAL);
  index.prepareRebuild();
  index.insertShadow("hierarchical-update", ORIGINAL);
  index.insertShadow("hierarchical-delete", ORIGINAL);
  index.remove("hierarchical-update", ORIGINAL);
  index.insert("hierarchical-update", ALT);
  index.remove("hierarchical-delete", ORIGINAL);
  index.commitRebuild();

  assert.deepEqual([...idsFor(index, ORIGINAL)], []);
  assert.deepEqual([...idsFor(index, ALT)], ["hierarchical-update"]);
  for (let i = 0; i < index.levels.length; i++) {
    assertIndexIntegrity(index.levels[i], "hierarchical level " + i);
  }
}

console.log(JSON.stringify({
  status: "PASS",
  scenarios: 4,
  assertions: [
    "concurrent update removes old shadow hashes and preserves the new SDR",
    "concurrent delete after scan removes the candidate before rebuild commit",
    "deletion before scan is protected by a tombstone against stale snapshot insertion",
    "repeated shadow insert/update is idempotent and location-consistent",
    "swap-delete repairs moved IDs in active and shadow location maps",
    "HierarchicalLSHIndex propagates update/delete consistency to every level",
    "no stale or duplicate IDs remain after commit",
  ],
}, null, 2));
