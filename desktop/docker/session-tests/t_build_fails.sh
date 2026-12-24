#!/usr/bin/env bash
# Session test: when the build in lock_build or shell_build fails, the helper
# fails and says so. Before, it went on with a binary that was never built:
# t_lock then waited 60 s and reported "the lock covers the session: got 'not
# covered'", which reads like a hole in the lock. Two rigs building
# at once on one cargo registry can make that build fail ("failed to unpack
# package ... File exists"). Needs the prebuilt UI, as t_lock does; no rig.
#   desktop/docker/rig-run.sh desktop/docker/session-tests/run.sh t_build_fails
# shellcheck source-path=SCRIPTDIR
set -uo pipefail
cd "$(dirname "$0")/../../.." || exit 2
# shellcheck source=../rig/rig.sh
. desktop/docker/rig/rig.sh
# shellcheck source=shell.sh
. desktop/docker/session-tests/shell.sh
# shellcheck source=lock.sh
. desktop/docker/session-tests/lock.sh

# The prebuilt UI must be there, or both helpers stop before the build.
shell_ui_ready || rig_assert_eq "no UI build" "a UI build" "the test page is built"

# A cargo that always fails, first on PATH.
SHIM="$(mktemp -d)"
trap 'rm -rf "$SHIM"' EXIT
printf '#!/bin/sh\necho "error: failed to unpack package (stand-in)" >&2\nexit 101\n' >"$SHIM/cargo"
chmod 755 "$SHIM/cargo"
OLD_PATH="$PATH"
PATH="$SHIM:$PATH"

rc=0
out="$(lock_build 2>&1)" || rc=$?
rig_assert_eq "$([ "$rc" -ne 0 ] && echo failed || echo "returned 0")" failed "lock_build_fails_when_cargo_fails"
grep -q 'pikko-lock did not build' <<<"$out" || rig_assert_eq "$out" "… pikko-lock did not build …" "lock_build_says_the_build_failed"

rc=0
out="$(shell_build 2>&1)" || rc=$?
rig_assert_eq "$([ "$rc" -ne 0 ] && echo failed || echo "returned 0")" failed "shell_build_fails_when_cargo_fails"
grep -q 'pikko-shell did not build' <<<"$out" || rig_assert_eq "$out" "… pikko-shell did not build …" "shell_build_says_the_build_failed"

PATH="$OLD_PATH"
echo "BUILD FAILS TEST OK"
