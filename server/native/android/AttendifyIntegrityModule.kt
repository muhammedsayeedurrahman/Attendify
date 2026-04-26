package com.attendify.integrity

import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.google.android.play.core.integrity.IntegrityManagerFactory
import com.google.android.play.core.integrity.IntegrityTokenRequest

/**
 * AttendifyIntegrity — JS bridge to Google Play Integrity API.
 *
 * Server flow:
 *   1. POST /punch/init → server returns nonce.
 *   2. JS: NativeModules.AttendifyIntegrity.requestIntegrityToken(nonce)
 *   3. JS: send token to /punch/commit alongside the signed payload.
 *   4. Server: decode token via Google's API, assert:
 *      - appIntegrity.appRecognitionVerdict == "PLAY_RECOGNIZED"
 *      - deviceIntegrity.deviceRecognitionVerdict contains "MEETS_DEVICE_INTEGRITY"
 *      - accountDetails.appLicensingVerdict == "LICENSED"
 *
 * Required:
 *   - Google Cloud project linked to the app's package + signing certificate.
 *   - Play Integrity API enabled.
 *   - Cloud project number set in build.gradle as buildConfigField.
 */
class AttendifyIntegrityModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = "AttendifyIntegrity"

    @ReactMethod
    fun requestIntegrityToken(nonce: String, promise: Promise) {
        try {
            // Cloud project number is set at build time; tolerate quoted /
            // whitespace values from Gradle. Reject unconfigured (0) or
            // unparseable values rather than crashing inside the Play SDK.
            val raw = BuildConfig.PLAY_INTEGRITY_PROJECT_NUMBER
                .trim()
                .removeSurrounding("\"")
                .removeSurrounding("'")
            val cloudProjectNumber = raw.toLongOrNull()
                ?: run {
                    promise.reject(
                        "PLAY_INTEGRITY_MISCONFIGURED",
                        "PLAY_INTEGRITY_PROJECT_NUMBER not a valid Long: '$raw'"
                    )
                    return
                }
            if (cloudProjectNumber <= 0L) {
                promise.reject(
                    "PLAY_INTEGRITY_MISCONFIGURED",
                    "PLAY_INTEGRITY_PROJECT_NUMBER not set; configure in gradle.properties"
                )
                return
            }

            val integrityManager =
                IntegrityManagerFactory.createStandard(reactApplicationContext, cloudProjectNumber)

            val request = IntegrityTokenRequest.builder()
                .setNonce(nonce)
                .build()

            integrityManager.requestIntegrityToken(request)
                .addOnSuccessListener { response ->
                    promise.resolve(response.token())
                }
                .addOnFailureListener { ex ->
                    promise.reject("PLAY_INTEGRITY_FAILED", ex.message, ex)
                }
        } catch (e: Throwable) {
            promise.reject("PLAY_INTEGRITY_ERROR", e.message, e)
        }
    }
}
