import test from "node:test";
import assert from "node:assert/strict";
import { VFS } from "../src/vfs.js";
import { bus } from "../src/bus.js";
import { registerLogicTools } from "../src/tools/LogicTools.js";

test("bit_recall_memory returns daily archives, reuses cached SDRs and invalidates on VFS writes", async t => {
  const originals = { files: VFS.files, list: VFS.list, read: VFS.read };
  const contents = new Map();
  const paths = {
    longTerm: "/memory/long_term.txt",
    weekly: "/memory/week_2099-W01.txt",
    daily: "/memory/logs_2099-12-19.txt"
  };
  const initialText = "A verified episodic memory records a distinctive astronomical observatory discovery."; 
  const updatedText = "A revised episodic memory records a distinctive botanical greenhouse discovery."; 
  for (const path of Object.values(paths)) contents.set(path, initialText);

  VFS.files = new Map([
    [paths.longTerm, { path: paths.longTerm, modified: 100, size: initialText.length }],
    [paths.weekly, { path: paths.weekly, modified: 300, size: initialText.length }],
    [paths.daily, { path: paths.daily, modified: 200, size: initialText.length }]
  ]);
  VFS.list = prefix => [...VFS.files.keys()].filter(path => path.startsWith(prefix)).sort();
  let reads = 0;
  VFS.read = async path => { reads++; return contents.get(path) ?? null; };

  t.after(() => {
    for (const path of Object.values(paths)) bus.emit("VFS_FILE_WRITTEN", { path });
    VFS.files = originals.files;
    VFS.list = originals.list;
    VFS.read = originals.read;
  });

  const handlers = new Map();
  const forge = { _nat(name, handler) { handlers.set(name, handler); } };
  registerLogicTools(forge);
  const recall = handlers.get("bit_recall_memory");
  assert.equal(typeof recall, "function");

  const first = await recall(initialText);
  assert.match(first, /Contextual Memory Recall \(SDR Overlap\)/);
  assert.match(first, /\/memory\/logs_2099-12-19\.txt/);
  assert.equal(reads, 3, "the initial recall reads the long-term, weekly and daily files once");

  const longTermPosition = first.indexOf(paths.longTerm);
  const weeklyPosition = first.indexOf(paths.weekly);
  const dailyPosition = first.indexOf(paths.daily);
  assert.ok(longTermPosition >= 0 && weeklyPosition >= 0 && dailyPosition >= 0);
  assert.ok(longTermPosition < weeklyPosition && weeklyPosition < dailyPosition,
    "equal-overlap results retain the prior source-file order despite recent-first cache admission");

  const second = await recall(initialText);
  assert.equal(second, first);
  assert.equal(reads, 3, "unchanged cached files require no additional VFS reads");

  contents.set(paths.daily, updatedText);
  VFS.files.set(paths.daily, { path: paths.daily, modified: 201, size: updatedText.length });
  bus.emit("VFS_FILE_WRITTEN", { path: paths.daily, content: updatedText });

  const third = await recall(updatedText);
  assert.match(third, /\/memory\/logs_2099-12-19\.txt/);
  assert.match(third, /botanical greenhouse discovery/);
  // Older long-term/weekly memories may still be semantically relevant; only assert the updated daily source is present.
  assert.equal(reads, 4, "the changed daily archive is reread once while the two unchanged files stay cached");
});

