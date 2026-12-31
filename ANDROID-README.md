# Planet U 0.4.3 — Android packaging source

This package adds a native Android WebView shell and a GitHub Actions workflow that builds a debug APK.

## Important deployment requirement
The Android shell asks for the HTTPS URL of the deployed Planet U web client. It then opens that site in a WebView. The APK does **not** contain or start the Node API, world server, or Neon database. Deploy `apps/web` and the API/world services separately, then enter the public HTTPS web URL in the app.

## Build APK with GitHub Actions
1. Push the full contents of this folder to a GitHub repository (not just the ZIP).
2. Open **Actions** → **Build Planet U Android APK** → **Run workflow**.
3. Download the `planet-u-debug-apk` artifact after the workflow succeeds.
4. Install `app-debug.apk` on an Android device. For distribution, configure signing and build a release APK/AAB.

## Local build
Requires JDK 17, Android SDK platform 35/build tools, and Gradle 8.9:
```bash
cd android
gradle assembleDebug
```

## Current limits
- This is a debug WebView wrapper, not a native 3D game engine.
- It requires an HTTPS-hosted web client and reachable game services.
- The existing game client uses Canvas 2D; this packaging step does not turn it into photorealistic 3D.
- No release signing key is included. Do not commit signing credentials.
- No APK has been built in this environment because Android SDK/Gradle are not available here.
