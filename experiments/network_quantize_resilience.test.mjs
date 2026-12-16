import test from "node:test";
import assert from "node:assert/strict";
import { SDR } from "../src/core/structs.js";
import { registerLogicTools } from "../src/tools/LogicTools.js";

function getQuantizer(graph) {
  const tools = new Map();
  const forge = {
    agent: { graph },
    _nat(name, handler) {
      tools.set(name, handler);
    },
  };
  registerLogicTools(forge);
  const handler = tools.get("bit_network_quantize");
  assert.equal(typeof handler, "function", "LogicTools must register bit_network_quantize");
  return handler;
}

function toHex(sdr) {
  let hex = "";
  for (let index = 0; index < 8; index += 1) {
    hex += sdr.b[index].toString(16).padStart(8, "0");
  }
  return hex;
}

test("network quantizer skips active nodes with null or malformed SDRs", () => {
  const validSDR = SDR.simHash("valid active graph node");
  const beforeB = Array.from(validSDR.b);
  const beforeI = Array.from(validSDR.i);
  const graph = {
    nodes: new Map([
      ["valid", { act: 0.9, sdr: validSDR }],
      ["null-sdr", { act: 0.95, sdr: null }],
      ["missing-sdr", { act: 0.85 }],
      ["short-sdr", { act: 0.8, sdr: { b: new Uint32Array(2), i: new Uint32Array(8) } }],
      ["inactive-null", { act: 0.1, sdr: null }],
    ]),
  };
  const quantize = getQuantizer(graph);

  const expected = SDR.acquire();
  try {
    expected.b.fill(0);
    expected.i.fill(0);
    expected.bindMut(validSDR);
    const result = quantize("");
    assert.match(result, new RegExp("0x" + toHex(expected)));
    assert.match(result, /skipped 3 active node\(s\) with invalid SDR/i);
    assert.doesNotMatch(result, /^(?:Fault:|Error:)/i);
    assert.deepEqual(Array.from(validSDR.b), beforeB);
    assert.deepEqual(Array.from(validSDR.i), beforeI);
  } finally {
    SDR.release(expected);
    SDR.release(validSDR);
  }
});

test("network quantizer returns a valid zero state when no active nodes have usable SDRs", () => {
  const quantize = getQuantizer({
    nodes: new Map([
      ["broken", { act: 0.99, sdr: null }],
      ["inactive", { act: 0.1, sdr: null }],
    ]),
  });

  const result = quantize("");
  assert.match(result, /Global Network Compressed Vector State: 0x0{64}/);
  assert.match(result, /skipped 1 active node\(s\) with invalid SDR/i);
});
