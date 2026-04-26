// SSL certificate pinning configuration.
//
// Status: NOT FUNCTIONAL in Expo Go. The bare React Native networking layer
// cannot pin certificates without a native module. This file documents the
// intended configuration and provides a wrapper that's a no-op until a custom
// dev build is created.
//
// Why pin at all: prevents MITM attacks where an attacker installs a custom
// root CA on the phone (parental control, corporate MDM, malware) and
// intercepts/modifies your API traffic. With root + Frida, pinning can still
// be bypassed — but it raises the cost from "trivial" to "needs native code
// instrumentation."
//
// To enable real pinning:
//   1. `npx expo prebuild` to generate native projects.
//   2. `npm install react-native-ssl-pinning`
//   3. Replace `fetch` calls in api.js with the pinned client below.
//   4. Pin TWO hashes: leaf cert AND intermediate. Cert rotation safety.
//
// Get the SHA-256 fingerprint of your Vercel cert:
//   openssl s_client -connect attendancesystemmobile.vercel.app:443 \
//     -servername attendancesystemmobile.vercel.app < /dev/null 2>/dev/null \
//   | openssl x509 -noout -fingerprint -sha256
//
// Format hashes as base64 for the library:
//   echo -n "FP_HEX_NO_COLONS" | xxd -r -p | base64

import { Platform } from "react-native";

// Pin set — REPLACE with your actual cert hashes before shipping a custom
// dev build. Bake at least 3 (current + 2 future rotations) to avoid
// breaking the app when Vercel rotates LE certs every 60 days.
export const PIN_SET = [
    // Example — REPLACE:
    // "sha256/ABC123...base64...",
    // "sha256/DEF456...base64...",
];

export const PINNING_ENABLED = PIN_SET.length > 0;

export async function pinnedFetch(url, opts = {}) {
    if (!PINNING_ENABLED) {
        // No pins configured — fall back to standard fetch. Documented and
        // safe for development; flag in OPERATIONAL_RUNBOOK as a "todo before
        // production custom build."
        return fetch(url, opts);
    }

    // Real implementation, gated behind a dynamic require so Expo Go
    // doesn't crash trying to load a native module that isn't there.
    try {
        // eslint-disable-next-line global-require
        const sslPinning = require("react-native-ssl-pinning");
        return sslPinning.fetch(url, {
            ...opts,
            sslPinning: { certs: PIN_SET },
        });
    } catch (err) {
        if (__DEV__) {
            console.warn(
                "react-native-ssl-pinning not available. Custom dev build required. Falling back to plain fetch.",
                err.message
            );
            return fetch(url, opts);
        }
        // In production, fail closed.
        throw new Error("SSL pinning module unavailable in production build.");
    }
}

export function getPinningStatus() {
    return {
        enabled: PINNING_ENABLED,
        platform: Platform.OS,
        pin_count: PIN_SET.length,
    };
}
