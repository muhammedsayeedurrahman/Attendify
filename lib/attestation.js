// Device attestation (Play Integrity on Android, App Attest on iOS).
//
// Status: STUB. Cannot ship real attestation without:
//   - Ejecting from Expo Go to a custom dev client (`expo prebuild`)
//   - Adding native modules:
//       Android → `react-native-google-play-integrity` or custom Kotlin
//       iOS     → `DCAppAttestService` via Swift module
//   - Google Cloud project with Play Integrity API enabled + linked
//     application identifier
//   - Apple Developer enrollment with App Attest entitlement
//
// This stub returns `{ ok: true, token: null }` in dev so the app keeps
// working without attestation. The server should treat a null token as
// "attestation not available" and decide policy: in dev/test, allow; in
// prod, reject and require a real token.
//
// To wire real attestation:
//   1. `npx expo prebuild` to generate native projects.
//   2. Install the native module of your choice.
//   3. Replace getAttestationToken() below to call the native bridge.
//   4. Configure your server to verify tokens via Google's / Apple's API.
//
// See [OPERATIONAL_RUNBOOK.md](../OPERATIONAL_RUNBOOK.md) for setup steps.

import { Platform } from "react-native";
import Constants from "expo-constants";

const ATTESTATION_REQUIRED_IN_PROD =
    process.env.EXPO_PUBLIC_REQUIRE_ATTESTATION === "true";

export async function getAttestationToken() {
    // Expo Go cannot call native attestation modules. In a custom dev build,
    // detect via the absence of expo-go and call the real native bridge.
    const isExpoGo = Constants.executionEnvironment === "storeClient";

    if (isExpoGo) {
        return {
            ok: true,
            token: null,
            platform: Platform.OS,
            mode: "stub_expo_go",
            message:
                "Expo Go cannot generate Play Integrity / App Attest tokens. Use a custom dev build for real attestation.",
        };
    }

    // Custom dev build path — real implementations would import here, e.g.:
    //   import PlayIntegrity from 'react-native-google-play-integrity';
    //   const token = await PlayIntegrity.requestIntegrityToken({ nonce });
    //
    // For now, still return stub to keep the app functional until the user
    // wires the native module per OPERATIONAL_RUNBOOK.md.
    return {
        ok: true,
        token: null,
        platform: Platform.OS,
        mode: "stub_native_module_not_wired",
        message: "Attestation native module not wired. See OPERATIONAL_RUNBOOK.md.",
    };
}

// Caller policy helper: should this punch be blocked because attestation is
// unavailable? Depends on environment configuration.
export function shouldBlockOnMissingAttestation(token) {
    if (token) return false;
    if (!ATTESTATION_REQUIRED_IN_PROD) return false;
    if (typeof __DEV__ !== "undefined" && __DEV__) return false;
    return true;
}
