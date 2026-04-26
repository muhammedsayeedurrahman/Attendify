// Device integrity checks. Returns { ok: boolean, reason?: string }.
// Currently rejects emulators / simulators. Future: extend with Play Integrity
// (Android) and App Attest (iOS) tokens (see plans/attendify-anti-fraud-hardening.md
// step S11).

import * as Device from "expo-device";

export async function checkDeviceIntegrity() {
  // Allowlist: only proceed when we POSITIVELY confirm a real device.
  // Device.isDevice can be false (emulator) or undefined (web/unknown). Both fail.
  if (Device.isDevice !== true) {
    return {
      ok: false,
      reason: Device.isDevice === false ? "emulator" : "unknown_device_type",
      message:
        "Attendify must run on a physical Android or iOS device. Emulators, simulators, and web are not supported.",
    };
  }

  return { ok: true };
}
