#!/usr/bin/env bash
set -euo pipefail
ROOT="$(git -C "${1:-.}" rev-parse --show-toplevel)"
TMP="$(mktemp -d "${TMPDIR:-/tmp}/octopus-ab.XXXXXX")"
OUT="${ARTIFACT_DIR:-$ROOT/artifacts/local-validation}"
PIDS=(); TREES=(); declare -A URL PORT
CORE=${CORE_BASELINE_REF:-d89600595af8ffa81ff03eda05bd259d2f2b27c1}
FACT=${FACT_BASELINE_REF:-6ae2916d5d35939dd1f983e754deccba96277ca3}
STATE=${STATE_BASELINE_REF:-9d3a259645142d12614fbf6af7a625c3e601654b}
NEG=${NEGATIVE_BASELINE_REF:-da8d021787305b3a789c4328d8a24d5901353480}
LOC=${LOCATOR_BASELINE_REF:-9f1332618f598dbbff558f38d24930dfd20efc18}
MISS=${MISSING_BASELINE_REF:-ac81a701c2460b5e490384d81661f53c7a416cda}
MODAL=${MODAL_BASELINE_REF:-7c7ec3d0f9ff0767de8fd627706fbcff6f5b26e5}
cleanup(){ for p in "${PIDS[@]}"; do kill "$p" 2>/dev/null || true; done; for p in "${PIDS[@]}"; do wait "$p" 2>/dev/null || true; done; for d in "${TREES[@]}"; do git -C "$ROOT" worktree remove --force "$d" >/dev/null 2>&1 || true; done; rm -rf "$TMP"; }
trap cleanup EXIT INT TERM
mkdir -p "$OUT"; OUT="$(cd "$OUT" && pwd)"
source "$ROOT/local_validation_prereqs.sh"
bash "$ROOT/experiments/local_validation_bootstrap_smoke.sh"
octopus_ensure_git_refs "$ROOT" "$CORE" "$FACT" "$STATE" "$NEG" "$LOC" "$MISS" "$MODAL"
octopus_ensure_node_dependencies "$ROOT"
octopus_ensure_chromium "$ROOT"

mapfile -t ALLOCATED_PORTS < <(octopus_allocate_ports 8)
if (( ${#ALLOCATED_PORTS[@]} != 8 )); then
  echo "Unable to allocate eight distinct local test ports." >&2
  exit 3
fi
for i in "${!ALLOCATED_PORTS[@]}"; do
  case "$i" in
    0) name=core ;;
    1) name=candidate ;;
    2) name=fact ;;
    3) name=state ;;
    4) name=negative ;;
    5) name=locator ;;
    6) name=missing ;;
    7) name=modal ;;
  esac
  PORT[$name]="${ALLOCATED_PORTS[$i]}"
  URL[$name]="http://127.0.0.1:${PORT[$name]}"
done
CANDIDATE="${URL[candidate]}"
add(){ local name=$1 ref=$2 port="${PORT[$1]}" dir="$TMP/$1"; git -C "$ROOT" worktree add --detach "$dir" "$ref" >/dev/null; TREES+=("$dir"); ln -s "$ROOT/node_modules" "$dir/node_modules"; (cd "$dir" && exec ./node_modules/.bin/vite --host 127.0.0.1 --port "$port" --strictPort) >"$OUT/$name-vite.log" 2>&1 & PIDS+=("$!"); }
add core "$CORE"; add fact "$FACT"; add state "$STATE"; add negative "$NEG"; add locator "$LOC"; add missing "$MISS"; add modal "$MODAL"
(cd "$ROOT" && exec ./node_modules/.bin/vite --host 127.0.0.1 --port "${PORT[candidate]}" --strictPort) >"$OUT/candidate-vite.log" 2>&1 & PIDS+=("$!")
for name in core candidate fact state locator missing negative modal; do
  port="${PORT[$name]}"; ok=0
  for _ in $(seq 1 60); do
    curl -fsS "http://127.0.0.1:$port/" >/dev/null 2>&1 && { ok=1; break; }
    sleep 2
  done
  [[ $ok == 1 ]] || { cat "$OUT"/*-vite.log >&2; exit 3; }
done
cd "$ROOT"
run(){ local name=$1 base=$2 script=$3; shift 3; echo "===== $name ====="; env BASELINE_URL="$base" CANDIDATE_URL="$CANDIDATE" "$@" node "$script"; }
npm run test:epistemic
node experiments/intent_interpreter_contract.mjs
STRICT_INTENT_SCOPE=1 INTENT_SCOPE_REPORT="$OUT/intent-scope.json" node experiments/intent_scope_diagnostic.mjs
run dispatch "${URL[core]}" experiments/user_action_dispatch_guard_browser_ab.mjs
run reasoning-cache "${URL[core]}" experiments/reasoning_cache_freshness_browser_ab.mjs REASONING_CACHE_SAMPLES=7
run concurrent-turns "${URL[core]}" experiments/concurrent_user_turns_browser_ab.mjs USER_QUEUE_SAMPLES=7
run possessive-context "${URL[core]}" experiments/dialogue_possessive_context_browser_ab.mjs
FACT_MEMORY_BASELINE_URL="${URL[fact]}" CANDIDATE_URL="$CANDIDATE" node experiments/structured_fact_recall_browser_ab.mjs
FACT_STATE_BASELINE_URL="${URL[state]}" CANDIDATE_URL="$CANDIDATE" node experiments/fact_corrections_retractions_browser_ab.mjs
run negative-polarity "${URL[negative]}" experiments/negative_fact_polarity_browser_ab.mjs
run polarity-transitions "${URL[negative]}" experiments/polarity_conflict_transitions_browser_ab.mjs
run locator-pairing "${URL[locator]}" experiments/fact_locator_pairing_browser_ab.mjs
run missing-locator "${URL[missing]}" experiments/missing_locator_browser_ab.mjs
run missing-locator-polarity "${URL[missing]}" experiments/polarity_conflict_transitions_browser_ab.mjs
run modal-negative "${URL[modal]}" experiments/modal_negative_facts_browser_ab.mjs
run modal-state-transitions "${URL[modal]}" experiments/modal_negative_state_transitions_browser_ab.mjs
run historical-facts "${URL[modal]}" experiments/affirmative_temporal_facts_browser_diagnostic.mjs
run goal-sequencing "${URL[modal]}" experiments/goal_task_sequence_browser_ab.mjs GOAL_SEQUENCE_REPORT="$OUT/goal-sequence.json"
run tool-choice "${URL[modal]}" experiments/tool_choice_paraphrase_browser_ab.mjs TOOL_ROUTING_REPORT="$OUT/tool-choice.json"
run semantic-fallback "${URL[modal]}" experiments/semantic_fallback_browser_ab.mjs SEMANTIC_FALLBACK_REPORT="$OUT/semantic-fallback.json"
for p in "${PIDS[@]}"; do kill "$p" 2>/dev/null || true; done; for p in "${PIDS[@]}"; do wait "$p" 2>/dev/null || true; done; PIDS=()
bash "$ROOT/run_local_dispatch_guard_ab.sh" "$ROOT"
printf 'All consolidated suites passed. Candidate: %s\nPinned A/B controls: core=%s fact=%s state=%s negative=%s locator=%s missing=%s modal=%s\n' "$(git -C "$ROOT" rev-parse HEAD)" "$CORE" "$FACT" "$STATE" "$NEG" "$LOC" "$MISS" "$MODAL" >"$OUT/summary.txt"
echo "ALL LOCAL REGRESSION SUITES PASSED: $OUT/summary.txt"
