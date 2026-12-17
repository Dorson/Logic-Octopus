import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Pages deployment workflow publishes the audited Vite dist artifact", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/deploy-vite-pages.yml", import.meta.url),
    "utf8",
  );

  assert.match(workflow, /push:\s*\n\s*branches:\s*\[main\]/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /actions\/checkout@v7/);
  assert.match(workflow, /actions\/setup-node@v7/);
  assert.match(workflow, /actions\/configure-pages@v6/);
  assert.match(workflow, /actions\/upload-pages-artifact@v5[\s\S]*?path:\s*\.\/dist/);
  assert.match(workflow, /actions\/deploy-pages@v5/);
  assert.match(workflow, /pages:\s*write/);
  assert.match(workflow, /id-token:\s*write/);
  assert.match(workflow, /isHashedViteBundle/);
  assert.match(workflow, /semantic_data\/manifest\.json/);
  assert.match(workflow, /if: github\.ref == 'refs\/heads\/main'/);
  assert.match(workflow, /manifest\.files\.length !== 100/);
});

test("production browser waits for the Vite deploy workflow and rejects source-only HTML", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/logic-octopus-production-browser.yml", import.meta.url),
    "utf8",
  );

  assert.match(workflow, /run\.name === "Deploy Vite app to GitHub Pages"/);
  assert.match(workflow, /indexHtml\.includes\("\.\/assets\/index-"/);
  assert.match(workflow, /src="\.\/src\/bootstrap\.js"/);
  assert.match(workflow, /semantic_data\/manifest\.json/);
});
