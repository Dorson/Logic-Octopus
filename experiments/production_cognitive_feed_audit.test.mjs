import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("production cognitive feed audit is observational and cannot mutate live cognition", async () => {
  const source = await readFile(
    new URL("./production_cognitive_feed_audit.mjs", import.meta.url),
    "utf8"
  );
  assert.match(source, /agent\.bus\.on\("SYS_LOG"/);
  assert.match(source, /scalarSeries/);
  assert.match(source, /allEvents/);
  assert.match(source, /observationMode:\s*"read-only-live-feed"/);
  assert.doesNotMatch(source, /\bagent\.ingest\s*\(/);
  assert.doesNotMatch(source, /\bgoalManager\.addGoal\s*\(/);
  assert.doesNotMatch(source, /\b(?:this\.)?enqueueTask\s*\(/);
  assert.doesNotMatch(source, /\.groundGoalToAction\s*\(/);
  assert.doesNotMatch(source, /agent\.metaprocess\?\.goalManager/);
});
