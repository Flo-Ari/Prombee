#!/bin/sh
# Included in the DMG and .app. Preserve all collections and application data.
set -eu
/usr/bin/osascript -e 'display dialog "移除 Applications 中的 Prombee？词集、附件和用户数据将保留。请先退出提示蜂。" buttons {"取消", "移除"} default button "取消" cancel button "取消"' >/dev/null
/usr/bin/osascript -e 'tell application "Finder"' -e 'if exists POSIX file "/Applications/Prombee.app" then delete POSIX file "/Applications/Prombee.app"' -e 'if exists POSIX file ((POSIX path of (path to home folder)) & "Applications/Prombee.app") then delete POSIX file ((POSIX path of (path to home folder)) & "Applications/Prombee.app")' -e 'end tell'
