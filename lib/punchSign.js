// Replay-protection client.
//
// Flow:
//   1. POST /punch/init  → server returns { nonce, server_time, expires_in_ms }
//   2. Client signs HMAC-SHA256 over canonical JSON of the punch payload
//      using a per-session secret stored in expo-secure-store at login.
//   3. POST /punch/commit { payload, nonce, signature } → server verifies.
//
// Server NEVER trusts client timestamps. Server's own clock is authoritative.
// Nonce expires in 30s and is single-use.
//
// The session secret is issued by the server at login and must never be
// committed to the device beyond expo-secure-store. If secure store is
// unavailable, this lib refuses to sign — better to fail closed than
// silently degrade replay protection.

import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";

const SESSION_SECRET_KEY = "attendify.punch.session_secret";

export async function setSessionSecret(secretBase64) {
  if (!secretBase64) {
    throw new Error("setSessionSecret called with empty secret");
  }
  await SecureStore.setItemAsync(SESSION_SECRET_KEY, secretBase64, {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
}

export async function clearSessionSecret() {
  await SecureStore.deleteItemAsync(SESSION_SECRET_KEY);
}

async function getSessionSecret() {
  const secret = await SecureStore.getItemAsync(SESSION_SECRET_KEY);
  if (!secret) {
    throw new Error(
      "Punch session secret not found. Log in again to refresh."
    );
  }
  return secret;
}

// Canonical JSON serialization: keys sorted, no whitespace.
// Server must use the EXACT same canonicalization or signatures won't match.
export function canonicalize(obj) {
  if (obj === null || typeof obj !== "object") {
    return JSON.stringify(obj);
  }
  if (Array.isArray(obj)) {
    return "[" + obj.map(canonicalize).join(",") + "]";
  }
  const keys = Object.keys(obj).sort();
  return (
    "{" +
    keys
      .map((k) => JSON.stringify(k) + ":" + canonicalize(obj[k]))
      .join(",") +
    "}"
  );
}

export async function signPunchPayload({ nonce, payload }) {
  if (!nonce) throw new Error("nonce required");
  if (!payload) throw new Error("payload required");

  const secret = await getSessionSecret();
  const message = nonce + "." + canonicalize(payload);

  // HMAC-SHA256(secret, message) — expo-crypto exposes digestStringAsync,
  // which is plain SHA — not HMAC. We construct HMAC manually using the
  // standard ipad/opad construction. Block size for SHA-256 is 64 bytes.
  return await hmacSha256(secret, message);
}

async function hmacSha256(secretBase64, message) {
  const blockSize = 64;
  const keyBytes = base64ToBytes(secretBase64);

  let key = keyBytes;
  if (key.length > blockSize) {
    const hashed = await Crypto.digestStringAsync(
      Crypto.CryptoDigestAlgorithm.SHA256,
      bytesToString(key),
      { encoding: Crypto.CryptoEncoding.HEX }
    );
    key = hexToBytes(hashed);
  }
  if (key.length < blockSize) {
    const padded = new Uint8Array(blockSize);
    padded.set(key);
    key = padded;
  }

  const oKeyPad = new Uint8Array(blockSize);
  const iKeyPad = new Uint8Array(blockSize);
  for (let i = 0; i < blockSize; i++) {
    oKeyPad[i] = key[i] ^ 0x5c;
    iKeyPad[i] = key[i] ^ 0x36;
  }

  const innerHex = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    bytesToString(iKeyPad) + message,
    { encoding: Crypto.CryptoEncoding.HEX }
  );
  const outerHex = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    bytesToString(oKeyPad) + hexToString(innerHex),
    { encoding: Crypto.CryptoEncoding.HEX }
  );

  return outerHex;
}

function base64ToBytes(b64) {
  // Use atob via Buffer-shim path; React Native polyfills atob in newer SDKs.
  if (typeof atob === "undefined") {
    throw new Error("atob not available — install react-native-quick-base64 or use a polyfill.");
  }
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToString(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return s;
}

function hexToBytes(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.substr(i * 2, 2), 16);
  }
  return out;
}

function hexToString(hex) {
  return bytesToString(hexToBytes(hex));
}
