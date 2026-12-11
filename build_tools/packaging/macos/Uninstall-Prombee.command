#!/bin/sh
# Included in the DMG and .app. Cleanup runs before removing the bundled runtime.
set -eu
/usr/bin/osascript -e 'display dialog "卸载提示蜂并删除本地词集、附件、设置和缓存？请先退出软件并另存需要保留的文档。" buttons {"取消", "卸载"} default button "取消" cancel button "取消"' >/dev/null
for app in /Applications/Prombee.app "$HOME/Applications/Prombee.app"; do
  if [ -x "$app/Contents/MacOS/Prombee" ]; then
    "$app/Contents/MacOS/Prombee" --uninstall-data
    /bin/rm -rf "$app"
  fi
done
