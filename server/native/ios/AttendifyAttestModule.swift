// AttendifyAttest — JS bridge to Apple's DCAppAttestService.
//
// Apple App Attest gives a cryptographic guarantee that the running app is a
// genuine, unmodified instance of your bundle, on a real iPhone, and that the
// hardware private key inside the secure enclave was used to sign the
// challenge.
//
// Flow:
//   1. JS: NativeModules.AttendifyAttest.attestKey(nonce)  // hex-encoded random
//   2. iOS:  generates an AppAttest key (one-time per install).
//   3. iOS:  hashes the nonce and asks AppAttest to attest the key.
//   4. Returns Base64(attestation) + the keyId.
//   5. JS sends both to server with the signed punch payload.
//   6. Server verifies attestation against Apple's published roots and
//      confirms the keyId hasn't been seen with a different bundleId.
//
// On second use of the same key, the server should call assertion (cheaper)
// instead of full attest. This module exposes both for completeness.

import Foundation
import DeviceCheck
import CryptoKit

@objc(AttendifyAttest)
class AttendifyAttest: NSObject {

    private let service = DCAppAttestService.shared

    // Keychain item identifier — keyId persists across reinstalls (with backup
    // restore) and survives UserDefaults flushing. Apple's App Attest guidance
    // explicitly says the keyId handle must be retained across app launches in
    // secure storage; if you lose it, the underlying Secure Enclave key
    // becomes unreachable forever.
    private let keychainService = "com.attendify.appattest"
    private let keychainAccount = "keyId"

    @objc static func requiresMainQueueSetup() -> Bool { false }

    private func loadKeyIdFromKeychain() -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecAttrAccount as String: keychainAccount,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        guard status == errSecSuccess,
              let data = result as? Data,
              let keyId = String(data: data, encoding: .utf8) else {
            return nil
        }
        return keyId
    }

    private func saveKeyIdToKeychain(_ keyId: String) -> Bool {
        guard let data = keyId.data(using: .utf8) else { return false }
        let baseQuery: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecAttrAccount as String: keychainAccount,
        ]
        // Delete any prior value to make this an upsert.
        SecItemDelete(baseQuery as CFDictionary)
        var addQuery = baseQuery
        addQuery[kSecValueData as String] = data
        addQuery[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        return SecItemAdd(addQuery as CFDictionary, nil) == errSecSuccess
    }

    /// Generate a new key (first launch only) or return the existing keyId.
    @objc(ensureKey:rejecter:)
    func ensureKey(_ resolve: @escaping RCTPromiseResolveBlock,
                   rejecter reject: @escaping RCTPromiseRejectBlock) {
        guard service.isSupported else {
            reject("APP_ATTEST_UNSUPPORTED", "App Attest not available on this device", nil)
            return
        }

        if let existing = loadKeyIdFromKeychain() {
            resolve(existing)
            return
        }

        service.generateKey { keyId, error in
            if let error = error {
                reject("APP_ATTEST_KEYGEN_FAILED", error.localizedDescription, error)
                return
            }
            guard let keyId = keyId else {
                reject("APP_ATTEST_KEYGEN_FAILED", "no keyId returned", nil)
                return
            }
            guard self.saveKeyIdToKeychain(keyId) else {
                reject("APP_ATTEST_KEYCHAIN_WRITE_FAILED",
                       "Could not persist keyId to Keychain", nil)
                return
            }
            resolve(keyId)
        }
    }

    /// Full attestation — use on first server interaction. After that, use
    /// generateAssertion which is cheaper.
    @objc(attestKey:resolver:rejecter:)
    func attestKey(_ nonceHex: String,
                   resolver resolve: @escaping RCTPromiseResolveBlock,
                   rejecter reject: @escaping RCTPromiseRejectBlock) {

        ensureKey({ keyIdAny in
            guard let keyId = keyIdAny as? String else {
                reject("APP_ATTEST_KEYID_FAILED", "keyId not available", nil)
                return
            }

            // Hash the server-issued nonce into a 32-byte challenge.
            guard let nonceData = self.hexToData(nonceHex) else {
                reject("APP_ATTEST_BAD_NONCE", "nonce must be hex", nil)
                return
            }
            let challenge = Data(SHA256.hash(data: nonceData))

            self.service.attestKey(keyId, clientDataHash: challenge) { attestation, error in
                if let error = error {
                    reject("APP_ATTEST_FAILED", error.localizedDescription, error)
                    return
                }
                guard let attestation = attestation else {
                    reject("APP_ATTEST_FAILED", "no attestation returned", nil)
                    return
                }
                resolve([
                    "keyId": keyId,
                    "attestation": attestation.base64EncodedString(),
                ])
            }
        }, rejecter: reject)
    }

    /// Cheap re-validation after the key has already been attested once.
    /// Server should switch to this path after observing the first attestation.
    @objc(generateAssertion:resolver:rejecter:)
    func generateAssertion(_ payload: String,
                           resolver resolve: @escaping RCTPromiseResolveBlock,
                           rejecter reject: @escaping RCTPromiseRejectBlock) {

        guard let keyId = loadKeyIdFromKeychain() else {
            reject("APP_ATTEST_NO_KEY", "Call attestKey first", nil)
            return
        }

        guard let payloadData = payload.data(using: .utf8) else {
            reject("APP_ATTEST_BAD_PAYLOAD", "payload not utf8", nil)
            return
        }

        let clientDataHash = Data(SHA256.hash(data: payloadData))

        service.generateAssertion(keyId, clientDataHash: clientDataHash) { assertion, error in
            if let error = error {
                reject("APP_ATTEST_ASSERT_FAILED", error.localizedDescription, error)
                return
            }
            guard let assertion = assertion else {
                reject("APP_ATTEST_ASSERT_FAILED", "no assertion", nil)
                return
            }
            resolve([
                "keyId": keyId,
                "assertion": assertion.base64EncodedString(),
            ])
        }
    }

    private func hexToData(_ hex: String) -> Data? {
        var data = Data(capacity: hex.count / 2)
        var index = hex.startIndex
        while index < hex.endIndex {
            let next = hex.index(index, offsetBy: 2, limitedBy: hex.endIndex) ?? hex.endIndex
            guard next > index else { return nil }
            let byteString = String(hex[index..<next])
            guard let byte = UInt8(byteString, radix: 16) else { return nil }
            data.append(byte)
            index = next
        }
        return data
    }
}
