import test from "node:test";
import assert from "node:assert/strict";
import { KnowledgeManager } from "../src/agent/KnowledgeManager.js";
import { BitIntel } from "../src/BitIntel.js";
import { AsyncFrameBatcher } from "../src/batcher.js";
import { Sys } from "../src/utils.js";

function makeKnowledgeManager() {
  const manager = Object.create(KnowledgeManager.prototype);
  manager._processChunk = () => {};
  return manager;
}

function installStubs(t, { batcher, tokenCount = 100 }) {
  const previous = {
    batcher: BitIntel.batcher,
    tokenize: Sys.tokenize,
    yield: Sys.yield,
    yieldToTaskBoundary: Sys.yieldToTaskBoundary,
  };
  t.after(() => {
    BitIntel.batcher = previous.batcher;
    Sys.tokenize = previous.tokenize;
    Sys.yield = previous.yield;
    Sys.yieldToTaskBoundary = previous.yieldToTaskBoundary;
  });
  BitIntel.batcher = batcher;
  Sys.tokenize = () => Array.from({ length: tokenCount }, (_, index) => "token" + index);
  Sys.yield = async () => {};
  Sys.yieldToTaskBoundary = async () => {};
}

test("runnableQueueDepth excludes async tasks deferred behind the concurrency limit", () => {
  const batcher = Object.create(AsyncFrameBatcher.prototype);
  batcher.q = { length: 7 };
  batcher.bitOpQueue = { length: 5 };
  batcher.asyncWaitQueue = { length: 93 };

  assert.equal(batcher.queueDepth, 105);
  assert.equal(batcher.runnableQueueDepth, 12);
});

test("ingestion continues when total queue depth is high only because async work is deferred", async (t) => {
  const queued = [];
  let boundaryYields = 0;
  let cooperativeYields = 0;
  const batcher = {
    queueDepth: 120,
    runnableQueueDepth: 0,
    push(fn) { queued.push(fn); },
  };
  installStubs(t, { batcher, tokenCount: 100 });
  Sys.yield = async () => { cooperativeYields++; };

  const manager = makeKnowledgeManager();
  await manager.ingestAsync("large input");

  assert.equal(queued.length, 5);
  assert.equal(boundaryYields, 0);
  assert.equal(cooperativeYields, 2);
});

test("ingestion backs off on runnable work using a real task-boundary yield", async (t) => {
  const queued = [];
  let runnableDepth = 81;
  let boundaryYields = 0;
  let cooperativeYields = 0;
  const batcher = {
    queueDepth: 174,
    get runnableQueueDepth() { return runnableDepth; },
    push(fn) {
      queued.push(fn);
      runnableDepth++;
    },
  };
  installStubs(t, { batcher, tokenCount: 24 });
  Sys.yield = async () => { cooperativeYields++; };
  Sys.yieldToTaskBoundary = async (label) => {
    assert.equal(label, "knowledge-ingest-backpressure");
    boundaryYields++;
    // Simulate the batcher draining the runnable queue during the timer task.
    runnableDepth = 0;
  };

  const manager = makeKnowledgeManager();
  await manager.ingestAsync("one chunk");

  assert.equal(boundaryYields, 1);
  assert.equal(queued.length, 1);
  assert.equal(cooperativeYields, 1);
});


test("batcher continues runnable synchronous ingestion while async slots are saturated", () => {
  const batcher = Object.create(AsyncFrameBatcher.prototype);
  let processed = 0;
  const tasks = [() => { processed++; }];
  batcher.q = {
    get length() { return tasks.length; },
    shift() { return tasks.shift(); },
  };
  batcher.bitOpQueue = { length: 0 };
  batcher.asyncWaitQueue = { length: 95 };
  batcher.activeAsyncCount = 8;
  batcher.maxConcurrentAsync = 8;
  batcher.baseBudget = 10;
  batcher.running = true;
  batcher.isProcessing = false;
  batcher.lastProcessTime = performance.now();
  batcher.stats = { frames: 0, ops: 0, totalMs: 0, hist: [] };
  batcher._drainAsyncWaitQueue = () => {};
  batcher._processBitOps = () => 0;
  batcher._schedule = () => {
    throw new Error("the saturated batcher should pause after runnable work drains");
  };

  assert.equal(batcher.queueDepth, 96);
  assert.equal(batcher.runnableQueueDepth, 1);
  batcher._process();

  assert.equal(processed, 1);
  assert.equal(batcher.runnableQueueDepth, 0);
  assert.equal(batcher.queueDepth, 95);
  assert.equal(batcher.running, false);
  assert.equal(batcher.activeAsyncCount, 8);
});
