// Biometric gate for sensitive actions (punch in/out, session creation).
// Forces fingerprint/face authentication at the moment of action — not just
// at login — so that a friend holding an unlocked phone cannot punch.
//
// Policy: biometric is REQUIRED for attendance actions. Devices without
// biometric hardware or with no enrollment cannot perform attendance — by
// design. This is enforced at every call site. Users on such devices must
// either enroll biometric in OS settings, or contact admin for a manual
// process. Do NOT silently fall back to a PIN — that defeats the entire
// purpose of binding the punch to a person.
//
// Returns:
//   { ok: true }                                — auth succeeded
//   { ok: false, reason, message, blocking }    — auth failed
//
// `blocking: true` indicates a permanent device condition (no hardware /
// no enrollment) — the UI should display admin-contact guidance, not a
// "retry" button.

import * as LocalAuthentication from "expo-local-authentication";

export async function requireBiometric(promptMessage = "Confirm attendance") {
  const hasHardware = await LocalAuthentication.hasHardwareAsync();
  if (!hasHardware) {
    return {
      ok: false,
      reason: "no_hardware",
      blocking: true,
      message:
        "This device has no fingerprint or face sensor. Attendify requires biometric — please use a different device or contact your admin.",
    };
  }

  const enrolled = await LocalAuthentication.isEnrolledAsync();
  if (!enrolled) {
    return {
      ok: false,
      reason: "not_enrolled",
      blocking: true,
      message:
        "No fingerprint or face is enrolled on this device. Open Settings → Security → Biometrics and enroll one, then return to Attendify.",
    };
  }

  const result = await LocalAuthentication.authenticateAsync({
    promptMessage,
    cancelLabel: "Cancel",
    disableDeviceFallback: true,
    fallbackLabel: "",
  });

  if (!result.success) {
    return {
      ok: false,
      reason: result.error || "auth_failed",
      blocking: false,
      message: "Biometric authentication failed or was cancelled. Please try again.",
    };
  }

  return { ok: true };
}
