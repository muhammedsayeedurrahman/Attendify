package com.attendify.integrity

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class AttendifyIntegrityPackage : ReactPackage {
    override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
        listOf(AttendifyIntegrityModule(reactContext))

    override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
        emptyList()
}

/*
 * Register in MainApplication.kt:
 *
 *   override fun getPackages(): List<ReactPackage> {
 *     val packages = PackageList(this).packages.toMutableList()
 *     packages.add(AttendifyIntegrityPackage())
 *     return packages
 *   }
 *
 * Add to app/build.gradle dependencies:
 *
 *   implementation 'com.google.android.play:integrity:1.4.0'
 *
 * Add buildConfigField in app/build.gradle's android.defaultConfig:
 *
 *   buildConfigField "String", "PLAY_INTEGRITY_PROJECT_NUMBER",
 *     "\"${project.findProperty('PLAY_INTEGRITY_PROJECT_NUMBER') ?: '0'}\""
 *
 * Set in gradle.properties (gitignored) or via EAS secret:
 *
 *   PLAY_INTEGRITY_PROJECT_NUMBER=123456789012
 */
