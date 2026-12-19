import test from "node:test";
import assert from "node:assert/strict";
import { VFS } from "../src/vfs.js";
import { MemoryCondenser } from "../src/cognition/MemoryCondenser.js";

const SCRATCHPAD_PATH = "/memory/scratchpad.txt";
const LONG_TERM_PATH = "/memory/long_term.txt";

function makeScratchpad() {
  return Array.from({ length: 12 }, (_, index) =>
    "Sentence " + index +
    " records a distinctive, carefully verified observation about a simulated autonomous research system, preserving causal sequence and contextual detail for dependable long-term retrieval."
  ).join(" ");
}

function makeHarness(t, { commit, writeIfUnchanged } = {}) {
  const originals = {
    files: VFS.files,
    read: VFS.read,
    append: VFS.append,
    writeIfUnchanged: VFS.writeIfUnchanged,
    commit: VFS.commitPathsToIndexedDB,
    scoreSentence: MemoryCondenser.scoreSentence,
    generateSummary: MemoryCondenser.generateSummaryFromScored,
    isCompacting: MemoryCondenser._isCompacting
  };
  const initialContent = makeScratchpad();
  const files = new Map([[
    SCRATCHPAD_PATH,
    {
      path: SCRATCHPAD_PATH,
      content: initialContent,
      size: initialContent.length,
      modified: 100,
      created: 50,
      type: "text/plain"
    }
  ]]);
  const durable = new Map();
  const calls = { reads: 0, appends: 0, conditionalWrites: 0, commits: [], summaries: [] };
  let clock = 200;

  VFS.files = files;
  VFS.read = async path => {
    calls.reads++;
    return files.get(path)?.content ?? null;
  };
  VFS.append = async (path, entry) => {
    calls.appends++;
    const old = files.get(path);
    const next = (old?.content ?? "") + entry;
    files.set(path, {
      path,
      content: next,
      size: next.length,
      modified: clock++,
      created: old?.created ?? clock,
      type: "text/plain"
    });
    return true;
  };
  VFS.writeIfUnchanged = async (path, expected, nextContent) => {
    calls.conditionalWrites++;
    if (writeIfUnchanged) {
      return writeIfUnchanged({ path, expected, nextContent, files, durable, calls });
    }
    const current = files.get(path);
    if (!current ||
        current.modified !== expected.modified ||
        current.size !== expected.size ||
        current.content !== expected.content) return false;
    files.set(path, {
      ...current,
      content: nextContent,
      size: nextContent.length,
      modified: clock++
    });
    return true;
  };
  VFS.commitPathsToIndexedDB = async paths => {
    const selected = [...paths];
    calls.commits.push(selected);
    if (commit) return commit({ paths: selected, files, durable, calls });
    for (const path of selected) {
      const file = files.get(path);
      if (!file) throw new Error("Missing file for strict commit: " + path);
      durable.set(path, { ...file });
    }
    return {
      status: "COMMITTED",
      storage: "INDEXEDDB",
      paths: selected,
      count: selected.length
    };
  };
  MemoryCondenser.scoreSentence = () => 1;
  MemoryCondenser.generateSummaryFromScored = scored => {
    const summary = scored.map(item => item.s).join("\n");
    calls.summaries.push(summary);
    return summary;
  };
  MemoryCondenser._isCompacting = false;

  t.after(() => {
    VFS.files = originals.files;
    VFS.read = originals.read;
    VFS.append = originals.append;
    VFS.writeIfUnchanged = originals.writeIfUnchanged;
    VFS.commitPathsToIndexedDB = originals.commit;
    MemoryCondenser.scoreSentence = originals.scoreSentence;
    MemoryCondenser.generateSummaryFromScored = originals.generateSummary;
    MemoryCondenser._isCompacting = originals.isCompacting;
  });

  return { initialContent, files, durable, calls };
}

test("long-term IndexedDB commit failure leaves the original scratchpad untouched", async t => {
  const harness = makeHarness(t, {
    commit: async ({ paths, files, durable }) => {
      if (paths.includes(LONG_TERM_PATH)) {
        throw Object.assign(new Error("synthetic long-term transaction failure"), {
          code: "VFS_INDEXEDDB_COMMIT_FAILED"
        });
      }
      for (const path of paths) {
        const file = files.get(path);
        if (!file) throw new Error("Missing file: " + path);
        durable.set(path, { ...file });
      }
      return { status: "COMMITTED", storage: "INDEXEDDB", paths, count: paths.length };
    }
  });
  const result = await MemoryCondenser.compactScratchpad();

  assert.match(result, /not completed/);
  assert.equal(harness.files.get(SCRATCHPAD_PATH).content, harness.initialContent);
  assert.equal(harness.calls.conditionalWrites, 0,
    "scratchpad replacement must not start before the long-term copy commits");
  assert.equal(harness.durable.get(SCRATCHPAD_PATH).content, harness.initialContent,
    "the original scratchpad is durably established as the recovery point before long-term persistence");
  assert.equal(harness.files.has(LONG_TERM_PATH), true,
    "the failed long-term write may remain staged in VFS but is not treated as durable");
});

test("ambiguous long-term acknowledgement retries without appending the summary twice", async t => {
  let first = true;
  const harness = makeHarness(t, {
    commit: async ({ paths, files, durable }) => {
      for (const path of paths) {
        const file = files.get(path);
        if (!file) throw new Error("Missing file: " + path);
        durable.set(path, { ...file });
      }
      if (paths.includes(LONG_TERM_PATH) && first) {
        first = false;
        throw new Error("synthetic acknowledgement lost after actual commit");
      }
      return { status: "COMMITTED", storage: "INDEXEDDB", paths, count: paths.length };
    }
  });

  const firstResult = await MemoryCondenser.compactScratchpad();
  assert.match(firstResult, /not completed/);
  assert.equal(harness.files.get(SCRATCHPAD_PATH).content, harness.initialContent);
  const marker = "<!-- LOGIC_OCTOPUS_SCRATCHPAD_SOURCE|";
  const firstDurableLongTerm = harness.durable.get(LONG_TERM_PATH)?.content;
  assert.equal(typeof firstDurableLongTerm, "string");
  assert.equal(firstDurableLongTerm.split(marker).length - 1, 1);
  assert.ok(firstDurableLongTerm.includes("[ACTIVE CONTEXT BACKUP]"));

  const secondResult = await MemoryCondenser.compactScratchpad();
  assert.match(secondResult, /committed and verified in IndexedDB/);
  assert.equal(harness.calls.appends, 1, "retry finds the staged/durable marker rather than appending again");
  assert.equal(harness.files.get(SCRATCHPAD_PATH).content.startsWith("[Context Preserved]:"), true);
  assert.equal(harness.durable.get(SCRATCHPAD_PATH).content, harness.files.get(SCRATCHPAD_PATH).content);
  assert.equal(harness.durable.get(LONG_TERM_PATH).content.split(marker).length - 1, 1);
});

test("a concurrent scratchpad append makes conditional replacement refuse the stale snapshot", async t => {
  const laterEvent = "A later event arrived during compaction and must remain in the scratchpad source.";
  const harness = makeHarness(t, {
    writeIfUnchanged: async ({ path, expected, nextContent, files, calls }) => {
      const current = files.get(path);
      const appended = current.content + "\n" + laterEvent;
      files.set(path, {
        ...current,
        content: appended,
        size: appended.length,
        modified: current.modified + 100
      });
      return false;
    }
  });

  const result = await MemoryCondenser.compactScratchpad();

  assert.match(result, /changed during compaction/);
  assert.ok(harness.files.get(SCRATCHPAD_PATH).content.includes(laterEvent));
  assert.equal(harness.files.get(SCRATCHPAD_PATH).content.startsWith("[Context Preserved]:"), false);
  assert.ok(harness.durable.get(LONG_TERM_PATH).content.includes("[ACTIVE CONTEXT BACKUP]"),
    "the old snapshot is durably represented even though the concurrent source is retained");
});

test("failed replacement commit rolls back and durably restores the original scratchpad", async t => {
  const harness = makeHarness(t, {
    commit: async ({ paths, files, durable, calls }) => {
      if (paths.includes(SCRATCHPAD_PATH)) {
        const count = calls.commits.filter(item => item.includes(SCRATCHPAD_PATH)).length;
        if (count === 2) {
          throw Object.assign(new Error("synthetic replacement transaction failure"), {
            code: "VFS_INDEXEDDB_COMMIT_FAILED"
          });
        }
      }
      for (const path of paths) {
        const file = files.get(path);
        if (!file) throw new Error("Missing file: " + path);
        durable.set(path, { ...file });
      }
      return { status: "COMMITTED", storage: "INDEXEDDB", paths, count: paths.length };
    }
  });

  const result = await MemoryCondenser.compactScratchpad();

  assert.match(result, /replacement failed/);
  assert.match(result, /restored and durably verified/);
  assert.equal(harness.files.get(SCRATCHPAD_PATH).content, harness.initialContent);
  assert.equal(harness.durable.get(SCRATCHPAD_PATH).content, harness.initialContent);
  assert.ok(harness.durable.get(LONG_TERM_PATH).content.includes("[ACTIVE CONTEXT BACKUP]"));
  assert.equal(harness.calls.conditionalWrites, 2,
    "one conditional replacement and one exact-snapshot rollback are expected");
});

test("ambiguous successful replacement acknowledgement is rolled back without losing the durable source backup", async t => {
  let loseReplacementAck = true;
  const harness = makeHarness(t, {
    commit: async ({ paths, files, durable, calls }) => {
      for (const path of paths) {
        const file = files.get(path);
        if (!file) throw new Error("Missing file: " + path);
        durable.set(path, { ...file });
      }
      if (paths.includes(SCRATCHPAD_PATH) && calls.commits.filter(item => item.includes(SCRATCHPAD_PATH)).length === 2 && loseReplacementAck) {
        loseReplacementAck = false;
        throw new Error("synthetic acknowledgement lost after replacement commit");
      }
      return { status: "COMMITTED", storage: "INDEXEDDB", paths, count: paths.length };
    }
  });

  const result = await MemoryCondenser.compactScratchpad();

  assert.match(result, /replacement failed/);
  assert.match(result, /restored and durably verified/);
  assert.equal(harness.durable.get(SCRATCHPAD_PATH).content, harness.initialContent);
  const activeContext = (harness.initialContent.match(/[^.!?]+[.!?]+/g) || [])
    .slice(-5).join(" ");
  assert.ok(harness.durable.get(LONG_TERM_PATH).content.includes(activeContext),
    "long-term backup includes the exact active-context sentences");
});

test("writeIfUnchanged never overwrites a concurrent update", async t => {
  const originals = {
    files: VFS.files,
    totalSize: VFS._totalSize,
    dirtySet: VFS._dirtySet,
    acquireLock: VFS._acquireLock,
    scheduleSave: VFS.scheduleSave,
    cleanSemanticIndex: VFS._cleanSemanticIndex,
    addToCache: VFS._addToCache
  };
  const initial = {
    path: SCRATCHPAD_PATH,
    content: "original source",
    size: "original source".length,
    modified: 10,
    created: 1
  };
  VFS.files = new Map([[SCRATCHPAD_PATH, initial]]);
  VFS._totalSize = initial.size;
  VFS._dirtySet = new Set();
  VFS._acquireLock = async () => () => {};
  VFS.scheduleSave = () => {};
  VFS._cleanSemanticIndex = () => {};
  VFS._addToCache = () => {};

  t.after(() => {
    VFS.files = originals.files;
    VFS._totalSize = originals.totalSize;
    VFS._dirtySet = originals.dirtySet;
    VFS._acquireLock = originals.acquireLock;
    VFS.scheduleSave = originals.scheduleSave;
    VFS._cleanSemanticIndex = originals.cleanSemanticIndex;
    VFS._addToCache = originals.addToCache;
  });

  const stale = { modified: 9, size: initial.size, content: initial.content };
  assert.equal(await VFS.writeIfUnchanged(SCRATCHPAD_PATH, stale, "replacement"), false);
  assert.equal(VFS.files.get(SCRATCHPAD_PATH).content, initial.content);

  const exact = { modified: 10, size: initial.size, content: initial.content };
  assert.equal(await VFS.writeIfUnchanged(SCRATCHPAD_PATH, exact, "replacement"), true);
  assert.equal(VFS.files.get(SCRATCHPAD_PATH).content, "replacement");
  assert.equal(VFS._dirtySet.has(SCRATCHPAD_PATH), true);
});
