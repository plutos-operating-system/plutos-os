#!/usr/bin/env bash
# Runs the app tests in this directory, and each app's own in its folder
# (desktop/apps/<dir>/tests/t_*.sh).
#   desktop/docker/app-tests/run.sh [NAME…]
# Each test is t_NAME.sh (run with bash from the repository root). With no
# argument every t_*.sh runs. NAME may also be written t_NAME or t_NAME.sh.
# Two tests may not share a NAME.
# Prints one line per test:
#   PASS NAME
#   FAIL NAME            (the test's output follows, indented)
#   SKIP NAME reason     (the test printed a line "SKIP: reason" and exited 0)
# and ends with ALL APP TESTS PASSED, or exits non-zero after a failure.
# PIKKO_APP_TESTS_DIR points the runner at another directory, and
# PIKKO_APP_TESTS_APPS at another folder of apps (self-tests).
#
# Every test has a deadline (PIKKO_APP_TEST_TIMEOUT seconds, default 1800): a
# test still running then is killed, with its whole process group, and fails
# with "TIMED OUT". Output goes to a file, never a pipe, and the test's process
# group is swept when it ends. (A rig test leaves daemons behind: dbus-activated
# services, labwc's children, the shells in the Terminal's ptys. They inherit
# the test's stdout, so with `out="$(bash test)"` the runner waited for the last
# of them to close its end of the pipe, and one stray process hung the run for
# 12 hours.) run-selftest.sh pins this.
set -uo pipefail

DIR="${PIKKO_APP_TESTS_DIR:-$(cd "$(dirname "$0")" && pwd)}"
APPS="${PIKKO_APP_TESTS_APPS:-$(cd "$(dirname "$0")/../../apps" && pwd)}"
cd "$(dirname "${BASH_SOURCE[0]}")/../../.." || exit 2

# Every test there is, by name: NAME FILE per line.
all_tests() {
  local f n
  shopt -s nullglob
  for f in "$DIR"/t_*.sh "$APPS"/*/tests/t_*.sh; do
    n="${f##*/t_}"
    printf '%s %s\n' "${n%.sh}" "$f"
  done
  shopt -u nullglob
}
tests="$(all_tests)"
doubled="$(cut -d' ' -f1 <<<"$tests" | sort | uniq -d)"
if [ -n "$doubled" ]; then
  echo "run.sh: two tests are named $(tr '\n' ' ' <<<"$doubled")" >&2
  exit 1
fi
# file_of NAME: the test's file ("" when there is none).
file_of() {
  awk -v n="$1" '$1 == n { sub(/^[^ ]* /, ""); print; exit }' <<<"$tests"
}

names=()
if [ "$#" -eq 0 ]; then
  while read -r n _; do
    [ -n "$n" ] && names+=("$n")
  done <<<"$tests"
  if [ "${#names[@]}" -eq 0 ]; then
    echo "run.sh: no tests found in $DIR or $APPS/*/tests" >&2
    exit 1
  fi
else
  for n in "$@"; do
    n="${n%.sh}"
    names+=("${n#t_}")
  done
fi

# run_one FILE LOG: runs the test in its own process group, output to LOG,
# stdin closed, with the deadline; then ends anything it left running.
run_one() {
  local file="$1" log="$2" pid rc=0 limit="${PIKKO_APP_TEST_TIMEOUT:-1800}"
  set -m
  bash "$file" >"$log" 2>&1 </dev/null &
  pid=$!
  set +m
  SECONDS=0
  while kill -0 "$pid" 2>/dev/null; do
    if [ "$SECONDS" -ge "$limit" ]; then
      echo "TIMED OUT after ${limit}s (killed)" >>"$log"
      kill -TERM -- "-$pid" 2>/dev/null || true
      sleep 3
      kill -KILL -- "-$pid" 2>/dev/null || true
      wait "$pid" 2>/dev/null || true
      return 124
    fi
    sleep 0.2
  done
  wait "$pid" || rc=$?
  # Sweep what the test left behind, so nothing outlives it.
  if kill -TERM -- "-$pid" 2>/dev/null; then
    sleep 1
    kill -KILL -- "-$pid" 2>/dev/null || true
  fi
  return "$rc"
}

failed=0
for name in "${names[@]}"; do
  file="$(file_of "$name")"
  if [ -z "$file" ] || [ ! -f "$file" ]; then
    echo "FAIL $name"
    echo "    no such test: t_$name.sh in $DIR or $APPS/*/tests"
    failed=1
    continue
  fi
  log="$(mktemp "${TMPDIR:-/tmp}/app-test.XXXXXX")"
  # Each test starts with no settings of its own from before: the Terminal's
  # XDG_CONFIG_HOME is $RIG_OUT/config (terminal.sh), and a profile one test
  # writes there (t_terminal's dark ones) changed what the next test saw.
  rm -rf "${RIG_OUT:-/tmp/rig-out}/config"
  rc=0
  run_one "$file" "$log" || rc=$?
  out="$(cat "$log")"
  rm -f "$log"
  skip="$(grep -m 1 '^SKIP:' <<<"$out" || true)"
  if [ "$rc" -ne 0 ]; then
    echo "FAIL $name"
    printf '    %s\n' "${out//$'\n'/$'\n'    }"
    failed=1
  elif [ -n "$skip" ]; then
    reason="${skip#SKIP:}"
    echo "SKIP $name${reason:+ ${reason# }}"
  else
    echo "PASS $name"
  fi
done

if [ "$failed" -ne 0 ]; then
  exit 1
fi
echo "ALL APP TESTS PASSED"
