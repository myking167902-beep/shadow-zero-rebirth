# SHADOW ZERO: REBIRTH — Android project

This folder wraps the HTML game build (`android-project/www/index.html`) in a native Android app with
Capacitor. GitHub builds the APK for you. You do not need Android Studio on your computer.

## What is inside the repository

```
.github/workflows/android.yml     GitHub Action that builds the APK
android-project/package.json      Capacitor 7 dependencies and scripts
android-project/capacitor.config.json   app id, app name, web folder
android-project/www/index.html    the game (Stage 16 build, single file)
android-project/www/vendor/       Three.js r187 (MIT) stored inside the app, no internet needed
android-project/www/assets/       character model (CC0 "RobotExpressive"), stored inside the app
```

## Build the APK with GitHub (no coding needed)

1. Make a free account at github.com.
2. Click **+** (top right) -> **New repository**. Give it a name, for example `shadow-zero-rebirth`.
   Choose **Public** or **Private**, then click **Create repository**.
3. On the new repository page click **uploading an existing file**.
4. Extract this zip on your computer.
5. Open the extracted folder. Select **everything inside it**:
   - `.github` folder (it may be hidden; enable "show hidden files")
   - `android-project` folder
6. Drag both into the GitHub upload page and click **Commit changes**.
   Keep this structure: `.github` must sit in the repository root, and `android-project` next to it.
7. Open the **Actions** tab of the repository. The workflow **Build Android APK** starts by itself.
   If it does not, click it and press **Run workflow**.
8. Wait 5 to 12 minutes. When the green check appears, open the finished run.
9. Scroll to **Artifacts** and download `shadow-zero-rebirth-apk`.
   It is a zip file. Extract it to get `app-debug.apk`.

## Install on the phone

1. Copy `app-debug.apk` to the phone (or download it on the phone).
2. Open it. Android asks to allow installs from this source. Allow it.
3. Install and open **Shadow Zero Rebirth**.

This is a debug build, so Android shows a normal "unknown source" warning. It is not on Google Play.

## Notes

- The APK is small (about 15-25 MB). The big content (full city, vehicles, audio, missions) is added
  in later stages. The APK grows as stages are added.
- The app needs no internet for the current build: Three.js and the character model are bundled.
- Minimum Android version: 6.0 (Capacitor 7 default).
- If the build fails, open the failed step in the Actions log and send the error text.
