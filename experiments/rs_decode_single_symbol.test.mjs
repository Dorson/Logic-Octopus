import test from "node:test";
import assert from "node:assert/strict";
import { Sys } from "../src/core/utils.js";

function fixtureData() {
  return Uint8Array.from([0x12, 0x34, 0x56, 0x78, 0x9a, 0xbc, 0xde, 0xf0]);
}

function fixtureCodeword(data) {
  const encoded = Sys.rsEncode8(data);
  const parity = encoded.length === 4 ? encoded : encoded.subarray(8, 12);
  assert.equal(parity.length, 4, "RS encoder must expose four parity bytes");
  const codeword = new Uint8Array(12);
  codeword.set(data, 0);
  codeword.set(parity, 8);
  return codeword;
}

test("single-symbol RS errors are corrected at every data and parity position", () => {
  const data = fixtureData();
  const deltas = [0x01, 0x3d, 0xff];

  for (let position = 0; position < 12; position++) {
    for (const delta of deltas) {
      const codeword = fixtureCodeword(data);
      codeword[position] ^= delta;

      const decoded = Sys.rsDecode8(codeword);
      assert.deepEqual(
        Array.from(decoded),
        Array.from(data),
        `single-symbol error at codeword position ${position} with delta ${delta}`,
      );
    }
  }
});

test("uncorrectable multi-symbol errors abstain without guessing a correction", () => {
  const data = fixtureData();
  const codeword = fixtureCodeword(data);
  codeword[1] ^= 0x11;
  codeword[6] ^= 0x80;
  const expectedUnrepairedData = codeword.slice(0, 8);

  const originalMultiply = Sys.gf256Mul;
  let multiplyCalls = 0;
  Sys.gf256Mul = (left, right) => {
    multiplyCalls++;
    return originalMultiply(left, right);
  };

  let decoded;
  try {
    decoded = Sys.rsDecode8(codeword);
  } finally {
    Sys.gf256Mul = originalMultiply;
  }

  assert.deepEqual(
    Array.from(decoded),
    Array.from(expectedUnrepairedData),
    "multi-symbol corruption remains uncorrected rather than receiving a guessed repair",
  );
  assert.ok(
    multiplyCalls <= 60,
    `single-symbol decoder must reject multi-symbol errors with bounded work; got ${multiplyCalls} GF multiplies`,
  );
});

test("clean RS codewords retain their data and use only the syndrome pass", () => {
  const data = fixtureData();
  const codeword = fixtureCodeword(data);
  const originalMultiply = Sys.gf256Mul;
  let multiplyCalls = 0;
  Sys.gf256Mul = (left, right) => {
    multiplyCalls++;
    return originalMultiply(left, right);
  };

  let decoded;
  try {
    decoded = Sys.rsDecode8(codeword);
  } finally {
    Sys.gf256Mul = originalMultiply;
  }

  assert.deepEqual(Array.from(decoded), Array.from(data));
  assert.equal(multiplyCalls, 48, "four 12-byte syndrome evaluations should be sufficient");
});
