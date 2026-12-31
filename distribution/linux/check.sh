#!/bin/bash
# Run only our installed launcher, inside a new X server, session bus and home.
set -euo pipefail
cd "$(dirname "$0")"
test "$(id -u)" != 0
test -x /usr/bin/codex-maid-widget
test ! -u /opt/codex-maid-widget/chrome-sandbox
test -s /usr/share/doc/codex-maid-widget/copyright
test "$(stat -c '%u:%a' /opt/codex-maid-widget)" = 0:755
unsafe_entry=$(find /opt/codex-maid-widget \( ! -type f ! -type d -o ! -uid 0 -o -perm /6022 \) -print -quit)
if [ -n "$unsafe_entry" ]; then
  echo "Unexpected type, owner or permissions in installed application" >&2
  exit 1
fi
desktop-file-validate /usr/share/applications/io.github.feeesack.CodexMaidWidget.desktop
profile=$(realpath -- "$(mktemp -d --tmpdir codex-maid-linux.XXXXXXXX)")
test -d "$profile"
test "${profile##*/}" != ""
trap 'rm -rf -- "$profile"' EXIT
mkdir -m 700 "$profile"/{run,tmp,cache,config,data}
env -i HOME="$profile" CODEX_MAID_X11_TEST_HOME="$profile" PATH=/usr/bin:/bin LANG=C.UTF-8 USER="$(id -un)" \
  XDG_CONFIG_HOME="$profile/config" XDG_DATA_HOME="$profile/data" \
  XDG_CACHE_HOME="$profile/cache" XDG_RUNTIME_DIR="$profile/run" \
  XDG_SESSION_TYPE=x11 TMPDIR="$profile/tmp" NO_AT_BRIDGE=1 \
  dbus-run-session -- xvfb-run -a -s '-screen 0 1280x800x24 -nolisten tcp' \
  bash -ec '
    openbox >"$HOME/wm.log" 2>&1 & wm=$!
    xcompmgr -n >"$HOME/compositor.log" 2>&1 & compositor=$!
    trap "kill $wm $compositor 2>/dev/null || true" EXIT
    python3 -u check.py
  '
if [ -n "${CODEX_MAID_TEST_OUTPUT:-}" ]; then
  mkdir -p "$CODEX_MAID_TEST_OUTPUT"
  cp "$profile"/demo*.png "$CODEX_MAID_TEST_OUTPUT/"
fi
