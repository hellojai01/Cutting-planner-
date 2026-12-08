# CUTTING PLANNER — Android APK Build Guide

This project includes a configured Capacitor Android native wrapper under `android/` synced with the Vite web build (`dist/`).

## Prerequisites (Local Build Machine)

1. **Node.js 20+** and `npm`
2. **Java Development Kit (JDK 17)** (`java -version`)
3. **Android Studio** (or Android SDK Command-Line Tools with Android SDK Platform 34+, Build-Tools, and `ANDROID_HOME` configured)

> Note: This hosted workspace container does not include JDK/Gradle/Android SDK, so binary `.apk` compilation must be run on your local machine or CI runner with Android Studio / JDK 17.

---

## 1. Set Production API URL for APK

Unlike browser/PWA (which serves from the same origin), the Android APK loads assets locally from `https://localhost` inside WebView and makes API requests to your deployed backend server.

Create a `.env.production` or pass `VITE_API_BASE_URL` at build time:

```bash
VITE_API_BASE_URL=https://cutting-planner.ai.studio npm run build
npx cap sync android
```

---

## 2. Build Debug APK (Command Line)

```bash
npm install
VITE_API_BASE_URL=https://cutting-planner.ai.studio npm run build
npx cap sync android
cd android
./gradlew assembleDebug
```

Output APK:
`android/app/build/outputs/apk/debug/app-debug.apk`

Install onto a connected Android device via USB debugging:
```bash
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

---

## 3. Build Signed Release APK / AAB (Play Store or Direct Distribution)

### A. Generate Release Keystore (once)
```bash
keytool -genkey -v -keystore cutting-planner-release.keystore \
  -alias cuttingplanner -keyalg RSA -keysize 2048 -validity 10000
```

### B. Build via Android Studio
```bash
npx cap open android
```
Then in Android Studio:
1. Wait for Gradle sync to finish.
2. Choose **Build -> Generate Signed Bundle / APK...**
3. Select **APK** (for direct install) or **Android App Bundle** (for Google Play).
4. Pick your `.keystore` file, alias, and passwords, then build **release**.

### C. Or Build via Gradle CLI
Configure signing properties in `android/app/build.gradle` (reading passwords from environment variables or a local git-ignored `keystore.properties`) and run:
```bash
cd android
./gradlew assembleRelease
```

Signed APK output:
`android/app/build/outputs/apk/release/app-release.apk`
