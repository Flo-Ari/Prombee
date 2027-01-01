#!/usr/bin/env bash
# Exercise the installed binary under Xvfb, including a window-manager close.
set -euo pipefail
export LIBGL_ALWAYS_SOFTWARE=1
export PROMBEE_DATA_DIR="$XDG_DATA_HOME/prombee/data"
openbox &
wm=$!
trap 'kill "$wm" 2>/dev/null || true' EXIT
sleep 1
for attempt in 1 2; do
    prombee &
    pid=$!
    window=$(timeout 30s xdotool search --sync --pid "$pid" | head -n 1)
    xdotool windowmap --sync "$window"
    xdotool windowactivate --sync "$window"
    sleep 2
    xdotool key --clearmodifiers alt+F4
    wait "$pid"
    test -s "$PROMBEE_DATA_DIR/library.json"
done
