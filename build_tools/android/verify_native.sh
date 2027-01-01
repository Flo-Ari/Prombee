#!/usr/bin/env bash
set -euo pipefail
app=io.prombee.android
trap 'adb logcat -d > dist/android-logcat.txt' EXIT
adb logcat -c
adb install -r "$1"
launch() {
    adb shell am start -W -n "$app/.MainActivity" | grep 'Status: ok'
    sleep 6
    adb shell pidof "$app"
    adb shell dumpsys activity activities | grep -E "(topResumedActivity|mResumedActivity).*${app}/.MainActivity"
}
launch
adb exec-out screencap -p > dist/android-start.png
adb shell input keyevent HOME
sleep 2
launch
adb shell am force-stop "$app"
launch
adb exec-out screencap -p > dist/android-restart.png
