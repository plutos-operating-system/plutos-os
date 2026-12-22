#!/usr/bin/env bash
# Session test: the compositor the rig starts when RIG_LABWC is not set.
# - rig_default_is_the_fixed_stock_build: with os/pikko-labwc/out/stock built
#   (os/pikko-labwc/build-run.sh --stock), rig_up starts that labwc, not the
#   image's /usr/bin/labwc. Ubuntu's labwc runs on Ubuntu's wlroots 0.19.2,
#   whose shm allocator frees buffers without wlr_buffer_finish(): when an
#   output is unplugged its heap is corrupted, and lock and screens2 died
#   with "corrupted double-linked list" or "double free or corruption"
#   (os/pikko-labwc/wlroots-patches/0001, wlroots 4279ee50, in 0.19.3).
# - rig_default_says_when_it_falls_back: with no stock build, rig_up starts
#   the image's labwc and says why that is unsafe.
# Skipped when no stock build exists (the os-labwc job builds only the
# test-hook one).
# shellcheck source-path=SCRIPTDIR
set -euo pipefail
cd "$(dirname "$0")/../../.."
STOCK="$PWD/os/pikko-labwc/out/stock/usr/bin/labwc"
if [ ! -x "$STOCK" ]; then
  echo "SKIP: no stock labwc build (os/pikko-labwc/build-run.sh --stock)"
  exit 0
fi
unset RIG_LABWC RIG_TRUSTED
# shellcheck source=../rig/rig.sh
. desktop/docker/rig/rig.sh
trap rig_down EXIT

exe_of() { readlink -f "/proc/$1/exe"; }
mkdir -p "$RIG_OUT"

rig_up 2>"$RIG_OUT/rig-labwc.err"
rig_assert_eq "$(exe_of "$RIG_LABWC_PID")" "$(readlink -f "$STOCK")" "rig_default_is_the_fixed_stock_build"
rig_down

RIG_STOCK_LABWC=/nonexistent/labwc rig_up 2>"$RIG_OUT/rig-labwc.err"
rig_assert_eq "$(exe_of "$RIG_LABWC_PID")" "$(readlink -f "$(command -v labwc)")" "rig_default_says_when_it_falls_back: the image's labwc"
grep -q "wlroots 0.19.2" "$RIG_OUT/rig-labwc.err" ||
  rig_assert_eq "$(cat "$RIG_OUT/rig-labwc.err")" "a word about wlroots 0.19.2" "rig_default_says_when_it_falls_back: the warning"
