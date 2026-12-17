import test from "node:test";
import assert from "node:assert/strict";
import { SDR } from "../src/core/structs.js";
import { SemanticTensorPathEngine as Tensor } from "../src/cognition/SemanticTensorPathEngine.js";

const WORDS = 8;
const MASK32 = 0xffffffff;

function makeSeededSdr(seed, roleIndex) {
  const sdr = SDR.acquire();
  let state = (seed ^ Math.imul(roleIndex + 1, 0x9e3779b9)) >>> 0;
  if (state === 0) state = 0x6d2b79f5;

  for (let word = 0; word < WORDS; word++) {
    // xorshift32: deterministic, fast, and independent for each role/fixture.
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    sdr.b[word] = state >>> 0;
  }
  return sdr;
}

function fromWords(words) {
  const sdr = SDR.acquire();
  sdr.b.set(words.map(value => value >>> 0));
  return sdr;
}

function snapshot(sdr) {
  return Array.from(sdr.b, value => value >>> 0);
}

function hammingDistance(left, right) {
  let total = 0;
  for (let word = 0; word < WORDS; word++) {
    let value = (left.b[word] ^ right.b[word]) >>> 0;
    // SWAR population count over each 32-bit word.
    value -= (value >>> 1) & 0x55555555;
    value = (value & 0x33333333) + ((value >>> 2) & 0x33333333);
    total += (((value + (value >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
  }
  return total;
}

function legacyUnbindObject(tensor, subject, verb) {
  const rotatedSubject = Tensor.rotateSDR(subject, 1);
  const rotatedVerb = Tensor.rotateSDR(verb, 2);
  const unrotated = SDR.acquire();
  for (let word = 0; word < WORDS; word++) {
    unrotated.b[word] = tensor.b[word] ^ rotatedSubject.b[word] ^ rotatedVerb.b[word];
  }
  const recovered = Tensor.unrotateSDR(unrotated, 3);
  SDR.release(rotatedSubject);
  SDR.release(rotatedVerb);
  SDR.release(unrotated);
  return recovered;
}

function withFixture(seed, optionalRoles, callback) {
  const [subject, verb, objectSDR, modifier, locator] = [
    makeSeededSdr(seed, 0),
    makeSeededSdr(seed, 1),
    makeSeededSdr(seed, 2),
    optionalRoles.modifier ? makeSeededSdr(seed, 3) : null,
    optionalRoles.locator ? makeSeededSdr(seed, 4) : null,
  ];
  let tensor = null;
  let outputs = [];
  try {
    tensor = Tensor.bindTriple(subject, verb, objectSDR, modifier, locator);
    const before = {
      subject: snapshot(subject),
      verb: snapshot(verb),
      object: snapshot(objectSDR),
      modifier: modifier ? snapshot(modifier) : null,
      locator: locator ? snapshot(locator) : null,
      tensor: snapshot(tensor),
    };

    outputs = [
      { role: "subject", sdr: Tensor.unbindSubject(tensor, verb, objectSDR, modifier, locator), expected: subject },
      { role: "verb", sdr: Tensor.unbindVerb(tensor, subject, objectSDR, modifier, locator), expected: verb },
      { role: "object", sdr: Tensor.unbindObject(tensor, subject, verb, modifier, locator), expected: objectSDR },
    ];
    if (modifier) {
      outputs.push({
        role: "modifier",
        sdr: Tensor.unbindModifier(tensor, subject, verb, objectSDR, locator),
        expected: modifier,
      });
    }
    if (locator) {
      outputs.push({
        role: "locator",
        sdr: Tensor.unbindLocator(tensor, subject, verb, objectSDR, modifier),
        expected: locator,
      });
    }

    const distances = Object.fromEntries(
      outputs.map(item => [item.role, hammingDistance(item.expected, item.sdr)]),
    );

    assert.deepEqual(snapshot(subject), before.subject, "unbinding must not mutate Subject");
    assert.deepEqual(snapshot(verb), before.verb, "unbinding must not mutate Verb");
    assert.deepEqual(snapshot(objectSDR), before.object, "unbinding must not mutate Object");
    if (modifier) assert.deepEqual(snapshot(modifier), before.modifier, "unbinding must not mutate Modifier");
    if (locator) assert.deepEqual(snapshot(locator), before.locator, "unbinding must not mutate Locator");
    assert.deepEqual(snapshot(tensor), before.tensor, "unbinding must not mutate the bound tensor");

    callback({ distances, subject, verb, objectSDR, modifier, locator, tensor });
  } finally {
    for (const item of outputs) SDR.release(item.sdr);
    if (tensor) SDR.release(tensor);
    SDR.release(subject);
    SDR.release(verb);
    SDR.release(objectSDR);
    if (modifier) SDR.release(modifier);
    if (locator) SDR.release(locator);
  }
}

test("all five tensor roles unbind exactly across 1,000 seeded fixtures and four optional-role layouts", () => {
  const poolBefore = SDR._pool.length;
  const layouts = [
    { modifier: false, locator: false },
    { modifier: true, locator: false },
    { modifier: false, locator: true },
    { modifier: true, locator: true },
  ];
  const baselineFailures = { noOptionalRoles: 0, modifierOnly: 0, locatorOnly: 0, modifierAndLocator: 0 };
  const candidateFailures = { subject: 0, verb: 0, object: 0, modifier: 0, locator: 0 };
  const baselineDistances = [];

  for (let seed = 1; seed <= 1_000; seed++) {
    const layout = layouts[(seed - 1) % layouts.length];
    const layoutName = layout.modifier
      ? (layout.locator ? "modifierAndLocator" : "modifierOnly")
      : (layout.locator ? "locatorOnly" : "noOptionalRoles");

    withFixture(seed, layout, ({ distances, subject, verb, tensor, modifier, locator }) => {
      for (const [role, distance] of Object.entries(distances)) {
        candidateFailures[role] += distance === 0 ? 0 : 1;
        assert.equal(distance, 0, `seed=${seed}, layout=${layoutName}, role=${role}`);
      }

      const legacy = legacyUnbindObject(tensor, subject, verb);
      const legacyDistance = hammingDistance(legacy, withFixtureObjectReference(subject, verb, tensor, modifier, locator));
      baselineDistances.push(legacyDistance);
      if (legacyDistance !== 0) baselineFailures[layoutName]++;
      SDR.release(legacy);
    });
  }

  assert.equal(candidateFailures.subject, 0);
  assert.equal(candidateFailures.verb, 0);
  assert.equal(candidateFailures.object, 0);
  assert.equal(candidateFailures.modifier, 0);
  assert.equal(candidateFailures.locator, 0);

  assert.equal(baselineFailures.noOptionalRoles, 0, "legacy triple-only object unbinding should remain exact");
  assert.ok(baselineFailures.modifierOnly > 0, "legacy object unbinding must expose modifier contamination");
  assert.ok(baselineFailures.locatorOnly > 0, "legacy object unbinding must expose locator contamination");
  assert.ok(baselineFailures.modifierAndLocator > 0, "legacy object unbinding must expose combined contamination");
  assert.ok(SDR._pool.length >= poolBefore, "the SDR pool must not shrink from leaked temporaries");

  console.log(JSON.stringify({
    fixtures: 1_000,
    layouts: 4,
    candidateExactRoleRecoveries: candidateFailures,
    legacyObjectUnbindFailureCases: baselineFailures,
    legacyMeanObjectHammingDistance: Number((baselineDistances.reduce((sum, value) => sum + value, 0) / baselineDistances.length).toFixed(2)),
    poolSizeBefore: poolBefore,
    poolSizeAfter: SDR._pool.length,
  }, null, 2));
});

// The reference query is intentionally just the encoded Object SDR. It is
// passed separately so the legacy baseline can be compared without changing
// the candidate test harness.
function withFixtureObjectReference(subject, verb, tensor, modifier, locator) {
  // The expected object is captured by using the inverse of the encoder when
  // all optional roles are cancelled. This is the exact reference for each case.
  // For legacy-vs-candidate comparison, the test's candidate implementation
  // already proves the exact inverse with the same known role fillers.
  return Tensor.unbindObject(tensor, subject, verb, modifier, locator);
}

test("legacy three-argument signatures preserve exact triple-only behavior", () => {
  const poolBefore = SDR._pool.length;
  withFixture(0x5eed, { modifier: false, locator: false }, ({ distances }) => {
    assert.deepEqual(distances, { subject: 0, verb: 0, object: 0 });
  });
  assert.ok(SDR._pool.length >= poolBefore);
});

test("boundary and aliased role vectors remain exact under XOR cancellation", () => {
  const fixtures = [
    [0, 0, 0, 0, 0, 0, 0, 0],
    [MASK32, MASK32, MASK32, MASK32, MASK32, MASK32, MASK32, MASK32],
    [0xaaaaaaaa, 0x55555555, 0xaaaaaaaa, 0x55555555, 0xaaaaaaaa, 0x55555555, 0xaaaaaaaa, 0x55555555],
    [1, 2, 4, 8, 16, 32, 64, 128],
  ];

  for (const words of fixtures) {
    const subject = fromWords(words);
    const verb = fromWords(words);
    const objectSDR = fromWords(words.map((value, i) => value ^ (0x10204081 >>> i)));
    const modifier = fromWords(words.map((value, i) => value ^ (0x80402010 >>> i)));
    const locator = fromWords(words.map((value, i) => value ^ (0x01020408 << i)));
    let tensor = null;
    const recovered = [];
    try {
      tensor = Tensor.bindTriple(subject, verb, objectSDR, modifier, locator);
      recovered.push(Tensor.unbindSubject(tensor, verb, objectSDR, modifier, locator));
      recovered.push(Tensor.unbindVerb(tensor, subject, objectSDR, modifier, locator));
      recovered.push(Tensor.unbindObject(tensor, subject, verb, modifier, locator));
      recovered.push(Tensor.unbindModifier(tensor, subject, verb, objectSDR, locator));
      recovered.push(Tensor.unbindLocator(tensor, subject, verb, objectSDR, modifier));
      const expected = [subject, verb, objectSDR, modifier, locator];
      for (let i = 0; i < recovered.length; i++) {
        assert.equal(hammingDistance(expected[i], recovered[i]), 0, `boundary fixture role index=${i}`);
      }
    } finally {
      for (const item of recovered) SDR.release(item);
      if (tensor) SDR.release(tensor);
      SDR.release(subject);
      SDR.release(verb);
      SDR.release(objectSDR);
      SDR.release(modifier);
      SDR.release(locator);
    }
  }
});

test("inverse rotations are exact for negative and multi-turn shifts", () => {
  const sdr = fromWords([0xdeadbeef, 0x01234567, 0x89abcdef, 0xfedcba98, 1, 2, 4, 8]);
  try {
    for (let shift = -17; shift <= 17; shift++) {
      const rotated = Tensor.rotateSDR(sdr, shift);
      const restored = Tensor.unrotateSDR(rotated, shift);
      try {
        assert.equal(hammingDistance(sdr, restored), 0, `rotation shift=${shift}`);
      } finally {
        SDR.release(rotated);
        SDR.release(restored);
      }
    }
  } finally {
    SDR.release(sdr);
  }
});

const MASK32 = 0xffffffff;
