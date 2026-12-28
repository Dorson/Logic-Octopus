import test from "node:test";
import assert from "node:assert/strict";
import { VFS } from "../src/vfs.js";

const PATH = "/goals/completed.txt";

function setupVfs(t, initialContent = "") {
  const keys = [
    "files", "_totalSize", "_mutationTelemetry", "_mutationSequence",
    "_dirtySet", "_cacheQueue", "_cacheSize", "_locks",
    "_addToCache", "scheduleSave"
  ];
  const snapshot = Object.fromEntries(keys.map(key => [key, VFS[key]]));
  t.after(() => {
    for (const key of keys) VFS[key] = snapshot[key];
  });

  VFS.files = new Map();
  if (initialContent !== null) {
    VFS.files.set(PATH, {
      path: PATH,
      content: initialContent,
      size: initialContent.length,
      type: "text/plain",
      created: 100,
      modified: 100,
      origin: "self",
      isScratchpad: false,
      generatedBySelf: true
    });
  }
  VFS._totalSize = initialContent === null ? 0 : initialContent.length;
  VFS._mutationTelemetry = [];
  VFS._mutationSequence = 0;
  VFS._dirtySet = new Set();
  VFS._cacheQueue = [];
  VFS._cacheSize = 0;
  VFS._locks = new Map();
  VFS._addToCache = () => {};
  VFS.scheduleSave = () => {};
}

function readRecords() {
  const content = VFS.files.get(PATH)?.content ?? "";
  return content.split(/\r?\n/).filter(Boolean);
}

test("bounded append retains the newest complete records and updates VFS accounting", async t => {
  setupVfs(t, "one\ntwo\nthree\n");

  assert.equal(await VFS.append(PATH, "four\n", {
    retentionPolicy: { maxEntries: 3, maxChars: 1024 }
  }), true);

  const file = VFS.files.get(PATH);
  assert.deepEqual(readRecords(), ["two", "three", "four"]);
  assert.equal(file.content.endsWith("\n"), true);
  assert.equal(file.size, file.content.length);
  assert.equal(VFS._totalSize, file.content.length);
  assert.equal(file.created, 100);
  assert.equal(VFS._dirtySet.has(PATH), true);
  assert.equal(VFS._mutationTelemetry.at(-1).success, true);
});

test("bounded append trims by character budget without splitting records", async t => {
  setupVfs(t, "first1234\nsecond123\n");

  assert.equal(await VFS.append(PATH, "third1234\n", {
    retentionPolicy: { maxEntries: 10, maxChars: 22 }
  }), true);

  assert.deepEqual(readRecords(), ["second123", "third1234"]);
  assert.equal(VFS.files.get(PATH).content.length, 21);
  assert.equal(VFS._totalSize, 21);
});

test("bounded append rejects one record larger than the cap without losing prior audit state", async t => {
  setupVfs(t, "kept\n");
  const before = VFS.files.get(PATH).content;

  assert.equal(await VFS.append(PATH, "oversized-record\n", {
    retentionPolicy: { maxEntries: 10, maxChars: 8 }
  }), false);

  assert.equal(VFS.files.get(PATH).content, before);
  assert.equal(VFS._totalSize, before.length);
  assert.equal(VFS._mutationTelemetry.at(-1).success, false);
});

test("same-path concurrent bounded appends serialize and retain the newest records", async t => {
  setupVfs(t, null);
  const items = Array.from({ length: 25 }, (_, index) => index);

  const results = await Promise.all(items.map(index =>
    VFS.append(PATH, "entry-" + index + "\n", {
      retentionPolicy: { maxEntries: 7, maxChars: 256 }
    })
  ));

  assert.ok(results.every(result => result === true));
  assert.deepEqual(
    readRecords(),
    ["entry-18", "entry-19", "entry-20", "entry-21", "entry-22", "entry-23", "entry-24"]
  );
  assert.equal(VFS._mutationTelemetry.length, 25);
  assert.equal(VFS._mutationTelemetry.every(event => event.success), true);
  assert.equal(VFS._totalSize, VFS.files.get(PATH).content.length);
});

test("append without a retention policy preserves existing append semantics", async t => {
  setupVfs(t, "legacy\n");

  assert.equal(await VFS.append(PATH, "unbounded-default\n"), true);

  assert.equal(VFS.files.get(PATH).content, "legacy\nunbounded-default\n");
  assert.equal(VFS._mutationTelemetry.at(-1).success, true);
});

test("retention policy rejects invalid limits and non-text payloads explicitly", async t => {
  setupVfs(t, "kept\n");
  await assert.rejects(
    VFS.append(PATH, "x\n", { retentionPolicy: { maxEntries: 0, maxChars: 10 } }),
    /bounded positive maxEntries and maxChars/
  );

  setupVfs(t, null);
  await assert.rejects(
    VFS.append(PATH, new Uint8Array([1, 2]), {
      retentionPolicy: { maxEntries: 2, maxChars: 10 }
    }),
    /text content only/
  );
});
