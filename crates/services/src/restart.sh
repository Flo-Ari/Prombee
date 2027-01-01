#!/bin/sh
set -eu
old_pid=$1
target=$2
stage=$3
data_dir=$4
export PROMBEE_DATA_DIR="$data_dir"
attempt=0
while kill -0 "$old_pid" 2>/dev/null; do
  attempt=$((attempt + 1))
  [ "$attempt" -lt 180 ] || exit 1
  sleep 1
done
if [ "$target" = /usr/bin/prombee ] && [ -x /usr/bin/gio ] && [ -f /usr/share/applications/prombee.desktop ]; then
  /usr/bin/gio launch /usr/share/applications/prombee.desktop &
else
  "$target" --data-dir "$data_dir" &
fi
