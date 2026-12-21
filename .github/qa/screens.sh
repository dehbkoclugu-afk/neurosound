set -euo pipefail
mkdir -p shots
pkg=com.dehbkoclugu.neurosound
adb install android/app/build/outputs/apk/release/app-release.apk
adb shell wm size 1080x2400
adb shell wm density 420
adb shell cmd uimode night yes
adb logcat -c
trap 'adb logcat -d -s ReactNativeJS:E AndroidRuntime:E | tail -80' EXIT
for mode in 0 1; do
  adb shell am force-stop "$pkg"
  adb shell am start -W -a android.intent.action.VIEW -d "neurosound://paywall?offer=$mode" -n "$pkg/.MainActivity"
  sleep 9
  adb exec-out screencap -p > "shots/paywall-$mode.png"
  adb shell uiautomator dump /sdcard/view.xml
  adb pull /sdcard/view.xml "shots/view-$mode.xml"
  adb shell pidof "$pkg"
  adb shell input swipe 520 1660 520 450 450
  sleep 2
  adb exec-out screencap -p > "shots/details-$mode.png"
done
grep -q 'Ücretsiz denemeyi başlat' shots/view-0.xml
grep -q 'İlk yıl %50 indirim' shots/view-1.xml
grep -q '250,00' shots/view-1.xml
grep -q '499,99' shots/view-1.xml
grep -q 'Tüm frekansları aç' shots/view-0.xml
grep -q 'Tüm frekansları aç' shots/view-1.xml
