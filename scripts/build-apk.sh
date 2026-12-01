#!/bin/bash
# Standalone test APK: release variant (JS bundled, Hermes), signed with the debug keystore,
# arm64-v8a only, at low priority with a 30-minute cap. Installs and runs without Metro.
# Needs JAVA_HOME and ANDROID_HOME in the environment.
# Usage: npm run build:apk [out.apk]   (ARCHS, WORKERS, CLEAN=1 optional)
set -euo pipefail
cd "$(dirname "$0")/.."
# The chat names the model's provider and its retention in its consent screen. Until those words are confirmed,
# src/honk/consent.ts keeps the chat hidden (ASK_COACH_ENABLED = RETENTION_CONFIRMED), so the APK can be built.
# REPR_ALLOW_UNCONFIRMED_CONSENT=1 overrides this for a build with the chat enabled.
if ! grep -qE '^export const ASK_COACH_ENABLED = RETENTION_CONFIRMED$' src/honk/consent.ts; then
  echo "build-apk: refusing. ASK_COACH_ENABLED in src/honk/consent.ts is no longer tied to RETENTION_CONFIRMED, so Ask coach could ship with unconfirmed consent wording." >&2
  if [ -z "${REPR_ALLOW_UNCONFIRMED_CONSENT:-}" ]; then exit 1; fi
fi
if grep -q 'RETENTION_CONFIRMED = true' src/honk/consent.ts; then
  :
elif [ -n "${REPR_ALLOW_UNCONFIRMED_CONSENT:-}" ]; then
  echo "build-apk: REPR_ALLOW_UNCONFIRMED_CONSENT set; Ask coach stays hidden unless ASK_COACH_ENABLED is changed by hand."
else
  echo "Ask coach is hidden in this build (consent not confirmed)"
fi
OUT="${1:-android/app-test.apk}"
# JAVA_HOME (a JDK) and ANDROID_HOME (the Android SDK) come from the environment.
: "${JAVA_HOME:?set JAVA_HOME to a JDK, for example JAVA_HOME=/path/to/jdk}"
: "${ANDROID_HOME:?set ANDROID_HOME to the Android SDK, for example ANDROID_HOME=/path/to/android-sdk}"
export NODE_ENV=production EXPO_NO_TELEMETRY=1
export PATH="$JAVA_HOME/bin:$PATH"
# a project generated before allowBackup was turned off must be regenerated, or health data goes to Google backup
if grep -q 'allowBackup="true"' android/app/src/main/AndroidManifest.xml 2>/dev/null; then CLEAN=1; fi
# a project generated before app.json, app.config.*, package.json or a config plugin last changed lacks what they add (a <queries> entry, an intent filter):
# regenerate when any of them is newer than the generated manifest, or the APK silently ships without the change
if [ -f android/app/src/main/AndroidManifest.xml ] && [ -n "$(find app.json app.config.* package.json plugins -newer android/app/src/main/AndroidManifest.xml -print -quit 2>/dev/null)" ]; then CLEAN=1; fi
if [ -n "${CLEAN:-}" ] || [ ! -d android ]; then
  nice -n 15 npx expo prebuild --platform android --clean --no-install >/dev/null
fi
# The release build type signs with signingConfigs.debug (android/app/debug.keystore).
# ionice -c3 can fail with EPERM in some environments: use it only where it works
IONICE=""
if command -v ionice >/dev/null 2>&1 && ionice -c3 true 2>/dev/null; then IONICE="ionice -c3"; fi
(cd android && nice -n 15 $IONICE timeout 1800 ./gradlew --no-daemon -q --max-workers="${WORKERS:-2}" assembleRelease -PreactNativeArchitectures="${ARCHS:-arm64-v8a}")
cp android/app/build/outputs/apk/release/app-release.apk "$OUT"; ls -la "$OUT"; echo "$PWD/$OUT"
