#!/usr/bin/env bash
# Runs inside the Android emulator job (android-test.yml): installs Shiori.apk, taps through
# the app with Maestro in English and then on a Chinese phone, and keeps screenshots and the log.
set -uo pipefail
out="$PWD/android-test"
mkdir -p "$out"
export PATH="$PATH:$HOME/.maestro/bin"
shot() { adb exec-out screencap -p > "$out/$1.png"; }
adb install -r Shiori.apk || exit 1
# a slow emulator shows "Pixel Launcher isn't responding" over the app: hide such dialogs
adb shell settings put global hide_error_dialogs 1
# a fresh emulator may show a system dialog; close it, then a first launch to warm up
adb shell am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS >/dev/null 2>&1
adb logcat -c
adb shell monkey -p au.com.elecx.shiori -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1
sleep 25
shot en-00-first-launch
adb shell am force-stop au.com.elecx.shiori
status=0
(cd "$out" && maestro test --test-output-dir "$out/maestro-en" --format junit --output en.xml "$GITHUB_WORKSPACE/.github/maestro/en.yaml") || { status=1; shot en-zz-failed; }
adb logcat -d > "$out/logcat-en.txt"
adb shell dumpsys alarm 2>/dev/null | grep -A3 "au.com.elecx.shiori" | head -40 > "$out/alarms-en.txt" || true
echo "--- scheduled reminders (alarms):"; grep -c "au.com.elecx.shiori" "$out/alarms-en.txt" || true

# switch the whole phone to Simplified Chinese (China), as a phone bought there would be
adb root >/dev/null 2>&1; sleep 3
adb shell "setprop persist.sys.locale zh-CN; setprop ctl.restart zygote"
sleep 5; adb wait-for-device
until [ "$(adb shell getprop sys.boot_completed | tr -d '\r')" = 1 ]; do sleep 2; done
sleep 10
echo "phone locale: $(adb shell getprop persist.sys.locale | tr -d '\r')"
adb logcat -c
adb shell am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS >/dev/null 2>&1
(cd "$out" && maestro test --test-output-dir "$out/maestro-zh" --format junit --output zh.xml "$GITHUB_WORKSPACE/.github/maestro/zh.yaml") || { status=1; shot zh-zz-failed; }
adb logcat -d > "$out/logcat-zh.txt"

# Maestro keeps screenshots in its output folder or next to the flows, by version: gather them
find "$out" "$GITHUB_WORKSPACE/.github/maestro" "$HOME/.maestro/tests" -name '*.png' 2>/dev/null | while read -r f; do
  case "$(basename "$f")" in en-*|zh-*) cp -n "$f" "$out/" ;; esac
done
grep -hE "FATAL EXCEPTION|ReactNativeJS.*(Error|Warning)|AndroidRuntime: |E/ExoPlayer|E/AudioTrack" "$out"/logcat-*.txt | head -80 > "$out/problems.txt" || true
echo "--- problems in the log:"; cat "$out/problems.txt"
exit $status
