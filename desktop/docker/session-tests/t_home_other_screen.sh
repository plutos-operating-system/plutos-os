#!/usr/bin/env bash
# Session test (issue #755): two screens. With the home up over the
# windows on its screen (a Super tap, ADR-0066), a click on an app on the
# other screen puts the home back and gives that app the keyboard, as a
# click on a window does. A normal window and a full-screen one.
# rig_wait takes its command in single quotes on purpose; it is eval'd later.
# shellcheck disable=SC2016
# shellcheck source-path=SCRIPTDIR
set -euo pipefail
cd "$(dirname "$0")/../../.."
# shellcheck source=../rig/rig.sh
. desktop/docker/rig/rig.sh
# shellcheck source=shell.sh
. desktop/docker/session-tests/shell.sh
# shellcheck source=home_held.sh
. desktop/docker/session-tests/home_held.sh
trap rig_down EXIT

home_held_up 2
cargo build -q --manifest-path desktop/Cargo.toml --locked -p rig-probe --bin rig-click
CLICK="$PWD/desktop/target/debug/rig-click"
# The other screen, and its middle in the layout (1440x900 each, side by side).
OTHER=HEADLESS-1
OTHER_X=720
if [ "$HOME_OUTPUT" = HEADLESS-1 ]; then
  OTHER=HEADLESS-2
  OTHER_X=2160
fi
click_other() { "$CLICK" "$OTHER_X" 450 2880 900; }

for kind in normal fullscreen; do
  APP_TEXT="$RIG_RUNTIME/$kind.txt"
  args=(--record "$APP_TEXT" "Other $kind")
  [ "$kind" = fullscreen ] && args=(--fullscreen "${args[@]}")
  rig_spawn python3 "$TESTAPP" "${args[@]}" >"$RIG_OUT/testapp-$kind.log" 2>&1
  pid="$RIG_LAST_PID"
  expect_front "Other $kind" "the $kind app is in front"
  on_other() { shell_json '[t["outputs"] for t in s["toplevels"] if t["activated"]]' | grep -q "$OTHER"; }
  if ! on_other; then
    rig_window_to "$OTHER"
  fi
  rig_wait 'on_other' 10 || fail "$(shell_json 's["toplevels"]')" "on $OTHER" "the $kind app is on the other screen"
  sleep 0.5
  click_other
  rig_type "a"
  expect_typed "$APP_TEXT" "a" "a click into the $kind app on the other screen gives it the keyboard"

  rig_key super
  expect_line "Super: the keyboard is in the Ask Plutos line ($kind app on the other screen)"
  rig_type "q"
  rig_wait '[ "$(composer)" = "focused|q" ]' 10 || fail "$(composer)" "focused|q" "typing goes in the line"
  rig_key ctrl+a
  rig_key BackSpace

  click_other
  expect_line_let_go "a click on the $kind app on the other screen puts the home back"
  rig_type "c"
  expect_typed "$APP_TEXT" "ac" "and the $kind app has the keyboard"
  kill "$pid"
  rig_wait '[ "$(shell_json "len(s[\"toplevels\"])")" = 0 ]' 10 || fail "$(front)" "[]" "the $kind app closed"
done

rig_log "t_home_other_screen: ok"
