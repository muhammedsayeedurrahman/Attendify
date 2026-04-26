// Server-side Play Integrity token verification.
//
// Apply via: import { verifyPlayIntegrity } from './verify-android.js'
//
// Inside punch-commit.js, after auth + nonce verification:
//
//   if (process.env.REQUIRE_ATTESTATION === 'true' && payload.platform === 'android') {
//     const verdict = await verifyPlayIntegrity(payload.attestation_token, nonce);
//     if (!verdict.ok) {
//       await audit({ event_type: 'integrity.failed', ... });
//       return res.status(403).json({ error: 'integrity_failed', detail: verdict.reason });
//     }
//   }
//
// Required env:
//   GOOGLE_APPLICATION_CREDENTIALS_JSON  (service account JSON for the cloud
//                                         project linked to the app)
//   ANDROID_PACKAGE_NAME                 ("com.ab_rar_6024.attendance_mobile")

import { GoogleAuth } from "google-auth-library";

const REQUIRED_APP_VERDICT = "PLAY_RECOGNIZED";
const REQUIRED_DEVICE_VERDICTS = ["MEETS_DEVICE_INTEGRITY"];

let cachedAuth = null;
async function getAuthClient() {
    if (cachedAuth) return cachedAuth;
    const creds = JSON.parse(process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON);
    cachedAuth = new GoogleAuth({
        credentials: creds,
        scopes: ["https://www.googleapis.com/auth/playintegrity"],
    });
    return cachedAuth;
}

export async function verifyPlayIntegrity(token, expectedNonce) {
    if (!token) return { ok: false, reason: "missing_token" };

    try {
        const auth = await getAuthClient();
        const client = await auth.getClient();
        const url = `https://playintegrity.googleapis.com/v1/${process.env.ANDROID_PACKAGE_NAME}:decodeIntegrityToken`;

        const { data } = await client.request({
            url,
            method: "POST",
            data: { integrity_token: token },
        });

        const payload = data.tokenPayloadExternal;
        if (!payload) return { ok: false, reason: "no_payload" };

        // Replay protection: nonce must match what we issued.
        const nonceFromToken = payload.requestDetails?.nonce;
        if (nonceFromToken !== expectedNonce) {
            return { ok: false, reason: "nonce_mismatch" };
        }

        // App must be recognized (not modded, signed by you, distributed via Play).
        if (payload.appIntegrity?.appRecognitionVerdict !== REQUIRED_APP_VERDICT) {
            return { ok: false, reason: "app_not_recognized" };
        }

        // Device must meet integrity (not rooted, no Magisk, etc.).
        const deviceVerdicts = payload.deviceIntegrity?.deviceRecognitionVerdict || [];
        const meets = REQUIRED_DEVICE_VERDICTS.every((v) => deviceVerdicts.includes(v));
        if (!meets) {
            return {
                ok: false,
                reason: "device_integrity",
                verdicts: deviceVerdicts,
            };
        }

        // Account licensing — bought via Play Store with active license.
        if (payload.accountDetails?.appLicensingVerdict !== "LICENSED") {
            return { ok: false, reason: "not_licensed" };
        }

        return { ok: true, verdict: payload };
    } catch (err) {
        return { ok: false, reason: "verify_error", message: err.message };
    }
}
