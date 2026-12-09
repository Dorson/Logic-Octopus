#!/usr/bin/env bash
# Shared bootstrap for local A/B validation. Source this file from a runner.
# These helpers repair missing Git history, install the full declared dev toolchain,
# reuse an already-installed Playwright Chromium, and allocate collision-free ports.

octopus_ensure_git_refs() {
  local root="$1"
  shift
  local refs=("$@")
  local missing=()
  local ref

  for ref in "${refs[@]}"; do
    if ! git -C "$root" cat-file -e "$ref^{commit}" 2>/dev/null; then
      missing+=("$ref")
    fi
  done
  if (( ${#missing[@]} == 0 )); then return 0; fi

  if [[ "${FETCH_TEST_HISTORY:-1}" != "1" ]]; then
    printf 'Pinned test baseline history is missing: %s\n' "${missing[*]}" >&2
    echo 'Automatic history fetch is disabled (FETCH_TEST_HISTORY=0).' >&2
    return 2
  fi

  local remote="${GIT_REMOTE:-origin}"
  local branch="${BASELINE_HISTORY_BRANCH:-evidence/goal-task-sequencing}"
  local pr="${BASELINE_HISTORY_PR:-19}"
  if ! git -C "$root" remote get-url "$remote" >/dev/null 2>&1; then
    printf 'Cannot fetch pinned test baselines: Git remote "%s" is not configured.\n' "$remote" >&2
    printf 'Missing commits: %s\n' "${missing[*]}" >&2
    return 2
  fi

  local branch_spec="+refs/heads/${branch}:refs/remotes/${remote}/${branch}"
  local pr_spec="+refs/pull/${pr}/head:refs/remotes/${remote}/pr-${pr}"
  local shallow
  shallow="$(git -C "$root" rev-parse --is-shallow-repository)"

  echo "Recovering pinned A/B baseline history from $remote..."
  if [[ "$shallow" == "true" ]]; then
    git -C "$root" fetch --no-tags --unshallow "$remote" "$branch_spec" || true
  else
    git -C "$root" fetch --no-tags "$remote" "$branch_spec" || true
  fi

  # PR refs are a reliable fallback for detached checkouts or renamed local branches.
  missing=()
  for ref in "${refs[@]}"; do
    if ! git -C "$root" cat-file -e "$ref^{commit}" 2>/dev/null; then
      missing+=("$ref")
    fi
  done
  if (( ${#missing[@]} > 0 )); then
    shallow="$(git -C "$root" rev-parse --is-shallow-repository)"
    if [[ "$shallow" == "true" ]]; then
      git -C "$root" fetch --no-tags --unshallow "$remote" "$pr_spec" || true
    else
      git -C "$root" fetch --no-tags "$remote" "$pr_spec" || true
    fi
  fi

  missing=()
  for ref in "${refs[@]}"; do
    if ! git -C "$root" cat-file -e "$ref^{commit}" 2>/dev/null; then
      missing+=("$ref")
    fi
  done
  if (( ${#missing[@]} > 0 )); then
    printf 'Unable to recover pinned test baseline commit(s):\n' >&2
    printf '  %s\n' "${missing[@]}" >&2
    printf 'Fetched %s/%s history. Check remote access or set BASELINE_HISTORY_BRANCH / BASELINE_HISTORY_PR.\n' "$remote" "$branch" >&2
    return 2
  fi
  echo "Pinned A/B history ready (${#refs[@]} commits verified)."
}

octopus_ensure_node_dependencies() {
  local root="$1"
  # Check installed modules and ensure the tracked lockfile includes the browser runner.
  # package.json declares Playwright, but this branch's current lockfile omits it.
  if (cd "$root" && npm ls --depth=0 --include=dev >/dev/null 2>&1 &&
      node -e 'const pkg=require("./package.json"); const lock=require("./package-lock.json"); const spec=pkg.devDependencies?.playwright; const locked=lock.packages?.[""]?.devDependencies?.playwright; const entry=lock.packages?.["node_modules/playwright"]; process.exit(spec && spec === locked && entry ? 0 : 1);' >/dev/null 2>&1); then
    return 0
  fi
  echo 'Installing/reconciling project dependencies and package-lock (Playwright + TypeScript)...'
  (cd "$root" && npm install --no-audit --no-fund --include=dev)
  (cd "$root" && npm ls --depth=0 --include=dev >/dev/null &&
    node -e 'const pkg=require("./package.json"); const lock=require("./package-lock.json"); const spec=pkg.devDependencies?.playwright; const locked=lock.packages?.[""]?.devDependencies?.playwright; const entry=lock.packages?.["node_modules/playwright"]; process.exit(spec && spec === locked && entry ? 0 : 1);')
}

octopus_ensure_chromium() {
  local root="$1"
  local executable
  executable="$(cd "$root" && node --input-type=module -e 'import { chromium } from "playwright"; process.stdout.write(chromium.executablePath());')"
  if [[ -x "$executable" ]]; then
    echo "Reusing Playwright Chromium: $executable"
    return 0
  fi
  if [[ "${SKIP_PLAYWRIGHT_BROWSER_INSTALL:-0}" == "1" ]]; then
    echo "Playwright Chromium is missing at $executable and browser installation is disabled." >&2
    echo 'Unset SKIP_PLAYWRIGHT_BROWSER_INSTALL or install the browser with: npx playwright install chromium' >&2
    return 3
  fi
  echo 'Playwright Chromium is not cached; installing it once...'
  "$root/node_modules/.bin/playwright" install chromium
  if [[ ! -x "$executable" ]]; then
    echo "Playwright install completed but the expected browser is still missing: $executable" >&2
    return 3
  fi
}

octopus_allocate_ports() {
  local count="$1"
  node -e '
    const net = require("node:net");
    const count = Number(process.argv[1]);
    if (!Number.isInteger(count) || count < 1 || count > 64) process.exit(2);
    const servers = [];
    function allocate() {
      if (servers.length === count) {
        process.stdout.write(servers.map(server => String(server.address().port)).join("\n") + "\n");
        for (const server of servers) server.close();
        return;
      }
      const server = net.createServer();
      server.listen(0, "127.0.0.1", () => {
        servers.push(server);
        allocate();
      });
      server.on("error", error => {
        process.stderr.write(error.message + "\\n");
        process.exit(1);
      });
    }
    allocate();
  ' "$count"
}
