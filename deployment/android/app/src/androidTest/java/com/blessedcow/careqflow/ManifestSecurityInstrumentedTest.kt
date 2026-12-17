package com.blessedcow.careqflow

import android.content.ComponentName
import android.content.pm.PackageManager
import android.security.NetworkSecurityPolicy
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertFalse
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class ManifestSecurityInstrumentedTest {
    @Test
    fun cleartextIsDeniedForPrivateAndPublicHosts() {
        val policy = NetworkSecurityPolicy.getInstance()
        assertFalse(policy.isCleartextTrafficPermitted("careqflow.local"))
        assertFalse(policy.isCleartextTrafficPermitted("192.168.1.20"))
        assertFalse(policy.isCleartextTrafficPermitted("example.com"))
    }

    @Test
    fun profileInstallerReceiverIsNotExposed() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val receiver = ComponentName(context.packageName, "androidx.profileinstaller.ProfileInstallReceiver")
        try {
            @Suppress("DEPRECATION")
            context.packageManager.getReceiverInfo(receiver, 0)
            fail("External profile-installation receiver must not be packaged.")
        } catch (_: PackageManager.NameNotFoundException) {
            // The receiver is deliberately absent from the merged manifest.
        }
    }
}
