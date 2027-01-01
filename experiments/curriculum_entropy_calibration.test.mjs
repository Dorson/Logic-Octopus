import test from "node:test";
import assert from "node:assert/strict";

import { MetaCuriosityCurriculumEngine } from "../src/cognition/MetaCuriosityCurriculumEngine.js";

function makeSdr(onBits) {
  const b = new Uint32Array(8);
  for (let index = 0; index < onBits; index++) {
    const word = Math.floor(index / 32);
    const bit = index % 32;
    b[word] |= (1 << bit) >>> 0;
  }
  return { b };
}

function makeNode({
  id,
  label,
  onBits,
  blf,
  fam,
  confidence,
}) {
  const node = {
    id,
    lbl: label,
    sdr: makeSdr(onBits),
    blf,
    ft: Math.round(blf * 255),
    oIds: [],
    oNames: [],
    oRels: [],
  };
  if (fam !== undefined) node.fam = fam;
  if (confidence !== undefined) node.confidence = confidence;
  return node;
}

function createEngine(nodes) {
  const graph = { nodes: new Map(nodes.map(node => [node.id, node])) };
  const engine = new MetaCuriosityCurriculumEngine({ graph });
  return { engine, graph };
}

function binaryEntropy(probability) {
  if (probability <= 0 || probability >= 1) return 0;
  return -(probability * Math.log2(probability) +
    (1 - probability) * Math.log2(1 - probability));
}

function selectorEpistemicUncertainty(node) {
  const familiarity = (typeof node.fam === "number" ? node.fam : 128) / 255;
  const belief = typeof node.blf === "number" ? node.blf : 0.5;
  return Math.max(0.1, (1 - belief) * 0.7 + (1 - familiarity) * 0.3);
}

test("characterizes that scanner score is unchanged by BLF and familiarity when SDR density is fixed", () => {
  const confidentAndFamiliar = makeNode({
    id: "n-airflow",
    label: "airflow",
    onBits: 128,
    blf: 1.0,
    fam: 255,
  });
  const uncertainAndUnfamiliar = makeNode({
    id: "n-anemometer",
    label: "anemometer",
    onBits: 128,
    blf: 0.1,
    fam: 0,
  });
  const { engine } = createEngine([confidentAndFamiliar, uncertainAndUnfamiliar]);

  const rows = engine.scanHighEntropyVoids();
  assert.equal(rows.length, 2);

  const first = rows.find(row => row.nodeId === confidentAndFamiliar.id);
  const second = rows.find(row => row.nodeId === uncertainAndUnfamiliar.id);
  assert.ok(first);
  assert.ok(second);

  assert.equal(first.entropy, 0.79);
  assert.equal(second.entropy, 0.79);
  assert.equal(first.confidence, 0.70);
  assert.equal(second.confidence, 0.70);
  assert.equal("confidence" in confidentAndFamiliar, false);
  assert.equal("confidence" in uncertainAndUnfamiliar, false);

  assert.equal(selectorEpistemicUncertainty(confidentAndFamiliar), 0.1);
  assert.ok(Math.abs(selectorEpistemicUncertainty(uncertainAndUnfamiliar) - 0.93) < 1e-12);
});

test("characterizes a high-BLF, high-familiarity node admitted by representation density while a low-BLF sparse node is omitted", () => {
  const confidentDenseNode = makeNode({
    id: "n-hydraulic",
    label: "hydraulic",
    onBits: 128,
    blf: 1.0,
    fam: 255,
  });
  const uncertainSparseNode = makeNode({
    id: "n-pressure",
    label: "pressure",
    onBits: 4,
    blf: 0.1,
    fam: 0,
  });
  const { engine } = createEngine([confidentDenseNode, uncertainSparseNode]);

  const rows = engine.scanHighEntropyVoids();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].nodeId, confidentDenseNode.id);
  assert.ok(rows[0].entropy >= engine.entropyThreshold);

  const denseSdrEntropy = binaryEntropy(128 / 256);
  const sparseSdrEntropy = binaryEntropy(4 / 256);
  assert.equal(denseSdrEntropy, 1);
  assert.ok(sparseSdrEntropy < 0.2);

  assert.equal(selectorEpistemicUncertainty(confidentDenseNode), 0.1);
  assert.ok(Math.abs(selectorEpistemicUncertainty(uncertainSparseNode) - 0.93) < 1e-12);
});

test("characterizes the fixed 0.70 confidence fallback and the effect of an explicit confidence value", () => {
  const implicitDefault = makeNode({
    id: "n-implicit",
    label: "magnetosphere",
    onBits: 128,
    blf: 0.5,
    fam: 128,
  });
  const explicitHighConfidence = makeNode({
    id: "n-explicit",
    label: "magnetic",
    onBits: 128,
    blf: 0.5,
    fam: 128,
    confidence: 0.98,
  });
  const { engine } = createEngine([implicitDefault, explicitHighConfidence]);

  const rows = engine.scanHighEntropyVoids();
  const implicitRow = rows.find(row => row.nodeId === implicitDefault.id);
  const explicitRow = rows.find(row => row.nodeId === explicitHighConfidence.id);

  assert.ok(implicitRow);
  assert.ok(explicitRow);
  assert.equal(implicitRow.confidence, 0.70);
  assert.equal(explicitRow.confidence, 0.98);
  assert.ok(implicitRow.entropy > explicitRow.entropy);
  assert.equal(implicitRow.entropy, 0.79);
  assert.equal(explicitRow.entropy, 0.706);
});

test("characterizes bit-density entropy separately from selector belief entropy", () => {
  const node = makeNode({
    id: "n-confident",
    label: "anemometer",
    onBits: 128,
    blf: 1.0,
    fam: 255,
  });
  const { engine } = createEngine([node]);
  const row = engine.scanHighEntropyVoids()[0];

  assert.ok(row);
  assert.equal(row.entropy, 0.79);
  assert.equal(binaryEntropy(node.blf), 0);
  assert.equal(selectorEpistemicUncertainty(node), 0.1);
});
