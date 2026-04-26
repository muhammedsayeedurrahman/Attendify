import crypto from "node:crypto";
import { canonicalize } from "./canonicalize.js";

// Per-session secret is derived at login by HMAC-SHA256(pepper, user_id || login_time).
// The base64-encoded result is sent to the mobile client and stored in expo-secure-store
// as the punch session secret. Server stores the same secret in a short-lived row
// (or in Redis with a TTL) keyed by user.

export function deriveSessionSecret(pepperBase64, userId, loginTimestamp) {
  const pepper = Buffer.from(pepperBase64, "base64");
  return crypto
    .createHmac("sha256", pepper)
    .update(`${userId}|${loginTimestamp}`)
    .digest("base64");
}

export function verifyPunchSignature({ secretBase64, nonce, payload, signatureHex }) {
  if (!secretBase64 || !nonce || !signatureHex) return false;
  const message = nonce + "." + canonicalize(payload);
  const expected = crypto
    .createHmac("sha256", Buffer.from(secretBase64, "base64"))
    .update(message)
    .digest("hex");

  // Constant-time comparison to prevent timing attacks.
  if (expected.length !== signatureHex.length) return false;
  return crypto.timingSafeEqual(
    Buffer.from(expected, "hex"),
    Buffer.from(signatureHex, "hex")
  );
}

export function generateNonce() {
  return crypto.randomBytes(16).toString("hex");
}
