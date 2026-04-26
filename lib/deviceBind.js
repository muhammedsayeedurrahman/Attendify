// One-device-per-user binding (client side).
//
// Flow:
//   1. After login, POST /auth/bind-device with this device's stable ID.
//   2. If server returns 200 → bound, store bind state in SecureStore.
//   3. If server returns 423 → device locked to a different account; UI
//      prompts user to request admin re-bind.
//   4. Subsequent app launches re-confirm by calling bind-device again
//      (idempotent if same device).
//
// The mobile app cannot independently enforce single-device — that's the
// server's job. This module just orchestrates the request/response and
// provides a clear blocking state when the user is locked out.

import * as SecureStore from "expo-secure-store";
import { getDeviceId } from "./deviceId";

const BIND_STATE_KEY = "attendify.device.bind_state";

export async function bindThisDevice(api) {
  const deviceId = await getDeviceId();
  const result = await api.bindDevice({ device_id: deviceId });

  if (result.ok) {
    await SecureStore.setItemAsync(
      BIND_STATE_KEY,
      JSON.stringify({ bound_at: Date.now(), device_id: deviceId, status: result.status }),
      { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }
    );
    return { ok: true, status: result.status };
  }

  if (result.status_code === 423) {
    return {
      ok: false,
      reason: "device_locked",
      message: result.message ||
        "This account is bound to another device. Tap 'Request re-bind' to send admin an approval request.",
    };
  }

  return {
    ok: false,
    reason: "bind_failed",
    message: result.message || "Could not register this device with the server.",
  };
}

export async function requestDeviceRebind(api, reason) {
  const deviceId = await getDeviceId();
  return await api.rebindDevice({ device_id: deviceId, reason });
}

export async function getLocalBindState() {
  const raw = await SecureStore.getItemAsync(BIND_STATE_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export async function clearLocalBindState() {
  await SecureStore.deleteItemAsync(BIND_STATE_KEY);
}
