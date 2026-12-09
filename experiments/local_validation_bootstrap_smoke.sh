#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(git -C "$SCRIPT_DIR/.." rev-parse --show-toplevel)"
source "$ROOT/local_validation_prereqs.sh"

TMP="$(mktemp -d "${TMPDIR:-/tmp}/octopus-bootstrap-smoke.XXXXXX")"
trap 'rm -rf "$TMP"' EXIT

git init --bare "$TMP/remote.git" >/dev/null
git init "$TMP/seed" >/dev/null
git -C "$TMP/seed" config user.name "Logic Octopus test"
git -C "$TMP/seed" config user.email "logic-octopus-test@example.invalid"

for n in 1 2 3; do
  printf 'history-%s\n' "$n" >> "$TMP/seed/history.txt"
  git -C "$TMP/seed" add history.txt
  git -C "$TMP/seed" commit -m "history $n" >/dev/null
done
BASELINE_1="$(git -C "$TMP/seed" rev-parse HEAD~2)"
BASELINE_2="$(git -C "$TMP/seed" rev-parse HEAD~1)"

git -C "$TMP/seed" branch -M evidence/goal-task-sequencing
git -C "$TMP/seed" remote add origin "$TMP/remote.git"
git -C "$TMP/seed" push -u origin evidence/goal-task-sequencing >/dev/null
git clone --depth=1 --branch evidence/goal-task-sequencing "file://$TMP/remote.git" "$TMP/shallow" >/dev/null 2>&1

[[ "$(git -C "$TMP/shallow" rev-parse --is-shallow-repository)" == "true" ]]
! git -C "$TMP/shallow" cat-file -e "$BASELINE_1^{commit}" 2>/dev/null

BASELINE_HISTORY_BRANCH=evidence/goal-task-sequencing \
  GIT_REMOTE=origin \
  octopus_ensure_git_refs "$TMP/shallow" "$BASELINE_1" "$BASELINE_2"

[[ "$(git -C "$TMP/shallow" rev-parse --is-shallow-repository)" == "false" ]]
git -C "$TMP/shallow" cat-file -e "$BASELINE_1^{commit}"
git -C "$TMP/shallow" cat-file -e "$BASELINE_2^{commit}"

mapfile -t PORTS < <(octopus_allocate_ports 5)
[[ "${#PORTS[@]}" == 5 ]]
[[ "$(printf '%s\n' "${PORTS[@]}" | sort -u | wc -l)" == 5 ]]
for port in "${PORTS[@]}"; do
  [[ "$port" =~ ^[0-9]+$ ]]
  ((port > 0 && port < 65536))
done

echo "PASS: shallow-clone history auto-recovery and collision-free port allocation."
