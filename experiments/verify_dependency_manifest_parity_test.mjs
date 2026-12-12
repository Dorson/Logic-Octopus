#!/usr/bin/env node
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  dependencyManifestContract,
  dependencyContractsEqual,
  assertDependencyParity
} from "./verify_dependency_manifest_parity.mjs";

const root = await mkdtemp(path.join(os.tmpdir(), "logic-octopus-deps-"));
const candidate = path.join(root, "candidate");
const baseline = path.join(root, "baseline");
const secondBaseline = path.join(root, "second-baseline");
const lock = JSON.stringify({ name: "logic-octopus", lockfileVersion: 3, packages: {} }, null, 2);

async function fixture(dir, manifest, lockText = lock) {
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "package.json"), JSON.stringify(manifest, null, 2) + "\n");
  await writeFile(path.join(dir, "package-lock.json"), lockText);
}

try {
  const baseManifest = {
    name: "logic-octopus",
    type: "module",
    scripts: { build: "vite build" },
    dependencies: { vite: "^6.2.0", esprima: "^4.0.1" },
    devDependencies: { typescript: "~5.8.2" }
  };
  const scriptOnlyChange = {
    ...baseManifest,
    scripts: { ...baseManifest.scripts, "test:goal-proof:logic": "node bench.mjs" },
    description: "A changed description must not invalidate shared dependencies."
  };

  assert.equal(dependencyContractsEqual(baseManifest, scriptOnlyChange), true,
    "script and description changes should not alter the dependency contract");
  assert.deepEqual(
    dependencyManifestContract(baseManifest),
    dependencyManifestContract(scriptOnlyChange)
  );

  const dependencyChange = {
    ...scriptOnlyChange,
    dependencies: { ...scriptOnlyChange.dependencies, vite: "^7.0.0" }
  };
  assert.equal(dependencyContractsEqual(baseManifest, dependencyChange), false,
    "runtime dependency version changes must be detected");

  const optionalDependencyChange = {
    ...scriptOnlyChange,
    optionalDependencies: { nativeAddon: "^2.0.0" }
  };
  assert.equal(dependencyContractsEqual(baseManifest, optionalDependencyChange), false,
    "optional dependency changes must be detected");

  await fixture(candidate, scriptOnlyChange);
  await fixture(baseline, baseManifest);
  await fixture(secondBaseline, { ...baseManifest, scripts: { build: "vite build", lint: "tsc" } });

  const pass = await assertDependencyParity(candidate, [baseline, secondBaseline]);
  assert.equal(pass.status, "PASS");
  assert.equal(pass.baselineCount, 2);

  await fixture(baseline, dependencyChange);
  await assert.rejects(
    () => assertDependencyParity(candidate, [baseline]),
    /Pinned dependency contract differs/
  );

  await fixture(baseline, baseManifest, lock + "\n");
  await assert.rejects(
    () => assertDependencyParity(candidate, [baseline]),
    /Pinned package-lock\.json differs/
  );

  console.log(JSON.stringify({
    status: "PASS",
    checksPassed: 6,
    checks: [
      "script-only package changes are allowed",
      "descriptive metadata changes are allowed",
      "runtime dependency drift is rejected",
      "optional dependency drift is rejected",
      "exact lockfile parity is enforced",
      "multiple pinned baseline roots are supported"
    ]
  }, null, 2));
} finally {
  await rm(root, { recursive: true, force: true });
}
