// Server-side App Attest verification.
//
// Apple does NOT provide a managed verification API — you must validate the
// attestation statement yourself per Apple's spec:
//   https://developer.apple.com/documentation/devicecheck/validating_apps_that_connect_to_your_server
//
// Steps (per Apple):
//   1. Decode the attestation CBOR.
//   2. Verify the X.509 cert chain leads back to Apple's App Attest root.
//   3. Confirm the keyId in the credCert matches what the client sent.
//   4. Verify the authData fields:
//      - rpId hash matches SHA256(your bundle ID).
//      - aaguid is "appattestdevelop" (sandbox) or "appattest" (production).
//      - clientDataHash matches SHA256(nonce sent by server).
//      - counter is 0 on first attestation.
//   5. On subsequent calls (assertion), verify the signed payload + counter
//      strictly increasing.
//
// This is heavy crypto. For production, use the maintained npm package
// `node-app-attest` which implements the full spec.

import { AppAttest } from "node-app-attest";
import crypto from "node:crypto";

const APP_BUNDLE_ID = process.env.IOS_BUNDLE_ID; // e.g. "com.attendify.app"
const APPLE_ENV = process.env.APP_ATTEST_ENV || "production"; // or "sandbox"

const attest = new AppAttest({
    appId: APP_BUNDLE_ID,
    development: APPLE_ENV === "sandbox",
});

// First-attestation verification.
export async function verifyAppAttest({ keyId, attestation, nonce }) {
    if (!keyId || !attestation || !nonce) {
        return { ok: false, reason: "missing_fields" };
    }

    try {
        const challenge = crypto
            .createHash("sha256")
            .update(Buffer.from(nonce, "hex"))
            .digest();

        const result = await attest.verifyAttestation({
            attestation: Buffer.from(attestation, "base64"),
            challenge,
            keyId: Buffer.from(keyId, "base64"),
        });

        // result includes: receipt (for fraud-detection ping), publicKey
        // (cache for assertion verification later)
        return {
            ok: true,
            keyId,
            receipt: result.receipt?.toString("base64"),
            publicKey: result.publicKey?.toString("base64"),
        };
    } catch (err) {
        return { ok: false, reason: "verify_error", message: err.message };
    }
}

// Subsequent assertion verification (cheaper — use after first attestation
// and after persisting the publicKey + counter for that keyId).
export async function verifyAssertion({
    keyId,
    publicKeyBase64,
    assertion,
    payload,
    expectedCounter,
}) {
    try {
        const clientDataHash = crypto
            .createHash("sha256")
            .update(payload, "utf8")
            .digest();

        const result = await attest.verifyAssertion({
            assertion: Buffer.from(assertion, "base64"),
            publicKey: Buffer.from(publicKeyBase64, "base64"),
            clientDataHash,
            previousCounter: expectedCounter ?? 0,
        });

        if (result.counter <= (expectedCounter ?? 0)) {
            return { ok: false, reason: "counter_replay" };
        }

        return { ok: true, counter: result.counter };
    } catch (err) {
        return { ok: false, reason: "assertion_error", message: err.message };
    }
}
