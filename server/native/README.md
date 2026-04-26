# Native Attestation Modules

Production-grade Kotlin (Android) and Swift (iOS) modules for Play Integrity and App Attest. **These are NOT used by Expo Go** — you must run `npx expo prebuild` first to generate native projects, then drop these files in.

## Files

| Path | Purpose |
|---|---|
| `android/AttendifyIntegrityModule.kt` | React Native bridge → Google Play Integrity API |
| `android/AttendifyIntegrityPackage.kt` | Auto-registration of the module |
| `ios/AttendifyAttestModule.swift` | React Native bridge → DCAppAttestService |
| `ios/AttendifyAttestModule.m` | Objective-C bridging header |
| `server/verify-android.js` | Server-side Play Integrity token verification |
| `server/verify-ios.js` | Server-side App Attest verification |

## Install path (after `expo prebuild`)

```
android/app/src/main/java/com/yourpkg/AttendifyIntegrityModule.kt
android/app/src/main/java/com/yourpkg/AttendifyIntegrityPackage.kt
android/app/src/main/java/com/yourpkg/MainApplication.kt        # add package
android/app/build.gradle                                          # add dep
ios/Attendify/AttendifyAttestModule.swift
ios/Attendify/AttendifyAttestModule.m
ios/Attendify/Attendify-Bridging-Header.h                         # if not present
ios/Attendify.entitlements                                        # add appattest
```

## Wiring it from JS

After install, [lib/attestation.js](../../lib/attestation.js) should be replaced with a thin native bridge:

```js
import { NativeModules, Platform } from "react-native";

export async function getAttestationToken({ nonce } = {}) {
    if (Platform.OS === "android") {
        const token = await NativeModules.AttendifyIntegrity.requestIntegrityToken(nonce);
        return { ok: true, token, platform: "android", mode: "play_integrity" };
    }
    if (Platform.OS === "ios") {
        const token = await NativeModules.AttendifyAttest.attestKey(nonce);
        return { ok: true, token, platform: "ios", mode: "app_attest" };
    }
    return { ok: false, message: "Unsupported platform" };
}
```

## Server verification

After mobile sends `attestation_token` in the punch payload, server calls Google's / Apple's verification API:

- **Android:** `playintegrity.googleapis.com/v1/{packageName}:decodeIntegrityToken` — returns app integrity, device integrity, and account details.
- **iOS:** download Apple's published public keys, verify the attestation statement chain back to Apple's root.

See [server/verify-android.js](server/verify-android.js) and [server/verify-ios.js](server/verify-ios.js).
