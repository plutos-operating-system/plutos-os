#!/usr/bin/env bash
# Produces pikko-browser.xpi and pikko-theme.xpi in OUT_DIR (default out/xpi).
#   desktop/browser/sign.sh [OUT_DIR]
# With WEB_EXT_API_KEY and WEB_EXT_API_SECRET in the environment, each add-on is
# signed with `web-ext sign --channel=unlisted`. Without them, or if signing
# fails, the xpi is left unsigned and the script prints UNSIGNED. It always
# exits 0 and never prints the key or the secret. build-deb.sh ships the xpis
# from OUT_DIR when PIKKO_XPI_DIR points at it.
set -uo pipefail
cd "$(dirname "$0")/../.."
OUT=${1:-out/xpi}
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

SIGN=1
if [ -z "${WEB_EXT_API_KEY:-}" ] || [ -z "${WEB_EXT_API_SECRET:-}" ]; then
  SIGN=0
  echo "UNSIGNED: WEB_EXT_API_KEY / WEB_EXT_API_SECRET are not set"
fi

# The page tools as they ship: their PAP scripts are built from TypeScript
# (desktop/ui/dist-addon; `cd desktop/ui && npm ci && PIKKO_UI_ONLY=addon node build.mjs`).
desktop/browser/stage-extension.sh "$WORK/extension" || {
  echo "UNSIGNED: the page tools' scripts are not built"
  exit 0
}

for pair in extension:pikko-browser theme:pikko-theme; do
  dir=${pair%%:*}
  name=${pair##*:}
  src=desktop/browser/$dir
  [ "$dir" = extension ] && src=$WORK/extension
  dest=$OUT/$name.xpi
  signed=0
  if [ "$SIGN" = 1 ]; then
    art=$WORK/$name
    mkdir -p "$art"
    # web-ext reads the credentials from the environment; they are not
    # passed as arguments and the tool's output is not echoed.
    if npx --yes web-ext sign --channel=unlisted --source-dir "$src" \
        --artifacts-dir "$art" >"$WORK/$name.log" 2>&1; then
      xpi=$(find "$art" -name '*.xpi' -type f | head -n 1)
      if [ -n "$xpi" ]; then
        cp "$xpi" "$dest"
        signed=1
        echo "SIGNED: $name.xpi"
      fi
    fi
    [ "$signed" = 1 ] || echo "UNSIGNED: signing $name failed; the log is not printed because it may name credentials"
  fi
  if [ "$signed" = 0 ]; then
    rm -f "$dest"
    (cd "$src" && zip -q -X -r "$dest" .)
    echo "UNSIGNED: $name.xpi"
  fi
done
exit 0
