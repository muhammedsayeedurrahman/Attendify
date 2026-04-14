import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

const INSTALL_UUID_KEY = "attendify_install_uuid";

/**
 * Get or create a persistent install UUID.
 * Stored in SecureStore so it survives app updates but not reinstalls.
 */
async function getInstallUUID() {
  let uuid = await SecureStore.getItemAsync(INSTALL_UUID_KEY);
  if (!uuid) {
    uuid = Crypto.randomUUID();
    await SecureStore.setItemAsync(INSTALL_UUID_KEY, uuid);
  }
  return uuid;
}

/**
 * Generate a composite device fingerprint.
 * SHA-256 of platform info + install UUID.
 */
export async function getDeviceId() {
  const installUUID = await getInstallUUID();

  const components = [
    Platform.OS,
    Platform.Version?.toString() || "unknown",
    Platform.constants?.Brand || "unknown",
    Platform.constants?.Model || "unknown",
    installUUID,
  ];

  const raw = components.join("|");
  const hash = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    raw
  );

  return hash;
}

/**
 * Validate that the current device matches the stored device_id.
 */
export async function validateDevice(storedDeviceId) {
  if (!storedDeviceId) return true; // No device bound yet
  const currentId = await getDeviceId();
  return currentId === storedDeviceId;
}
