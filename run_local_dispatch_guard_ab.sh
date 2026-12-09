#!/usr/bin/env bash
set -euo pipefail

ROOT_INPUT="${1:-.}"
ROOT="$(git -C "$ROOT_INPUT" rev-parse --show-toplevel)"
BASELINE_REF="${BASELINE_REF:-48c7e020e7f5b556bff1b139787dc68315ed7e3b}"
CANDIDATE_REF="${CANDIDATE_REF:-HEAD}"
ARTIFACT_DIR="${ARTIFACT_DIR:-$ROOT/artifacts/local-dispatch-guard-ab}"
source "$ROOT/local_validation_prereqs.sh"
bash "$ROOT/experiments/local_validation_bootstrap_smoke.sh"
octopus_ensure_git_refs "$ROOT" "$BASELINE_REF" "$CANDIDATE_REF"
octopus_ensure_node_dependencies "$ROOT"
if [[ -z "${BASELINE_PORT:-}" || -z "${CANDIDATE_PORT:-}" ]]; then
  mapfile -t ALLOCATED_PORTS < <(octopus_allocate_ports 2)
  BASELINE_PORT="${BASELINE_PORT:-${ALLOCATED_PORTS[0]}}"
  CANDIDATE_PORT="${CANDIDATE_PORT:-${ALLOCATED_PORTS[1]}}"
fi
if [[ "$BASELINE_PORT" == "$CANDIDATE_PORT" ]]; then
  echo "Baseline and candidate ports must be different." >&2
  exit 2
fi
WORKTREE_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/logic-octopus-dispatch-ab.XXXXXX")"
BASELINE_DIR="$WORKTREE_ROOT/baseline"
CANDIDATE_DIR="$WORKTREE_ROOT/candidate"
BASELINE_PID=""
CANDIDATE_PID=""

mkdir -p "$ARTIFACT_DIR"
ARTIFACT_DIR="$(cd "$ARTIFACT_DIR" && pwd)"

cleanup() {
  set +e
  [[ -n "$BASELINE_PID" ]] && kill "$BASELINE_PID" 2>/dev/null
  [[ -n "$CANDIDATE_PID" ]] && kill "$CANDIDATE_PID" 2>/dev/null
  [[ -d "$BASELINE_DIR" ]] && git -C "$ROOT" worktree remove --force "$BASELINE_DIR" >/dev/null 2>&1
  [[ -d "$CANDIDATE_DIR" ]] && git -C "$ROOT" worktree remove --force "$CANDIDATE_DIR" >/dev/null 2>&1
  rm -rf "$WORKTREE_ROOT"
}
trap cleanup EXIT INT TERM

for ref in "$BASELINE_REF" "$CANDIDATE_REF"; do
  if ! git -C "$ROOT" cat-file -e "$ref^{commit}" 2>/dev/null; then
    echo "Missing commit/ref: $ref" >&2
    echo "Fetch the branch first, or set BASELINE_REF/CANDIDATE_REF to locally available commits." >&2
    exit 2
  fi
done

git -C "$ROOT" worktree add --detach "$BASELINE_DIR" "$BASELINE_REF" >/dev/null
git -C "$ROOT" worktree add --detach "$CANDIDATE_DIR" "$CANDIDATE_REF" >/dev/null

# Dependencies are reconciled in the main checkout before the baseline worktrees are linked.
ln -s "$ROOT/node_modules" "$BASELINE_DIR/node_modules"
ln -s "$ROOT/node_modules" "$CANDIDATE_DIR/node_modules"
octopus_ensure_chromium "$ROOT"

(
  cd "$BASELINE_DIR"
  exec npx vite --host 127.0.0.1 --port "$BASELINE_PORT" --strictPort >"$ARTIFACT_DIR/baseline-vite.log" 2>&1
) &
BASELINE_PID=$!
(
  cd "$CANDIDATE_DIR"
  exec npx vite --host 127.0.0.1 --port "$CANDIDATE_PORT" --strictPort >"$ARTIFACT_DIR/candidate-vite.log" 2>&1
) &
CANDIDATE_PID=$!

wait_for_server() {
  local url="$1"
  for _ in $(seq 1 60); do
    if curl -fsS "$url" >/dev/null 2>&1; then return 0; fi
    sleep 2
  done
  return 1
}

if ! wait_for_server "http://127.0.0.1:$BASELINE_PORT/"; then
  cat "$ARTIFACT_DIR/baseline-vite.log" >&2
  exit 4
fi
if ! wait_for_server "http://127.0.0.1:$CANDIDATE_PORT/"; then
  cat "$ARTIFACT_DIR/candidate-vite.log" >&2
  exit 4
fi

(
  cd "$CANDIDATE_DIR"
  for script in \
    experiments/intent_interpreter_contract.mjs \
    experiments/intent_scope_diagnostic.mjs \
    experiments/user_action_dispatch_guard_browser_ab.mjs \
    experiments/goal_task_sequence_browser_ab.mjs \
    experiments/semantic_fallback_browser_ab.mjs \
    experiments/tool_choice_paraphrase_browser_ab.mjs \
    experiments/tool_result_classification_browser_ab.mjs \
    experiments/delegated_task_handoff_browser_ab.mjs; do
    node --check "$script"
  done
  node experiments/intent_interpreter_contract.mjs
  STRICT_INTENT_SCOPE=1 \
  INTENT_SCOPE_REPORT="$ARTIFACT_DIR/intent-scope-diagnostic.json" \
    node experiments/intent_scope_diagnostic.mjs
  BASELINE_URL="http://127.0.0.1:$BASELINE_PORT" \
  CANDIDATE_URL="http://127.0.0.1:$CANDIDATE_PORT" \
  TOOL_RESULT_REPORT="$ARTIFACT_DIR/tool-result-classification-browser-ab.json" \
    node experiments/tool_result_classification_browser_ab.mjs
  BASELINE_URL="http://127.0.0.1:$BASELINE_PORT" \
  CANDIDATE_URL="http://127.0.0.1:$CANDIDATE_PORT" \
  DELEGATED_HANDOFF_REPORT="$ARTIFACT_DIR/delegated-task-handoff-browser-ab.json" \
    node experiments/delegated_task_handoff_browser_ab.mjs
  BASELINE_URL="http://127.0.0.1:$BASELINE_PORT" \
  CANDIDATE_URL="http://127.0.0.1:$CANDIDATE_PORT" \
  ACTION_DISPATCH_GUARD_REPORT="$ARTIFACT_DIR/user-action-dispatch-guard-browser-ab.json" \
    node experiments/user_action_dispatch_guard_browser_ab.mjs
  BASELINE_URL="http://127.0.0.1:$BASELINE_PORT" \
  CANDIDATE_URL="http://127.0.0.1:$CANDIDATE_PORT" \
  GOAL_SEQUENCE_REPORT="$ARTIFACT_DIR/goal-task-sequence-browser-ab.json" \
    node experiments/goal_task_sequence_browser_ab.mjs
  BASELINE_URL="http://127.0.0.1:$BASELINE_PORT" \
  CANDIDATE_URL="http://127.0.0.1:$CANDIDATE_PORT" \
  SEMANTIC_FALLBACK_REPORT="$ARTIFACT_DIR/semantic-fallback-browser-ab.json" \
    node experiments/semantic_fallback_browser_ab.mjs
  BASELINE_URL="http://127.0.0.1:$BASELINE_PORT" \
  CANDIDATE_URL="http://127.0.0.1:$CANDIDATE_PORT" \
  TOOL_ROUTING_REPORT="$ARTIFACT_DIR/tool-choice-paraphrase-browser-ab.json" \
    node experiments/tool_choice_paraphrase_browser_ab.mjs
  npm run lint
  npm run build
) 2>&1 | tee "$ARTIFACT_DIR/local-validation.log"

echo "Local Logic Octopus regression suite completed. Evidence: $ARTIFACT_DIR"
