#!/usr/bin/env bash
# Runs inside the Android emulator job (android-test.yml): installs Shiori.apk, taps through
# the app with Maestro in English and then on a Chinese phone, and keeps screenshots and the log.
set -uo pipefail
out="$PWD/android-test"
mkdir -p "$out"
export PATH="$PATH:$HOME/.maestro/bin"
adb install -r Shiori.apk || exit 1
adb logcat -c
status=0
(cd "$out" && maestro test --format junit --output en.xml "$GITHUB_WORKSPACE/.github/maestro/en.yaml") || status=1
adb logcat -d > "$out/logcat-en.txt"

# switch the whole phone to Simplified Chinese (China), as a phone bought there would be
adb root >/dev/null 2>&1; sleep 3
adb shell "setprop persist.sys.locale zh-CN; setprop ctl.restart zygote"
sleep 5; adb wait-for-device
until [ "$(adb shell getprop sys.boot_completed | tr -d '\r')" = 1 ]; do sleep 2; done
sleep 10
echo "phone locale: $(adb shell getprop persist.sys.locale | tr -d '\r')"
adb logcat -c
(cd "$out" && maestro test --format junit --output zh.xml "$GITHUB_WORKSPACE/.github/maestro/zh.yaml") || status=1
adb logcat -d > "$out/logcat-zh.txt"

grep -hE "FATAL EXCEPTION|ReactNativeJS.*(Error|Warning)|AndroidRuntime: |E/ExoPlayer|E/AudioTrack" "$out"/logcat-*.txt | head -80 > "$out/problems.txt" || true
echo "--- problems in the log:"; cat "$out/problems.txt"
exit $status
